import { Router } from "express";
import type { Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import { config } from "../config/index.js";
import { readManifest, writeManifest, sanitizeBackgroundDescription } from "@novel2gal/asset";
import {
  sanitizeAssetId,
  generateSingleAsset,
  generateCharacterSetForProject,
  saveUploadedAsset,
  ensureProjectManifest,
} from "../services/asset-generation-service.js";
import { sendApiError } from "../validation/errors.js";
import {
  parseBody,
  AssetGenerateBodySchema,
  AssetGenerateCharSetBodySchema,
  AssetPromptBodySchema,
} from "../validation/schemas.js";

const assetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

function param(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

/** Scan all VN scripts and WorldBible v2.0 to discover backgrounds, characters, and their scene usage */
function scanProjectAssets(projectDir: string) {
  const bgMap = new Map<string, { id: string; label: string; prompt?: string }>();
  const charMap = new Map<string, { id: string; name: string; expressions: Set<string>; basePrompt?: string }>();
  const bgScenes = new Map<string, string[]>();
  const charScenes = new Map<string, string[]>();

  const globalProfilesPath = path.join(projectDir, "character_profiles.json");
  let globalProfiles: any = {};
  if (fs.existsSync(globalProfilesPath)) {
    try {
      globalProfiles = JSON.parse(fs.readFileSync(globalProfilesPath, "utf-8"));
    } catch {}
  }

  const worldBiblePath = path.join(projectDir, "world_bible.json");
  let worldBible: any = null;
  const cameoIds = new Set<string>();
  const cameoNames = new Set<string>();
  if (fs.existsSync(worldBiblePath)) {
    try {
      worldBible = JSON.parse(fs.readFileSync(worldBiblePath, "utf-8"));
      for (const ch of Object.values<any>(worldBible?.characters ?? {})) {
        if (ch?.roleTier === "cameo") {
          if (ch?.characterId) cameoIds.add(ch.characterId);
          if (ch?.canonicalName) cameoNames.add(ch.canonicalName);
          if (Array.isArray(ch?.aliases)) {
            for (const al of ch.aliases) {
              if (typeof al === "string" && al.trim()) cameoNames.add(al.trim());
            }
          }
        }
      }
    } catch {}
  }

  const scenesDir = path.join(projectDir, "scenes");
  if (fs.existsSync(scenesDir)) {
    const nameToCanonicalId = new Map<string, string>();

    for (const sceneId of fs.readdirSync(scenesDir)) {
      const scriptPath = path.join(scenesDir, sceneId, "vn_script.json");
      const vpPath = path.join(scenesDir, sceneId, "visual_prompt.json");

      if (!fs.existsSync(scriptPath)) continue;

      let vpData: any = null;
      if (fs.existsSync(vpPath)) {
        try {
          vpData = JSON.parse(fs.readFileSync(vpPath, "utf-8"));
        } catch {}
      }

      try {
        let raw = fs.readFileSync(scriptPath, "utf-8");
        if (raw.charCodeAt(0) === 0xfeff) {
          raw = raw.slice(1);
        }
        const script = JSON.parse(raw);
        for (const step of script.steps || []) {
          if (step.type === "bg" && step.backgroundId) {
            if (!bgMap.has(step.backgroundId)) {
              bgMap.set(step.backgroundId, {
                id: step.backgroundId,
                label: step.backgroundLabel || step.backgroundId.replace(/_/g, " "),
              });
            }
            if (vpData?.backgroundPrompt?.finalPrompt) {
              bgMap.get(step.backgroundId)!.prompt = vpData.backgroundPrompt.finalPrompt;
            }
            if (!bgScenes.has(step.backgroundId)) bgScenes.set(step.backgroundId, []);
            if (!bgScenes.get(step.backgroundId)!.includes(sceneId)) {
              bgScenes.get(step.backgroundId)!.push(sceneId);
            }
          }
          if ((step.type === "show" || step.type === "say" || step.type === "thought") && step.characterId) {
            const charName = step.displayName || step.characterId;
            let resolvedId = step.characterId;
            const charNameMatches = (prof: any) =>
              prof.canonicalName === charName ||
              (Array.isArray(prof.aliasSet) && prof.aliasSet.includes(charName));

            if (globalProfiles[step.characterId]) {
              resolvedId = step.characterId;
            } else {
              const matchedProfEntry = Object.entries(globalProfiles).find(([, prof]: [string, any]) =>
                charNameMatches(prof),
              );
              if (matchedProfEntry) {
                resolvedId = matchedProfEntry[0];
              } else {
                if (!nameToCanonicalId.has(charName)) {
                  nameToCanonicalId.set(charName, step.characterId);
                }
                resolvedId = nameToCanonicalId.get(charName) ?? step.characterId;
              }
            }
            const canonicalId = resolvedId;
            if (cameoIds.has(canonicalId) || cameoIds.has(step.characterId) || cameoNames.has(charName)) {
              continue;
            }

            if (!charMap.has(canonicalId)) {
              const canonicalName = globalProfiles[canonicalId]?.canonicalName || charName;
              charMap.set(canonicalId, { id: canonicalId, name: canonicalName, expressions: new Set() });
            }

            const globalProfile = globalProfiles[canonicalId] || globalProfiles[step.characterId];
            if (!charMap.get(canonicalId)!.basePrompt) {
              if (vpData?.characterPrompts) {
                const charVp = vpData.characterPrompts.find((c: any) => c.characterId === step.characterId);
                if (charVp?.finalPrompt) {
                  charMap.get(canonicalId)!.basePrompt = charVp.finalPrompt;
                }
              } else if (globalProfile?.basePrompt) {
                charMap.get(canonicalId)!.basePrompt = globalProfile.basePrompt;
              }
            }

            if (step.type === "show" && step.expression) {
              charMap.get(canonicalId)!.expressions.add(step.expression);
            }
            if (!charScenes.has(canonicalId)) charScenes.set(canonicalId, []);
            if (!charScenes.get(canonicalId)!.includes(sceneId)) {
              charScenes.get(canonicalId)!.push(sceneId);
            }
          }
        }
      } catch (e) {
        console.warn(`[Assets] Failed to parse ${scriptPath}:`, (e as Error).message);
      }
    }
  }

  // Merge WorldBible v2.0 locations & non-cameo characters so Art Studio can preview/pre-generate before scenes run
  // WorldBible visualSpec always overrides legacy character_profiles / older un-locked prompts for consistent 2D anime style.
  if (worldBible) {
    for (const loc of Object.values<any>(worldBible.locations ?? {})) {
      if (!loc?.locationId) continue;
      const cleanDesc = loc.visualDescription ? sanitizeBackgroundDescription(loc.visualDescription) : "";
      const wbBgPrompt = cleanDesc
        ? `2D Japanese anime visual novel background illustration, clean crisp architectural ink lineart, ${cleanDesc}, no readable text, no humans, panoramic framing.`
        : undefined;
      if (!bgMap.has(loc.locationId)) {
        bgMap.set(loc.locationId, {
          id: loc.locationId,
          label: loc.canonicalName || loc.locationId,
          prompt: wbBgPrompt,
        });
      } else if (wbBgPrompt && !bgMap.get(loc.locationId)!.prompt) {
        bgMap.get(loc.locationId)!.prompt = wbBgPrompt;
      }
    }
    for (const ch of Object.values<any>(worldBible.characters ?? {})) {
      if (!ch?.characterId || ch.roleTier === "cameo") continue;
      const spec = ch.visualSpec;
      const wbPrompt = spec
        ? `2D Japanese anime visual novel character sprite, clean fine ink lineart, flat cel shading, thigh-up cowboy shot, ${spec.hair}, ${spec.eyes}, ${spec.faceAndBuild}, ${spec.defaultOutfit}, isolated on pure solid white background.`
        : undefined;
      if (!charMap.has(ch.characterId)) {
        charMap.set(ch.characterId, {
          id: ch.characterId,
          name: ch.canonicalName || ch.characterId,
          expressions: new Set(["neutral"]),
          ...(wbPrompt ? { basePrompt: wbPrompt } : {}),
        });
      } else {
        const existing = charMap.get(ch.characterId)!;
        if (existing.expressions.size === 0) existing.expressions.add("neutral");
        if (wbPrompt) existing.basePrompt = wbPrompt;
      }
    }
  }

  return {
    backgrounds: bgMap,
    characters: charMap,
    sceneUsage: { backgrounds: bgScenes, characters: charScenes },
  };
}

export function createAssetRoutes() {
  const router = Router();

  // GET /projects/:id/assets - List all assets from VN scripts + disk
  router.get("/projects/:id/assets", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const projectDir = path.join(config.dataDir, "projects", projectId);
    const assetDir = path.join(projectDir, "assets", "images");

    const { backgrounds: bgFromScripts, characters: charFromScripts, sceneUsage } =
      scanProjectAssets(projectDir);

    const bgDir = path.join(assetDir, "bg");
    const charDir = path.join(assetDir, "char");
    const manifest = readManifest(projectDir) as any;

    const backgrounds = Array.from(bgFromScripts.values()).map((bg) => {
      const safeId = sanitizeAssetId(bg.id);
      const pngExists = fs.existsSync(path.join(bgDir, `${safeId}.png`));
      const svgExists = fs.existsSync(path.join(bgDir, `${safeId}.svg`));
      const mEntry = manifest?.assets?.background?.[bg.id];
      return {
        id: bg.id,
        label: bg.label,
        file: `${safeId}.png`,
        status: pngExists
          ? mEntry?.status === "manual"
            ? "manual"
            : "generated"
          : svgExists
            ? "placeholder"
            : "missing",
        prompt: mEntry?.prompt ?? bg.prompt ?? null,
      };
    });

    const characters = Array.from(charFromScripts.values()).map((ch) => {
      const safeId = sanitizeAssetId(ch.id);
      const charDiskDir = path.join(charDir, safeId);
      const mChar = manifest?.assets?.character?.[ch.id];

      const expressions = Array.from(ch.expressions).map((expr) => {
        const exprSafe = sanitizeAssetId(expr);
        const pngExists = fs.existsSync(path.join(charDiskDir, `${exprSafe}.png`));
        const svgExists = fs.existsSync(path.join(charDiskDir, `${exprSafe}.svg`));
        const mExpr = mChar?.expressions?.[expr];
        const has2DManifestPrompt =
          typeof mExpr?.prompt === "string" &&
          (/2d\s*(japanese\s*)?anime|cel shading/i.test(mExpr.prompt) || mExpr?.status === "manual");
        const preferredPrompt = has2DManifestPrompt
          ? mExpr.prompt
          : ch.basePrompt
            ? expr === "default" || expr === "neutral"
              ? ch.basePrompt
              : `${ch.basePrompt}, facial expression: ${expr}`
            : (mExpr?.prompt ?? null);
        return {
          expression: expr,
          file: `${safeId}/${exprSafe}.png`,
          status: pngExists
            ? mExpr?.status === "manual"
              ? "manual"
              : "generated"
            : svgExists
              ? "placeholder"
              : "missing",
          prompt: preferredPrompt,
        };
      });

      if (expressions.length === 0 || fs.existsSync(path.join(charDiskDir, "default.png"))) {
        if (!expressions.find((e) => e.expression === "default")) {
          const pngExists = fs.existsSync(path.join(charDiskDir, "default.png"));
          const svgExists = fs.existsSync(path.join(charDiskDir, "default.svg"));
          const mExpr = mChar?.expressions?.default;
          expressions.unshift({
            expression: "default",
            file: `${safeId}/default.png`,
            status: pngExists
              ? mExpr?.status === "manual"
                ? "manual"
                : "generated"
              : svgExists
                ? "placeholder"
                : "missing",
            prompt: mExpr?.prompt ?? ch.basePrompt ?? null,
          });
        }
      }
      return { id: ch.id, name: ch.name, expressions };
    });

    res.json({
      backgrounds,
      characters,
      sceneUsage: {
        backgrounds: Object.fromEntries(sceneUsage.backgrounds),
        characters: Object.fromEntries(sceneUsage.characters),
      },
      manifest: manifest ?? null,
    });
  });

  // POST /projects/:id/assets/generate - Generate/regenerate a specific asset
  router.post("/projects/:id/assets/generate", async (req: Request, res: Response) => {
    const body = parseBody(AssetGenerateBodySchema, req, res);
    if (!body) return;

    const projectId = param(req, "id");
    const projectDir = path.join(config.dataDir, "projects", projectId);

    try {
      const result = await generateSingleAsset(projectDir, body);
      res.json({
        success: true,
        type: body.type,
        id: body.assetId,
        expression: body.expression,
        file: result.file,
        provider: result.providerName,
      });
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "SKIP_UNKNOWN_CHARACTER") {
        return res.status(200).json({ success: true, skipped: true, message: "Skipped unknown character" });
      }
      if (msg === "NO_IMAGE_PROVIDER") {
        return sendApiError(res, 503, "IMAGE_PROVIDER_NOT_CONFIGURED", "未配置云端生图槽位或缺少 API Key");
      }
      return sendApiError(res, 502, "IMAGE_PROVIDER_ERROR", msg);
    }
  });

  // POST /projects/:id/assets/generate-character-set - Generate all expressions of a character together (Track A ref-edit or Track B 2x2 grid)
  router.post("/projects/:id/assets/generate-character-set", async (req: Request, res: Response) => {
    const body = parseBody(AssetGenerateCharSetBodySchema, req, res);
    if (!body) return;

    const projectId = param(req, "id");
    const projectDir = path.join(config.dataDir, "projects", projectId);

    try {
      const result = await generateCharacterSetForProject(projectDir, body.characterId, {
        regenerateAll: body.regenerateAll,
      });
      res.json({
        success: result.errors.length === 0 || result.generated.length > 0,
        characterId: body.characterId,
        track: result.track,
        generated: result.generated,
        errors: result.errors,
        provider: result.providerName,
      });
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === "NO_IMAGE_PROVIDER") {
        return sendApiError(res, 503, "IMAGE_PROVIDER_NOT_CONFIGURED", "未配置云端生图槽位或缺少 API Key");
      }
      if (msg.startsWith("CHARACTER_NOT_FOUND")) {
        return sendApiError(res, 404, "CHARACTER_NOT_FOUND", `未找到角色 ${body.characterId} 的表情清单`);
      }
      return sendApiError(res, 502, "IMAGE_PROVIDER_ERROR", msg);
    }
  });

  // POST /projects/:id/assets/upload - Replace an asset with a locally uploaded image
  router.post(
    "/projects/:id/assets/upload",
    assetUpload.single("file"),
    async (req: Request, res: Response) => {
      const projectId = param(req, "id");
      const type = req.body?.type;
      const assetId = req.body?.assetId;
      const expression = req.body?.expression;

      if (type !== "bg" && type !== "character") {
        return sendApiError(res, 400, "VALIDATION_ERROR", "type 必须是 bg 或 character");
      }
      if (!assetId || typeof assetId !== "string") {
        return sendApiError(res, 400, "VALIDATION_ERROR", "assetId 不能为空");
      }
      if (!req.file?.buffer) {
        return sendApiError(res, 400, "VALIDATION_ERROR", "未上传图片文件");
      }

      const projectDir = path.join(config.dataDir, "projects", projectId);
      try {
        const result = await saveUploadedAsset(projectDir, {
          type,
          assetId,
          expression: typeof expression === "string" ? expression : undefined,
          buffer: req.file.buffer,
        });
        res.json({ success: true, file: result.file, status: "manual" });
      } catch (err) {
        sendApiError(res, 400, "INVALID_IMAGE_FILE", err instanceof Error ? err.message : String(err));
      }
    },
  );

  // PUT /projects/:id/assets/prompt - Update prompt for an asset (creates manifest entry if missing)
  router.put("/projects/:id/assets/prompt", (req: Request, res: Response) => {
    const body = parseBody(AssetPromptBodySchema, req, res);
    if (!body) return;

    const projectId = param(req, "id");
    const projectDir = path.join(config.dataDir, "projects", projectId);
    const manifest = ensureProjectManifest(projectDir);

    if (body.type === "bg") {
      const safeId = sanitizeAssetId(body.assetId);
      if (!manifest.assets.background[body.assetId]) {
        manifest.assets.background[body.assetId] = {
          type: "background",
          label: body.assetId,
          file: `bg/${safeId}.png`,
          status: "placeholder",
        };
      }
      manifest.assets.background[body.assetId].prompt = body.prompt ?? undefined;
      writeManifest(projectDir, manifest);
      return res.json({ success: true });
    }

    const exprKey = body.expression ?? "default";
    const safeCharId = sanitizeAssetId(body.assetId);
    const safeExpr = sanitizeAssetId(exprKey);
    if (!manifest.assets.character[body.assetId]) {
      manifest.assets.character[body.assetId] = { characterId: body.assetId, expressions: {} };
    }
    if (!manifest.assets.character[body.assetId].expressions[exprKey]) {
      manifest.assets.character[body.assetId].expressions[exprKey] = {
        type: "character",
        label: exprKey,
        file: `char/${safeCharId}/${safeExpr}.png`,
        expression: exprKey,
        status: "placeholder",
      };
    }
    manifest.assets.character[body.assetId].expressions[exprKey].prompt = body.prompt ?? undefined;
    writeManifest(projectDir, manifest);
    return res.json({ success: true });
  });

  // GET /projects/:id/assets/image/:type/:path(*) - Serve asset image files
  router.get("/projects/:id/assets/image/:type/:path(*)", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) {
      return sendApiError(res, 400, "INVALID_PROJECT_ID", "Invalid project id");
    }
    const { type, path: assetPath } = req.params;
    const filePath = path.join(
      config.dataDir,
      "projects",
      projectId,
      "assets",
      "images",
      type as string,
      assetPath as string,
    );

    const resolved = path.resolve(filePath);
    const allowed = path.resolve(config.dataDir, "projects", projectId, "assets", "images");
    const rel = path.relative(allowed, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      return sendApiError(res, 403, "FORBIDDEN", "Forbidden");
    }

    let actualFile = resolved;
    if (!fs.existsSync(actualFile)) {
      const svgFallback = resolved.replace(/\.png$/i, ".svg");
      if (fs.existsSync(svgFallback)) {
        actualFile = svgFallback;
      } else {
        return sendApiError(res, 404, "ASSET_NOT_FOUND", "Image not found");
      }
    }

    const ext = path.extname(actualFile).toLowerCase();
    const mime: Record<string, string> = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".svg": "image/svg+xml",
      ".webp": "image/webp",
    };
    res.type(mime[ext] ?? "application/octet-stream");
    res.sendFile(actualFile);
  });

  const VALID_BGM_TRACKS = new Set(["daily", "warm", "romantic", "tense", "sad", "mysterious"]);

  function resolveBundledAudioDir(): string {
    let dir = path.dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 6; i++) {
      const candidate = path.join(dir, "packages", "export", "assets", "audio");
      if (fs.existsSync(candidate)) return candidate;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/export/assets/audio");
  }

  // GET /audio/:trackId - Serve bundled CC0 BGM loops
  router.get("/audio/:trackId", (req: Request, res: Response) => {
    const rawId = param(req, "trackId").replace(/\.wav$/i, "").toLowerCase();
    if (!VALID_BGM_TRACKS.has(rawId)) {
      return sendApiError(res, 404, "AUDIO_NOT_FOUND", `Unknown audio track: ${rawId}`);
    }
    const audioPath = path.join(resolveBundledAudioDir(), `bgm_${rawId}.wav`);
    if (!fs.existsSync(audioPath)) {
      return sendApiError(res, 404, "AUDIO_NOT_FOUND", `Audio file missing: bgm_${rawId}.wav`);
    }
    res.type("audio/wav");
    res.sendFile(audioPath);
  });

  // GET /projects/:id/assets/audio/:trackId - Serve project custom audio or bundled CC0 BGM
  router.get("/projects/:id/assets/audio/:trackId", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) {
      return sendApiError(res, 400, "INVALID_PROJECT_ID", "Invalid project id");
    }
    const rawId = param(req, "trackId").replace(/\.wav$/i, "").toLowerCase();
    if (!VALID_BGM_TRACKS.has(rawId)) {
      return sendApiError(res, 404, "AUDIO_NOT_FOUND", `Unknown audio track: ${rawId}`);
    }
    const projectAudio = path.join(config.dataDir, "projects", projectId, "assets", "audio", `bgm_${rawId}.wav`);
    const resolved = fs.existsSync(projectAudio)
      ? projectAudio
      : path.join(resolveBundledAudioDir(), `bgm_${rawId}.wav`);
    if (!fs.existsSync(resolved)) {
      return sendApiError(res, 404, "AUDIO_NOT_FOUND", `Audio file missing: bgm_${rawId}.wav`);
    }
    res.type("audio/wav");
    res.sendFile(resolved);
  });

  return router;
}
