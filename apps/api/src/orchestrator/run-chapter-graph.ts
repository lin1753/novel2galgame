import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import type { LLMProvider } from "@novel2gal/providers";
import type { ProjectState } from "@novel2gal/core";
import { writeProjectState } from "@novel2gal/storage";
import {
  runChapterPipeline,
  PendingProposalStore,
  createRunAccumulator,
  writeRunManifestSafe,
} from "@novel2gal/pipeline";
import type { ChapterRunnerDeps, ChapterRunManifest } from "@novel2gal/pipeline";
import type { CacheMissDiagnosis } from "@novel2gal/pipeline/stages/stage-cache";
import type { AgentModelConfig } from "./project-config.js";

/**
 * runChapterWithGraph — Pure-TS chapter pipeline orchestrator entry point.
 *
 * Replaces the legacy LangGraph StateGraph + CheckpointManager while keeping the
 * exact caller contract (disk-backed stage-cache, Semaphore scene fan-out,
 * AbortSignal cancellation, PendingProposalStore review pause, and run-manifest).
 */
export interface RunChapterGraphOptions {
  dataDir: string;
  project: ProjectState;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterText: string;
  provider: LLMProvider;
  model: string;
  agentModels?: AgentModelConfig;
  signal: AbortSignal;
  onProgress?: (stage: string, message: string, extra?: { sceneId?: string; sceneIndex?: number; sceneCount?: number }) => void;
  sceneRepo?: any;
  rag?: any;
  reviewMode?: boolean;
  fallbackPolicy?: "allow" | "fail";
  attempt?: number;
  onWaitingReview?: () => void;
}

export interface RunChapterGraphResult {
  chapterId: string;
  sceneCount: number;
  characters: unknown[];
  state: Record<string, unknown>;
  outcome: "succeeded" | "failed" | "cancelled" | "waiting_review";
  manifest: ChapterRunManifest;
  cacheMisses: CacheMissDiagnosis[];
}

export async function runChapterWithGraph(opts: RunChapterGraphOptions): Promise<RunChapterGraphResult> {
  const {
    dataDir, project, chapterId, chapterIndex, chapterTitle, chapterText,
    provider, model, agentModels, signal, onProgress, sceneRepo, rag,
    reviewMode = false, fallbackPolicy = "allow", onWaitingReview, attempt,
  } = opts;

  const chaptersDir = path.join(dataDir, "projects", project.projectId, "chapters", chapterId);
  fs.mkdirSync(chaptersDir, { recursive: true });
  fs.writeFileSync(path.join(chaptersDir, "source.txt"), chapterText, "utf-8");
  const chapterTextPath = path.join("chapters", chapterId, "source.txt");

  const runId = `run_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const runStats = createRunAccumulator();
  const cacheMisses: CacheMissDiagnosis[] = [];

  const deps: ChapterRunnerDeps = {
    dataDir,
    attempt,
    provider,
    model,
    agentModels: agentModels as any,
    sceneConcurrency: Math.max(1, Number(process.env.N2G_SCENE_CONCURRENCY ?? 1)),
    rag: rag ?? null,
    sceneRepo: sceneRepo ?? null,
    pendingStore: new PendingProposalStore(dataDir, project.projectId),
    signal,
    onProgress,
    runStats,
    onCacheMiss: (d) => cacheMisses.push(d),
  };

  try {
    const finalState = await runChapterPipeline(
      {
        projectId: project.projectId,
        chapterId,
        runId,
        chapterIndex,
        chapterTitle,
        chapterTextPath,
        projectTitle: project.title ?? "",
        projectGenreHint: (project.config as any)?.genreHint ?? null,
        styleTemplate: (project.config as any)?.visualStyleTemplate ?? "",
        fallbackPolicy,
        reviewMode,
      },
      deps,
    );

    const detected = finalState.detectedGenreHint;
    if (detected && !(project.config as any)?.genreHint) {
      (project.config as any).genreHint = detected;
      try {
        writeProjectState(dataDir, project);
      } catch (e) {
        console.warn("[Runner] Failed to persist detected genreHint:", e);
      }
    }

    const cancelled = finalState.cancelled || signal.aborted;
    const waiting = finalState.waitingReview || (reviewMode && !finalState.sceneIds.length && !finalState.error && !cancelled);
    let outcome: RunChapterGraphResult["outcome"];
    if (cancelled) outcome = "cancelled";
    else if (finalState.error) outcome = "failed";
    else if (waiting) {
      outcome = "waiting_review";
      onWaitingReview?.();
    } else {
      outcome = "succeeded";
    }

    return {
      chapterId,
      sceneCount: finalState.sceneIds.length,
      characters: [],
      state: finalState as unknown as Record<string, unknown>,
      outcome,
      manifest: writeRunManifestSafe(
        dataDir,
        project.projectId,
        chapterId,
        runStats,
        Array.isArray(finalState.degradedStages) ? finalState.degradedStages : [],
      ),
      cacheMisses,
    };
  } catch (err: any) {
    const isCancelled = signal.aborted || err?.name === "AbortError" || /abort/i.test(err?.message ?? "");
    if (isCancelled) {
      throw new DOMException("Aborted", "AbortError");
    }
    throw err;
  }
}
