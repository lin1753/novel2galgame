import fs from "node:fs";
import path from "node:path";
import type { LLMProvider } from "@novel2gal/providers";
import type { WorldBible } from "@novel2gal/core";
import { DIR_NAMES, sanitizeAssetId } from "@novel2gal/core";
import {
  readChapterJson,
  readSceneJson,
  readWorldBible,
} from "@novel2gal/storage";
import type { ChapterRunAccumulator } from "../stages/run-manifest.js";
import type { CacheMissDiagnosis } from "../stages/stage-cache.js";
import { inputHashOf } from "../stages/stage-cache.js";
import type { StageAgent, StageCtx } from "../stages/types.js";
import { PendingProposalStore, type PendingProposalRecord } from "./pending-store.js";

export interface SceneResultEntry {
  sceneId: string;
  vnScriptPath: string;
  fidelityReportPath?: string;
  visualPromptPath?: string;
  fidelityPassed: boolean;
  severity?: string;
  repairCount: number;
  degraded?: string;
  failed?: string;
}

export interface BibleProposalEntry {
  characterId: string;
  profile: Record<string, unknown>;
  isGroup: boolean;
  newlyLocked: boolean;
  sceneId: string;
}

export interface ChapterRunnerDeps {
  dataDir: string;
  attempt?: number;
  provider: LLMProvider;
  model: string;
  agentModels?: Partial<Record<string, StageAgent>>;
  sceneConcurrency?: number;
  /** Optional WorldBible override (defaults to reading world_bible.json from disk). */
  worldBible?: WorldBible | null;
  /** Optional legacy stub for backward-compatible unit tests. Null in production. */
  rag?: {
    extractor?: any;
    knowledgeStore?: any;
  } | null;
  sceneRepo?: {
    create?: (scene: any, index?: number) => void;
    updateStatus?: (sceneId: string, update: any) => void;
    getById?: (sceneId: string) => any;
  } | null;
  pendingStore?: PendingProposalStore | null;
  signal?: AbortSignal;
  onProgress?: (stage: string, message: string, extra?: { sceneId?: string; sceneIndex?: number; sceneCount?: number }) => void;
  runStats?: ChapterRunAccumulator;
  onCacheMiss?: (d: CacheMissDiagnosis) => void;
}

export interface ChapterRunnerInput {
  projectId: string;
  chapterId: string;
  runId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterTextPath: string;
  projectTitle?: string;
  projectGenreHint?: string | null;
  styleTemplate?: string;
  fallbackPolicy?: "allow" | "fail";
  reviewMode?: boolean;
}

export interface ChapterRunnerState {
  projectId: string;
  chapterId: string;
  runId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterTextPath: string;
  narrativePath: string | null;
  attributionPath: string | null;
  segmentationPath: string | null;
  sceneIds: string[];
  sceneResults: Record<string, SceneResultEntry>;
  bibleProposals: BibleProposalEntry[];
  bibleCommitted: boolean;
  pendingProposals: PendingProposalRecord[];
  styleTemplate: string;
  projectTitle: string;
  projectGenreHint: string | null;
  detectedGenreHint: string | null;
  currentStage: string;
  consistencySkipped: boolean;
  degradedStages: string[];
  reviewMode: boolean;
  fallbackPolicy: "allow" | "fail";
  error: string | null;
  cancelled: boolean;
  waitingReview: boolean;
  nodeExecutions: Record<string, number>;
}

export interface SceneRunnerInput {
  sceneId: string;
  sceneIndex: number;
  sceneCount: number;
  projectId: string;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  styleTemplate: string;
  fallbackPolicy: "allow" | "fail";
  previousBgmTrack?: string | null;
}

export interface SceneStepOutput {
  sceneResult: SceneResultEntry;
  bibleProposals: BibleProposalEntry[];
  degradedStages: string[];
}

export function stageCtx(state: ChapterRunnerState, deps: ChapterRunnerDeps, over: Partial<StageCtx> = {}): StageCtx {
  const stats = deps.runStats?.stats ?? { run: 0, cached: 0, degraded: 0 };
  return {
    projectId: state.projectId,
    chapterId: state.chapterId,
    chapterIndex: state.chapterIndex,
    dataDir: deps.dataDir,
    attempt: deps.attempt,
    signal: deps.signal,
    onProgress: deps.onProgress,
    tokenAcc: deps.runStats?.tokens,
    cache: {
      stats,
      ...(deps.onCacheMiss ? { onMiss: deps.onCacheMiss } : {}),
    },
    ...over,
  };
}

export function agent(deps: ChapterRunnerDeps, key: string): StageAgent {
  return deps.agentModels?.[key] ?? { provider: deps.provider, model: deps.model };
}

