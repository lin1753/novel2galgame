import fs from "node:fs";
import path from "node:path";
import {
  readManifest,
  writeManifest,
  createEmptyManifest,
  markAssetGenerated,
  ProviderImageProducer,
  saveBufferAsPng,
  sanitizeBackgroundDescription,
  processCharacterTransparency,
  normalizeSpriteTo960,
  type AssetManifest,
  type AssetEntry,
} from "@novel2gal/asset";
import type { ImageProvider } from "@novel2gal/providers";
import { sanitizeAssetId } from "@novel2gal/core";
import { createImageProviderForSlot, readProviderConfig } from "../config/index.js";

export { sanitizeAssetId } from "@novel2gal/core";

export function buildWorldBibleBgPrompt(visualDescription: string): string {
  const cleanDesc = sanitizeBackgroundDescription(visualDescription);
  return `2D Japanese anime visual novel background illustration, clean crisp architectural ink lineart, ${cleanDesc}, no readable text, no humans, panoramic framing.`;
}

export function buildWorldBibleCharPrompt(spec: {
  hair: string;
  eyes: string;
  faceAndBuild: string;
  defaultOutfit: string;
}): string {
  return `2D Japanese anime visual novel character sprite, clean fine ink lineart, flat cel shading, thigh-up cowboy shot, ${spec.hair}, ${spec.eyes}, ${spec.faceAndBuild}, ${spec.defaultOutfit}, isolated on pure solid white background.`;
}

export function resolveActiveImageProvider(): {
  provider: ImageProvider;
  model: string;
} | null {
  const resolved = createImageProviderForSlot(readProviderConfig());
  if (!resolved) return null;
  return { provider: resolved.provider, model: resolved.model };
}

/**
 * Scan VN scripts, visual_prompt.json, attributed_units.json and character_profiles.json
 * and merge missing entries into projects/<id>/assets/manifest.json.
 */
