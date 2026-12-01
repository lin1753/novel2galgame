import { Router } from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import type { createDatabase } from "@novel2gal/storage";
import { SceneRepository, ProjectRepository, readSceneJson, readChapterJson, writeVisualPromptResult } from "@novel2gal/storage";
import { validateIR } from "@novel2gal/ir";
import type { VNScript, FidelityReport, NarrativeParsingResult, AttributionResult, SegmentationResult, VisualPromptResult } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import { runVisualPromptAgent, resolveProjectStyle } from "@novel2gal/agents";
import { config, resolveModelConfig } from "../config/index.js";
import { sendApiError } from "../validation/errors.js";

function param(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

export function createSceneRoutes(db: ReturnType<typeof createDatabase>, getProvider: () => LLMProvider | null) {
  const router = Router();
  const sceneRepo = new SceneRepository(db);
  const projectRepo = new ProjectRepository(db);

  // GET /projects/:id/chapters/:chapterId/scenes - List scenes for chapter
  router.get("/projects/:id/chapters/:chapterId/scenes", (req: Request, res: Response) => {
    const scenes = sceneRepo.listByChapter(param(req, "chapterId"));
    res.json(scenes);
  });

  // GET /projects/:id/scenes/:sceneId - Scene detail
  router.get("/projects/:id/scenes/:sceneId", (req: Request, res: Response) => {
    const scene = sceneRepo.getById(param(req, "sceneId"));
    if (!scene) return sendApiError(res, 404, "SCENE_NOT_FOUND", "Scene not found");
    res.json(scene);
  });

  // GET /projects/:id/scenes/:sceneId/script - VN Script
  router.get("/projects/:id/scenes/:sceneId/script", (req: Request, res: Response) => {
    const scene = sceneRepo.getById(param(req, "sceneId"));
    if (!scene) return sendApiError(res, 404, "SCENE_NOT_FOUND", "Scene not found");
    try {
      const script = readSceneJson<VNScript>(
        config.dataDir, param(req, "id"), param(req, "sceneId"), "vn_script.json"
      );
      res.json(script);
    } catch {
      sendApiError(res, 404, "SCRIPT_NOT_FOUND", "Script not found");
    }
  });

  // PUT /projects/:id/scenes/:sceneId/script - Update VN Script (enforces IR v1.1 Zod validation)
  router.put("/projects/:id/scenes/:sceneId/script", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const sceneId = param(req, "sceneId");
    const scene = sceneRepo.getById(sceneId);
    if (!scene) return sendApiError(res, 404, "SCENE_NOT_FOUND", "Scene not found");

    const rawBody = req.body;
    if (!rawBody || typeof rawBody !== "object") {
      return sendApiError(res, 400, "INVALID_VN_SCRIPT_IR", "Invalid script payload");
    }

    const candidate = {
      ...rawBody,
      sceneId,
      chapterId: rawBody.chapterId ?? scene.chapterId,
      mappingMode: rawBody.mappingMode ?? "standard",
    };

    const validation = validateIR(candidate);
    if (!validation.valid) {
      return sendApiError(
        res,
        400,
        "INVALID_VN_SCRIPT_IR",
        `VN 脚本 IR 校验失败: ${validation.errors[0]?.path ?? ""} ${validation.errors[0]?.message ?? ""}`.trim(),
        validation.errors,
      );
    }

    try {
      const sceneDir = path.join(config.dataDir, "projects", projectId, "scenes", sceneId);
      fs.mkdirSync(sceneDir, { recursive: true });

      const scriptPath = path.join(sceneDir, "vn_script.json");
      if (fs.existsSync(scriptPath)) {
        const backupPath = path.join(sceneDir, "vn_script.backup.json");
        fs.copyFileSync(scriptPath, backupPath);
      }

      fs.writeFileSync(scriptPath, JSON.stringify(candidate, null, 2), "utf-8");

      res.json({
        success: true,
        sceneId,
        stepCount: candidate.steps.length,
        warnings: validation.warnings,
      });
    } catch (err) {
      sendApiError(res, 500, "INTERNAL_ERROR", err instanceof Error ? err.message : String(err));
    }
  });

  // GET /projects/:id/scenes/:sceneId/fidelity - Fidelity Report
  router.get("/projects/:id/scenes/:sceneId/fidelity", (req: Request, res: Response) => {
    try {
      const report = readSceneJson<FidelityReport>(
        config.dataDir, param(req, "id"), param(req, "sceneId"), "fidelity_report.json"
      );
      if (!report) return sendApiError(res, 404, "FIDELITY_NOT_FOUND", "Fidelity report not found");
      res.json(report);
    } catch {
      sendApiError(res, 404, "FIDELITY_NOT_FOUND", "Fidelity report not found");
    }
  });

  // GET /projects/:id/chapters/:chapterId/narrative
  router.get("/projects/:id/chapters/:chapterId/narrative", (req: Request, res: Response) => {
    try {
      const result = readChapterJson<NarrativeParsingResult>(
        config.dataDir, param(req, "id"), param(req, "chapterId"), "narrative_units.json"
      );
      if (!result) return sendApiError(res, 404, "NARRATIVE_NOT_FOUND", "Narrative result not found");
      res.json(result);
    } catch {
      sendApiError(res, 404, "NARRATIVE_NOT_FOUND", "Narrative result not found");
    }
  });

  // GET /projects/:id/chapters/:chapterId/attribution
  router.get("/projects/:id/chapters/:chapterId/attribution", (req: Request, res: Response) => {
    try {
      const result = readChapterJson<AttributionResult>(
        config.dataDir, param(req, "id"), param(req, "chapterId"), "attributed_units.json"
      );
      if (!result) return sendApiError(res, 404, "ATTRIBUTION_NOT_FOUND", "Attribution result not found");
      res.json(result);
    } catch {
      sendApiError(res, 404, "ATTRIBUTION_NOT_FOUND", "Attribution result not found");
    }
  });

  // GET /projects/:id/chapters/:chapterId/segmentation
  router.get("/projects/:id/chapters/:chapterId/segmentation", (req: Request, res: Response) => {
    try {
      const result = readChapterJson<SegmentationResult>(
        config.dataDir, param(req, "id"), param(req, "chapterId"), "segmentation.json"
      );
      if (!result) return sendApiError(res, 404, "SEGMENTATION_NOT_FOUND", "Segmentation result not found");
      res.json(result);
    } catch {
      sendApiError(res, 404, "SEGMENTATION_NOT_FOUND", "Segmentation result not found");
    }
  });

  // GET /projects/:id/scenes/:sceneId/visual-prompt
  router.get("/projects/:id/scenes/:sceneId/visual-prompt", (req: Request, res: Response) => {
    try {
      const result = readSceneJson<VisualPromptResult>(
        config.dataDir, param(req, "id"), param(req, "sceneId"), "visual_prompt.json"
      );
      if (!result) return sendApiError(res, 404, "VISUAL_PROMPT_NOT_FOUND", "Visual prompt not found");
      res.json(result);
    } catch {
      sendApiError(res, 404, "VISUAL_PROMPT_NOT_FOUND", "Visual prompt not found");
    }
  });

  // POST /projects/:id/scenes/:sceneId/visual-prompt/run
  const handleRunVisualPrompt = async (req: Request, res: Response) => {
    const provider = getProvider();
    if (!provider) {
      return sendApiError(res, 503, "LLM_PROVIDER_NOT_CONFIGURED", "LLM provider not configured");
    }
    const projectId = param(req, "id");
    const sceneId = param(req, "sceneId");
    const scene = sceneRepo.getById(sceneId);
    if (!scene) return sendApiError(res, 404, "SCENE_NOT_FOUND", "Scene not found");

    try {
      const attrResult = readChapterJson<AttributionResult>(
        config.dataDir, projectId, scene.chapterId, "attributed_units.json"
      );
      if (!attrResult) return sendApiError(res, 400, "MISSING_ATTRIBUTION", "Attribution result not found for this chapter");

      const segResult = readChapterJson<SegmentationResult>(
        config.dataDir, projectId, scene.chapterId, "segmentation.json"
      );
      const sceneObj = segResult?.scenes?.find((s) => s.sceneId === sceneId);
      const unitIds = sceneObj?.unitIds ?? [];
      const sceneUnits = attrResult.units.filter((u) => unitIds.includes(u.unitId));
      if (sceneUnits.length === 0) return sendApiError(res, 400, "EMPTY_SCENE_UNITS", "No units found for this scene");

      const project = projectRepo.getById(projectId);
      const styleTemplate =
        req.body.styleTemplate ??
        resolveProjectStyle(project, sceneUnits.map((u) => u.originalText ?? "").join("\n").slice(0, 2000)).styleTemplate;
      const resolvedTextModel = resolveModelConfig("text").model;
      const model = req.body.model ?? project?.config?.defaultTextModel ?? resolvedTextModel;

      const result = await runVisualPromptAgent(
        {
          sceneId,
          chapterId: scene.chapterId,
          scene: sceneObj ?? {
            sceneId,
            chapterId: scene.chapterId,
            indexInChapter: 0,
            unitIds,
            startUnitId: unitIds[0] ?? "",
            endUnitId: unitIds[unitIds.length - 1] ?? "",
          },
          units: sceneUnits,
          characters: attrResult.characters,
          styleTemplate,
        },
        provider,
        model,
      );

      if (!result.success || !result.data) {
        return sendApiError(res, 500, "VISUAL_PROMPT_FAILED", result.errorMessage ?? "Visual prompt failed");
      }

      writeVisualPromptResult(config.dataDir, projectId, sceneId, result.data);
      res.json(result.data);
    } catch (err) {
      sendApiError(res, 500, "INTERNAL_ERROR", err instanceof Error ? err.message : String(err));
    }
  };

  router.post("/projects/:id/scenes/:sceneId/visual-prompt/run", handleRunVisualPrompt);
  router.post("/projects/:id/scenes/:sceneId/visual-prompt", handleRunVisualPrompt);

  // PATCH /projects/:id/scenes/:sceneId/visual-prompt
  router.patch("/projects/:id/scenes/:sceneId/visual-prompt", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const sceneId = param(req, "sceneId");

    try {
      const existing = readSceneJson<VisualPromptResult>(config.dataDir, projectId, sceneId, "visual_prompt.json");
      if (!existing) return sendApiError(res, 404, "VISUAL_PROMPT_NOT_FOUND", "Visual prompt result not found");

      const { characterId, finalPrompt, backgroundFinalPrompt } = req.body ?? {};

      if (characterId && finalPrompt !== undefined) {
        const cp = existing.characterPrompts.find((c) => c.characterId === characterId);
        if (cp) {
          cp.finalPrompt = finalPrompt;
          if ((cp as any).promptPack) {
            (cp as any).promptPack.finalPrompt = finalPrompt;
            (cp as any).promptPack.appearancePrompt = finalPrompt;
          }
        }
      }

      if (backgroundFinalPrompt !== undefined && existing.backgroundPrompt) {
        existing.backgroundPrompt.finalPrompt = backgroundFinalPrompt;
        (existing.backgroundPrompt as any).description = backgroundFinalPrompt;
      }

      writeVisualPromptResult(config.dataDir, projectId, sceneId, existing);
      res.json(existing);
    } catch (err) {
      sendApiError(res, 500, "INTERNAL_ERROR", err instanceof Error ? err.message : String(err));
    }
  });

  return router;
}
