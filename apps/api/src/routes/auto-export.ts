import { Router } from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { v4 as uuid } from "uuid";
import { runStructureAgent } from "@novel2gal/agents";
import { RenPyBuilder } from "@novel2gal/export";
import {
  generateMissingProjectAssets,
  syncProjectAssetsToExport,
  syncProjectAssetsToAllExports,
  resolveActiveImageProvider,
} from "../services/asset-generation-service.js";
import { broadcastProgress } from "./progress.js";
import {
  config,
  resolveModelConfig,
  createLLMProviderForSlot,
  resolveAgentModelsFromSlots,
} from "../config/index.js";
import { parseBody, AutoExportBodySchema } from "../validation/schemas.js";
import { sendApiError } from "../validation/errors.js";
import {
  createDatabase,
  ProjectRepository,
  ChapterRepository,
  SceneRepository,
  writeProjectState,
  writeChapterSource,
  initProjectDirs,
  readWorldBible,
} from "@novel2gal/storage";
import { runAndPersistWorldBible } from "../services/world-bible-service.js";
import type { LLMProvider } from "@novel2gal/providers";
import { PipelineTaskQueue } from "../task-queue/index.js";
import type { QueueChapter } from "../task-queue/index.js";
import { readRunManifest, sumManifests } from "@novel2gal/pipeline";

// Active tasks: taskId -> queue, plus taskId -> projectId so cancellation
// can be scoped to one project instead of killing every project's queues
const activeTasks = new Map<string, PipelineTaskQueue>();
const taskProject = new Map<string, string>();

function param(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

export function createAutoExportRoutes(
  db: ReturnType<typeof createDatabase>,
  getProvider: () => LLMProvider | null,
) {
  const router = Router();
  const projectRepo = new ProjectRepository(db);
  const chapterRepo = new ChapterRepository(db);
  const sceneRepo = new SceneRepository(db);

  // POST /projects/:id/auto-export �?Start async full pipeline
  router.post("/projects/:id/auto-export", async (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const project = projectRepo.getById(projectId);
    if (!project) return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");

    const parsed = parseBody(AutoExportBodySchema, req, res);
    if (!parsed) return;

    for (const [tid, _q] of activeTasks) {
      if (taskProject.get(tid) === projectId) {
        return sendApiError(res, 409, "AUTO_EXPORT_ALREADY_RUNNING", "该项目已有全流程任务正在运行中", { taskId: tid });
      }
    }

    const slotDirector = createLLMProviderForSlot("textDirector");
    const resolvedTextModel = slotDirector?.model ?? resolveModelConfig("text").model;
    const model = parsed.model ?? project.config?.defaultTextModel ?? resolvedTextModel;
    const maxChapters = parsed.maxChapters ?? Infinity;
    const generateAssetsFlag = parsed.generateAssets ?? false;
    const onChapterFailure: "continue" | "stop" = parsed.onChapterFailure ?? "continue";

    const provider = slotDirector?.provider ?? getProvider();
    if (!provider) {
      return sendApiError(
        res,
        400,
        "PREFLIGHT_FAILED",
        "主脑文本模型槽位未配置或缺少 API Key，请先到模型配置页完成设置",
        { slot: "textDirector", redirectTo: "/config" },
      );
    }
    if (generateAssetsFlag && !resolveActiveImageProvider()) {
      return sendApiError(
        res,
        400,
        "PREFLIGHT_FAILED",
        "已勾选云端生图但 imageCloud 槽位未配置或缺少 API Key，请先到模型配置页完成设置",
        { slot: "imageCloud", redirectTo: "/config" },
      );
    }

    const taskId = uuid().slice(0, 8);
    const emit = (stage: string, status: string, message?: string, data?: unknown) => {
      broadcastProgress({ projectId, stage, status: status as any, message, data });
    };

    // Respond immediately
    res.json({ status: "started", projectId, taskId, maxChapters, onChapterFailure });

    // Start background processing
    processAutoExport(projectId, project, provider, model, maxChapters, generateAssetsFlag, onChapterFailure, emit, taskId, sceneRepo, projectRepo, chapterRepo, db)
      .catch((err) => {
        emit("complete", "failed", err instanceof Error ? err.message : String(err));
      });
  });

  // POST /projects/:id/auto-export/cancel/:chapterId �?Cancel a chapter
  router.post("/projects/:id/auto-export/cancel/:chapterId", (req: Request, res: Response) => {
    // Find the task for this project by looking through active tasks
    // Since we have a Map<taskId, queue>, we need to find the one for this project
    // Alternative: store projectId -> taskId mapping
    const projectId = param(req, "id");
    const chapterId = param(req, "chapterId");

    for (const [tid, queue] of activeTasks) {
      if (taskProject.get(tid) !== projectId) continue;
      const cancelled = queue.cancel(chapterId);
      if (cancelled) {
        broadcastProgress({
          projectId,
          chapterId,
          stage: "cancelled",
          status: "cancelled",
          message: `Chapter ${chapterId} cancelled`,
        });
        return res.json({ success: true, chapterId });
      }
    }

    res.status(404).json({ error: "Chapter not found in active tasks" });
  });

  // POST /projects/:id/auto-export/cancel �?Cancel all
  router.post("/projects/:id/auto-export/cancel", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    let cancelled = false;
    for (const [tid, queue] of activeTasks) {
      if (taskProject.get(tid) !== projectId) continue;
      queue.cancelAll();
      cancelled = true;
    }
    if (cancelled) {
      broadcastProgress({ projectId, stage: "cancelled", status: "cancelled", message: "All cancelled" });
    }
    res.json({ success: true });
  });

  // GET /projects/:id/auto-export/status �?Get active task status
  router.get("/projects/:id/auto-export/status", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    for (const [tid, queue] of activeTasks) {
      if (taskProject.get(tid) === projectId) {
        return res.json({ 
          running: true, 
          taskId: tid,
          snapshot: queue.getSnapshot()
        });
      }
    }
    res.json({ running: false });
  });

  return router;
}

