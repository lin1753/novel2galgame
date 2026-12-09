import { Router } from "express";
import type { Request, Response } from "express";
import multer from "multer";
import { v4 as uuid } from "uuid";
import fs from "node:fs";
import path from "node:path";
import type { ProjectState } from "@novel2gal/core";
import {
  createDatabase,
  ProjectRepository,
  ChapterRepository,
  SceneRepository,
  TaskRepository,
  writeProjectState,
  initProjectDirs,
} from "@novel2gal/storage";
import { createDefaultConfig } from "../orchestrator/index.js";
import { config } from "../config/index.js";
import { reindexAllProjects, reindexProject } from "../services/reindex-service.js";
import { parseBody, CreateProjectBodySchema } from "../validation/schemas.js";
import { sendApiError } from "../validation/errors.js";
import type { LLMProvider } from "@novel2gal/providers";
import { readRunManifest } from "@novel2gal/pipeline";
import { registerProjectChapterRoutes, type ProjectRouteContext } from "./project-chapters.js";
import { registerProjectBibleRoutes } from "./project-bible.js";

function param(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const SAFE_PROJECT_ID = /^[a-zA-Z0-9_-]+$/;

// Track running pipelines for cancellation
const runningPipelines = new Map<string, AbortController>();

export function createProjectRoutes(
  db: Awaited<ReturnType<typeof createDatabase>>,
  getProvider: () => LLMProvider | null,
) {
  const router = Router();
  const projectRepo = new ProjectRepository(db);
  const chapterRepo = new ChapterRepository(db);
  const sceneRepo = new SceneRepository(db);
  const taskRepo = new TaskRepository(db);

  function now() {
    return new Date().toISOString();
  }

  // ── Startup crash recovery ──
  const crashedRuns = db
    .prepare("UPDATE pipeline_runs SET status='crashed', finished_at=? WHERE status='running'")
    .run(now());
  if (crashedRuns.changes > 0) {
    console.log(`[Startup] Marked ${crashedRuns.changes} dangling pipeline runs as crashed`);
  }
  const crashedChapters = db
    .prepare("UPDATE chapters SET status='crashed', current_task_id = NULL, last_error = 'Server restarted; pipeline crashed', updated_at=? WHERE status='running'")
    .run(now());
  if (crashedChapters.changes > 0) {
    console.log(`[Startup] Marked ${crashedChapters.changes} dangling chapters as crashed`);
  }

  function chapterStats(projectId: string, chapterId: string) {
    const m = readRunManifest(config.dataDir, projectId, chapterId);
    return {
      stagesRun: m?.stagesRun ?? 0,
      stagesCached: m?.stagesCached ?? 0,
      stagesDegraded: m?.stagesDegraded ?? 0,
      tokens: m?.tokens ?? { prompt: 0, completion: 0 },
    };
  }

  // POST /projects/reindex - Rebuild SQLite index from disk files across all projects
  router.post("/reindex", (_req: Request, res: Response) => {
    try {
      const result = reindexAllProjects(db, config.dataDir);
      res.json({ success: true, ...result });
    } catch (err) {
      sendApiError(res, 500, "REINDEX_FAILED", err instanceof Error ? err.message : String(err));
    }
  });

  // POST /projects/:id/reindex - Rebuild SQLite index for a single project
  router.post("/:id/reindex", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    try {
      const result = reindexProject(db, config.dataDir, projectId);
      res.json({ success: true, projectId, ...result });
    } catch (err) {
      sendApiError(res, 404, "REINDEX_FAILED", err instanceof Error ? err.message : String(err));
    }
  });

  // POST /projects - Create project
  router.post("/", (req: Request, res: Response) => {
    const body = parseBody(CreateProjectBodySchema, req, res);
    if (!body) return;
    const projectId = `project_${uuid().replace(/-/g, "").slice(0, 12)}`;
    const ts = new Date().toISOString();
    const project: ProjectState = {
      projectId,
      title: body.title ?? "Untitled",
      sourceFileName: "",
      sourceFilePath: "",
      status: "created",
      config: { ...createDefaultConfig(), ...(body.config as any) },
      totalChapters: 0,
      readyChapters: 0,
      failedChapters: 0,
      createdAt: ts,
      updatedAt: ts,
    };
    projectRepo.create(project);
    initProjectDirs(config.dataDir, projectId);
    writeProjectState(config.dataDir, project);
    res.status(201).json(project);
  });

  // GET /projects - List projects
  router.get("/", (_req: Request, res: Response) => {
    res.json(projectRepo.list());
  });

  // GET /projects/:id - Get project
  router.get("/:id", (req: Request, res: Response) => {
    const project = projectRepo.getById(param(req, "id"));
    if (!project) return res.status(404).json({ error: "Project not found" });
    res.json(project);
  });

  // PUT /projects/:id/config — Update project config
  router.put("/:id/config", (req: Request, res: Response) => {
    const project = projectRepo.getById(param(req, "id"));
    if (!project) return res.status(404).json({ error: "Project not found" });
    const newConfig = { ...project.config, ...req.body };
    projectRepo.updateConfig(param(req, "id"), newConfig);
    writeProjectState(config.dataDir, { ...project, config: newConfig, updatedAt: new Date().toISOString() });
    res.json({ config: newConfig });
  });

  // DELETE /projects/:id - Delete project
  router.delete("/:id", async (req: Request, res: Response) => {
    const projectId = param(req, "id");
    if (!SAFE_PROJECT_ID.test(projectId)) {
      res.status(400).json({ error: "Invalid project ID" });
      return;
    }

    try {
      for (const ch of chapterRepo.listByProject(projectId)) {
        runningPipelines.get(ch.chapterId)?.abort();
        runningPipelines.delete(ch.chapterId);
      }
    } catch {}

    projectRepo.delete(projectId);

    try {
      const projDir = path.join(config.dataDir, "projects", projectId);
      const cacheDir = path.join(config.dataDir, "cache", projectId);
      const rmOpts = { recursive: true, force: true, maxRetries: 3, retryDelay: 500 };

      if (fs.existsSync(projDir)) {
        await fs.promises.rm(projDir, rmOpts);
      }
      if (fs.existsSync(cacheDir)) {
        await fs.promises.rm(cacheDir, rmOpts);
      }
    } catch (e) {
      console.warn("[Project] Disk clean on delete warning:", e);
    }

    res.status(204).send();
  });

  // POST /projects/:id/import - Import txt file
  router.post("/:id/import", upload.single("file"), (req: Request, res: Response) => {
    const project = projectRepo.getById(param(req, "id"));
    if (!project) return res.status(404).json({ error: "Project not found" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const destDir = path.join(config.dataDir, "projects", param(req, "id"), "raw");
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, "novel.txt");

    const rawBuf = req.file.buffer;
    const asUtf8 = rawBuf.toString("utf-8").replace(/^\uFEFF/, "");
    const utf8HasReplacement = asUtf8.includes("\uFFFD");
    const cjkCount = (asUtf8.match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (!utf8HasReplacement && cjkCount > asUtf8.length * 0.05) {
      fs.writeFileSync(destPath, asUtf8, "utf-8");
    } else {
      const decoded = new TextDecoder("gb18030").decode(rawBuf).replace(/^\uFEFF/, "");
      const gbCjk = (decoded.match(/[\u4e00-\u9fff]/g) ?? []).length;
      if (gbCjk > decoded.length * 0.05) {
        fs.writeFileSync(destPath, decoded, "utf-8");
        console.log(`[Import] GB18030→UTF-8: ${gbCjk} CJK chars`);
      } else {
        fs.writeFileSync(destPath, rawBuf);
      }
    }

    const rawName = (req.body.displayName as string) || req.file.originalname;
    let originalName = rawName;
    if (!req.body.displayName) {
      try {
        const fixed = Buffer.from(rawName, "latin1").toString("utf-8");
        if (!fixed.includes("\uFFFD")) originalName = fixed;
      } catch { /* keep raw */ }
    }

    project.sourceFileName = originalName;
    project.sourceFilePath = destPath;
    const mojibakeHits: string[] = [];
    if (originalName.includes("\uFFFD")) mojibakeHits.push(`sourceFileName 含 U+FFFD（上传文件名疑似乱码）`);
    if (!project.title || project.title === "Untitled") {
      const fromFile = originalName.replace(/\.[^.]*$/, "");
      if (fromFile && !fromFile.includes("\uFFFD")) {
        project.title = fromFile;
      } else if (fromFile) {
        mojibakeHits.push(`文件名回填标题跳过（含 U+FFFD，保留 Untitled）`);
      }
    }
    writeProjectState(config.dataDir, project);
    projectRepo.updateStatus(param(req, "id"), "created");
    db.prepare("UPDATE projects SET title = ?, source_file_name = ?, source_file_path = ?, updated_at = ? WHERE project_id = ?")
      .run(project.title, originalName, destPath, new Date().toISOString(), param(req, "id"));

    res.json({ message: "File imported", path: destPath, ...(mojibakeHits.length > 0 ? { encodingWarning: mojibakeHits } : {}) });
  });

  const ctx: ProjectRouteContext = {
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
  };
  registerProjectChapterRoutes(ctx);
  registerProjectBibleRoutes(ctx);

  return router;
}
