import { Router } from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { RenPyBuilder } from "@novel2gal/export";
import { config } from "../config/index.js";
import {
  generateSingleAsset,
  generateMissingProjectAssets,
  syncProjectAssetsToExport,
  syncProjectAssetsToAllExports,
} from "../services/asset-generation-service.js";
import { sendApiError } from "../validation/errors.js";

function param(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

export function createExportRoutes() {
  const router = Router();

  // POST /projects/:id/export/renpy - Export to Ren'Py project
  router.post("/projects/:id/export/renpy", async (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const projectDir = path.join(config.dataDir, "projects", projectId);

    if (!fs.existsSync(projectDir)) {
      return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");
    }

    let projectTitle = "Untitled";
    try {
      const proj = JSON.parse(fs.readFileSync(path.join(projectDir, "project.json"), "utf-8"));
      projectTitle = proj.title || "Untitled";
    } catch {}

    const wbNameMap = new Map<string, string>();
    try {
      const wb = JSON.parse(fs.readFileSync(path.join(projectDir, "world_bible.json"), "utf-8"));
      for (const entry of Object.values<any>(wb?.characters ?? {})) {
        if (entry?.characterId && entry?.canonicalName) {
          wbNameMap.set(entry.characterId, entry.canonicalName);
        }
      }
    } catch {}

    const scenesDir = path.join(projectDir, "scenes");
    const scripts: any[] = [];
    const characterMap = new Map<string, { characterId: string; canonicalName: string; aliases: string[] }>();

    if (fs.existsSync(scenesDir)) {
      const sceneDirs = fs
        .readdirSync(scenesDir)
        .filter((d) => fs.statSync(path.join(scenesDir, d)).isDirectory())
        .sort();
      for (const sceneId of sceneDirs) {
        const scriptPath = path.join(scenesDir, sceneId, "vn_script.json");
        if (!fs.existsSync(scriptPath)) continue;
        try {
          const script = JSON.parse(fs.readFileSync(scriptPath, "utf-8"));
          scripts.push(script);
          for (const step of script.steps || []) {
            if ((step.type === "say" || step.type === "thought" || step.type === "show" || step.type === "action") && step.characterId) {
              const cid = String(step.characterId);
              const resolvedName = step.displayName || step.characterName || wbNameMap.get(cid) || cid;
              const existing = characterMap.get(cid);
              if (!existing) {
                characterMap.set(cid, {
                  characterId: cid,
                  canonicalName: resolvedName,
                  aliases: [],
                });
              } else if (existing.canonicalName === cid && resolvedName !== cid) {
                existing.canonicalName = resolvedName;
              }
            }
          }
        } catch {}
      }
    }

    if (scripts.length === 0) {
      return sendApiError(res, 400, "NO_SCRIPTS", "No VN scripts found. Run pipeline first.");
    }

    const safeName = projectTitle.replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, "_").replace(/_+/g, "_");
    const exportDir = path.join(projectDir, "export", safeName);

    const builder = new RenPyBuilder();
    const result = await builder.build({
      projectId,
      title: projectTitle,
      scripts,
      characters: Array.from(characterMap.values()),
      outputDir: exportDir,
    });

    // Sync real generated/manual images from single source of truth -> export/game/images/
    syncProjectAssetsToExport(projectDir, exportDir);

    res.json(result);
  });

  // POST /projects/:id/export/generate-assets - Generate real images into project assets dir and sync exports
  router.post("/projects/:id/export/generate-assets", async (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const projectDir = path.join(config.dataDir, "projects", projectId);

    if (!fs.existsSync(projectDir)) {
      return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");
    }

    const { type, assetId, expression, label, prompt } = req.body ?? {};

    try {
      if (type && assetId) {
        const out = await generateSingleAsset(projectDir, {
          type,
          assetId,
          expression,
          label,
          prompt,
        });
        syncProjectAssetsToAllExports(projectDir);
        return res.json({
          success: true,
          generated: [out.file],
          errors: [],
          provider: out.providerName,
          totalAssets: 1,
        });
      }

      const batch = await generateMissingProjectAssets(projectDir);
      syncProjectAssetsToAllExports(projectDir);

      if (batch.generated.length === 0 && batch.errors.length > 0) {
        return sendApiError(
          res,
          502,
          "ASSET_GENERATION_FAILED",
          batch.errors[0] ?? "图像生成失败",
          { generated: batch.generated, errors: batch.errors },
        );
      }

      res.json({
        success: batch.errors.length === 0,
        generated: batch.generated,
        errors: batch.errors,
        provider: batch.providerName,
        totalAssets: batch.generated.length + batch.errors.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "NO_IMAGE_PROVIDER") {
        return sendApiError(res, 503, "IMAGE_PROVIDER_NOT_CONFIGURED", "未配置云端生图槽位或缺少 API Key");
      }
      return sendApiError(res, 502, "ASSET_GENERATION_FAILED", msg);
    }
  });

  return router;
}