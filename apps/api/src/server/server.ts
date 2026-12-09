import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import { createDatabase, checkDatabaseIntegrity } from "@novel2gal/storage";
import { REPO_ROOT } from "../config/index.js";
import { createProjectRoutes } from "../routes/projects.js";
import { createSceneRoutes } from "../routes/scenes.js";
import { createConfigRoutes } from "../routes/config.js";
import { createProgressRoutes } from "../routes/progress.js";
import { createExportRoutes } from "../routes/export.js";
import { createAutoExportRoutes } from "../routes/auto-export.js";
import { createAssetRoutes } from "../routes/assets.js";
import type { LLMProvider } from "@novel2gal/providers";

export interface CreateServerOptions {
  workbenchDistDir?: string;
  serveStatic?: boolean;
}

export function createServer(
  db: ReturnType<typeof createDatabase>,
  provider: LLMProvider | null,
  setProvider?: (p: LLMProvider) => void,
  options?: CreateServerOptions,
) {
  const app = express();

  // Use a getter so routes always see the current provider after switching
  const getProvider = (): LLMProvider | null => provider;
  const wrappedSetProvider = setProvider
    ? (p: LLMProvider) => { provider = p; setProvider(p); }
    : undefined;

  app.use(cors({
    origin: ["http://localhost:5173", "http://localhost:5174"],
    credentials: true,
  }));
  app.use(express.json({ limit: "10mb" }));

  // Standalone single-port SPA hosting (used by `n2g start` / `node apps/api/dist/index.js`)
  const workbenchDistDir =
    options?.workbenchDistDir ??
    process.env.WORKBENCH_DIST_DIR ??
    path.join(REPO_ROOT, "apps", "workbench", "dist");
  const indexHtmlPath = path.join(workbenchDistDir, "index.html");
  const staticEnabled =
    (options?.serveStatic ?? process.env.SERVE_STATIC !== "0") &&
    fs.existsSync(indexHtmlPath);

  if (staticEnabled) {
    app.use(express.static(workbenchDistDir, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== "GET") return next();
      if (req.path === "/api" || req.path.startsWith("/api/") || req.path === "/health") {
        return next();
      }
      const accept = String(req.headers.accept ?? "");
      const wantsHtml = req.path === "/" || accept.includes("text/html");
      if (wantsHtml && !path.extname(req.path)) {
        return res.sendFile(indexHtmlPath);
      }
      next();
    });
  }

  // Strip /api prefix so single-port production UI requests share identical routes with Vite dev proxy
  app.use((req, _res, next) => {
    if (req.url === "/api" || req.url.startsWith("/api/") || req.url.startsWith("/api?")) {
      req.url = req.url.slice(4) || "/";
    }
    next();
  });

  // Timeout policy (acceptance item 2, 2026-10-07) — three tiers:
  // 1. SSE /progress streams are long-lived by design: exempt (0 = no cap)
  //    and kept alive by the 20s heartbeat in routes/progress.ts, so a
  //    multi-hour pipeline never severs an idle event stream.
  // 2. Image/video generation + export + consistency/visual-prompt runs can
  //    legitimately take many minutes: 15 min per request.
  // 3. Everything else keeps the 5-minute global default.
  // The chapter pipeline itself is background + SSE, not a long HTTP request.
  const isProgressSse = (req: { path: string; method: string }): boolean =>
    req.method === "GET" && /^\/projects\/[^/]+\/progress$/.test(req.path);
  const longRouteTimeoutMs = (req: { path: string; method: string }): number | null => {
    if (req.method !== "POST") return null;
    const p = req.path;
    if (p === "/config/test-image" || p === "/config/preflight") return 15 * 60_000;
    if (p.startsWith("/projects/") && (
      p.endsWith("/export/renpy") || p.endsWith("/export/generate-assets") ||
      p.endsWith("/assets/generate") || p.endsWith("/assets/generate-character-set") || p.endsWith("/assets/upload") ||
      p.endsWith("/visual-prompt/run") || p.endsWith("/visual-prompt") ||
      p.endsWith("/consistency/run") || p.endsWith("/world-bible/run")
    )) return 15 * 60_000;
    return null;
  };
  app.use((req, res, next) => {
    if (isProgressSse(req)) {
      req.setTimeout(0); // no idle cap on the event stream; heartbeat keeps it alive
      res.setTimeout(0);
    } else {
      const longMs = longRouteTimeoutMs(req);
      req.setTimeout(longMs ?? 300_000);
      res.setTimeout(longMs ?? 300_000);
    }
    next();
  });

  // Project CRUD + pipeline routes
  app.use("/projects", createProjectRoutes(db, getProvider));

  // Scene, chapter result routes
  app.use("/", createSceneRoutes(db, getProvider));

  // Config routes
  app.use("/config", createConfigRoutes(getProvider, wrappedSetProvider));

  // Export routes
  app.use("/", createExportRoutes());

  // Auto-export routes (one-click full pipeline)
  app.use("/", createAutoExportRoutes(db, getProvider));

  // SSE progress routes
  app.use("/", createProgressRoutes());

  // Asset management routes
  app.use("/", createAssetRoutes());

  // GET /health — includes live DB integrity (2026-10-07 app.db incident).
  // Cached 60s: quick_check on a large DB is not free, and /health is polled.
  // Corruption returns 503 with the detail so ops notice immediately instead
  // of debugging later query failures.
  let healthCache: { at: number; body: Record<string, unknown>; status: number } | null = null;
  app.get("/health", (_req, res) => {
    if (healthCache && Date.now() - healthCache.at < 60_000) {
      res.status(healthCache.status).json(healthCache.body);
      return;
    }
    let db_status: Record<string, unknown>;
    try {
      const integrity = checkDatabaseIntegrity(db);
      db_status = integrity.ok
        ? { integrity: "ok" }
        : { integrity: "corrupt", detail: integrity.detail };
    } catch (err) {
      db_status = { integrity: "corrupt", detail: err instanceof Error ? err.message : String(err) };
    }
    const body = { status: "ok", timestamp: new Date().toISOString(), db: db_status };
    const status = (db_status as { integrity: string }).integrity === "corrupt" ? 503 : 200;
    healthCache = { at: Date.now(), body, status };
    res.status(status).json(body);
  });

  // Express 4 global error handler so uncaught sync/middleware errors return JSON cleanly
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error("[API Unhandled Error]", err);
    if (res.headersSent) return;
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message } });
  });

  return app;
}