export function ensureProjectManifest(projectDir: string): AssetManifest {
  const existing = readManifest(projectDir);
  const manifest: AssetManifest = existing ?? createEmptyManifest();

  const characterPrompts = new Map<string, string>();
  const characterGenders = new Map<string, "female" | "male">();
  const charIdToName = new Map<string, string>();

  const cameoIds = new Set<string>();
  const supportingIds = new Set<string>();
  const worldBiblePath = path.join(projectDir, "world_bible.json");
  if (fs.existsSync(worldBiblePath)) {
    try {
      const wb = JSON.parse(fs.readFileSync(worldBiblePath, "utf-8"));
      for (const loc of Object.values<any>(wb?.locations ?? {})) {
        if (!loc?.locationId) continue;
        const safeLocId = sanitizeAssetId(loc.locationId);
        if (!manifest.assets.background[loc.locationId]) {
          manifest.assets.background[loc.locationId] = {
            type: "background",
            label: loc.canonicalName || loc.locationId,
            file: `bg/${safeLocId}.png`,
            status: fs.existsSync(path.join(projectDir, "assets", "images", "bg", `${safeLocId}.png`))
              ? "generated"
              : "placeholder",
            ...(loc.visualDescription
              ? {
                  prompt: buildWorldBibleBgPrompt(loc.visualDescription),
                }
              : {}),
          };
        }
      }
      for (const entry of Object.values<any>(wb?.characters ?? {})) {
        if (entry?.roleTier === "cameo" && entry?.characterId) {
          cameoIds.add(entry.characterId);
          continue;
        }
        if (entry?.roleTier === "supporting" && entry?.characterId) {
          supportingIds.add(entry.characterId);
        }
        const charPrompt = entry?.visualSpec ? buildWorldBibleCharPrompt(entry.visualSpec) : undefined;
        if (entry?.characterId && charPrompt && !characterPrompts.has(entry.characterId)) {
          characterPrompts.set(entry.characterId, charPrompt);
        }
        if (entry?.canonicalName && !charIdToName.has(entry.characterId)) {
          charIdToName.set(entry.characterId, entry.canonicalName);
        }
        if ((entry?.gender === "female" || entry?.gender === "male") && !characterGenders.has(entry.characterId)) {
          characterGenders.set(entry.characterId, entry.gender);
        }
        if (entry?.characterId) {
          const safeCid = sanitizeAssetId(entry.characterId);
          if (!manifest.assets.character[entry.characterId]) {
            manifest.assets.character[entry.characterId] = { characterId: entry.characterId, expressions: {} };
          }
          if (!manifest.assets.character[entry.characterId]!.expressions.neutral) {
            const relFile = `char/${safeCid}/neutral.png`;
            manifest.assets.character[entry.characterId]!.expressions.neutral = {
              type: "character",
              label: "neutral",
              file: relFile,
              expression: "neutral",
              status: fs.existsSync(path.join(projectDir, "assets", "images", relFile))
                ? "generated"
                : "placeholder",
              ...(entry.gender === "female" || entry.gender === "male" ? { gender: entry.gender } : {}),
              ...(charPrompt ? { prompt: charPrompt } : {}),
            };
          }
        }
      }
    } catch {}
  }

  const scenesDir = path.join(projectDir, "scenes");
  if (!fs.existsSync(scenesDir)) {
    writeManifest(projectDir, manifest);
    return manifest;
  }

  // Load legacy character_profiles.json only as fallback when WorldBible lacks an entry
  const profilesPath = path.join(projectDir, "character_profiles.json");
  if (fs.existsSync(profilesPath)) {
    try {
      const profiles = JSON.parse(fs.readFileSync(profilesPath, "utf-8"));
      for (const [cid, prof] of Object.entries<any>(profiles ?? {})) {
        const bp = prof?.baseline?.basePrompt || prof?.basePrompt;
        if (bp && !characterPrompts.has(cid)) characterPrompts.set(cid, bp);
        if (prof?.canonicalName) {
          if (!charIdToName.has(cid)) charIdToName.set(cid, prof.canonicalName);
          if (bp && !characterPrompts.has(prof.canonicalName)) {
            characterPrompts.set(prof.canonicalName, bp);
          }
        }
        if (prof?.gender === "female" || prof?.gender === "male") {
          if (!characterGenders.has(cid)) characterGenders.set(cid, prof.gender);
          if (prof?.canonicalName && !characterGenders.has(prof.canonicalName)) {
            characterGenders.set(prof.canonicalName, prof.gender);
          }
        }
      }
    } catch {}
  }

  // Gather characterId -> canonicalName from attribution results if needed
  const chaptersDir = path.join(projectDir, "chapters");
  if (fs.existsSync(chaptersDir)) {
    for (const chDir of fs.readdirSync(chaptersDir)) {
      const attrPath = path.join(chaptersDir, chDir, "attributed_units.json");
      if (!fs.existsSync(attrPath)) continue;
      try {
        const attrData = JSON.parse(fs.readFileSync(attrPath, "utf-8"));
        for (const ch of attrData.characters ?? []) {
          if (ch.characterId && ch.canonicalName && !charIdToName.has(ch.characterId)) {
            charIdToName.set(ch.characterId, ch.canonicalName);
          }
          if ((ch.gender === "female" || ch.gender === "male") && !characterGenders.has(ch.characterId)) {
            characterGenders.set(ch.characterId, ch.gender);
          }
        }
      } catch {}
    }
  }

  for (const sceneId of fs.readdirSync(scenesDir)) {
    const vpPath = path.join(scenesDir, sceneId, "visual_prompt.json");
    let sceneBgPrompt: string | undefined;
    if (fs.existsSync(vpPath)) {
      try {
        const vpData = JSON.parse(fs.readFileSync(vpPath, "utf-8"));
        if (vpData.backgroundPrompt?.finalPrompt) {
          sceneBgPrompt = vpData.backgroundPrompt.finalPrompt;
        }
        for (const cp of vpData.characterPrompts ?? []) {
          if (cp.characterId && cp.finalPrompt && !characterPrompts.has(cp.characterId)) {
            characterPrompts.set(cp.characterId, cp.finalPrompt);
          }
          if (cp.canonicalName && cp.finalPrompt && !characterPrompts.has(cp.canonicalName)) {
            characterPrompts.set(cp.canonicalName, cp.finalPrompt);
          }
          if (cp.gender === "female" || cp.gender === "male") {
            if (cp.characterId && !characterGenders.has(cp.characterId)) {
              characterGenders.set(cp.characterId, cp.gender);
            }
          }
        }
      } catch {}
    }

    const scriptPath = path.join(scenesDir, sceneId, "vn_script.json");
    if (!fs.existsSync(scriptPath)) continue;
    try {
      const script = JSON.parse(fs.readFileSync(scriptPath, "utf-8"));
      for (const step of script.steps || []) {
        if (step.type === "bg" && step.backgroundId) {
          const id = step.backgroundId;
          const safeId = sanitizeAssetId(id);
          if (!manifest.assets.background[id]) {
            manifest.assets.background[id] = {
              type: "background",
              label: step.backgroundLabel || id,
              file: `bg/${safeId}.png`,
              status: fs.existsSync(path.join(projectDir, "assets", "images", "bg", `${safeId}.png`))
                ? "generated"
                : "placeholder",
              ...(sceneBgPrompt ? { prompt: sceneBgPrompt } : {}),
            };
          } else if (!manifest.assets.background[id].prompt && sceneBgPrompt) {
            manifest.assets.background[id].prompt = sceneBgPrompt;
          }
        }

        if ((step.type === "say" || step.type === "thought" || step.type === "show") && step.characterId && !cameoIds.has(step.characterId)) {
          const charId = step.characterId;
          const safeCharId = sanitizeAssetId(charId);
          if (!manifest.assets.character[charId]) {
            manifest.assets.character[charId] = { characterId: charId, expressions: {} };
          }
          const expr = supportingIds.has(charId) ? "neutral" : (step.expression || "neutral");
          const safeExpr = sanitizeAssetId(expr);
          const canonicalName = charIdToName.get(charId) || step.displayName;
          const vpPrompt =
            characterPrompts.get(charId) ||
            (canonicalName ? characterPrompts.get(canonicalName) : undefined);
          const existingExpr = manifest.assets.character[charId].expressions[expr];
          if (!existingExpr) {
            const gender =
              characterGenders.get(charId) ||
              (canonicalName ? characterGenders.get(canonicalName) : undefined);
            const relFile = `char/${safeCharId}/${safeExpr}.png`;
            manifest.assets.character[charId].expressions[expr] = {
              type: "character",
              label: expr,
              file: relFile,
              expression: expr,
              status: fs.existsSync(path.join(projectDir, "assets", "images", relFile))
                ? "generated"
                : "placeholder",
              ...(gender ? { gender } : {}),
              ...(vpPrompt ? { prompt: vpPrompt } : {}),
            };
          } else if (
            existingExpr.status !== "manual" &&
            vpPrompt &&
            (!existingExpr.prompt || !/2d\s*(japanese\s*)?anime|cel shading/i.test(existingExpr.prompt))
          ) {
            existingExpr.prompt =
              expr === "neutral" || expr === "default" ? vpPrompt : `${vpPrompt}, facial expression: ${expr}`;
          }
        }
      }
    } catch {}
  }

  writeManifest(projectDir, manifest);
  return manifest;
}

