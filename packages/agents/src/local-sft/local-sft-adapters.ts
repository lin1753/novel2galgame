import type {
  AttributedNarrativeUnit,
  AttributionResult,
  CharacterRef,
  NarrativeParsingResult,
  NarrativeUnit,
  NarrativeUnitType,
  Scene,
  SegmentationResult,
} from "@novel2gal/core";
import { countPronounGender, normalizeGender } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import type { AgentResult } from "../shared/agent-types.js";
import type { NarrativeParsingInput } from "../narrative-parsing/narrative-parsing-agent.js";
import type { AttributionInput } from "../attribution/attribution-agent.js";
import type { SegmentationInput } from "../scene-segmentation/scene-segmentation-agent.js";

/**
 * Verbatim training system prompts from xl/data/datasets/training/*.
 * DO NOT alter wording — these weights are frozen and tuned against these exact prompts.
 */
export const LOCAL_SFT_SYSTEM_PROMPTS = {
  narrative:
    "你是一个中文小说叙事单元分类助手。输入是已经切分好的叙事单元。你只需要为每个 unit_id 标注类型。类型只能是 dialogue, narration, thought, action, scene_description。不得改写文本。只输出 JSON。 输入中的对话引号已统一为 「」，你的 JSON 输出仍使用标准双引号。",
  attribution:
    "你是一个中文小说归因辅助助手。根据候选角色和上下文，为目标对话选最可能的角色并判断是否不确定。只能从给定候选中选择。只输出 JSON。",
  scene:
    "你是一个中文小说 scene 边界检测助手。判断输入段落中哪些边界应切换 scene。只有在明显边界变化时才切。不要因情绪变化就切。只输出 boundaries，不输出原因。输出 JSON。",
} as const;

const VALID_UNIT_TYPES = new Set<NarrativeUnitType>([
  "dialogue",
  "narration",
  "thought",
  "action",
  "scene_description",
]);

const KNOWN_SFT_MODEL_NAMES = new Set(["narrative", "attribution", "scene", "qwen3-8b-sft"]);

/** Detect whether a StageAgent resolves to local frozen Qwen3-8B SFT/LoRA. */
export function isLocalSftAgent(model: string, providerName?: string): boolean {
  if (providerName && providerName.toLowerCase().startsWith("local-sft")) return true;
  return KNOWN_SFT_MODEL_NAMES.has((model ?? "").trim().toLowerCase());
}

/** Normalize ASCII and Chinese curly quotes to Japanese corner brackets matching SFT training. */
export function normalizeQuotesForLocalSft(text: string): string {
  let out = text.replace(/[“”]/g, (m) => (m === "“" ? "「" : "」"));
  // Pairwise replace ASCII quotes
  let open = true;
  out = out.replace(/"/g, () => {
    const ch = open ? "「" : "」";
    open = !open;
    return ch;
  });
  return out;
}

