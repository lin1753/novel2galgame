import fs from "node:fs";
import { readChapterJson } from "@novel2gal/storage";
import { resolveProjectStyle } from "@novel2gal/agents";
import { inferBgmTrack } from "../compiler/stage-compiler.js";
import { Semaphore } from "./semaphore.js";
import {
  extractPlaceholderAssets,
  loadWorldBible,
  resolveProjectPath,
  type ChapterRunnerDeps,
  type ChapterRunnerInput,
  type ChapterRunnerState,
} from "./runner-context.js";
import {
  runAttributionStep,
  runNarrativeStep,
  runSegmentationStep,
} from "./chapter-steps.js";
import { commitBibleProposals, runSceneStep } from "./scene-steps.js";

export * from "./runner-context.js";
export * from "./chapter-steps.js";
export * from "./scene-steps.js";

/**
 * Pure TypeScript chapter pipeline runner (replaces LangGraph StateGraph & CheckpointManager).
 * Preserves stage-cache hits, Semaphore scene fan-out, AbortSignal cancellation, and write-once Bible locking.
 */
export async function runChapterPipeline(
  input: ChapterRunnerInput,
  deps: ChapterRunnerDeps,
): Promise<ChapterRunnerState> {
  const state: ChapterRunnerState = {
    projectId: input.projectId,
    chapterId: input.chapterId,
    runId: input.runId,
    chapterIndex: input.chapterIndex,
    chapterTitle: input.chapterTitle,
    chapterTextPath: input.chapterTextPath,
    narrativePath: null,
    attributionPath: null,
    segmentationPath: null,
    sceneIds: [],
    sceneResults: {},
    bibleProposals: [],
    bibleCommitted: false,
    pendingProposals: [],
    styleTemplate: input.styleTemplate ?? "",
    projectTitle: input.projectTitle ?? "",
    projectGenreHint: input.projectGenreHint ?? null,
    detectedGenreHint: null,
    currentStage: "narrative_parsing",
    consistencySkipped: false,
    degradedStages: [],
    reviewMode: input.reviewMode ?? false,
    fallbackPolicy: input.fallbackPolicy ?? "allow",
    error: null,
    cancelled: false,
    waitingReview: false,
    nodeExecutions: {},
  };

  const bump = (name: string) => {
    state.nodeExecutions[name] = (state.nodeExecutions[name] ?? 0) + 1;
  };
  const checkAbort = () => {
    if (deps.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  };

  checkAbort();
  if (!state.chapterTextPath) {
    state.error = "chapterTextPath missing — caller must write source.txt and pass its path";
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }
  bump("seed");

  // Stage 1: Narrative parsing
  checkAbort();
  Object.assign(state, await runNarrativeStep(state, deps));
  bump("narrative");
  if (state.error) {
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }

  // Stage 2: Attribution
  checkAbort();
  Object.assign(state, await runAttributionStep(state, deps));
  bump("attribution");
  if (state.error) {
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }

  // Review pause when entity ambiguity needs confirmation in reviewMode
  bump("review_gate");
  if (state.reviewMode && state.pendingProposals.length > 0) {
    state.waitingReview = true;
    state.currentStage = "waiting_review";
    deps.onProgress?.("waiting_review", `${state.pendingProposals.length} character merge proposal(s) awaiting review`);
    return state;
  }

  // Stage 3: Segmentation
  checkAbort();
  Object.assign(state, await runSegmentationStep(state, deps));
  bump("segmentation");
  if (state.error) {
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }

  // Stage 3b: Style resolution (WorldBible > explicit template > genreHint > text detection)
  const worldBible = loadWorldBible(deps, state.projectId);
  if (!state.styleTemplate || state.styleTemplate === "default") {
    if (worldBible?.artStyleKey) {
      state.styleTemplate = worldBible.artStyleKey;
    } else {
      const text = fs.readFileSync(resolveProjectPath(deps, state, state.chapterTextPath), "utf-8");
      const resolved = resolveProjectStyle(
        {
          title: state.projectTitle,
          config: {
            genreHint: state.projectGenreHint,
            visualStyleTemplate: state.styleTemplate,
          },
        },
        text.slice(0, 2000),
      );
      state.styleTemplate = resolved.styleTemplate;
      state.detectedGenreHint = resolved.genreHint ?? null;
    }
  }

  // Pre-compute deterministic previousBgmTrack per scene index so parallel scene compilation avoids duplicate BGM across consecutive scenes
  const segForBgm = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "segmentation.json");
  const attrForBgm = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "attributed_units.json");
  const unitsByIdForBgm = new Map<string, any>((attrForBgm?.units ?? []).map((u: any) => [u.unitId, u]));
  const expectedPrevBgmByIndex: Array<string | null> = [];
  let runningBgmTrack: string | null = null;
  for (const sceneId of state.sceneIds) {
    expectedPrevBgmByIndex.push(runningBgmTrack);
    const sc = segForBgm?.scenes?.find((s: any) => s.sceneId === sceneId);
    const scText = (sc?.unitIds ?? [])
      .slice(0, 8)
      .map((uid: string) => unitsByIdForBgm.get(uid)?.originalText ?? "")
      .join(" ");
    runningBgmTrack = inferBgmTrack(sc?.summary?.mood ?? sc?.summary?.moodHint, scText);
  }

  // Stage 4: Parallel scene fan-out (vn_mapping -> fidelity -> visual_prompt)
  checkAbort();
  const sem = new Semaphore(deps.sceneConcurrency ?? 3);
  const sceneWorkers = state.sceneIds.map(async (sceneId, idx) => {
    await sem.acquireWithSignal(deps.signal);
    try {
      checkAbort();
      const out = await runSceneStep(
        {
          sceneId,
          sceneIndex: idx,
          sceneCount: state.sceneIds.length,
          projectId: state.projectId,
          chapterId: state.chapterId,
          chapterIndex: state.chapterIndex,
          chapterTitle: state.chapterTitle,
          styleTemplate: state.styleTemplate,
          fallbackPolicy: state.fallbackPolicy,
          previousBgmTrack: expectedPrevBgmByIndex[idx] ?? null,
        },
        deps,
      );
      state.sceneResults[sceneId] = out.sceneResult;
      state.bibleProposals.push(...out.bibleProposals);
      state.degradedStages.push(...out.degradedStages);
      bump("scene_worker");
    } finally {
      sem.release();
    }
  });
  await Promise.all(sceneWorkers);

  // Check if any scene failed under fallbackPolicy="fail"
  const failedSceneId = state.sceneIds.find((sid) => state.sceneResults[sid]?.failed);
  if (failedSceneId) {
    const detail = state.sceneResults[failedSceneId]!.failed!;
    state.error = `scene ${failedSceneId} failed: ${detail}`;
    state.currentStage = "failed";
    deps.onProgress?.("failed", `scene ${failedSceneId} failed`);
    return state;
  }

  // Stage 5: Serial write-once Bible commit
  Object.assign(state, await commitBibleProposals(state, deps));
  bump("bible_commit");

  // Stage 6: Intra-chapter consistency pass-through (cross-chapter runs separately)
  deps.onProgress?.("consistency_review", "Skipped (cross-chapter review runs via POST /projects/:id/consistency/run)");
  state.consistencySkipped = true;
  bump("consistency_review");

  // Stage 7: Placeholder asset extraction (non-fatal)
  extractPlaceholderAssets(state, deps);
  bump("extract_assets");

  state.currentStage = "done";
  return state;
}