export interface GenerateSingleAssetInput {
  type: "bg" | "character" | "cg";
  assetId: string;
  expression?: string;
  label?: string;
  prompt?: string | null;
}

/**
 * Resolve effective prompt from explicit override -> manifest -> scene visual_prompt.json.
 */
function lookupEffectivePrompt(
  projectDir: string,
  manifest: AssetManifest,
  input: GenerateSingleAssetInput,
): string | undefined {
  if (input.prompt && input.prompt.trim().length > 0) {
    return input.prompt.trim();
  }
  if (input.type === "bg") {
    const mPrompt = manifest.assets.background[input.assetId]?.prompt;
    if (mPrompt) return mPrompt;
  } else if (input.type === "character") {
    const expr = input.expression ?? "default";
    const mPrompt = manifest.assets.character[input.assetId]?.expressions?.[expr]?.prompt;
    if (mPrompt) return mPrompt;
  }

  const safeId = sanitizeAssetId(input.assetId);
  const scenesDir = path.join(projectDir, "scenes");
  if (!fs.existsSync(scenesDir)) return undefined;

  for (const scId of fs.readdirSync(scenesDir)) {
    const vpFile = path.join(scenesDir, scId, "visual_prompt.json");
    if (!fs.existsSync(vpFile)) continue;
    try {
      const vpData = JSON.parse(fs.readFileSync(vpFile, "utf-8"));
      if (input.type === "bg") {
        const scriptFile = path.join(scenesDir, scId, "vn_script.json");
        if (fs.existsSync(scriptFile)) {
          const scr = JSON.parse(fs.readFileSync(scriptFile, "utf-8"));
          const hasBg = (scr.steps || []).some(
            (s: any) =>
              s.type === "bg" &&
              (s.backgroundId === input.assetId || s.backgroundLabel === input.label || sanitizeAssetId(String(s.backgroundId ?? "")) === safeId),
          );
          if (hasBg && vpData.backgroundPrompt?.finalPrompt) {
            return vpData.backgroundPrompt.finalPrompt;
          }
        }
      } else if (input.type === "character") {
        const cp = (vpData.characterPrompts ?? []).find(
          (c: any) =>
            c.characterId === input.assetId ||
            c.canonicalName === input.label ||
            c.canonicalName === input.assetId ||
            sanitizeAssetId(String(c.characterId ?? "")) === safeId,
        );
        if (cp?.finalPrompt) return cp.finalPrompt;
      }
    } catch {}
  }
  return undefined;
}

