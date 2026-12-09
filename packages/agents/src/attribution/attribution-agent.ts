import type { AttributedNarrativeUnit, AttributionResult, CharacterRef, WorldBible } from "@novel2gal/core";
import { countPronounGender, normalizeGender } from "@novel2gal/core";
import { schemas } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import type { AgentResult } from "../shared/agent-types.js";
import { normalizeAttributionUnits, sanitizeForPrompt, sanitizeMultilineBlock, stripLlmNulls } from "../shared/normalize.js";
import { loadPrompt } from "../prompt-loader.js";
import { formatWorldBibleForPrompt } from "../book-casting/book-casting-agent.js";

export interface AttributionInput {
  chapterId: string;
  units: AttributedNarrativeUnit[];
  knownCharacters?: CharacterRef[];
  characterKnowledge?: string;
  worldBible?: WorldBible | null;
  maxInvalidAttributionRate?: number;
}

export interface AttributionRepairReport {
  repaired: number;
  invalid: number;
  invalidUnitIndexes: number[];
  issuePaths: string[];
  nullCount: number;
}

const DEFAULT_MAX_INVALID_ATTRIBUTION_RATE = 0.3;
const WINDOW_CHARS_BUDGET = 2500;

export const DEFAULT_SYSTEM_PROMPT = `你是一个中文小说角色归属分析专家。你的任务仅是为每个编号叙事单元标注角色归属。

【核心协议：仅输出索引与归属 ID，禁止回抄原文】
- 若单元已标注 [规则预判=char_xxx]，可直接沿用除非上下文明显矛盾；
- 只要"已知角色"或 WorldBible 列表中出现过的名字或别名，100% 复用其既有 characterId（如 char_001），绝不造新 ID！
- 按单元类型填对应角色 ID（其余角色字段直接省略，绝不允许输出 null）：
  - dialogue: 填 "speakerId": "char_001" 与 participantIds
  - action: 填 "actorId": "char_001" 与 participantIds
  - thought: 填 "thinkerId": "char_001" 与 participantIds
  - narration 与 scene_description: 其余角色字段直接省略，仅填 participantIds
- 无法确定时设 uncertain: true，角色 ID 仍为明确字符串或 "unknown"，绝不允许 null。
- 所有出现过的新角色填入 newCharacters，含明确 gender ("female"|"male"|"unknown")。

输出 JSON 格式:
{
  "attributions": [
    { "i": 0, "speakerId": "char_001", "participantIds": ["char_001"], "uncertain": false },
    { "i": 1, "actorId": "char_001", "participantIds": ["char_001"], "uncertain": false },
    { "i": 2, "thinkerId": "char_001", "participantIds": ["char_001"], "uncertain": false }
  ],
  "newCharacters": [
    { "characterId": "char_001", "canonicalName": "示例", "aliases": [], "gender": "female" }
  ],
  "aliasMap": { "别名": "char_001" }
}`;

const attributionInfoSchema = schemas.attributionInfoSchema;

