import type {
  Scene,
  SceneBoundaryReason,
  SegmentationResult,
  AttributedNarrativeUnit,
  WorldBible,
  TimeOfDay,
} from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import type { AgentResult } from "../shared/agent-types.js";
import { sanitizeForPrompt, sanitizeMultilineBlock } from "../shared/normalize.js";
import { loadPrompt } from "../prompt-loader.js";

export interface SegmentationInput {
  chapterId: string;
  units: AttributedNarrativeUnit[];
  sceneHints?: string;
  worldBible?: WorldBible | null;
}

export const SYSTEM_PROMPT = `你是一个中文小说场景分割专家。你的任务是将章节叙事单元索引划分为连续的场景 (Scene)。

【核心协议：仅输出连续下标区间 + 标准地点 ID，禁止回抄正文或编造 unitId】
1. 必须优先从给定的 WorldBible 标准地点表中选择 locationId；
2. 标注时段 timeOfDay ("day" | "sunset" | "night") 与情绪氛围 mood ("daily" | "warm" | "romantic" | "tense" | "sad" | "mysterious")；
3. boundaryReason 只能从以下 6 个枚举值中择一填写: "location_change" | "time_change" | "event_shift" | "focus_shift" | "flashback_shift" | "unknown"；
4. 除片尾/转折特写外，每个场景一般包含 6~35 个连续叙事单元，严禁把 1~2 个单元切成碎片；
5. 所有区间 [startIndex, endIndex] 必须连续且完整覆盖 0 .. (N-1)。

输出 JSON 格式:
{
  "scenes": [
    {
      "startIndex": 0,
      "endIndex": 14,
      "locationId": "cafe_interior",
      "timeOfDay": "sunset",
      "mood": "warm",
      "boundaryReason": "location_change",
      "shortSummary": "傍晚林晓走进咖啡馆点单"
    }
  ]
}`;

const VALID_TIMES = new Set<TimeOfDay>(["day", "sunset", "night"]);
const VALID_BOUNDARY_REASONS = new Set<SceneBoundaryReason>([
  "location_change",
  "time_change",
  "event_shift",
  "focus_shift",
  "flashback_shift",
  "unknown",
]);

export function normalizeBoundaryReason(raw: unknown): SceneBoundaryReason {
  if (typeof raw !== "string") return "event_shift";
  const trimmed = raw.trim();
  if (VALID_BOUNDARY_REASONS.has(trimmed as SceneBoundaryReason)) {
    return trimmed as SceneBoundaryReason;
  }
  const lower = trimmed.toLowerCase();
  if (/flashback|memory|recall|past|回忆|倒叙/.test(lower)) return "flashback_shift";
  if (/location|place|setting|room|area|move|地点|场景转换/.test(lower)) return "location_change";
  if (/time|day|night|morning|evening|later|hour|next|时段|时间/.test(lower)) return "time_change";
  if (/focus|pov|character|perspective|视角|焦点/.test(lower)) return "focus_shift";
  if (/event|plot|action|opening|conclusion|end|start|conflict|turn|事件|情节/.test(lower)) return "event_shift";
  return "unknown";
}
const WINDOW_CHARS_BUDGET = 2500;