export async function generateSingleAsset(
  projectDir: string,
  input: GenerateSingleAssetInput,
  overrideProvider?: { provider: ImageProvider; model?: string },
): Promise<{ file: string; providerName: string }> {
  const active = overrideProvider ?? resolveActiveImageProvider();
  if (!active) {
    throw new Error("NO_IMAGE_PROVIDER");
  }

  const manifest = ensureProjectManifest(projectDir);
  const imagesRoot = path.join(projectDir, "assets", "images");
  fs.mkdirSync(imagesRoot, { recursive: true });

  const producer = new ProviderImageProducer({
    provider: active.provider,
    model: active.model,
  });

  const safeId = sanitizeAssetId(input.assetId);
  const effectivePrompt = lookupEffectivePrompt(projectDir, manifest, input);

  if (input.type === "bg") {
    const relFile = `bg/${safeId}.png`;
    const entry: AssetEntry = manifest.assets.background[input.assetId] ?? {
      type: "background",
      label: input.label ?? safeId,
      file: relFile,
      status: "placeholder",
    };
    if (effectivePrompt) entry.prompt = effectivePrompt;
    manifest.assets.background[input.assetId] = entry;

    await producer.generate(
      {
        ...entry,
        file: relFile,
        label: input.label ?? entry.label ?? safeId,
        prompt: effectivePrompt,
      },
      imagesRoot,
    );

    markAssetGenerated(manifest, "background", input.assetId, undefined, relFile, active.provider.name);
    writeManifest(projectDir, manifest);
    return { file: relFile, providerName: active.provider.name };
  }

  if (input.type === "character") {
    const exprKey = input.expression ?? "default";
    const safeExpr = sanitizeAssetId(exprKey);
    const relFile = `char/${safeId}/${safeExpr}.png`;

    if (!manifest.assets.character[input.assetId]) {
      manifest.assets.character[input.assetId] = { characterId: input.assetId, expressions: {} };
    }
    const existing = manifest.assets.character[input.assetId].expressions[exprKey];
    const entry: AssetEntry = existing ?? {
      type: "character",
      label: input.label ?? `${safeId}_${safeExpr}`,
      file: relFile,
      status: "placeholder",
      expression: exprKey,
    };
    if (effectivePrompt) entry.prompt = effectivePrompt;
    manifest.assets.character[input.assetId].expressions[exprKey] = entry;

    await producer.generate(
      {
        ...entry,
        file: relFile,
        label: input.label ?? entry.label ?? `${safeId}_${safeExpr}`,
        prompt: effectivePrompt,
        expression: exprKey,
      },
      imagesRoot,
    );

    markAssetGenerated(manifest, "character", input.assetId, exprKey, relFile, active.provider.name);
    writeManifest(projectDir, manifest);
    return { file: relFile, providerName: active.provider.name };
  }

  // cg
  const relFile = `cg/${safeId}.png`;
  const entry: AssetEntry = manifest.assets.cg[input.assetId] ?? {
    type: "cg",
    label: input.label ?? safeId,
    file: relFile,
    status: "placeholder",
  };
  if (effectivePrompt) entry.prompt = effectivePrompt;
  manifest.assets.cg[input.assetId] = entry;

  await producer.generate(
    { ...entry, file: relFile, prompt: effectivePrompt },
    imagesRoot,
  );
  markAssetGenerated(manifest, "cg", input.assetId, undefined, relFile, active.provider.name);
  writeManifest(projectDir, manifest);
  return { file: relFile, providerName: active.provider.name };
}