async function processAutoExport(
  projectId: string,
  project: any,
  provider: LLMProvider,
  model: string,
  maxChapters: number,
  generateAssetsFlag: boolean,
  onChapterFailure: "continue" | "stop",
  emit: (stage: string, status: string, message?: string, data?: unknown) => void,
  taskId: string,
  sceneRepo: SceneRepository,
  projectRepo: ProjectRepository,
  chapterRepo: ChapterRepository,
  db?: any,
) {
  try {
    // Step 1: Structure (if not already done)
    const chapters = await ensureStructure(projectId, project, emit, projectRepo, chapterRepo);
    if (!chapters || chapters.length === 0) {
      console.warn(`[AutoExport] No chapters found for project ${projectId}`);
      emit("pipeline", "failed", "No chapters available to process");
      return;
    }

    // Step 1.5: Pass 0 WorldBible v2.0 (if not yet generated)
    if (!readWorldBible(config.dataDir, projectId)) {
      emit("world_bible", "running", "Pass 0: 全书选角与世界观圣经建档中...");
      try {
        const wbRes = await runAndPersistWorldBible({
          dataDir: config.dataDir,
          project,
          chapterRepo,
          provider,
          model,
        });
        emit(
          "world_bible",
          "completed",
          `WorldBible 建档完成 (${Object.keys(wbRes.worldBible.characters).length} 角色, ${Object.keys(wbRes.worldBible.locations).length} 地点)`,
        );
      } catch (wbErr) {
        emit("world_bible", "warning", `WorldBible skipped: ${wbErr instanceof Error ? wbErr.message : String(wbErr)}`);
      }
    }

    // Step 2: Build queue chapters
    const pendingChapters = chapters.filter((ch: any) => ch.status !== 'chapter_ready');
    const chaptersToProcess = pendingChapters.slice(0, maxChapters);
    const queueChapters: QueueChapter[] = chaptersToProcess.map((ch: any) => ({
      chapterId: ch.chapterId,
      index: ch.index,
      title: ch.title,
    }));

    // Step 3: Process chapters sequentially via TaskQueue
    emit("pipeline", "started", `Processing ${queueChapters.length} chapters in sequential order`);

    const agentModels = resolveAgentModelsFromSlots();
    const queue = new PipelineTaskQueue({
      dataDir: config.dataDir,
      project,
      provider,
      model,
      agentModels,
      maxConcurrency: 1, // Default strict sequential execution (Ch1 -> Ch2 -> Ch3)
      sceneRepo,
      chapterRepo,
      db,
      onChapterFailure,
    });
    activeTasks.set(taskId, queue);
    taskProject.set(taskId, projectId);

    // Wire up SSE progress forwarding
    queue.onProgress = (event) => {
      broadcastProgress({
        projectId,
        chapterId: event.chapterId,
        chapterIndex: event.chapterIndex,
        sceneId: (event as any).sceneId,
        sceneIndex: (event as any).sceneIndex,
        sceneCount: (event as any).sceneCount,
        stage: event.stage,
        status: event.status as any,
        message: event.message,
        // W1: last reached stage rides the chapter_failed event; undefined
        // on every other event (old consumers unaffected).
        lastStage: (event as any).lastStage,
        evidencePath: (event as any).evidencePath,
        // Stage-3 Phase 4: chapter stats ride completed-event data (beside
        // the existing taskId — old fields untouched).
        ...(event.stage === "completed"
          ? {
              data: {
                taskId,
                stagesRun: (event as any).stagesRun,
                stagesCached: (event as any).stagesCached,
                stagesDegraded: (event as any).stagesDegraded,
                tokens: (event as any).tokens,
              },
            }
          : { data: { taskId } }),
      });
    };

    try {
      await queue.enqueue(queueChapters);
    } finally {
      activeTasks.delete(taskId);
      taskProject.delete(taskId);
    }

    // If cancelled by user, stop immediately without running export or asset generation
    if (queue.isCancelled) {
      console.log(`[AutoExport] Task ${taskId} was cancelled by user. Halting pipeline.`);
      emit("complete", "cancelled", "Auto-export cancelled by user");
      return;
    }

    const successCount = queue.successCount;
    const failedCount = queue.failedCount;

    if (successCount === 0) {
      emit("pipeline", "failed", "All chapters failed");
      emit("complete", "failed", "All chapters failed, no export generated", {
        // W1: failure detail even on the all-failed path (skipped chapters
        // in stop mode never ran — not listed as failed).
        failedChapters: queue.getFailedChapters(),
        skippedChapters: queue.getSkippedChapters(),
      });
      return;
    }

    emit("pipeline", "completed", `${successCount} chapters done, ${failedCount} failed`);

    // Step 4: Export to Ren'Py
    emit("export", "started", "Generating Ren'Py project");
    const exportResult = await exportToRenPy(projectId, project.title ?? "Untitled");
    emit("export",
      exportResult.success ? "completed" : "failed",
      exportResult.success ? `Exported to ${exportResult.outputPath}` : "Export failed",
      exportResult);

    // Step 5: Generate assets (optional)
    if (generateAssetsFlag && exportResult.success) {
      emit("assets", "started", "Generating images with AI");
      const assetResult = await generateProjectAssets(projectId);
      emit("assets",
        assetResult.success ? "completed" : "failed",
        `Generated ${assetResult.generated.length} images`, assetResult);
    }

    emit("complete", "completed",
      `Done: ${successCount}/${queueChapters.length} chapters`,
      {
        outputPath: exportResult.outputPath,
        successCount,
        failedCount,
        // W1: failure list + affected chapters (completed after a failed
        // predecessor ran without its cross-chapter context). Skipped
        // chapters (stop mode) never ran — their DB status is untouched and
        // they appear in neither list; re-running them needs no reset.
        failedChapters: queue.getFailedChapters(),
        affectedChapters: queue.getAffectedChapters(),
        skippedChapters: queue.getSkippedChapters(),
        // Stage-3 Phase 4: book totals = straight sums over chapter
        // run-manifests (old fields untouched).
        ...sumManifests(
          queue.getCompletedChapters().map((cid) => readRunManifest(config.dataDir, projectId, cid)),
        ),
      });
  } catch (err) {
    emit("complete", "failed", err instanceof Error ? err.message : String(err));
  }
}

