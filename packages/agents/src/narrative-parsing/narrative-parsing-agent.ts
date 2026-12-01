import type { NarrativeUnit, NarrativeParsingResult, NarrativeUnitType } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import type { AgentResult } from "../shared/agent-types.js";
import { sanitizeForPrompt } from "../shared/normalize.js";
import { splitChapterDeterministically } from "../shared/dialogue-splitter.js";
import { loadPrompt } from "../prompt-loader.js";

export interface NarrativeParsingInput {
  chapterId: string;
  chapterTitle: string;
  chapterText: string;
}

export const SYSTEM_PROMPT = `你是一个中文小说文本分析专家。系统已完成 0-token 预分句与引号剥离，你的任务仅是根据上下文为每个编号叙事单元标注准确类型。

每个叙事单元类型必须严格为以下 5 种之一:
- dialogue: 对话 (角色说出的话)
- narration: 叙述 (第三人称客观叙述与心理背景交代)
- thought: 心理活动/内心独白 (明确属于某角色的内心想法)
- action: 动作描写/说话伴随动作 (角色的具体动作、神态反应)
- scene_description: 场景/环境描写 (环境、天气、光线、室内陈设)

【核心协议：仅输出索引 JSON，禁止回抄原文】
只输出每个单元序号 i 对应的 type 和可选 confidence，绝对不要在 JSON 中重复 originalText！

输出 JSON 格式:
{
  "labels": [
    {"i": 0, "type": "scene_description", "confidence": 0.92},
    {"i": 1, "type": "action", "confidence": 0.90},
    {"i": 2, "type": "dialogue", "confidence": 0.96}
  ]
}`;

/**
 * Single source of truth for narrative sliding window chunking (v2.0 index-only protocol: 2500 chars).
 */
export const NARRATIVE_CHUNK_MAX_CHARS = 2500;

const VALID_TYPES = new Set<NarrativeUnitType>([
  "dialogue",
  "narration",
  "thought",
  "action",
  "scene_description",
]);

