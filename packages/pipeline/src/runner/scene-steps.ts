import path from "node:path";
import { FILE_NAMES } from "@novel2gal/core";
import {
  readCharacterProfiles,
  readChapterJson,
  writeCharacterProfiles,
} from "@novel2gal/storage";
import {
  runFidelityStage,
  runVisualPromptStage,
  runVNMappingStage,
} from "../stages/chapter-stages.js";
import { buildSubHashes, promptHashFor, withStageCache } from "../stages/stage-cache.js";
import {
  fidelityOutputSchema,
  visualPromptOutputSchema,
  vnMappingOutputSchema,
} from "../stages/schemas.js";
import { STAGE_VERSIONS } from "../stages/types.js";
import { compileStageScript } from "../compiler/stage-compiler.js";
import {
  agent,
  isGroupCharacterName,
  loadWorldBible,
  sceneArtifactPath,
  sceneInputHash,
  stageCtx,
  type BibleProposalEntry,
  type ChapterRunnerDeps,
  type ChapterRunnerState,
  type SceneRunnerInput,
  type SceneStepOutput,
} from "./runner-context.js";

export async function buildCharacterKnowledge(
  deps: ChapterRunnerDeps,
  projectId: string,
  attrCharacters: any[],
): Promise<string | undefined> {
  const parts: string[] = [];
  const worldBible = loadWorldBible(deps, projectId);
  const seenCharIds = new Set<string>();

  try {
    const profiles = readCharacterProfiles(deps.dataDir, projectId) || {};
    for (const [cid, prof] of Object.entries<any>(profiles)) {
      const basePrompt = prof.baseline?.basePrompt || prof.basePrompt;
      if (basePrompt) {
        const g = prof.gender;
        const genderTag = g === "female" ? " [性别: 女]" : g === "male" ? " [性别: 男]" : "";
        parts.push(`角色"${prof.canonicalName ?? cid}"${genderTag}: [全局母版] ${basePrompt}`);
        seenCharIds.add(cid);
      }
    }
  } catch { /* optional */ }

  if (worldBible) {
    for (const entry of Object.values(worldBible.characters)) {
      if (seenCharIds.has(entry.characterId) || entry.roleTier === "cameo" || !entry.visualSpec) continue;
      const genderTag = entry.gender === "female" ? " [性别: 女]" : entry.gender === "male" ? " [性别: 男]" : "";
      const spec = `${entry.visualSpec.hair}, ${entry.visualSpec.eyes}, ${entry.visualSpec.faceAndBuild}, ${entry.visualSpec.defaultOutfit}`;
      parts.push(`角色"${entry.canonicalName}"${genderTag}: [WorldBible设定] ${spec}`);
    }
  } else if (deps.rag) {
    try {
      for (const c of attrCharacters) {
        if (!c.canonicalName) continue;
        const results = await deps.rag.knowledgeStore?.searchCharacters?.(c.canonicalName, 3);
        const appearances = new Set<string>();
        let hitGender: string | undefined;
        for (const r of results ?? []) {
          if (Array.isArray(r.appearance)) r.appearance.forEach((a: string) => appearances.add(a));
          else if (typeof r.appearance === "string") appearances.add(r.appearance);
          if (r.embedText) appearances.add(r.embedText);
          if (!hitGender && (r.gender === "female" || r.gender === "male")) hitGender = r.gender;
          else if (!hitGender && typeof r.metadata?.gender === "string") hitGender = r.metadata.gender;
        }
        if (appearances.size > 0) {
          const g = hitGender ?? (c.gender === "female" || c.gender === "male" ? c.gender : undefined);
          const genderTag = g === "female" ? " [性别: 女]" : g === "male" ? " [性别: 男]" : "";
          parts.push(`角色"${c.canonicalName}"${genderTag}: ${Array.from(appearances).join("; ")}`);
        }
      }
    } catch { /* optional */ }
  }

  return parts.length > 0 ? parts.join("\n") : undefined;
}