/** Deterministic unit splitter matching the SFT narrative unit input format. */
function splitRawUnitsForSft(text: string): string[] {
  const units: string[] = [];
  const paragraphs = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  for (const para of paragraphs) {
    const parts = para.split(/(?<=[。！？…」』"])/g).map((s) => s.trim()).filter(Boolean);
    if (parts.length <= 1) {
      units.push(para);
    } else {
      for (const p of parts) {
        if (p.length <= 3 && units.length > 0 && !/[「“"]/.test(p)) {
          units[units.length - 1] += p;
        } else {
          units.push(p);
        }
      }
    }
  }
  return units;
}

/** Local SFT narrative adapter (`model="narrative"`). */
export async function runLocalSftNarrative(
  input: NarrativeParsingInput,
  provider: LLMProvider,
  model = "narrative",
): Promise<AgentResult<NarrativeParsingResult>> {
  const { chapterId, chapterText } = input;
  if (!chapterText || chapterText.trim().length === 0) {
    return { success: false, failureLevel: "hard", errorMessage: "Empty chapter text" };
  }

  const rawSegments = splitRawUnitsForSft(chapterText);
  const allUnits: NarrativeUnit[] = [];
  const BATCH_UNITS = 32;
  let fallbackBatches = 0;

  for (let start = 0; start < rawSegments.length; start += BATCH_UNITS) {
    const slice = rawSegments.slice(start, start + BATCH_UNITS);
    const lines = slice.map((seg, i) => `[${i + 1}] ${normalizeQuotesForLocalSft(seg)}`);
    const userPrompt = `units:\n${lines.join("\n")}`;

    const labelByLocalIdx = new Map<number, NarrativeUnitType>();
    try {
      const targetModel = model === "qwen3-8b-sft" ? "narrative" : model;
      const res = await provider.chatJson<{ labels?: Array<{ unit_id?: string | number; type?: string }> }>({
        model: targetModel,
        messages: [
          { role: "system", content: LOCAL_SFT_SYSTEM_PROMPTS.narrative },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.1,
        maxTokens: 1024,
        jsonMode: true,
      });

      const labels = Array.isArray(res?.labels) ? res.labels : [];
      if (labels.length === 0) {
        fallbackBatches++;
      } else {
        for (const item of labels) {
          const idx = Number(item.unit_id);
          const t = String(item.type ?? "").trim() as NarrativeUnitType;
          if (!Number.isNaN(idx) && VALID_UNIT_TYPES.has(t)) {
            labelByLocalIdx.set(idx, t);
          }
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
      fallbackBatches++;
    }

    slice.forEach((rawText, i) => {
      const inferredType =
        labelByLocalIdx.get(i + 1) ??
        (/[「“"]/.test(rawText) ? "dialogue" : "narration");
      const globalOrder = allUnits.length;
      allUnits.push({
        unitId: `unit_${chapterId.replace("chapter_", "")}_${String(globalOrder).padStart(4, "0")}`,
        chapterId,
        order: globalOrder,
        originalText: rawText,
        type: inferredType,
        confidence: labelByLocalIdx.has(i + 1) ? 0.85 : 0.65,
      });
    });
  }

  return {
    success: true,
    ...(fallbackBatches > 0
      ? {
          degraded: "l0_narrative",
          fallbackReason: `local-sft narrative adapter fallback on ${fallbackBatches} batch(es)`,
        }
      : {}),
    data: {
      chapterId,
      units: allUnits,
      overallConfidence:
        allUnits.reduce((s, u) => s + (u.confidence ?? 0.7), 0) / Math.max(1, allUnits.length),
    },
  };
}

/** Local SFT attribution adapter (`model="attribution"`). */
export async function runLocalSftAttribution(
  input: AttributionInput,
  provider: LLMProvider,
  model = "attribution",
): Promise<AgentResult<AttributionResult>> {
  const { chapterId, units, knownCharacters } = input;
  if (!units || units.length === 0) {
    return { success: false, failureLevel: "hard", errorMessage: "No units to attribute" };
  }

  const candidateChars: CharacterRef[] = [...(knownCharacters ?? [])];
  const candidateNames = Array.from(new Set(candidateChars.map((c) => c.canonicalName).filter(Boolean)));
  const nameToChar = new Map<string, CharacterRef>();
  for (const c of candidateChars) {
    nameToChar.set(c.canonicalName, c);
    for (const alias of c.aliases ?? []) {
      if (alias) nameToChar.set(alias, c);
    }
  }

  const attributedUnits: AttributedNarrativeUnit[] = [];
  const uncertainUnitIds: string[] = [];
  const speakerIdToCharId: Record<string, string> = {};
  const aliasMap: Record<string, string> = {};

  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    const existingSpeaker = unit.attribution?.speakerId;

    // Non-dialogue units or pre-attributed units skip LoRA call
    if (unit.type !== "dialogue" || (existingSpeaker && existingSpeaker !== "unknown")) {
      const matchedChar = candidateChars.find(
        (c) =>
          (unit.originalText ?? "").includes(c.canonicalName) ||
          (c.aliases ?? []).some((a) => a && (unit.originalText ?? "").includes(a)),
      );
      const actorId = unit.type === "action" ? (unit.attribution?.actorId ?? matchedChar?.characterId) : undefined;
      const thinkerId = unit.type === "thought" ? (unit.attribution?.thinkerId ?? matchedChar?.characterId) : undefined;
      const participantIds = Array.from(
        new Set([
          ...(unit.attribution?.participantIds ?? []),
          ...(existingSpeaker ? [existingSpeaker] : []),
          ...(actorId ? [actorId] : []),
          ...(thinkerId ? [thinkerId] : []),
          ...(matchedChar ? [matchedChar.characterId] : []),
        ]),
      );
      attributedUnits.push({
        ...unit,
        chapterId,
        attribution: {
          ...(unit.attribution ?? {}),
          ...(actorId ? { actorId } : {}),
          ...(thinkerId ? { thinkerId } : {}),
          participantIds,
          uncertain: unit.attribution?.uncertain ?? false,
          evidence: unit.attribution?.evidence ?? [],
        },
      });
      continue;
    }

    // Build candidate list + +/-3 unit context with 【目标对话】 marker
    const ctxStart = Math.max(0, i - 3);
    const ctxEnd = Math.min(units.length, i + 4);
    const contextLines: string[] = [];
    const localNames = [...candidateNames];
    for (let j = ctxStart; j < ctxEnd; j++) {
      const ctxU = units[j]!;
      const lineText = ctxU.originalText ?? "";
      contextLines.push(j === i ? `${lineText}【目标对话】` : lineText);
    }

    if (localNames.length === 0) {
      attributedUnits.push({
        ...unit,
        chapterId,
        attribution: {
          speakerId: "unknown",
          participantIds: [],
          uncertain: true,
          evidence: ["local-sft: no candidate characters"],
        },
      });
      uncertainUnitIds.push(unit.unitId);
      continue;
    }

    const userPrompt = `候选:\n${localNames.map((n) => `- ${n}`).join("\n")}\n上下文:\n${contextLines.join("\n")}`;
    let speakerId = "unknown";
    let uncertain = true;
    const evidence: string[] = [];

    try {
      const targetModel = model === "qwen3-8b-sft" ? "attribution" : model;
      const res = await provider.chatJson<{ best_candidate?: string; uncertain?: boolean }>({
        model: targetModel,
        messages: [
          { role: "system", content: LOCAL_SFT_SYSTEM_PROMPTS.attribution },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.1,
        maxTokens: 256,
        jsonMode: true,
      });

      const bestName = String(res?.best_candidate ?? "").trim();
      const matched = nameToChar.get(bestName) ?? candidateChars.find((c) => bestName.includes(c.canonicalName));
      if (matched) {
        speakerId = matched.characterId;
        speakerIdToCharId[speakerId] = matched.canonicalName;
        uncertain = Boolean(res?.uncertain);
        evidence.push(`local-sft: ${bestName}`);
      } else {
        evidence.push(`local-sft unmatched candidate: ${bestName}`);
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
      evidence.push("local-sft error fallback");
    }

    if (uncertain) uncertainUnitIds.push(unit.unitId);
    attributedUnits.push({
      ...unit,
      chapterId,
      attribution: {
        speakerId,
        participantIds: speakerId !== "unknown" ? [speakerId] : [],
        uncertain,
        evidence,
      },
    });
  }

  for (const c of candidateChars) {
    if (!normalizeGender(c.gender)) {
      const inferred = countPronounGender(
        attributedUnits.filter((u) => (u.originalText ?? "").includes(c.canonicalName)).map((u) => u.originalText),
      );
      c.gender = inferred ?? "unknown";
    }
  }

  return {
    success: true,
    data: {
      chapterId,
      units: attributedUnits,
      characters: candidateChars,
      aliasMap,
      uncertainUnitIds,
      speakerIdToCharId,
    },
  };
}

/** Local SFT segmentation adapter (`model="scene"`) with min-6-unit merge guard. */
export async function runLocalSftSegmentation(
  input: SegmentationInput,
  provider: LLMProvider,
  model = "scene",
): Promise<AgentResult<SegmentationResult>> {
  const { chapterId, units } = input;
  if (!units || units.length === 0) {
    return { success: false, failureLevel: "hard", errorMessage: "No units to segment" };
  }

  const MIN_SCENE_UNITS = 6;
  const BATCH_PARAS = 25;
  const splitAfterIndices = new Set<number>();
  let fallbackChunks = 0;

  for (let start = 0; start < units.length; start += BATCH_PARAS) {
    const slice = units.slice(start, start + BATCH_PARAS);
    const userPrompt = slice
      .map((u, idx) => `[P${idx + 1}] ${u.originalText ?? ""}`)
      .join("\n");

    try {
      const targetModel = model === "qwen3-8b-sft" ? "scene" : model;
      const res = await provider.chatJson<{ boundaries?: number[] }>({
        model: targetModel,
        messages: [
          { role: "system", content: LOCAL_SFT_SYSTEM_PROMPTS.scene },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.1,
        maxTokens: 256,
        jsonMode: true,
      });

      const boundaries = Array.isArray(res?.boundaries) ? res.boundaries : [];
      for (const b of boundaries) {
        const idx1Based = Number(b);
        if (Number.isInteger(idx1Based) && idx1Based >= 1 && idx1Based < slice.length) {
          splitAfterIndices.add(start + idx1Based - 1);
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
      fallbackChunks++;
    }
  }

  // Build initial slices from splitAfterIndices
  const groups: AttributedNarrativeUnit[][] = [];
  let current: AttributedNarrativeUnit[] = [];
  for (let i = 0; i < units.length; i++) {
    current.push(units[i]!);
    if (splitAfterIndices.has(i) && current.length > 0) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length > 0) groups.push(current);

  // Merge guard: any scene with fewer than MIN_SCENE_UNITS units merges into adjacent scene
  const mergedGroups: AttributedNarrativeUnit[][] = [];
  for (const g of groups) {
    if (mergedGroups.length > 0 && g.length < MIN_SCENE_UNITS) {
      mergedGroups[mergedGroups.length - 1]!.push(...g);
    } else if (mergedGroups.length > 0 && mergedGroups[mergedGroups.length - 1]!.length < MIN_SCENE_UNITS) {
      mergedGroups[mergedGroups.length - 1]!.push(...g);
    } else {
      mergedGroups.push([...g]);
    }
  }

  const scenes: Scene[] = mergedGroups.map((g, idx) => {
    const sceneId = `scene_${String(idx + 1).padStart(4, "0")}`;
    const unitIds = g.map((u) => u.unitId);
    return {
      sceneId,
      chapterId,
      indexInChapter: idx,
      unitIds,
      startUnitId: unitIds[0] ?? "",
      endUnitId: unitIds[unitIds.length - 1] ?? "",
      boundaryReason: "event_shift",
      summary: {
        shortSummary: g[0]?.originalText?.slice(0, 30) || `场景 ${idx + 1}`,
        locationHint: "待定场景",
        moodHint: "常规",
      },
      confidence: 0.78,
    };
  });

  return {
    success: true,
    ...(fallbackChunks > 0
      ? {
          degraded: "l0_segmentation",
          fallbackReason: `local-sft scene adapter fallback on ${fallbackChunks} batch(es)`,
        }
      : {}),
    data: {
      chapterId,
      scenes,
      sceneUnitMap: Object.fromEntries(scenes.map((s) => [s.sceneId, s.unitIds])),
    },
  };
}