export async function runNarrativeParsingAgent(
  input: NarrativeParsingInput,
  provider: LLMProvider,
  model: string,
): Promise<AgentResult<NarrativeParsingResult>> {
  const { chapterId, chapterTitle, chapterText } = input;
  const systemPrompt = loadPrompt("narrative-parsing", SYSTEM_PROMPT);

  if (!chapterText || chapterText.trim().length === 0) {
    return { success: false, failureLevel: "hard", errorMessage: "Empty chapter text" };
  }

  const textChunks = splitText(chapterText, NARRATIVE_CHUNK_MAX_CHARS);
  const allUnits: NarrativeUnit[] = [];
  let fallbackChunks = 0;

  for (let chunkIdx = 0; chunkIdx < textChunks.length; chunkIdx++) {
    const chunk = textChunks[chunkIdx]!;
    const drafts = splitChapterDeterministically(chapterId, chunk);

    const indexedLines = drafts
      .map((d, i) => `[${i}] (${d.suggestedType}) ${sanitizeForPrompt(d.originalText)}`)
      .join("\n");

    const userPrompt = `请分析以下章节文本并标注每个单元的叙事类型。

章节ID: ${chapterId}
章节标题: ${chapterTitle}
${textChunks.length > 1 ? `分段: ${chunkIdx + 1}/${textChunks.length}` : ""}

已切分单元列表:
${indexedLines}

【最终警告】请仅输出 JSON {"labels":[{"i":0,"type":"..."}]}，禁止回抄原文、禁止思考过程！`;

    let chunkUnits: NarrativeUnit[] = [];
    try {
      const result = await provider.chatJson<any>({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        maxTokens: 8192,
        jsonMode: true,
      });

      // Primary path: v2.0 index-only { labels: [{ i, type, confidence }] }
      const rawLabels = Array.isArray(result?.labels) ? result.labels : null;
      if (rawLabels && rawLabels.length > 0) {
        const labelMap = new Map<number, { type: NarrativeUnitType; confidence?: number }>();
        for (const item of rawLabels) {
          const idx = Number(item?.i ?? item?.unit_id ?? item?.index);
          const rawType = String(item?.type ?? "").trim() as NarrativeUnitType;
          if (Number.isInteger(idx) && VALID_TYPES.has(rawType)) {
            labelMap.set(idx, {
              type: rawType,
              confidence: typeof item.confidence === "number" ? item.confidence : undefined,
            });
          }
        }
        chunkUnits = drafts.map((d, i) => {
          const hit = labelMap.get(i);
          return {
            unitId: d.unitId,
            chapterId,
            order: i,
            originalText: d.originalText,
            type: hit?.type ?? d.suggestedType,
            confidence: hit?.confidence ?? d.confidence,
            ...(d.preAttributedSpeakerId ? { preAttributedSpeakerId: d.preAttributedSpeakerId } : {}),
            ...(d.preAttributedActorId ? { preAttributedActorId: d.preAttributedActorId } : {}),
            ...(d.preAttributedName ? { preAttributedName: d.preAttributedName } : {}),
          } as NarrativeUnit;
        });
      } else {
        // Legacy fixture compat: { units: [...] }
        const rawUnits = Array.isArray(result)
          ? result
          : (result?.units ?? result?.narrative_units ?? result?.data ?? []);
        if (Array.isArray(rawUnits) && rawUnits.length > 0) {
          chunkUnits = rawUnits;
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
      console.warn(
        `[narrativeParsingAgent] Chunk ${chunkIdx + 1}/${textChunks.length} LLM failed, using deterministic fallback: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (chunkUnits.length === 0 && chunk.trim().length > 0) {
      fallbackChunks++;
      const lines = chunk.split(/\n+/).filter((l) => l.trim().length > 0);
      chunkUnits = lines.map((line, lIdx) => {
        const isDialogue = line.includes("“") || line.includes("”") || line.includes('"') || line.includes("「");
        return {
          unitId: `unit_${chapterId.replace("chapter_", "")}_${String(allUnits.length + lIdx).padStart(4, "0")}`,
          chapterId,
          order: allUnits.length + lIdx,
          type: isDialogue ? "dialogue" : "narration",
          originalText: line.trim(),
          confidence: 0.75,
        } as NarrativeUnit;
      });
    }

    for (const unit of chunkUnits) {
      unit.chapterId = chapterId;
      unit.order = allUnits.length;
      if (!unit.unitId) {
        unit.unitId = `unit_${chapterId.replace("chapter_", "")}_${String(allUnits.length).padStart(4, "0")}`;
      }
      allUnits.push(unit);
    }
  }

  const seenUnitIds = new Set<string>();
  for (let i = 0; i < allUnits.length; i++) {
    const unit = allUnits[i]!;
    unit.order = i;
    if (!unit.unitId || seenUnitIds.has(unit.unitId)) {
      unit.unitId = `unit_${chapterId.replace("chapter_", "")}_${String(i).padStart(4, "0")}`;
    }
    seenUnitIds.add(unit.unitId);
  }

  const overallConfidence =
    allUnits.reduce((sum, u) => sum + (u.confidence ?? 0.5), 0) / (allUnits.length || 1);

  return {
    success: true,
    ...(fallbackChunks > 0
      ? {
          degraded: "l0_narrative",
          fallbackReason: `${fallbackChunks}/${textChunks.length} chunks LLM failed, line-split`,
        }
      : {}),
    data: {
      chapterId,
      units: allUnits,
      overallConfidence,
    },
  };
}

export function splitText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  const paragraphs = text.split(/\n/);
  let current = "";
  for (const para of paragraphs) {
    if (current.length + para.length + 1 > maxChars && current.length > 0) {
      chunks.push(current.trim());
      current = "";
    }
    current += para + "\n";
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}