/**
 * Generate all tracked expressions for one character cohesively (Track A ref-edit or Track B 2x2 grid).
 * Ensures consistent face, hairstyle, outfit, and 2D cel-shaded style across every expression.
 */
export async function generateCharacterSetForProject(
  projectDir: string,
  characterId: string,
  opts: { regenerateAll?: boolean } = {},
  overrideProvider?: { provider: ImageProvider; model?: string },
): Promise<{
  track: string;
  generated: Array<{ expression: string; file: string }>;
  errors: string[];
  providerName: string;
}> {
  const active = overrideProvider ?? resolveActiveImageProvider();
  if (!active) {
    throw new Error("NO_IMAGE_PROVIDER");
  }

  const manifest = ensureProjectManifest(projectDir);
  const charAsset = manifest.assets.character[characterId];
  if (!charAsset) {
    throw new Error(`CHARACTER_NOT_FOUND:${characterId}`);
  }

  const imagesRoot = path.join(projectDir, "assets", "images");
  fs.mkdirSync(imagesRoot, { recursive: true });

  // Prefer WorldBible 2D visualSpec prompt over older manifest prompt when non-manual
  let wbPrompt: string | undefined;
  let wbGender: "female" | "male" | undefined;
  let isSupporting = false;
  const worldBiblePath = path.join(projectDir, "world_bible.json");
  if (fs.existsSync(worldBiblePath)) {
    try {
      const wb = JSON.parse(fs.readFileSync(worldBiblePath, "utf-8"));
      const entry = wb?.characters?.[characterId];
      if (entry) {
        if (entry.roleTier === "supporting") isSupporting = true;
        if (entry.gender === "female" || entry.gender === "male") wbGender = entry.gender;
        if (entry.visualSpec) {
          wbPrompt = `2D Japanese anime visual novel character sprite, clean fine ink lineart, flat cel shading, thigh-up cowboy shot, ${entry.visualSpec.hair}, ${entry.visualSpec.eyes}, ${entry.visualSpec.faceAndBuild}, ${entry.visualSpec.defaultOutfit}, isolated on pure solid white background.`;
        }
      }
    } catch {}
  }

  const safeCharId = sanitizeAssetId(characterId);
  const exprEntries = Object.entries(charAsset.expressions);
  const hasNeutral = exprEntries.some(([k]) => k === "neutral");

  const targets: Array<{ key: string; file: string; entry: AssetEntry }> = [];
  for (const [expr, entry] of exprEntries) {
    if (isSupporting && expr !== "neutral") continue;
    if (expr === "default" && hasNeutral && !fs.existsSync(path.join(imagesRoot, `char/${safeCharId}/default.png`))) {
      continue;
    }
    const safeExpr = sanitizeAssetId(expr);
    const pngRel = `char/${safeCharId}/${safeExpr}.png`;
    if (
      opts.regenerateAll === false &&
      (entry.status === "generated" || entry.status === "manual") &&
      fs.existsSync(path.join(imagesRoot, pngRel))
    ) {
      continue;
    }
    const effectivePrompt =
      entry.status === "manual" && entry.prompt
        ? entry.prompt
        : wbPrompt
          ? expr === "neutral" || expr === "default"
            ? wbPrompt
            : `${wbPrompt}, facial expression: ${expr}`
          : entry.prompt;
    targets.push({
      key: expr,
      file: pngRel,
      entry: {
        ...entry,
        file: pngRel,
        expression: expr,
        ...(wbGender ? { gender: wbGender } : {}),
        ...(effectivePrompt ? { prompt: effectivePrompt } : {}),
      },
    });
  }

  // Ensure neutral comes first as anchor
  targets.sort((a, b) => (a.key === "neutral" ? -1 : b.key === "neutral" ? 1 : 0));

  if (targets.length === 0) {
    return { track: "C_single", generated: [], errors: [], providerName: active.provider.name };
  }

  const producer = new ProviderImageProducer({
    provider: active.provider,
    model: active.model,
  });

  const baseEntry = targets[0]!.entry;
  const batchRes = await producer.generateCharacterExpressionSet(
    { characterId, baseEntry, expressions: targets },
    imagesRoot,
  );
  for (const item of batchRes.generated) {
    const targetPrompt = targets.find((t) => t.key === item.expression)?.entry.prompt;
    if (targetPrompt && manifest.assets.character[characterId]?.expressions[item.expression]) {
      manifest.assets.character[characterId]!.expressions[item.expression]!.prompt = targetPrompt;
    }
    markAssetGenerated(manifest, "character", characterId, item.expression, item.file, active.provider.name);
  }
  writeManifest(projectDir, manifest);
  return {
    track: batchRes.track,
    generated: batchRes.generated,
    errors: batchRes.errors,
    providerName: active.provider.name,
  };
}