export function repairAttributionUnits(
  raw: unknown[],
  baseUnits: AttributedNarrativeUnit[],
  chapterId: string,
): { units: AttributedNarrativeUnit[]; report: AttributionRepairReport } {
  const normalized = normalizeAttributionUnits(raw);
  const llmByUnitId = new Map<string, AttributedNarrativeUnit>();
  const llmByOrder = new Map<number, AttributedNarrativeUnit>();
  for (const u of normalized) {
    if (u.unitId) llmByUnitId.set(u.unitId, u);
    if (typeof u.order === "number") llmByOrder.set(u.order, u);
  }
  const rawByUnitId = new Map<string, unknown>();
  const rawByOrder = new Map<number, unknown>();
  if (Array.isArray(raw)) {
    for (const r of raw as Array<{ unitId?: unknown; order?: unknown }>) {
      if (r && typeof r === "object") {
        if (typeof r.unitId === "string") rawByUnitId.set(r.unitId, r);
        if (typeof r.order === "number") rawByOrder.set(r.order, r);
      }
    }
  }

  let nullCount = 0;
  let repaired = 0;
  let invalid = 0;
  const invalidUnitIndexes: number[] = [];
  const issuePaths: string[] = [];

  const units = baseUnits.map((baseUnit, idx) => {
    const match = llmByUnitId.get(baseUnit.unitId) ?? llmByOrder.get(baseUnit.order) ?? normalized[idx];
    const rawMatch = rawByUnitId.get(baseUnit.unitId) ?? rawByOrder.get(baseUnit.order);
    const explicitNull = !!rawMatch && typeof rawMatch === "object" && (rawMatch as { attribution?: unknown }).attribution === null;
    const stripped = stripLlmNulls<unknown>(match?.attribution);
    nullCount += stripped.nullCount;
    const candidate = stripped.value as unknown;

    const parsed = attributionInfoSchema.safeParse(candidate ?? undefined);
    let attribution: AttributedNarrativeUnit["attribution"];
    if (parsed.success && candidate !== undefined && candidate !== null) {
      attribution = parsed.data as AttributedNarrativeUnit["attribution"];
    } else if (candidate === undefined || candidate === null) {
      attribution =
        (match?.attribution as AttributedNarrativeUnit["attribution"]) ??
        baseUnit.attribution ?? { participantIds: [], uncertain: false, evidence: [] };
      if (stripped.nullCount > 0 || match?.attribution === null || explicitNull) {
        repaired++;
        issuePaths.push(`units.${baseUnit.order}.attribution`);
        attribution = {
          ...(attribution ?? {}),
          participantIds: (attribution as { participantIds?: string[] })?.participantIds ?? [],
          uncertain: true,
          evidence: [...(((attribution as { evidence?: string[] })?.evidence) ?? []), "repaired: invalid attribution"],
        };
      }
    } else {
      repaired++;
      invalid++;
      invalidUnitIndexes.push(idx);
      for (const issue of parsed.success ? [] : (parsed as { error: { issues: Array<{ path: Array<string | number> }> } }).error.issues) {
        issuePaths.push(`units.${baseUnit.order}.attribution${issue.path.length ? `.${issue.path.join(".")}` : ""}`);
      }
      attribution = { participantIds: [], uncertain: true, evidence: ["repaired: invalid attribution"] };
    }

    if (baseUnit.type === "dialogue" && !(attribution as { speakerId?: string })?.speakerId) {
      const alreadyRepaired = ((attribution as { evidence?: string[] })?.evidence ?? []).some((e) => e.startsWith("repaired:"));
      if (!alreadyRepaired) {
        repaired++;
        invalid++;
        invalidUnitIndexes.push(idx);
        issuePaths.push(`units.${baseUnit.order}.attribution.speakerId`);
      }
      attribution = {
        ...(attribution as object),
        speakerId: "unknown",
        uncertain: true,
        evidence: [
          ...(((attribution as { evidence?: string[] })?.evidence) ?? []),
          ...(alreadyRepaired ? [] : ["repaired: missing speakerId"]),
        ],
      } as AttributedNarrativeUnit["attribution"];
    }

    return { ...baseUnit, chapterId, attribution };
  });

  return { units, report: { repaired, invalid, invalidUnitIndexes, issuePaths, nullCount } };
}