export function resolveProjectPath(deps: ChapterRunnerDeps, state: ChapterRunnerState, rel: string): string {
  if (path.isAbsolute(rel)) return rel;
  return path.join(deps.dataDir, "projects", state.projectId, rel);
}

export function chapterArtifactPath(deps: ChapterRunnerDeps, state: ChapterRunnerState, fileName: string): string {
  return path.join(deps.dataDir, "projects", state.projectId, DIR_NAMES.chapters, state.chapterId, fileName);
}

export function sceneArtifactPath(deps: ChapterRunnerDeps, state: ChapterRunnerState, sceneId: string, fileName: string): string {
  return path.join(deps.dataDir, "projects", state.projectId, DIR_NAMES.scenes, sceneId, fileName);
}

export function sceneInputHash(sceneId: string, scene: unknown, sceneUnits: unknown, extra?: Record<string, unknown>): string {
  return inputHashOf({
    sceneId,
    sceneContentHash: inputHashOf({ scene, units: sceneUnits }),
    ...(extra ?? {}),
  });
}

export function isGroupCharacterName(name: string, gender: unknown): boolean {
  if (!name) return false;
  if (/^(众|诸|大家|.*豪杰|人群|众人|弟子们|观众)/.test(name)) return true;
  if ((gender === undefined || gender === "unknown") && /豪杰|众人|大家/.test(name)) return true;
  return false;
}

export function loadWorldBible(deps: ChapterRunnerDeps, projectId: string): WorldBible | null {
  if (deps.worldBible !== undefined) return deps.worldBible;
  try {
    return readWorldBible(deps.dataDir, projectId);
  } catch {
    return null;
  }
}

export function stageCacheModelKey(stageAgent: StageAgent): string {
  if (stageAgent.provider.name?.toLowerCase().startsWith("local-sft")) {
    return `local-sft:${stageAgent.model}`;
  }
  return stageAgent.model;
}

export function extractPlaceholderAssets(state: ChapterRunnerState, deps: ChapterRunnerDeps): void {
  try {
    const assetDir = path.join(deps.dataDir, "projects", state.projectId, "assets", "images");
    const bgDir = path.join(assetDir, "bg");
    const charDir = path.join(assetDir, "char");
    fs.mkdirSync(bgDir, { recursive: true });
    fs.mkdirSync(charDir, { recursive: true });

    for (const sid of state.sceneIds) {
      let bgId = sid;
      try {
        const vn = readSceneJson<any>(deps.dataDir, state.projectId, sid, "vn_script.json");
        const bgStep = (vn?.steps ?? []).find((s: any) => s.type === "bg" && s.backgroundId);
        if (bgStep) bgId = bgStep.backgroundId;
      } catch { /* keep sid */ }
      const safeId = sanitizeAssetId(bgId);
      const pngPath = path.join(bgDir, `${safeId}.png`);
      const svgPath = path.join(bgDir, `${safeId}.svg`);
      if (!fs.existsSync(pngPath) && !fs.existsSync(svgPath)) {
        fs.writeFileSync(
          svgPath,
          `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#1a1a2e"/><text x="960" y="540" text-anchor="middle" fill="#e0e0e0" font-size="48">${bgId}</text></svg>`,
          "utf-8",
        );
      }
    }

    const attr = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "attributed_units.json");
    for (const char of attr?.characters ?? []) {
      const charId = sanitizeAssetId(char.characterId);
      const exprs = new Set<string>(["default"]);
      for (const sid of state.sceneIds) {
        try {
          const vn = readSceneJson<any>(deps.dataDir, state.projectId, sid, "vn_script.json");
          for (const step of vn?.steps ?? []) {
            if (step?.type === "show" && step.characterId === char.characterId && step.expression) {
              exprs.add(step.expression);
            }
          }
        } catch { /* skip scene */ }
      }
      const charExprDir = path.join(charDir, charId);
      fs.mkdirSync(charExprDir, { recursive: true });
      for (const expr of exprs) {
        const exprSafe = sanitizeAssetId(expr);
        const pngPath = path.join(charExprDir, `${exprSafe}.png`);
        const svgPath = path.join(charExprDir, `${exprSafe}.svg`);
        if (!fs.existsSync(pngPath) && !fs.existsSync(svgPath)) {
          fs.writeFileSync(
            svgPath,
            `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="500"><rect width="300" height="500" fill="#2d2d44"/><text x="150" y="240" text-anchor="middle" fill="#aaa" font-size="20">${char.canonicalName || char.characterId}</text><text x="150" y="280" text-anchor="middle" fill="#666" font-size="14">${expr}</text></svg>`,
            "utf-8",
          );
        }
      }
    }
  } catch (e) {
    deps.onProgress?.("extract_assets", `Asset extraction failed (non-fatal): ${e instanceof Error ? e.message : e}`);
  }
}