export async function generateMissingProjectAssets(
  projectDir: string,
  overrideProvider?: { provider: ImageProvider; model?: string },
): Promise<{ generated: string[]; errors: string[]; providerName: string }> {
  const active = overrideProvider ?? resolveActiveImageProvider();
  if (!active) {
    throw new Error("NO_IMAGE_PROVIDER");
  }

  const manifest = ensureProjectManifest(projectDir);
  const imagesRoot = path.join(projectDir, "assets", "images");
  fs.mkdirSync(imagesRoot, { recursive: true });

  const producer = new ProviderImageProducer({
    provider: active.provider,
    model: active.model,
  });

  const generated: string[] = [];
  const errors: string[] = [];

  for (const [id, entry] of Object.entries(manifest.assets.background)) {
    const safeId = sanitizeAssetId(id);
    const pngRel = `bg/${safeId}.png`;
    if ((entry.status === "generated" || entry.status === "manual") && fs.existsSync(path.join(imagesRoot, pngRel))) {
      continue;
    }
    try {
      await producer.generate({ ...entry, file: pngRel }, imagesRoot);
      markAssetGenerated(manifest, "background", id, undefined, pngRel, active.provider.name);
      generated.push(pngRel);
    } catch (err) {
      errors.push(`bg:${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const cameoIds = new Set<string>();
  const supportingIds = new Set<string>();
  const worldBiblePath = path.join(projectDir, "world_bible.json");
  if (fs.existsSync(worldBiblePath)) {
    try {
      const wb = JSON.parse(fs.readFileSync(worldBiblePath, "utf-8"));
      for (const entry of Object.values<any>(wb?.characters ?? {})) {
        if (entry?.roleTier === "cameo" && entry?.characterId) cameoIds.add(entry.characterId);
        else if (entry?.roleTier === "supporting" && entry?.characterId) supportingIds.add(entry.characterId);
      }
    } catch {}
  }

  for (const [charId, charAsset] of Object.entries(manifest.assets.character)) {
    if (cameoIds.has(charId)) continue;
    const isSupporting = supportingIds.has(charId);
    const safeCharId = sanitizeAssetId(charId);
    const pending: Array<{ key: string; file: string; entry: AssetEntry }> = [];
    for (const [expr, entry] of Object.entries(charAsset.expressions)) {
      if (isSupporting && expr !== "neutral" && expr !== "default") continue;
      const safeExpr = sanitizeAssetId(expr);
      const pngRel = `char/${safeCharId}/${safeExpr}.png`;
      if ((entry.status === "generated" || entry.status === "manual") && fs.existsSync(path.join(imagesRoot, pngRel))) {
        continue;
      }
      pending.push({
        key: expr,
        file: pngRel,
        entry: { ...entry, file: pngRel, expression: expr },
      });
    }
    if (pending.length === 0) continue;

    const baseEntry = pending.find((p) => p.key === "neutral" || p.key === "default")?.entry ?? pending[0]!.entry;
    const batchRes = await producer.generateCharacterExpressionSet(
      { characterId: charId, baseEntry, expressions: pending },
      imagesRoot,
    );
    for (const item of batchRes.generated) {
      markAssetGenerated(manifest, "character", charId, item.expression, item.file, active.provider.name);
      generated.push(item.file);
    }
    for (const errMsg of batchRes.errors) {
      if (errMsg.includes("SKIP_UNKNOWN_CHARACTER")) continue;
      errors.push(errMsg);
    }
  }

  writeManifest(projectDir, manifest);
  return { generated, errors, providerName: active.provider.name };
}

export async function saveUploadedAsset(
  projectDir: string,
  input: {
    type: "bg" | "character";
    assetId: string;
    expression?: string;
    buffer: Buffer;
  },
): Promise<{ file: string }> {
  const manifest = ensureProjectManifest(projectDir);
  const imagesRoot = path.join(projectDir, "assets", "images");
  const safeId = sanitizeAssetId(input.assetId);

  let relFile: string;
  if (input.type === "bg") {
    relFile = `bg/${safeId}.png`;
  } else {
    const safeExpr = sanitizeAssetId(input.expression ?? "default");
    relFile = `char/${safeId}/${safeExpr}.png`;
  }

  const targetPath = path.join(imagesRoot, relFile);
  await saveBufferAsPng(input.buffer, targetPath);

  if (input.type === "character") {
    try {
      await processCharacterTransparency(targetPath, targetPath);
      await normalizeSpriteTo960(targetPath, targetPath);
    } catch {}
  }

  if (input.type === "bg") {
    manifest.assets.background[input.assetId] = {
      ...(manifest.assets.background[input.assetId] ?? { type: "background", label: input.assetId }),
      file: relFile,
      status: "manual",
      provider: "manual-upload",
    };
  } else {
    const exprKey = input.expression ?? "default";
    if (!manifest.assets.character[input.assetId]) {
      manifest.assets.character[input.assetId] = { characterId: input.assetId, expressions: {} };
    }
    manifest.assets.character[input.assetId].expressions[exprKey] = {
      ...(manifest.assets.character[input.assetId].expressions[exprKey] ?? {
        type: "character",
        label: exprKey,
        expression: exprKey,
      }),
      file: relFile,
      status: "manual",
      provider: "manual-upload",
    };
  }

  writeManifest(projectDir, manifest);
  return { file: relFile };
}

/**
 * Sync real image files from single source of truth (`projects/<id>/assets/images/{bg,char}`)
 * into Ren'Py `export/<title>/game/images/{bg,char}`.
 */
export function syncProjectAssetsToExport(projectDir: string, exportDir: string): number {
  const assetsDir = path.join(projectDir, "assets", "images");
  const gameImagesDir = path.join(exportDir, "game", "images");
  if (!fs.existsSync(assetsDir)) return 0;

  let synced = 0;
  const bgAssets = path.join(assetsDir, "bg");
  const bgExport = path.join(gameImagesDir, "bg");
  if (fs.existsSync(bgAssets)) {
    fs.mkdirSync(bgExport, { recursive: true });
    for (const file of fs.readdirSync(bgAssets)) {
      if (/\.(png|jpg|jpeg|webp)$/i.test(file)) {
        fs.copyFileSync(path.join(bgAssets, file), path.join(bgExport, file));
        synced++;
      }
    }
  }

  const charAssets = path.join(assetsDir, "char");
  const charExport = path.join(gameImagesDir, "char");
  if (fs.existsSync(charAssets)) {
    for (const charId of fs.readdirSync(charAssets)) {
      const srcDir = path.join(charAssets, charId);
      if (!fs.statSync(srcDir).isDirectory()) continue;
      const dstDir = path.join(charExport, charId);
      fs.mkdirSync(dstDir, { recursive: true });
      for (const file of fs.readdirSync(srcDir)) {
        if (/\.(png|jpg|jpeg|webp)$/i.test(file)) {
          fs.copyFileSync(path.join(srcDir, file), path.join(dstDir, file));
          synced++;
        }
      }
    }
  }

  return synced;
}

/** Sync `projects/<id>/assets/images` to every existing export dir under `projects/<id>/export/*`. */
export function syncProjectAssetsToAllExports(projectDir: string): number {
  const exportRoot = path.join(projectDir, "export");
  if (!fs.existsSync(exportRoot)) return 0;
  let totalSynced = 0;
  for (const name of fs.readdirSync(exportRoot)) {
    const expDir = path.join(exportRoot, name);
    if (!fs.statSync(expDir).isDirectory()) continue;
    totalSynced += syncProjectAssetsToExport(projectDir, expDir);
  }
  return totalSynced;
}