/** Build sliding char-budgeted unit windows (<=2500 chars / <=100 units per batch). */
function buildAttributionWindows(units: AttributedNarrativeUnit[]): AttributedNarrativeUnit[][] {
  const windows: AttributedNarrativeUnit[][] = [];
  let cur: AttributedNarrativeUnit[] = [];
  let chars = 0;
  for (const u of units) {
    const len = (u.originalText ?? "").length + 8;
    if (cur.length > 0 && (chars + len > WINDOW_CHARS_BUDGET || cur.length >= 100)) {
      windows.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(u);
    chars += len;
  }
  if (cur.length > 0) windows.push(cur);
  return windows;
}

export async function runAttributionAgent(
  input: AttributionInput,
  provider: LLMProvider,
  model: string,
): Promise<AgentResult<AttributionResult>> {
  const { chapterId, units, knownCharacters, worldBible } = input;
  if (!units || units.length === 0) {
    return { success: false, failureLevel: "hard", errorMessage: "No units to attribute" };
  }

  const windows = buildAttributionWindows(units);
  let finalAlignedUnits: AttributedNarrativeUnit[] = [];
  const finalCharacters: CharacterRef[] = [];
  const finalAliasMap: Record<string, string> = {};
  const finalSpeakerIdToCharId: Record<string, string> = {};
  const finalUncertainUnitIds: string[] = [];

  const currentKnownCharacters: CharacterRef[] = [...(knownCharacters ?? [])];
  if (worldBible) {
    for (const c of Object.values(worldBible.characters)) {
      if (!currentKnownCharacters.some((k) => k.characterId === c.characterId)) {
        currentKnownCharacters.push({
          characterId: c.characterId,
          canonicalName: c.canonicalName,
          aliases: c.aliases,
          gender: c.gender,
        });
      }
    }
  }

  const maxInvalidRate = input.maxInvalidAttributionRate ?? DEFAULT_MAX_INVALID_ATTRIBUTION_RATE;
  let fallbackChunks = 0;
  let repairedUnits = 0;
  let invalidUnits = 0;
  const repairIssuePaths: string[] = [];
  const allRawChunkUnits: unknown[] = [];

  const bibleKnowledgePrefix = worldBible ? formatWorldBibleForPrompt(worldBible) : input.characterKnowledge;

  for (let wIdx = 0; wIdx < windows.length; wIdx++) {
    const chunkUnits = windows[wIdx]!;
    const unitsText = chunkUnits
      .map((u: any, localIdx: number) => {
        const ruleHint = u.preAttributedSpeakerId
          ? ` [规则预判speaker=${u.preAttributedSpeakerId}]`
          : u.preAttributedActorId
            ? ` [规则预判actor=${u.preAttributedActorId}]`
            : "";
        return `[${localIdx}] (${u.type}${ruleHint}) ${sanitizeForPrompt(u.originalText).slice(0, 200)}`;
      })
      .join("\n");

    const userPrompt = `请为以下叙事单元标注角色归属。

章节ID: ${chapterId}
分批处理进度: ${wIdx + 1} / ${windows.length}
${currentKnownCharacters.length ? `已知角色: ${currentKnownCharacters.map((c) => `${c.characterId}:${c.canonicalName}(${(c.aliases ?? []).join("/")})`).join(", ")}` : ""}
${bibleKnowledgePrefix ? `\n[WorldBible/已知角色知识前缀]\n${sanitizeMultilineBlock(bibleKnowledgePrefix)}\n` : ""}

叙事单元:
${unitsText}

请仅输出索引归属 JSON {"attributions":[...],"newCharacters":[...]}，禁止回抄原文。`;

    try {
      const result = await provider.chatJson<any>({
        model,
        messages: [
          { role: "system", content: loadPrompt("attribution", DEFAULT_SYSTEM_PROMPT) },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        maxTokens: 8192,
        jsonMode: true,
      });

      const incomingChars: any[] = result?.characters ?? result?.newCharacters ?? [];
      const chunkCharacters: CharacterRef[] = incomingChars.map((c: any) => ({
        characterId: c.characterId,
        canonicalName: c.canonicalName,
        aliases: c.aliases ?? [],
        ...(normalizeGender(c.gender) ? { gender: normalizeGender(c.gender)! } : {}),
      }));

      for (const char of chunkCharacters) {
        if (!char.characterId) continue;
        if (!currentKnownCharacters.some((c) => c.characterId === char.characterId)) {
          currentKnownCharacters.push(char);
          finalCharacters.push(char);
        } else if (!finalCharacters.some((c) => c.characterId === char.characterId)) {
          finalCharacters.push(char);
        }
      }

      Object.assign(finalAliasMap, result?.aliasMap ?? {});
      Object.assign(finalSpeakerIdToCharId, result?.speakerIdToCharId ?? {});

      // Convert v2.0 index-only { attributions: [...] } -> normalized raw array for repairAttributionUnits
      let rawUnitPayloads: unknown[] = [];
      if (Array.isArray(result?.attributions)) {
        const byIndex = new Map<number, any>();
        for (const row of result.attributions) {
          const idx = Number(row?.i ?? row?.index ?? row?.order);
          if (Number.isInteger(idx)) byIndex.set(idx, row);
        }
        rawUnitPayloads = chunkUnits.map((baseU: any, localIdx) => {
          const row = byIndex.get(localIdx) ?? {};
          const speakerId = row.speakerId ?? baseU.preAttributedSpeakerId;
          const actorId = row.actorId ?? baseU.preAttributedActorId;
          const thinkerId = row.thinkerId;
          const participantIds = Array.isArray(row.participantIds)
            ? row.participantIds
            : [speakerId, actorId, thinkerId].filter(Boolean);
          return {
            unitId: baseU.unitId,
            order: baseU.order,
            attribution: {
              ...(baseU.type === "dialogue" && speakerId ? { speakerId } : {}),
              ...(baseU.type === "action" && actorId ? { actorId } : {}),
              ...(baseU.type === "thought" && thinkerId ? { thinkerId } : {}),
              participantIds,
              uncertain: Boolean(row.uncertain),
              evidence: Array.isArray(row.evidence) ? row.evidence : [],
            },
          };
        });
      } else {
        // Backward compatibility with legacy { units: [...] } payloads
        rawUnitPayloads = Array.isArray(result?.units) ? result.units : [];
      }

      const { units: chunkAlignedUnits, report: repairReport } = repairAttributionUnits(
        rawUnitPayloads,
        chunkUnits,
        chapterId,
      );
      allRawChunkUnits.push(...rawUnitPayloads);
      repairedUnits += repairReport.repaired;
      invalidUnits += repairReport.invalid;
      repairIssuePaths.push(...repairReport.issuePaths);

      const chunkInvalidRate = repairReport.invalid / Math.max(1, chunkUnits.length);
      if (chunkInvalidRate > maxInvalidRate) {
        const err = new Error(
          `hard: attribution invalid rate ${repairReport.invalid}/${chunkUnits.length} (${chunkInvalidRate.toFixed(2)}) exceeds threshold ${maxInvalidRate} in window ${wIdx + 1} (${chapterId}): ${repairReport.issuePaths.slice(0, 8).join("; ")}`,
        );
        (err as { rawOutput?: unknown }).rawOutput = rawUnitPayloads;
        throw err;
      }

      finalAlignedUnits.push(...chunkAlignedUnits);
    } catch (err: any) {
      if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
      if (err?.message?.startsWith("hard: attribution invalid rate")) throw err;
      console.warn(`[AttributionAgent] Window ${wIdx + 1} LLM failed, falling back to pass-through:`, err);
      fallbackChunks++;

      const fallbackUnits: AttributedNarrativeUnit[] = chunkUnits.map((u: any) => ({
        ...u,
        chapterId,
        attribution: {
          ...(u.attribution ?? {}),
          participantIds: (u.attribution as { participantIds?: string[] } | undefined)?.participantIds ?? [],
          uncertain: u.preAttributedSpeakerId ? false : true,
          evidence: ["fallback pass-through"],
          ...(u.type === "dialogue" ? { speakerId: u.preAttributedSpeakerId ?? u.attribution?.speakerId ?? "unknown" } : {}),
          ...(u.type === "action" && u.preAttributedActorId ? { actorId: u.preAttributedActorId } : {}),
        },
      }));
      finalAlignedUnits.push(...fallbackUnits);
      finalUncertainUnitIds.push(...fallbackUnits.map((u) => u.unitId));
    }
  }

  const totalInvalidRate = invalidUnits / Math.max(1, units.length);
  if (totalInvalidRate > maxInvalidRate) {
    return {
      success: false,
      failureLevel: "hard",
      errorMessage: `hard: attribution invalid rate ${invalidUnits}/${units.length} (${totalInvalidRate.toFixed(2)}) exceeds threshold ${maxInvalidRate} (${chapterId}): ${repairIssuePaths.slice(0, 8).join("; ")}`,
      rawOutput: allRawChunkUnits,
    };
  }

  const charMap = new Map(currentKnownCharacters.map((c) => [c.characterId, c.canonicalName]));
  for (const u of finalAlignedUnits) {
    const sid = u.attribution?.speakerId;
    if (sid && !finalSpeakerIdToCharId[sid]) {
      finalSpeakerIdToCharId[sid] = charMap.get(sid) ?? sid;
    }
  }

  // Ensure knownCharacters (with valid characterId) referenced by units appear cleanly if omitted by LLM
  for (const kc of currentKnownCharacters) {
    if (!kc.characterId) continue;
    if (!finalCharacters.some((c) => c.characterId === kc.characterId)) {
      const used = finalAlignedUnits.some(
        (u) =>
          u.attribution?.speakerId === kc.characterId ||
          u.attribution?.actorId === kc.characterId ||
          u.attribution?.thinkerId === kc.characterId ||
          (u.attribution?.participantIds ?? []).includes(kc.characterId),
      );
      if (used) {
        finalCharacters.push({
          ...kc,
          characterId: kc.characterId,
          aliases: kc.aliases ?? [],
        });
      }
    }
  }

  for (const char of finalCharacters) {
    if (normalizeGender(char.gender)) continue;
    const texts: string[] = [];
    for (const u of finalAlignedUnits) {
      const a = u.attribution;
      const involved =
        !!a &&
        (a.speakerId === char.characterId ||
          a.actorId === char.characterId ||
          a.thinkerId === char.characterId ||
          (a.participantIds ?? []).includes(char.characterId));
      const text = u.originalText ?? "";
      if (!text) continue;
      if (involved || text.includes(char.canonicalName) || (char.aliases ?? []).some((al) => al && text.includes(al))) {
        texts.push(text);
      }
    }
    char.gender = countPronounGender(texts) ?? "unknown";
  }

  return {
    success: true,
    ...(fallbackChunks > 0 || repairedUnits > 0
      ? {
          degraded: "l0_attribution",
          fallbackReason: [
            fallbackChunks > 0 ? `${fallbackChunks} chunk(s) LLM failed, pass-through` : null,
            repairedUnits > 0 ? `${repairedUnits} unit(s) repaired` : null,
          ]
            .filter(Boolean)
            .join("; "),
        }
      : {}),
    data: {
      chapterId,
      units: finalAlignedUnits,
      characters: finalCharacters,
      aliasMap: finalAliasMap,
      uncertainUnitIds: finalUncertainUnitIds,
      speakerIdToCharId: finalSpeakerIdToCharId,
    },
  };
}