async function ensureStructure(
  projectId: string,
  project: any,
  emit: any,
  projectRepo: ProjectRepository,
  chapterRepo: ChapterRepository,
) {
  if (project.status === "created") {
    emit("structure", "started", "Parsing novel structure");
    const rawPath = path.join(config.dataDir, "projects", projectId, "raw", "novel.txt");
    if (!fs.existsSync(rawPath)) {
      emit("structure", "failed", "No imported file");
      return null;
    }
    const rawBuffer = fs.readFileSync(rawPath);
    const structResult = runStructureAgent({
      rawText: rawBuffer,
      fileName: project.sourceFileName,
      config: project.config,
    });
    if (!structResult.success || !structResult.data) {
      emit("structure", "failed", structResult.errorMessage ?? "Structure failed");
      return null;
    }

    // Save cleaned text
    const normalizedDir = path.join(config.dataDir, "projects", projectId, "normalized");
    fs.mkdirSync(normalizedDir, { recursive: true });
    fs.writeFileSync(path.join(normalizedDir, "cleaned.txt"), structResult.data.cleanedText, "utf-8");
    fs.writeFileSync(
      path.join(normalizedDir, "structure.json"),
      JSON.stringify(structResult.data, null, 2),
      "utf-8"
    );

    // Update chapter records
    project.totalChapters = structResult.data.chapters.length;
    project.status = "structured";
    project.updatedAt = new Date().toISOString();
    projectRepo.updateStatus(projectId, "structured");
    projectRepo.updateChapterCounts(projectId, { total: structResult.data.chapters.length });
    writeProjectState(config.dataDir, project);

    for (const ch of structResult.data.chapters) {
      const now = new Date().toISOString();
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
        createdAt: now,
        updatedAt: now,
      });
      const chapterText = structResult.data.cleanedText.slice(ch.startOffset, ch.endOffset);
      writeChapterSource(config.dataDir, projectId, chapterId, {
        chapterId,
        title: ch.title,
        text: chapterText,
      });
    }

    emit("structure", "completed", `${structResult.data.chapters.length} chapters found`);
  }

  // Return chapter list
  return chapterRepo.listByProject(projectId);
}