export async function runSceneStep(
  input: SceneRunnerInput,
  deps: ChapterRunnerDeps,
): Promise<SceneStepOutput> {
  const state: ChapterRunnerState = {
    projectId: input.projectId,
    chapterId: input.chapterId,
    runId: "",
    chapterIndex: input.chapterIndex,
    chapterTitle: input.chapterTitle,
    chapterTextPath: "",
    narrativePath: null,
    attributionPath: null,
    segmentationPath: null,
    sceneIds: [],
    sceneResults: {},
    bibleProposals: [],
    bibleCommitted: false,
    pendingProposals: [],
    styleTemplate: input.styleTemplate,
    projectTitle: "",
    projectGenreHint: null,
    detectedGenreHint: null,
    currentStage: "vn_mapping",
    consistencySkipped: false,
    degradedStages: [],
    reviewMode: false,
    fallbackPolicy: input.fallbackPolicy,
    error: null,
    cancelled: false,
    waitingReview: false,
    nodeExecutions: {},
  };

  const signal = deps.signal;
  const worldBible = loadWorldBible(deps, state.projectId);
  const sceneExtra = { sceneId: input.sceneId, sceneIndex: input.sceneIndex, sceneCount: input.sceneCount };
  const workerCtx = stageCtx(state, deps, {
    worldBible,
    onProgress: (stage, message, extra) => deps.onProgress?.(stage, message, { ...sceneExtra, ...extra }),
  });

  const seg = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "segmentation.json");
  const attr = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "attributed_units.json");
  const scene = seg?.scenes?.find((s: any) => s.sceneId === input.sceneId);
  if (!scene) {
    throw new Error(`scene ${input.sceneId} not found in segmentation.json`);
  }

  const sceneUnits = (attr?.units ?? []).filter((u: any) => scene.unitIds.includes(u.unitId));
  const vnAgent = agent(deps, "vnMapping");
  const fidelityAgent = agent(deps, "fidelityReview");
  const vnArtifactPath = sceneArtifactPath(deps, state, input.sceneId, FILE_NAMES.vnScript);

  const runMapping = (repairContext?: string) => {
    const stageInput = {
      sceneId: input.sceneId,
      chapterId: state.chapterId,
      scene,
      units: sceneUnits,
      characters: attr?.characters ?? [],
      mappingMode: "standard",
      repairContext,
    };
    return withStageCache(
      {
        stage: "vn_mapping",
        stageVersion: STAGE_VERSIONS.vn_mapping,
        artifactPath: vnArtifactPath,
        outputSchema: vnMappingOutputSchema,
        inputHash: sceneInputHash(input.sceneId, scene, sceneUnits, {
          mappingMode: "standard",
          repairContext,
          previousBgmTrack: input.previousBgmTrack ?? null,
        }),
        inputSubHashes: buildSubHashes([
          ["sceneContent", { scene, units: sceneUnits }],
          ["mappingMode", "standard"],
          ["repairContext", repairContext],
          ["previousBgmTrack", input.previousBgmTrack ?? null],
        ]),
        sceneId: input.sceneId,
        promptHash: promptHashFor("vn-mapping"),
        model: vnAgent.model,
        ctx: workerCtx,
      },
      async () => {
        const mapped = await runVNMappingStage(stageInput as any, vnAgent, workerCtx);
        const compiled = compileStageScript(mapped as any, {
          worldBible,
          sceneMood: scene.summary?.mood ?? scene.summary?.moodHint,
          defaultTimeOfDay: scene.summary?.timeOfDay,
          previousBgmTrack: (input.previousBgmTrack as any) ?? undefined,
          sceneTextHint: sceneUnits.map((u: any) => u.originalText ?? u.text ?? "").join(" ").slice(0, 600),
        });
        return compiled.script as any;
      },
    );
  };

  let vnData: any;
  const hit0 = await runMapping();
  if (hit0.cached) {
    vnData = hit0.data;
    if (vnData.degraded) delete vnData.degraded;
    try { deps.sceneRepo?.updateStatus?.(input.sceneId, { mappingStatus: "done" }); } catch {}
  } else {
    vnData = hit0.data;
    if (!vnData.degraded) {
      try { deps.sceneRepo?.updateStatus?.(input.sceneId, { mappingStatus: "done" }); } catch {}
    }
  }

  // Fidelity review + max 2 critical repairs
  let fidelity: any = null;
  let fidelityPassed = true;
  let repairCount = 0;
  const fidelityArtifactPath = sceneArtifactPath(deps, state, input.sceneId, FILE_NAMES.fidelityReport);
  for (let round = 0; round < 3; round++) {
    const stageInput = { sceneId: input.sceneId, chapterId: state.chapterId, vnScript: vnData, originalUnits: sceneUnits };
    try {
      const hit = await withStageCache(
        {
          stage: "fidelity_review",
          stageVersion: STAGE_VERSIONS.fidelity_review,
          artifactPath: fidelityArtifactPath,
          outputSchema: fidelityOutputSchema,
          inputHash: sceneInputHash(input.sceneId, scene, sceneUnits, { vnScript: vnData }),
          inputSubHashes: buildSubHashes([
            ["sceneContent", { scene, units: sceneUnits }],
            ["vnScript", vnData],
          ]),
          sceneId: input.sceneId,
          promptHash: promptHashFor("fidelity-review"),
          model: fidelityAgent.model,
          ctx: workerCtx,
        },
        () => runFidelityStage(stageInput as any, fidelityAgent, workerCtx),
      );
      fidelity = hit.data;
    } catch (err) {
      if (signal?.aborted) throw err;
      deps.onProgress?.("fidelity_review", `Fidelity errored for ${input.sceneId} (continuing): ${err instanceof Error ? err.message : err}`, sceneExtra);
      fidelityPassed = false;
      break;
    }
    fidelityPassed = fidelity.passed;
    try { deps.sceneRepo?.updateStatus?.(input.sceneId, { reviewStatus: fidelityPassed ? "passed" : "failed" }); } catch {}

    if (fidelityPassed || fidelity.severity !== "critical" || repairCount >= 2) break;

    repairCount++;
    const repairContext = (fidelity.issues ?? [])
      .map((iss: any) => `[${iss.severity}] ${iss.message}${iss.suggestion ? ` (建议: ${iss.suggestion})` : ""}`)
      .join("\n")
      .slice(0, 2000);
    deps.onProgress?.("vn_mapping", `Repairing ${input.sceneId} (attempt ${repairCount}/2)`, sceneExtra);
    const repaired = await runMapping(repairContext);
    vnData = repaired.data;
  }

  // Visual prompt generation + bible baseline proposals
  const bibleProposals: BibleProposalEntry[] = [];
  let visualPromptPath: string | undefined;
  try {
    const characterKnowledge = await buildCharacterKnowledge(deps, state.projectId, attr?.characters ?? []);
    const vpAgent = agent(deps, "visualPrompt");
    const vpInput = {
      sceneId: input.sceneId,
      chapterId: state.chapterId,
      scene,
      units: sceneUnits,
      characters: attr?.characters ?? [],
      styleTemplate: state.styleTemplate,
      characterKnowledge,
    };
    const vpHit = await withStageCache(
      {
        stage: "visual_prompt",
        stageVersion: STAGE_VERSIONS.visual_prompt,
        artifactPath: sceneArtifactPath(deps, state, input.sceneId, FILE_NAMES.visualPrompt),
        outputSchema: visualPromptOutputSchema,
        inputHash: sceneInputHash(input.sceneId, scene, sceneUnits, {
          characters: attr?.characters ?? [],
          styleTemplate: state.styleTemplate,
          characterKnowledge,
        }),
        inputSubHashes: buildSubHashes([
          ["sceneContent", { scene, units: sceneUnits }],
          ["characters", attr?.characters ?? []],
          ["styleTemplate", state.styleTemplate],
          ["characterKnowledge", characterKnowledge],
        ]),
        sceneId: input.sceneId,
        promptHash: promptHashFor("visual-prompt"),
        model: vpAgent.model,
        ctx: workerCtx,
      },
      () => runVisualPromptStage(vpInput as any, vpAgent, workerCtx),
    );
    const vp = vpHit.data;
    visualPromptPath = path.join("scenes", input.sceneId, "visual_prompt.json");

    const profiles = readCharacterProfiles(deps.dataDir, state.projectId) || {};
    for (const cp of (vp.characterPrompts ?? []) as any[]) {
      const cid = cp.characterId;
      const prompt =
        cp.promptPack?.appearancePrompt ||
        cp.promptPack?.basePrompt ||
        (typeof cp.finalPrompt === "string"
          ? cp.finalPrompt.replace(/\s*They have a [^.]*expression\.?/gi, "").trim()
          : "");
      if (!cid || !prompt) continue;
      const existing = profiles[cid];
      const newlyLocked = !(existing?.baseline?.basePrompt || existing?.basePrompt);
      if (!newlyLocked) continue;

      const attrChar = (attr?.characters ?? []).find((c: any) => c.characterId === cid);
      const incomingGender =
        cp.gender === "female" || cp.gender === "male"
          ? cp.gender
          : attrChar?.gender === "female" || attrChar?.gender === "male"
            ? attrChar.gender
            : "unknown";
      const cpIsGroup = attrChar?.isGroup === true || isGroupCharacterName(cp.canonicalName || "", incomingGender);
      bibleProposals.push({
        characterId: cid,
        profile: {
          characterId: cid,
          canonicalName: cp.canonicalName || cid,
          aliasSet: existing?.aliasSet ?? [],
          gender: incomingGender,
          baseline: {
            version: 1,
            basePrompt: prompt,
            firstSeenChapter: state.chapterId,
            lockedAt: new Date().toISOString(),
          },
          basePrompt: prompt,
          history: existing?.history ?? [],
          evidence: cp.evidence || [],
          updatedAt: new Date().toISOString(),
          ...(cpIsGroup ? { isGroup: true } : {}),
        },
        isGroup: cpIsGroup,
        newlyLocked: true,
        sceneId: input.sceneId,
      });
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    deps.onProgress?.("visual_prompt", `Visual prompt failed for ${input.sceneId} (skipping): ${err instanceof Error ? err.message : err}`, sceneExtra);
  }

  const degraded = vnData.degraded as string | undefined;
  const failedDetail =
    input.fallbackPolicy === "fail" && degraded
      ? `degraded: ${degraded} (fallbackPolicy=fail)`
      : undefined;

  return {
    sceneResult: {
      sceneId: input.sceneId,
      vnScriptPath: path.join("scenes", input.sceneId, "vn_script.json"),
      fidelityReportPath: fidelity ? path.join("scenes", input.sceneId, "fidelity_report.json") : undefined,
      visualPromptPath,
      fidelityPassed,
      severity: fidelity?.severity,
      repairCount,
      degraded,
      failed: failedDetail,
    },
    bibleProposals,
    degradedStages: degraded ? [degraded] : [],
  };
}

