import type { VNScript, VNStep, Scene, AttributedNarrativeUnit, CharacterRef, WorldBible, TimeOfDay } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import type { AgentResult } from "../shared/agent-types.js";
import { normalizeVNSteps, sanitizeForPrompt, sanitizeMultilineBlock } from "../shared/normalize.js";
import { loadPrompt } from "../prompt-loader.js";

export interface VNMappingInput {
  sceneId: string;
  chapterId: string;
  scene: Scene;
  units: AttributedNarrativeUnit[];
  characters?: CharacterRef[];
  worldBible?: WorldBible | null;
  mappingMode: "standard" | "conservative";
  repairContext?: string;
}

export const DEFAULT_SYSTEM_PROMPT = `你是一个中文小说转视觉小说脚本的【有状态场景导演】。你的任务是一次性将一个完整场景的叙事单元编排为电影感 Galgame 脚本。

【核心输出规则】
直接输出纯 JSON，不要任何分析文字或 markdown 包装。

可用步骤类型:
- bg: 场景背景 (backgroundId 必须优先取自 WorldBible 标准地点 ID，backgroundLabel, timeOfDay: "day"|"sunset"|"night", atmosphere?: "normal"|"flashback"|"rain"|"sunset_glow")
- show: 显示角色立绘 (characterId, expression, position, shotType, enterEffect)
- hide: 隐藏角色立绘 (characterId)
- say: 角色对话 (characterId, displayName, text — 严格保留纯净台词原文，绝不附加“她低声说”等引导后缀)
- thought: 角色内心独白 (characterId, displayName, text)
- action: 角色动作/神态/引导动作 (characterId, characterName, text)
- scene_description: 环境描写 (participantIds, text)
- narration: 旁白叙述 (text)
- pause: 微停顿演出 (durationMs，如情绪转折时 show 新表情 -> pause(700) -> say)
- transition: 转场与镜头动效 (name: "fade"|"cut"|"dissolve", cameraEffect: "none"|"shake_light"|"shake_heavy"|"zoom_in_slow"|"zoom_punch"|"flash_white"|"reset")

【强制闭集与职责分工（极其重要！）】
1. **expression 严格 8 选 1**：只能是 "neutral" | "happy" | "shy" | "angry" | "sad" | "surprised" | "serious" | "worried"。
2. **禁止输出 emphasis (focus/dim)**：说话人高亮高亮/淡化由后续确定性舞台编译器自动完成，你不要每句重复写 show focus/dim！只有表情/站位/景别真正变化时才发 show。
3. **龙套路人 cameo 禁止立绘**：如果角色在 WorldBible 中标注为 cameo，绝对不要为他输出 show 或 hide，直接发 say 并填 displayName。
4. **丸户流心理距离站位（position 仅限 left_far / left / center / right / right_far）**：
   - 单人独处: "center"
   - 亲密对话: "left" + "center" 或 "center" + "right"
   - 陌生/对峙疏离: "left_far" + "right_far"（关系缓和走近可重发 show 调整位置）
5. **节制景别与运镜**：日常对话保持 shotType="waist"；感情重场切 "bust"/"closeup"；每个场景 cameraEffect 至多 1~2 次，不要滥用。
6. **对话保留原文**：严禁改写角色说话内容，每个叙事单元都要在 sourceUnitIds 中有所体现。

输出 JSON 格式:
{
  "steps": [
    {"stepId": "s0", "type": "bg", "order": 0, "backgroundId": "cafe_interior", "backgroundLabel": "街角咖啡馆", "timeOfDay": "sunset", "sourceUnitIds": []},
    {"stepId": "s1", "type": "show", "order": 1, "characterId": "char_linxiao", "expression": "neutral", "position": "left", "shotType": "waist", "enterEffect": "fade_in", "sourceUnitIds": []},
    {"stepId": "s2", "type": "say", "order": 2, "characterId": "char_linxiao", "displayName": "林晓", "text": "一杯拿铁，谢谢。", "sourceUnitIds": ["u1"]}
  ]
}`;

/** Full scene per LLM call (30~40 units); removes old blind BATCH_SIZE=5 splitting. */
const SCENE_DIRECTOR_BATCH_SIZE = 40;

