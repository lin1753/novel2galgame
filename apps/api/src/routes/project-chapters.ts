import type { Router, Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { v4 as uuid } from "uuid";
import type {
  createDatabase,
  ProjectRepository,
  ChapterRepository,
  SceneRepository,
  TaskRepository,
} from "@novel2gal/storage";
import {
  writeProjectState,
  writeChapterSource,
} from "@novel2gal/storage";
import { runStructureAgent } from "@novel2gal/agents";
import { type AgentModelConfig } from "../orchestrator/index.js";
import {
  config,
  resolveModelConfig,
  resolveAgentModelsFromSlots,
} from "../config/index.js";
import { sendApiError } from "../validation/errors.js";
import { FetchLLMProvider } from "@novel2gal/providers";
import type { LLMProvider } from "@novel2gal/providers";
import { broadcastProgress } from "./progress.js";
import { readRunManifest, bookChapterStats } from "@novel2gal/pipeline";
import { errorSummary } from "../task-queue/error-format.js";

export interface ProjectRouteContext {
  router: Router;
  db: Awaited<ReturnType<typeof createDatabase>>;
  getProvider: () => LLMProvider | null;
  projectRepo: ProjectRepository;
  chapterRepo: ChapterRepository;
  sceneRepo: SceneRepository;
  taskRepo: TaskRepository;
  runningPipelines: Map<string, AbortController>;
  now: () => string;
  param: (req: Request, key: string) => string;
  chapterStats: (projectId: string, chapterId: string) => {
    stagesRun: number;
    stagesCached: number;
    stagesDegraded: number;
    tokens: { prompt: number; completion: number };
  };
}

export function registerProjectChapterRoutes(ctx: ProjectRouteContext): void {
  const {
    router,
    db,
    getProvider,
    projectRepo,
    chapterRepo,
    sceneRepo,
    taskRepo,
    runningPipelines,
    now,
    param,
    chapterStats,
  } = ctx;

  // POST /projects/:id/structure/run - Run Structure Agent
  router.post("/:id/structure/run", async (req: Request, res: Response) => {
    const project = projectRepo.getById(param(req, "id"));
    if (!project) return res.status(404).json({ error: "Project not found" });

    const rawPath = path.join(config.dataDir, "projects", param(req, "id"), "raw", "novel.txt");
    if (!fs.existsSync(rawPath)) return res.status(400).json({ error: "No imported file" });

    const rawBuffer = fs.readFileSync(rawPath);
    const result = runStructureAgent({
      rawText: rawBuffer,
      fileName: project.sourceFileName,
      config: project.config,
    });

    if (!result.success || !result.data) {
      return res.status(500).json({ error: result.errorMessage, warnings: result.warnings });
    }

    // Save cleaned text
    const normalizedDir = path.join(config.dataDir, "projects", param(req, "id"), "normalized");
    fs.mkdirSync(normalizedDir, { recursive: true });
    fs.writeFileSync(path.join(normalizedDir, "cleaned.txt"), result.data.cleanedText, "utf-8");
    fs.writeFileSync(
      path.join(normalizedDir, "structure.json"),
      JSON.stringify(result.data, null, 2),
      "utf-8",
    );

    // Create chapter records
    project.totalChapters = result.data.chapters.length;
    project.status = "structured";
    project.updatedAt = new Date().toISOString();
    let titleWarning: string | undefined;
    if (
      result.data.bookTitle &&
      !result.data.bookTitle.includes("\uFFFD") &&
      (!project.title || project.title === "Untitled" || project.title === project.sourceFileName.replace(/\.[^.]*$/, ""))
    ) {
      project.title = result.data.bookTitle;
    } else if (result.data.bookTitle?.includes("\uFFFD")) {
      titleWarning = "bookTitle 含 U+FFFD（正文首行疑似乱码），标题未回填";
    }
    projectRepo.updateStatus(param(req, "id"), "structured");
    projectRepo.updateChapterCounts(param(req, "id"), { total: result.data.chapters.length });
    writeProjectState(config.dataDir, project);

    for (const ch of result.data.chapters) {
      const ts = new Date().toISOString();
      const projectId = param(req, "id");
      const chapterId = `${projectId}_${ch.chapterId}`;
      chapterRepo.create({
        chapterId,
        projectId,
        index: ch.index,
        title: ch.title,
        status: "raw",
        sceneIds: [],
        parsingDone: false,
        attributionDone: false,
        segmentationDone: false,
        mappingDone: false,
        reviewDone: false,
        createdAt: ts,
        updatedAt: ts,
      });

      const chapterText = result.data.cleanedText.slice(ch.startOffset, ch.endOffset);
      writeChapterSource(config.dataDir, projectId, chapterId, {
        chapterId,
        title: ch.title,
        text: chapterText,
      });
    }

    res.json({
      bookTitle: result.data.bookTitle,
      chapterCount: result.data.chapters.length,
      confidence: result.data.structureConfidence,
      warnings: result.data.warnings,
      ...(titleWarning ? { titleWarning } : {}),
      chapters: result.data.chapters.map((c) => ({
        chapterId: c.chapterId,
        index: c.index,
        title: c.title,
        charCount: c.charCount,
        isExtra: c.isExtra,
        isAfterword: c.isAfterword,
      })),
    });
  });

  // GET /projects/:id/structure - Get structure result
  router.get("/:id/structure", (req: Request, res: Response) => {
    const structPath = path.join(
      config.dataDir,
      "projects",
      param(req, "id"),
      "normalized",
      "structure.json",
    );
    if (!fs.existsSync(structPath)) return res.status(404).json({ error: "Structure not found" });
    res.json(JSON.parse(fs.readFileSync(structPath, "utf-8")));
  });

  // GET /projects/:id/chapters - List chapters
  router.get("/:id/chapters", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    res.json(
      chapterRepo.listByProject(projectId).map((ch) => ({
        ...ch,
        ...chapterStats(projectId, ch.chapterId),
      })),
    );
  });

  // GET /projects/:id/chapters/:chapterId/manifest - Full chapter run-manifest.
  router.get("/:id/chapters/:chapterId/manifest", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const chapterId = param(req, "chapterId");
    const chapter = chapterRepo.getById(chapterId);
    if (!chapter || chapter.projectId !== projectId) {
      return res.status(404).json({ error: "Chapter not found" });
    }
    const m = readRunManifest(config.dataDir, projectId, chapterId);
    res.json(
      m ?? {
        stagesRun: 0,
        stagesCached: 0,
        stagesDegraded: 0,
        tokens: { prompt: 0, completion: 0 },
        degradedStages: [],
        generatedAt: "",
      },
    );
  });

  // GET /projects/:id/summary - Book-level rollup
  router.get("/:id/summary", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const project = projectRepo.getById(projectId);
    if (!project) return res.status(404).json({ error: "Project not found" });
    const chapters = chapterRepo.listByProject(projectId);
    res.json(
      bookChapterStats(
        chapters.map((ch) => ({
          completed: ch.status === "chapter_ready",
          manifest: readRunManifest(config.dataDir, projectId, ch.chapterId),
        })),
      ),
    );
  });

  // POST /projects/:id/chapters/:chapterId/run - Run chapter pipeline (async)
  router.post("/:id/chapters/:chapterId/run", async (req: Request, res: Response) => {
    const provider = getProvider();
    if (!provider) {
      return sendApiError(
        res,
        400,
        "PREFLIGHT_FAILED",
        "主脑文本模型槽位未配置或缺少 API Key，请先到模型配置页完成设置",
        { slot: "textDirector", redirectTo: "/config" },
      );
    }

    const pid = param(req, "id");
    const cid = param(req, "chapterId");
    const project = projectRepo.getById(pid);
    if (!project) return res.status(404).json({ error: "Project not found" });

    const chapter = chapterRepo.getById(cid);
    if (!chapter) return res.status(404).json({ error: "Chapter not found" });

    const sourcePath = path.join(config.dataDir, "projects", pid, "chapters", cid, "source.txt");
    if (!fs.existsSync(sourcePath)) return res.status(400).json({ error: "Chapter source not found" });

    if (chapter.status === "running") {
      return res.status(409).json({ error: "Chapter pipeline already running" });
    }

    fs.readFileSync(sourcePath, "utf-8");
    const resolvedTextModel = resolveModelConfig("text").model;
    const model = req.body.model ?? project.config.defaultTextModel ?? resolvedTextModel;

    let agentModels: AgentModelConfig | undefined;
    const localBaseUrl = req.body.localBaseUrl;
    const localModel = req.body.localModel ?? "qwen3-8b-sft";
    if (localBaseUrl) {
      const localProvider = new FetchLLMProvider({
        apiKey: "not-needed",
        baseUrl: localBaseUrl,
        defaultModel: localModel,
        name: "local-sft",
      });
      const trainedAgent = { provider: localProvider as LLMProvider, model: localModel };
      agentModels = {
        narrative: trainedAgent,
        attribution: trainedAgent,
        segmentation: trainedAgent,
      };
      console.log(`Per-agent routing: narrative/attribution/segmentation → ${localBaseUrl} (${localModel}), others → cloud (${model})`);
    }

    runningPipelines.get(cid)?.abort();
    runningPipelines.delete(cid);

    chapterRepo.updateStatus(cid, "running");

    const runId = `run_${uuid().replace(/-/g, "").slice(0, 12)}`;
    db.prepare(`INSERT INTO pipeline_runs (run_id, project_id, chapter_id, status, started_at)
      VALUES (?, ?, ?, 'running', ?)`).run(runId, pid, cid, now());

    const ac = new AbortController();
    runningPipelines.set(cid, ac);

    res.json({ chapterId: cid, status: "started", message: "管线已启动" });

    const { PipelineTaskQueue } = await import("../task-queue/task-queue.js");
    const effectiveAgentModels = agentModels ?? resolveAgentModelsFromSlots();
    const queue = new PipelineTaskQueue({
      dataDir: config.dataDir,
      project,
      provider,
      model,
      agentModels: effectiveAgentModels,
      maxConcurrency: 1,
      sceneRepo,
      chapterRepo,
      db,
    });
    queue.onProgress = (event) => {
      broadcastProgress({
        projectId: pid,
        chapterId: event.chapterId,
        chapterIndex: event.chapterIndex,
        sceneId: (event as any).sceneId,
        sceneIndex: (event as any).sceneIndex,
        sceneCount: (event as any).sceneCount,
        stage: event.stage,
        status: event.status as any,
        message: event.message,
        lastStage: (event as any).lastStage,
        evidencePath: (event as any).evidencePath,
        ...(event.stage === "completed"
          ? {
              data: {
                stagesRun: (event as any).stagesRun,
                stagesCached: (event as any).stagesCached,
                stagesDegraded: (event as any).stagesDegraded,
                tokens: (event as any).tokens,
              },
            }
          : {}),
      });
    };

    const onAbort = () => {
      queue.cancel(cid);
    };
    if (ac.signal.aborted) {
      queue.cancel(cid);
    } else {
      ac.signal.addEventListener("abort", onAbort, { once: true });
    }
    queue
      .enqueue([{ chapterId: cid, index: chapter.index, title: chapter.title }])
      .then(() => {
        if (queue.successCount > 0) {
          db.prepare("UPDATE pipeline_runs SET status=?, finished_at=? WHERE run_id=?")
            .run("succeeded", now(), runId);
          broadcastProgress({ projectId: pid, chapterId: cid, stage: "completed", status: "completed" });
        } else if (ac.signal.aborted) {
          broadcastProgress({ projectId: pid, chapterId: cid, stage: "cancelled", status: "cancelled", message: "Cancelled by user" });
          chapterRepo.updateStatus(cid, "cancelled");
          db.prepare("UPDATE pipeline_runs SET status=?, finished_at=? WHERE run_id=?")
            .run("cancelled", now(), runId);
        } else if (queue.getChapterStatus?.(cid) === "waiting_review") {
          db.prepare("UPDATE pipeline_runs SET status=?, finished_at=? WHERE run_id=?")
            .run("waiting_review", now(), runId);
        } else {
          const full =
            queue.getChapterLastErrorFull(cid) ??
            queue.getChapterLastError(cid) ??
            "Chapter pipeline failed (see retry/failed events)";
          const summary = errorSummary(full);
          broadcastProgress({ projectId: pid, chapterId: cid, stage: "failed", status: "failed", message: summary });
          chapterRepo.updateStatus(cid, "failed");
          db.prepare("UPDATE pipeline_runs SET status=?, finished_at=?, error_message=? WHERE run_id=?")
            .run("failed", now(), full, runId);
        }
      })
      .catch((err: any) => {
        const msg = err?.message ?? String(err);
        const isCancelled = ac.signal.aborted || msg.includes("ABORTED");
        broadcastProgress({ projectId: pid, chapterId: cid, stage: "failed", status: isCancelled ? "cancelled" : "failed", message: msg });
        chapterRepo.updateStatus(cid, isCancelled ? "cancelled" : "failed");
        db.prepare("UPDATE pipeline_runs SET status=?, finished_at=?, error_message=? WHERE run_id=?")
          .run(isCancelled ? "cancelled" : "failed", now(), msg, runId);
      })
      .finally(() => {
        ac.signal.removeEventListener("abort", onAbort);
        if (runningPipelines.get(cid) === ac) runningPipelines.delete(cid);
      });
  });

  // POST /projects/:id/chapters/:chapterId/cancel — Cancel a running pipeline
  router.post("/:id/chapters/:chapterId/cancel", (req: Request, res: Response) => {
    const cid = param(req, "chapterId");
    const ac = runningPipelines.get(cid);
    if (!ac) return res.status(404).json({ error: "No running pipeline for this chapter" });
    ac.abort();
    res.json({ chapterId: cid, status: "cancelling", message: "正在取消管线..." });
  });

  // GET /projects/:id/chapters/:chapterId/tasks — Get task metrics for a chapter
  router.get("/:id/chapters/:chapterId/tasks", (req: Request, res: Response) => {
    const rows = db
      .prepare(
        `SELECT task_id, type, status, provider, model, started_at, finished_at, duration_ms,
                prompt_tokens, completion_tokens, retry_count, stage_order, error_message
         FROM tasks WHERE chapter_id=? ORDER BY stage_order ASC`,
      )
      .all(param(req, "chapterId"));
    res.json(rows);
  });

  // GET /projects/:id/tasks - List tasks (merges fine-grained tasks + chapter pipeline_runs)
  router.get("/:id/tasks", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const taskRows = taskRepo.listByProject(projectId);
    const runRows = db
      .prepare(
        `SELECT run_id, project_id, chapter_id, status, started_at, finished_at, error_message
         FROM pipeline_runs WHERE project_id = ? ORDER BY started_at DESC`,
      )
      .all(projectId) as Array<{
      run_id: string;
      project_id: string;
      chapter_id: string | null;
      status: string;
      started_at: string | null;
      finished_at: string | null;
      error_message: string | null;
    }>;

    const seen = new Set(taskRows.map((t) => t.taskId));
    const merged = [...taskRows];
    for (const row of runRows) {
      if (seen.has(row.run_id)) continue;
      const mappedStatus =
        row.status === "completed" || row.status === "succeeded"
          ? "succeeded"
          : row.status === "crashed" || row.status === "failed"
            ? "failed"
            : row.status === "cancelled"
              ? "cancelled"
              : "running";
      merged.push({
        taskId: row.run_id,
        projectId: row.project_id,
        chapterId: row.chapter_id ?? undefined,
        type: "chapter_pipeline" as any,
        status: mappedStatus as any,
        startedAt: row.started_at ?? undefined,
        finishedAt: row.finished_at ?? undefined,
        errorMessage: row.error_message ?? undefined,
      });
    }
    merged.sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));
    res.json(merged);
  });

  // POST /projects/:projectId/reset-failed - Reset failed/crashed chapters for clean rerun
  const handleResetFailed = (req: Request, res: Response) => {
    const projectId = param(req, "projectId") ?? param(req, "id");
    const project = projectRepo.getById(projectId);
    if (!project) return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");

    const result = db
      .prepare("UPDATE chapters SET status = 'raw', last_error = NULL, current_task_id = NULL, updated_at = ? WHERE project_id = ? AND status IN ('failed', 'crashed')")
      .run(now(), projectId);

    const failed = db
      .prepare("SELECT COUNT(*) as count FROM chapters WHERE project_id = ? AND status = 'failed'")
      .get(projectId) as { count: number };
    const ready = db
      .prepare("SELECT COUNT(*) as count FROM chapters WHERE project_id = ? AND status = 'chapter_ready'")
      .get(projectId) as { count: number };
    projectRepo.updateChapterCounts(projectId, {
      failed: failed?.count ?? 0,
      ready: ready?.count ?? 0,
    });

    console.log(`[Project] Reset ${result.changes} failed/crashed chapters to raw for ${projectId}`);
    res.json({ success: true, resetCount: result.changes });
  };

  router.post("/:projectId/reset-failed", handleResetFailed);
  router.post("/:id/chapters/reset-failed", handleResetFailed);
}