export async function commitBibleProposals(
  state: ChapterRunnerState,
  deps: ChapterRunnerDeps,
): Promise<Partial<ChapterRunnerState>> {
  const order = new Map(state.sceneIds.map((sid, i) => [sid, i]));
  const proposals = [...state.bibleProposals].sort(
    (a, b) => (order.get(a.sceneId) ?? 999) - (order.get(b.sceneId) ?? 999),
  );
  if (proposals.length === 0) {
    return { bibleCommitted: true, currentStage: "consistency_review" };
  }

  const profiles = readCharacterProfiles(deps.dataDir, state.projectId) || {};
  const newlyLockedIds: string[] = [];
  for (const p of proposals) {
    const existing = profiles[p.characterId];
    if (existing?.baseline?.basePrompt) continue;
    profiles[p.characterId] = p.profile;
    newlyLockedIds.push(p.characterId);
  }

  if (newlyLockedIds.length > 0) {
    writeCharacterProfiles(deps.dataDir, state.projectId, profiles);
    deps.onProgress?.("visual_prompt", `Bible committed ${newlyLockedIds.length} baseline(s): ${newlyLockedIds.join(", ")}`);
  }

  return {
    bibleCommitted: true,
    bibleProposals: [],
    currentStage: "consistency_review",
  };
}
