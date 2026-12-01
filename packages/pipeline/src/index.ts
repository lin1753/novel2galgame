// Pure TypeScript chapter runner (replaces LangGraph orchestrator).
export {
  runChapterPipeline,
  runNarrativeStep,
  runAttributionStep,
  runSegmentationStep,
  runSceneStep,
  commitBibleProposals,
  buildCharacterKnowledge,
} from "./runner/chapter-runner.js";
export type {
  ChapterRunnerDeps,
  ChapterRunnerInput,
  ChapterRunnerState,
  SceneRunnerInput,
  SceneStepOutput,
  SceneResultEntry,
  BibleProposalEntry,
} from "./runner/chapter-runner.js";
export { PendingProposalStore, pairKey } from "./runner/pending-store.js";
export type { PendingProposalRecord } from "./runner/pending-store.js";
export { Semaphore } from "./runner/semaphore.js";

// Orchestrator-agnostic chapter stage functions & stage cache.
export * from "./stages/chapter-stages.js";
export * from "./stages/types.js";
export * from "./stages/run-manifest.js";
export {
  compileStageScript,
  toCanonical8Expression,
  inferBgmTrack,
  type StageCompileOptions,
  type StageCompileResult,
} from "./compiler/stage-compiler.js";
export { replayScript, collectArtifacts, normalizeForDiff, diffSnapshots } from "./stages/replay.js";