async function exportToRenPy(projectId: string, title: string) {
  const projectDir = path.join(config.dataDir, "projects", projectId);
  const scenesDir = path.join(projectDir, "scenes");
  const scripts: any[] = [];
  const characterMap = new Map<string, { characterId: string; canonicalName: string; aliases: string[] }>();

  if (fs.existsSync(scenesDir)) {
    for (const sceneId of fs.readdirSync(scenesDir)) {
      if (!fs.statSync(path.join(scenesDir, sceneId)).isDirectory()) continue;
      const scriptPath = path.join(scenesDir, sceneId, "vn_script.json");
      if (fs.existsSync(scriptPath)) {
        try {
          const script = JSON.parse(fs.readFileSync(scriptPath, "utf-8"));
          scripts.push(script);
          for (const step of script.steps || []) {
            if ((step.type === "say" || step.type === "thought") && step.characterId && step.displayName) {
              if (!characterMap.has(step.characterId)) {
                characterMap.set(step.characterId, {
                  characterId: step.characterId,
                  canonicalName: step.displayName,
                  aliases: [],
                });
              }
            }
          }
        } catch {}
      }
    }
  }

  if (scripts.length === 0) return { success: false, outputPath: "", errors: ["No scripts found"] };

  const safeName = title.replace(/[^a-zA-Z0-9一-鿿]/g, "_").replace(/_+/g, "_");
  const exportDir = path.join(projectDir, "export", safeName);

  const builder = new RenPyBuilder();
  const buildResult = await builder.build({
    projectId,
    title,
    scripts,
    characters: Array.from(characterMap.values()),
    outputDir: exportDir,
  });
  syncProjectAssetsToExport(projectDir, exportDir);
  return buildResult;
}

async function generateProjectAssets(projectId: string) {
  const projectDir = path.join(config.dataDir, "projects", projectId);
  try {
    const batch = await generateMissingProjectAssets(projectDir);
    syncProjectAssetsToAllExports(projectDir);
    return {
      success: batch.errors.length === 0,
      generated: batch.generated,
      errors: batch.errors,
    };
  } catch (err) {
    return {
      success: false,
      generated: [],
      errors: [err instanceof Error ? err.message : String(err)],
    };
  }
}