export async function runVNMappingAgent(
  input: VNMappingInput,
  provider: LLMProvider,
  model: string,
): Promise<AgentResult<VNScript>> {
  const { sceneId, chapterId, scene, units, mappingMode, worldBible } = input;

  if (!units || units.length === 0) {
    return { success: false, failureLevel: "recoverable", errorMessage: "No units in scene" };
  }

  const unitBatches: AttributedNarrativeUnit[][] = [];
  for (let i = 0; i < units.length; i += SCENE_DIRECTOR_BATCH_SIZE) {
    unitBatches.push(units.slice(i, i + SCENE_DIRECTOR_BATCH_SIZE));
  }

  const allSteps: VNStep[] = [];
  const systemPrompt = loadPrompt("vn-mapping", DEFAULT_SYSTEM_PROMPT);
  let fallbackBatches = 0;

  // Stateful tracking across continuation chunks (only relevant for >40 unit mega scenes)
  let currentBgLabel = scene.summary?.locationHint ?? "场景";
  const matchedWorldLocation =
    (scene.summary as any)?.locationId && worldBible?.locations?.[(scene.summary as any).locationId]
      ? worldBible.locations[(scene.summary as any).locationId]
      : worldBible?.locations
        ? Object.values(worldBible.locations).find(
            (l) => l.canonicalName === scene.summary?.locationHint || l.locationId === scene.summary?.locationHint,
          )
        : undefined;
  const resolvedLocationId = (scene.summary as any)?.locationId || matchedWorldLocation?.locationId;
  let currentBgId = resolvedLocationId || `bg_${sceneId}`;
  const onStageState = new Map<string, { position?: string; expression?: string }>();

  const cameoIds = new Set<string>();
  if (worldBible) {
    for (const c of Object.values(worldBible.characters)) {
      if (c.roleTier === "cameo") cameoIds.add(c.characterId);
    }
  }

  const locationsTable = worldBible?.locations
    ? Object.values(worldBible.locations)
        .map((l) => `- ${l.locationId} (${l.canonicalName}) [${l.supportedTimes.join("/")}]`)
        .join("\n")
    : "";

  const charRoster = worldBible?.characters
    ? Object.values(worldBible.characters)
        .map((c) => `- ${c.characterId} (${c.canonicalName}, roleTier=${c.roleTier})`)
        .join("\n")
    : "";

  const charMap: Record<string, string> = {};
  if (worldBible) {
    for (const c of Object.values(worldBible.characters)) {
      charMap[c.characterId] = c.canonicalName;
      charMap[c.canonicalName] = c.canonicalName;
    }
  }
  if (input.characters) {
    for (const c of input.characters) {
      charMap[c.characterId] = c.canonicalName;
      charMap[c.canonicalName] = c.canonicalName;
    }
  }
  for (const u of units) {
    const sid = u.attribution?.speakerId;
    if (sid && !sid.startsWith("char_") && !charMap[`char_${sid}`]) {
      charMap[`char_${sid}`] = sid;
    }
  }

  for (let bIdx = 0; bIdx < unitBatches.length; bIdx++) {
    const batchUnits = unitBatches[bIdx]!;
    const unitsText = batchUnits
      .map((u) => {
        const attr = u.attribution
          ? ` [speaker=${u.attribution.speakerId ?? u.attribution.actorId ?? u.attribution.thinkerId ?? "?"}]`
          : "";
        return `[${u.order}] (${u.type}${attr}) ${sanitizeForPrompt(u.originalText)}`;
      })
      .join("\n");

    const stageStateNote =
      bIdx > 0
        ? `\n[延续舞台状态] 当前背景=${currentBgId}(${currentBgLabel}); 在场角色=${JSON.stringify(Object.fromEntries(onStageState))}\n`
        : "";

    const userPrompt = `请将以下场景转换为 VN 脚本。

场景ID: ${sceneId}
章节ID: ${chapterId}
模式: ${mappingMode}
场景摘要: ${scene.summary?.shortSummary ?? "无"}
场景地点: ${scene.summary?.locationHint ?? "未知"}${(scene.summary as any)?.locationId ? ` (locationId=${(scene.summary as any).locationId}, timeOfDay=${(scene.summary as any).timeOfDay ?? "day"})` : ""}
${unitBatches.length > 1 ? `[长场次分段 ${bIdx + 1}/${unitBatches.length}]${stageStateNote}` : ""}
${charRoster ? `\n[角色与路人分级表 (cameo 禁止 show/hide)]\n${sanitizeMultilineBlock(charRoster)}` : ""}
${locationsTable ? `\n[标准地点 ID 表]\n${sanitizeMultilineBlock(locationsTable)}` : ""}
${input.repairContext ? `\n[REPAIR MODE] 上一次审核未通过，请修复以下问题:\n${input.repairContext}\n` : ""}
叙事单元:
${unitsText}

请输出完整 VN 脚本 steps JSON，确保对话原文与动作完整保留。`;

    let success = false;
    for (let emptyRetry = 0; emptyRetry < 3; emptyRetry++) {
      try {
        const result = await provider.chatJson<{ steps: VNStep[] }>({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.35,
          maxTokens: 16384,
          jsonMode: true,
        });

        const normalizedSteps = normalizeVNSteps(result.steps ?? [], charMap);
        if (normalizedSteps.length === 0) {
          console.warn(`[vn-mapping-agent] Scene batch ${bIdx + 1}/${unitBatches.length} returned empty steps`);
          if (emptyRetry < 2) {
            await new Promise((r) => setTimeout(r, 800 * (emptyRetry + 1)));
            continue;
          }
          break;
        }
        for (const st of normalizedSteps) {
          if (st.type === "bg") {
            currentBgId = (st as any).backgroundId || currentBgId;
            currentBgLabel = (st as any).backgroundLabel || currentBgLabel;
          } else if (st.type === "show" && (st as any).characterId) {
            onStageState.set((st as any).characterId, {
              position: (st as any).position,
              expression: (st as any).expression,
            });
          } else if (st.type === "hide" && (st as any).characterId) {
            onStageState.delete((st as any).characterId);
          }
        }
        allSteps.push(...normalizedSteps);
        success = true;
        break;
      } catch (err: any) {
        if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
        console.warn(
          `[vn-mapping-agent] Batch ${bIdx + 1}/${unitBatches.length} failed after provider retries: ${err instanceof Error ? err.message : String(err)}`,
        );
        break;
      }
    }

    if (!success) {
      fallbackBatches++;
      const fallbackIndex = allSteps.length;
      const fb = (idx: number) => `step_${sceneId}_${String(fallbackIndex + idx).padStart(4, "0")}`;
      for (const [uIdx, u] of batchUnits.entries()) {
        if (u.type === "dialogue") {
          allSteps.push({
            stepId: fb(uIdx),
            type: "say",
            order: allSteps.length,
            characterId: u.attribution?.speakerId ?? "unknown",
            displayName: charMap[u.attribution?.speakerId ?? ""] ?? u.attribution?.speakerId ?? "未知",
            text: u.originalText ?? "",
            sourceUnitIds: [u.unitId],
          });
        } else if (u.type === "thought") {
          allSteps.push({
            stepId: fb(uIdx),
            type: "thought",
            order: allSteps.length,
            characterId: u.attribution?.thinkerId ?? "unknown",
            displayName: charMap[u.attribution?.thinkerId ?? ""] ?? u.attribution?.thinkerId ?? "未知",
            text: u.originalText ?? "",
            sourceUnitIds: [u.unitId],
          });
        } else if (u.type === "action") {
          allSteps.push({
            stepId: fb(uIdx),
            type: "action",
            order: allSteps.length,
            characterId: u.attribution?.actorId ?? "unknown",
            characterName: charMap[u.attribution?.actorId ?? ""] ?? u.attribution?.actorId ?? "未知",
            text: u.originalText ?? "",
            sourceUnitIds: [u.unitId],
          });
        } else if (u.type === "scene_description") {
          allSteps.push({
            stepId: fb(uIdx),
            type: "scene_description",
            order: allSteps.length,
            participantIds: u.attribution?.participantIds ?? [],
            text: u.originalText ?? "",
            sourceUnitIds: [u.unitId],
          });
        } else {
          allSteps.push({
            stepId: fb(uIdx),
            type: "narration",
            order: allSteps.length,
            text: u.originalText ?? "",
            sourceUnitIds: [u.unitId],
          });
        }
      }
    }
  }

  // Ensure initial bg
  const sceneTimeOfDay = (scene.summary as any)?.timeOfDay as TimeOfDay | undefined;
  if (allSteps.length > 0 && allSteps[0]!.type !== "bg") {
    allSteps.unshift({
      stepId: `step_${sceneId}_auto_bg`,
      type: "bg",
      order: -1,
      backgroundId: resolvedLocationId || `bg_${sceneId}`,
      backgroundLabel: matchedWorldLocation?.canonicalName ?? scene.summary?.locationHint ?? "场景",
      ...(sceneTimeOfDay ? { timeOfDay: sceneTimeOfDay } : {}),
      sourceUnitIds: [],
    } as VNStep);
  }

  // Filter cameos + auto-show non-cameo speakers
  const shownCharacters = new Set<string>();
  const finalizedSteps: VNStep[] = [];

  for (const step of allSteps) {
    if (step.type === "hide") {
      if (cameoIds.has(step.characterId)) continue;
      if (step.characterId) shownCharacters.delete(step.characterId);
      finalizedSteps.push(step);
    } else if (step.type === "show") {
      if (cameoIds.has(step.characterId)) continue;
      if (step.characterId) shownCharacters.add(step.characterId);
      finalizedSteps.push(step);
    } else if (step.type === "say") {
      const cid = step.characterId;
      if (cid && cid !== "unknown" && cid !== "旁白" && !cameoIds.has(cid) && !shownCharacters.has(cid)) {
        finalizedSteps.push({
          stepId: `step_${sceneId}_auto_show_${cid}`,
          type: "show",
          order: 0,
          characterId: cid,
          expression: "neutral",
          position: "center",
          sourceUnitIds: [],
        });
        shownCharacters.add(cid);
      }
      finalizedSteps.push(step);
    } else {
      finalizedSteps.push(step);
    }
  }

  finalizedSteps.forEach((st, idx) => {
    st.order = idx;
    if (!st.stepId || st.stepId.startsWith("step_unknown_")) {
      st.stepId = `step_${sceneId}_${String(idx).padStart(4, "0")}`;
    }
  });

  return {
    success: true,
    ...(fallbackBatches > 0
      ? {
          degraded: "l0_vn_mapping",
          fallbackReason: `${fallbackBatches}/${unitBatches.length} batches LLM failed, unit-passthrough`,
        }
      : {}),
    data: {
      sceneId,
      chapterId,
      steps: finalizedSteps,
      mappingMode,
    },
  };
}