export async function runSceneSegmentationAgent(
  input: SegmentationInput,
  provider: LLMProvider,
  model: string,
): Promise<AgentResult<SegmentationResult>> {
  const { chapterId, units, worldBible } = input;
  const systemPrompt = loadPrompt("scene-segmentation", SYSTEM_PROMPT);

  if (!units || units.length === 0) {
    return { success: false, failureLevel: "hard", errorMessage: "No units to segment" };
  }

  const validUnitIds = new Set(units.map((u) => u.unitId));
  const finalScenes: Scene[] = [];
  let fallbackChunks = 0;

  // Group into windows up to ~2500 chars / 120 units (normal 3k-char chapter fits in 1 call!)
  const windows: Array<{ offset: number; items: AttributedNarrativeUnit[] }> = [];
  let cur: AttributedNarrativeUnit[] = [];
  let curStart = 0;
  let chars = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    const len = Math.min(120, (u.originalText ?? "").length) + 8;
    if (cur.length > 0 && (chars + len > WINDOW_CHARS_BUDGET || cur.length >= 120)) {
      windows.push({ offset: curStart, items: cur });
      cur = [];
      curStart = i;
      chars = 0;
    }
    cur.push(u);
    chars += len;
  }
  if (cur.length > 0) windows.push({ offset: curStart, items: cur });

  const locationsSummary = worldBible?.locations
    ? Object.values(worldBible.locations)
        .map((l) => `- ${l.locationId}: ${l.canonicalName} [${l.supportedTimes.join("/")}]`)
        .join("\n")
    : input.sceneHints;

  for (let wIdx = 0; wIdx < windows.length; wIdx++) {
    const win = windows[wIdx]!;
    const chunkUnits = win.items;
    const unitsText = chunkUnits
      .map((u, localIdx) => {
        const attr = u.attribution?.speakerId ? ` [speaker=${u.attribution.speakerId}]` : "";
        return `[${localIdx}] (${u.type}${attr}) ${sanitizeForPrompt(u.originalText).slice(0, 120)}`;
      })
      .join("\n");

    const userPrompt = `请将以下叙事单元分割为场景。

章节ID: ${chapterId}
窗口进度: ${wIdx + 1} / ${windows.length} (单元总数=${chunkUnits.length}，索引范围 0..${chunkUnits.length - 1})
${locationsSummary ? `[WorldBible 标准地点母表]\n${sanitizeMultilineBlock(locationsSummary)}\n` : ""}
叙事单元序列:
${unitsText}

请输出场景边界索引 JSON。`;

    try {
      const result = await provider.chatJson<any>({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        maxTokens: 4096,
        jsonMode: true,
      });

      const rawScenes = Array.isArray(result)
        ? result
        : (result?.scenes ?? result?.scene_list ?? result?.data ?? []);

      if (Array.isArray(rawScenes) && rawScenes.length > 0) {
        const isIndexProtocol = rawScenes.some(
          (s: any) => typeof s?.startIndex === "number" && typeof s?.endIndex === "number",
        );

        if (isIndexProtocol) {
          for (const item of rawScenes) {
            const sIdx = Math.max(0, Math.min(chunkUnits.length - 1, Number(item.startIndex)));
            const eIdx = Math.max(sIdx, Math.min(chunkUnits.length - 1, Number(item.endIndex)));
            const slice = chunkUnits.slice(sIdx, eIdx + 1);
            if (slice.length === 0) continue;
            const unitIds = slice.map((u) => u.unitId);
            const locId = typeof item.locationId === "string" ? item.locationId.trim() : undefined;
            const matchedLoc = locId && worldBible?.locations?.[locId] ? worldBible.locations[locId] : undefined;
            const timeOfDay = VALID_TIMES.has(item.timeOfDay) ? (item.timeOfDay as TimeOfDay) : undefined;
            const mood = typeof item.mood === "string" ? item.mood.trim() : undefined;

            finalScenes.push({
              sceneId: `scene_${finalScenes.length + 1}`,
              chapterId,
              indexInChapter: finalScenes.length,
              unitIds,
              startUnitId: unitIds[0]!,
              endUnitId: unitIds[unitIds.length - 1]!,
              boundaryReason: normalizeBoundaryReason(item.boundaryReason),
              summary: {
                shortSummary: String(item.shortSummary ?? `场景 ${finalScenes.length + 1}`),
                locationHint: matchedLoc?.canonicalName ?? locId ?? item.locationHint,
                ...(locId ? { locationId: locId } : {}),
                ...(timeOfDay ? { timeOfDay, timeHint: timeOfDay } : {}),
                ...(mood ? { mood, moodHint: mood } : {}),
              },
              confidence: 0.88,
            });
          }
        } else {
          // Legacy unitIds protocol compatibility
          for (const scene of rawScenes as Scene[]) {
            scene.chapterId = chapterId;
            scene.boundaryReason = normalizeBoundaryReason((scene as any).boundaryReason);
            if (Array.isArray(scene.unitIds)) {
              scene.unitIds = scene.unitIds.filter((id) => validUnitIds.has(id));
              if (scene.unitIds.length > 0) {
                scene.startUnitId = scene.unitIds[0]!;
                scene.endUnitId = scene.unitIds[scene.unitIds.length - 1]!;
                finalScenes.push(scene);
              }
            }
          }
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
      console.warn(`[sceneSegmentationAgent] Window ${wIdx + 1} failed, fallback splitting:`, err);
      fallbackChunks++;
      const FALLBACK_SCENE_SIZE = 15;
      for (let j = 0; j < chunkUnits.length; j += FALLBACK_SCENE_SIZE) {
        const fbUnits = chunkUnits.slice(j, j + FALLBACK_SCENE_SIZE);
        const fbIds = fbUnits.map((u) => u.unitId);
        finalScenes.push({
          sceneId: `fallback_scene_${finalScenes.length + 1}`,
          chapterId,
          indexInChapter: finalScenes.length,
          unitIds: fbIds,
          startUnitId: fbIds[0] ?? "",
          endUnitId: fbIds[fbIds.length - 1] ?? "",
          boundaryReason: "location_change",
          summary: { shortSummary: "降级保底场景", locationHint: "未知", moodHint: "常规" },
          confidence: 0.5,
        });
      }
    }
  }

  for (let sIdx = 0; sIdx < finalScenes.length; sIdx++) {
    finalScenes[sIdx]!.sceneId = `scene_${String(sIdx + 1).padStart(4, "0")}`;
    finalScenes[sIdx]!.indexInChapter = sIdx;
  }

  const mappedUnitIds = new Set(finalScenes.flatMap((s) => s.unitIds));
  const missingUnits = units.filter((u) => !mappedUnitIds.has(u.unitId));
  if (missingUnits.length > 0) {
    if (finalScenes.length > 0) {
      finalScenes[finalScenes.length - 1]!.unitIds.push(...missingUnits.map((u) => u.unitId));
      finalScenes[finalScenes.length - 1]!.endUnitId = missingUnits[missingUnits.length - 1]!.unitId;
    } else {
      finalScenes.push({
        sceneId: "scene_0001",
        chapterId,
        indexInChapter: 0,
        unitIds: missingUnits.map((u) => u.unitId),
        startUnitId: missingUnits[0]!.unitId,
        endUnitId: missingUnits[missingUnits.length - 1]!.unitId,
        boundaryReason: "location_change",
        summary: { shortSummary: "本章核心情节场景", locationHint: "故事主场", moodHint: "常规" },
        confidence: 0.85,
      });
    }
  }

  return {
    success: true,
    ...(fallbackChunks > 0
      ? {
          degraded: "l0_segmentation",
          fallbackReason: `${fallbackChunks} chunk(s) LLM failed, heuristic split`,
        }
      : {}),
    data: {
      chapterId,
      scenes: finalScenes,
      sceneUnitMap: Object.fromEntries(finalScenes.map((s) => [s.sceneId, s.unitIds])),
    },
  };
}
