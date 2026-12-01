import { Router } from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { IMAGE_PROVIDER_CATALOG, type ImageGenerationRequest } from "@novel2gal/providers";
import { config } from "../config/index.js";
import { resolveActiveImageProvider } from "../services/asset-generation-service.js";
import { sendApiError } from "../validation/errors.js";

export function createImageRoutes() {
  const router = Router();

  // POST /images/generate - Generate image from prompt via active imageCloud slot
  router.post("/generate", async (req: Request, res: Response) => {
    const resolved = resolveActiveImageProvider();
    if (!resolved) {
      return sendApiError(res, 503, "IMAGE_PROVIDER_NOT_CONFIGURED", "未配置云端生图槽位 (缺少连接或 API Key)");
    }

    const request: ImageGenerationRequest = {
      prompt: req.body?.prompt,
      negativePrompt: req.body?.negativePrompt,
      width: req.body?.width,
      height: req.body?.height,
      aspectRatio: req.body?.aspectRatio,
      numImages: req.body?.numImages ?? 1,
      model: req.body?.model ?? (resolved.model || undefined),
      style: req.body?.style,
      seed: req.body?.seed,
    };

    if (!request.prompt || typeof request.prompt !== "string") {
      return sendApiError(res, 400, "VALIDATION_ERROR", "prompt is required");
    }

    try {
      const result = await resolved.provider.generateImage(request);

      const projectId = req.body?.projectId;
      const sceneId = req.body?.sceneId;
      if (projectId && sceneId && result.images[0]?.base64) {
        const imgDir = path.join(config.dataDir, "projects", projectId, "preview", sceneId);
        fs.mkdirSync(imgDir, { recursive: true });
        for (let i = 0; i < result.images.length; i++) {
          const img = result.images[i];
          if (img.base64) {
            const fileName = `generated_${Date.now()}_${i}.png`;
            fs.writeFileSync(path.join(imgDir, fileName), Buffer.from(img.base64, "base64"));
            img.metadata = { ...(img.metadata ?? {}), savedPath: path.join(imgDir, fileName) };
          }
        }
      }

      res.json(result);
    } catch (err) {
      sendApiError(res, 502, "IMAGE_PROVIDER_ERROR", err instanceof Error ? err.message : String(err));
    }
  });

  // GET /images/providers - List registered image providers from catalog
  router.get("/providers", (_req: Request, res: Response) => {
    res.json({
      providers: IMAGE_PROVIDER_CATALOG.map((item) => ({
        name: item.providerKind,
        displayName: item.displayName,
        defaultBaseUrl: item.defaultBaseUrl,
        models: item.recommendedModels,
        capabilities: item.capabilities,
      })),
    });
  });

  return router;
}
