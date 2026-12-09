import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import sharp from "sharp";

const requireFromHere = createRequire(import.meta.url);

export interface ImglyResolvedPaths {
  entryPath: string;
  entryUrl: string;
  publicPath: string;
}

/** Resolve the installed `@imgly/background-removal-node` module path and ONNX asset directory (`publicPath`). */
export function resolveImglyPackagePaths(): ImglyResolvedPaths | null {
  try {
    const entryPath = requireFromHere.resolve("@imgly/background-removal-node");
    const distDir = path.dirname(entryPath);
    const dirUrl = pathToFileURL(distDir).href;
    return {
      entryPath,
      entryUrl: pathToFileURL(entryPath).href,
      publicPath: dirUrl.endsWith("/") ? dirUrl : `${dirUrl}/`,
    };
  } catch {
    return null;
  }
}

export interface AlphaProcessOptions {
  /** White/backdrop brightness threshold (0-255). Default: 228 */
  whiteThreshold?: number;
  /** Maximum Euclidean RGB distance from sampled border backdrop. Default: 42 */
  colorTolerance?: number;
  /** Feather edge width (0 disables). Default: 1 */
  featherRadius?: number;
}

export interface TransparencyResult {
  tier: 1 | 2 | 3;
  transparentRatio: number;
}

export interface NormalizedSpriteResult {
  width: 960;
  height: 960;
  occupancy: number;
}

export interface SlicedExpressionItem {
  expression: string;
  filePath: string;
  occupancy: number;
  valid: boolean;
}

/**
 * Render an SVG string into a crisp RGBA PNG file on disk via sharp.
 * Used for procedural GUI frames and test fixtures.
 */
export async function renderSvgToPngFile(svg: string, outputPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const pngBuf = await sharp(Buffer.from(svg, "utf-8")).png().toBuffer();
  fs.writeFileSync(outputPath, pngBuf);
}

/**
 * Tier-3 lineart-protected border floodfill + 1px de-fringe feathering.
 * Protects dark lineart (`luma < 140`) and edge contours so enclosed white clothing
 * (e.g. white shirts/collars) is never punctured.
 */
export async function removeWhiteBackground(
  filePath: string,
  options: AlphaProcessOptions = {},
  outputPath?: string,
): Promise<number> {
  const tolerance = options.colorTolerance ?? 28;
  const threshold = options.whiteThreshold ?? 238;
  const feather = options.featherRadius ?? 1;
  const inputBuffer = fs.readFileSync(filePath);

  const { data, info } = await sharp(inputBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  if (channels < 4 || width === 0 || height === 0) return 0;

  // Estimate border backdrop color from upper perimeter zones (avoids wide skirts at bottom skewing the mean)
  const ux0 = Math.min(width - 1, 2);
  const ux1 = Math.max(0, width - 3);
  const uy0 = Math.min(height - 1, 2);
  const uy1 = Math.min(height - 1, Math.floor(height * 0.15));
  const sampleCoords = [
    [ux0, uy0],
    [ux1, uy0],
    [ux0, uy1],
    [ux1, uy1],
  ];
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const [cx, cy] of sampleCoords) {
    const off = (cy! * width + cx!) * 4;
    sumR += data[off]!;
    sumG += data[off + 1]!;
    sumB += data[off + 2]!;
  }
  const bgR = sumR / 4;
  const bgG = sumG / 4;
  const bgB = sumB / 4;
  const bgLuma = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const isBrightBg = bgLuma >= 220;
  const lineartBarrierLuma = isBrightBg ? 175 : 140;

  const lumaAt = (px: number) => {
    const o = px * 4;
    return 0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!;
  };

  const isBackdropLike = (px: number) => {
    const o = px * 4;
    const r = data[o]!;
    const g = data[o + 1]!;
    const b = data[o + 2]!;
    if (data[o + 3]! === 0) return true;
    const luma = lumaAt(px);
    // Lineart barrier: never clear dark or anti-aliased anime outlines
    if (luma < lineartBarrierLuma) return false;
    const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
    if (dist <= tolerance) return true;
    if (isBrightBg && r >= threshold && g >= threshold && b >= threshold) return true;
    return false;
  };

  const visited = new Uint8Array(width * height);
  const cleared = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const trySeed = (px: number) => {
    if (visited[px]) return;
    visited[px] = 1;
    if (isBackdropLike(px)) {
      queue[tail++] = px;
    }
  };

  // Seed strictly from top/left/right outer borders and bottom outer 6% corners so white clothing touching bottom edge is never punctured
  for (let x = 0; x < width; x++) {
    trySeed(x);
  }
  const cornerSpan = Math.max(4, Math.floor(width * 0.06));
  for (let x = 0; x < cornerSpan; x++) {
    trySeed((height - 1) * width + x);
    trySeed((height - 1) * width + (width - 1 - x));
  }
  for (let y = 0; y < height; y++) {
    trySeed(y * width);
    trySeed(y * width + width - 1);
  }

  while (head < tail) {
    const idx = queue[head++]!;
    cleared[idx] = 1;
    data[idx * 4 + 3] = 0;

    const x = idx % width;
    const y = (idx - x) / width;
    const curLuma = lumaAt(idx);

    const pushNeighbor = (nx: number, ny: number) => {
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) return;
      const nIdx = ny * width + nx;
      if (visited[nIdx]) return;
      visited[nIdx] = 1;
      if (!isBackdropLike(nIdx)) return;
      // Edge-gradient guard: halt BFS on sudden luminance cliffs (dark thin lines / shading boundary)
      if (Math.abs(lumaAt(nIdx) - curLuma) > 36) return;
      queue[tail++] = nIdx;
    };

    pushNeighbor(x + 1, y);
    pushNeighbor(x - 1, y);
    pushNeighbor(x, y + 1);
    pushNeighbor(x, y - 1);
  }

  // 1px de-fringe feathering strictly on outer frontier touching cleared background
  if (feather > 0) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (cleared[idx]) continue;
        const luma = lumaAt(idx);
        if (luma < 175) continue;
        const touchesCleared =
          (x > 0 && cleared[idx - 1]) ||
          (x + 1 < width && cleared[idx + 1]) ||
          (y > 0 && cleared[idx - width]) ||
          (y + 1 < height && cleared[idx + width]);
        if (touchesCleared) {
          const dist = Math.hypot(data[idx * 4]! - bgR, data[idx * 4 + 1]! - bgG, data[idx * 4 + 2]! - bgB);
          if (dist <= tolerance + 28) {
            data[idx * 4 + 3] = Math.min(data[idx * 4 + 3]!, 96);
          }
        }
      }
    }
  }

  let transparentCount = 0;
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3]! < 128) transparentCount++;
  }

  const outPng = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  const dest = outputPath ?? filePath;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, outPng);
  return transparentCount / (width * height);
}

/** Measure transparent pixel ratio (`alpha < 128`). */
export async function getTransparentRatio(filePath: string): Promise<number> {
  const { data, info } = await sharp(fs.readFileSync(filePath))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const total = info.width * info.height || 1;
  let trans = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 128) trans++;
  }
  return trans / total;
}

/** Check if a PNG file has a transparent alpha channel (any pixel alpha < 255). */
export async function hasTransparency(filePath: string): Promise<boolean> {
  const { data } = await sharp(fs.readFileSync(filePath))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 255) return true;
  }
  return false;
}

/**
 * Check whether >= 75% of upper & side perimeter pixels closely match the upper-corner
 * studio backdrop color (Euclidean RGB distance <= 32).
 * 2D cel-shaded anime sprites generated on solid white backgrounds should use lineart-protected
 * border floodfill first, avoiding photo-saliency ONNX models eating white sailor uniforms.
 */
export async function isUniformStudioBackdrop(filePath: string): Promise<boolean> {
  const { data, info } = await sharp(fs.readFileSync(filePath))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  if (channels < 4 || width < 4 || height < 4) return false;

  const ux0 = 2;
  const ux1 = width - 3;
  const uy0 = 2;
  const uy1 = Math.min(height - 1, Math.floor(height * 0.15));
  const corners = [
    [ux0, uy0],
    [ux1, uy0],
    [ux0, uy1],
    [ux1, uy1],
  ];
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const [cx, cy] of corners) {
    const off = (cy! * width + cx!) * 4;
    sumR += data[off]!;
    sumG += data[off + 1]!;
    sumB += data[off + 2]!;
  }
  const bgR = sumR / 4;
  const bgG = sumG / 4;
  const bgB = sumB / 4;

  const samples: number[] = [];
  const stepX = Math.max(1, Math.floor(width / 64));
  const stepY = Math.max(1, Math.floor(height / 64));
  for (let x = 0; x < width; x += stepX) {
    samples.push(x * 4);
  }
  const sideMaxY = Math.floor(height * 0.6);
  for (let y = 0; y < sideMaxY; y += stepY) {
    samples.push((y * width) * 4);
    samples.push((y * width + width - 1) * 4);
  }
  if (samples.length === 0) return false;

  let matchCount = 0;
  for (const off of samples) {
    const dist = Math.hypot(data[off]! - bgR, data[off + 1]! - bgG, data[off + 2]! - bgB);
    if (dist <= 32) matchCount++;
  }
  return matchCount / samples.length >= 0.75;
}

/**
 * Three-tier character transparency pipeline:
 *  - Tier 1: Keep native alpha when provider already returned clean cutout (`>= 5%` transparent).
 *  - Solid Studio Backdrop Fast-Path (`Tier 3`): When outer perimeter is uniform solid color
 *    (e.g. 2D anime sprite on pure white), run lineart-protected border floodfill so enclosed
 *    white clothing/sailor uniforms remain 100% opaque.
 *  - Tier 2 (Complex / Scenic Backdrop): Optional `@imgly/background-removal-node` ONNX matting
 *    with fallback to Tier 3.
 */
export async function processCharacterTransparency(
  inputPath: string,
  outputPath?: string,
  options?: { allowOnnx?: boolean },
): Promise<TransparencyResult> {
  const dest = outputPath ?? inputPath;
  const initialRatio = await getTransparentRatio(inputPath);
  if (initialRatio >= 0.05) {
    if (dest !== inputPath) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(inputPath, dest);
    }
    return { tier: 1, transparentRatio: initialRatio };
  }

  // Fast-path: 2D cel-shaded sprite on uniform solid studio backdrop -> preserve white outfits via floodfill
  const isUniform = await isUniformStudioBackdrop(inputPath);
  if (isUniform) {
    const ratio = await removeWhiteBackground(inputPath, {}, dest);
    return { tier: 3, transparentRatio: ratio };
  }

  // Tier 2: Non-uniform/scenic background -> Optional local ONNX matting (bypassed in Vitest unless enabled)
  const allowOnnx = options?.allowOnnx ?? process.env.VITEST !== "true";
  if (allowOnnx) {
    try {
      const resolved = resolveImglyPackagePaths();
      if (resolved) {
        const bgRemoval = (await import(/* @vite-ignore */ resolved.entryUrl).catch(() => null)) as
          | { removeBackground?: (src: Blob | Buffer, config?: Record<string, unknown>) => Promise<Blob | Buffer> }
          | null;
        if (bgRemoval && typeof bgRemoval.removeBackground === "function") {
          const inputBlob = new Blob([fs.readFileSync(inputPath)], { type: "image/png" });
          const model = process.env.N2G_MATTING_MODEL === "small" ? "small" : "medium";
          const result = await bgRemoval.removeBackground(inputBlob, {
            publicPath: resolved.publicPath,
            model,
          });
          const buf = Buffer.isBuffer(result)
            ? result
            : Buffer.from(await (result as Blob).arrayBuffer());
          const { data: rawData, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
          const totalPx = info.width * info.height || 1;
          let transPx = 0;
          for (let i = 3; i < rawData.length; i += 4) {
            const a = rawData[i]!;
            if (a < 12) rawData[i] = 0;
            else if (a > 240) rawData[i] = 255;
            if (rawData[i]! < 128) transPx++;
          }
          const ratio = transPx / totalPx;
          if (ratio > 0.03 && ratio < 0.96) {
            const outPng = await sharp(rawData, {
              raw: { width: info.width, height: info.height, channels: 4 },
            })
              .png()
              .toBuffer();
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, outPng);
            return { tier: 2, transparentRatio: ratio };
          }
          console.warn(
            `[AlphaProcessor] Tier-2 ONNX returned suspicious transparentRatio=${ratio.toFixed(3)}; falling back to Tier-3`,
          );
        }
      }
    } catch (err) {
      console.warn(
        `[AlphaProcessor] Tier-2 ONNX matting failed, falling back to Tier-3: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const ratio = await removeWhiteBackground(inputPath, {}, dest);
  return { tier: 3, transparentRatio: ratio };
}

/**
 * Normalize a transparent character sprite into DDLC standard `960×960` RGBA canvas:
 *  - ~7% empty headroom above head (`maxHeight = 892`)
 *  - Horizontally centered (`maxWidth = 864`)
 *  - Strictly bottom-aligned (`top = 960 - resizedH`, bottom-bleed)
 */
export async function normalizeSpriteTo960(
  inputPath: string,
  outputPath?: string,
): Promise<NormalizedSpriteResult> {
  const TARGET = 960;
  const MAX_H = 892; // ~7.08% headroom at top edge
  const MAX_W = 864;
  const dest = outputPath ?? inputPath;

  const { data, info } = await sharp(fs.readFileSync(inputPath))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height } = info;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3]!;
      if (a > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    const blank = await sharp({
      create: { width: TARGET, height: TARGET, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, blank);
    return { width: 960, height: 960, occupancy: 0 };
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const scale = Math.min(MAX_W / cropW, MAX_H / cropH);
  const resizedW = Math.max(1, Math.min(MAX_W, Math.round(cropW * scale)));
  const resizedH = Math.max(1, Math.min(MAX_H, Math.round(cropH * scale)));

  const croppedResized = await sharp(data, { raw: { width, height, channels: 4 } })
    .extract({ left: minX, top: minY, width: cropW, height: cropH })
    .resize(resizedW, resizedH, { fit: "fill", kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();

  const left = Math.max(0, Math.round((TARGET - resizedW) / 2));
  const top = Math.max(0, TARGET - resizedH);

  const composed = await sharp({
    create: { width: TARGET, height: TARGET, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: croppedResized, left, top }])
    .png()
    .toBuffer();

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, composed);

  const checkRaw = await sharp(composed).ensureAlpha().raw().toBuffer();
  let fgPixels = 0;
  for (let i = 3; i < checkRaw.length; i += 4) {
    if (checkRaw[i]! > 16) fgPixels++;
  }
  return { width: 960, height: 960, occupancy: fgPixels / (TARGET * TARGET) };
}

/**
 * Lock character torso/clothing below neck (`y >= 38%`) 100% bit-identical to the neutral anchor,
 * while compositing the variant face region (`y: 0..38%`) with a 24px vertical linear blend.
 */
export async function compositeFaceOverAnchor(
  anchorPath: string,
  variantPath: string,
  outputPath: string,
): Promise<void> {
  const TARGET = 960;
  const [anchorRaw, variantRaw] = await Promise.all([
    sharp(fs.readFileSync(anchorPath)).resize(TARGET, TARGET, { fit: "fill" }).ensureAlpha().raw().toBuffer(),
    sharp(fs.readFileSync(variantPath)).resize(TARGET, TARGET, { fit: "fill" }).ensureAlpha().raw().toBuffer(),
  ]);

  const headEndY = Math.round(TARGET * 0.38); // 365px
  const blendBand = 24;
  const blendStartY = headEndY - blendBand;
  const out = Buffer.from(anchorRaw);

  for (let y = 0; y < headEndY; y++) {
    const tAnchor = y < blendStartY ? 0 : (y - blendStartY) / blendBand;
    const tVar = 1 - tAnchor;
    for (let x = 0; x < TARGET; x++) {
      const idx = (y * TARGET + x) * 4;
      if (tAnchor === 0) {
        out[idx] = variantRaw[idx]!;
        out[idx + 1] = variantRaw[idx + 1]!;
        out[idx + 2] = variantRaw[idx + 2]!;
        out[idx + 3] = variantRaw[idx + 3]!;
      } else {
        out[idx] = Math.round(variantRaw[idx]! * tVar + anchorRaw[idx]! * tAnchor);
        out[idx + 1] = Math.round(variantRaw[idx + 1]! * tVar + anchorRaw[idx + 1]! * tAnchor);
        out[idx + 2] = Math.round(variantRaw[idx + 2]! * tVar + anchorRaw[idx + 2]! * tAnchor);
        out[idx + 3] = Math.round(variantRaw[idx + 3]! * tVar + anchorRaw[idx + 3]! * tAnchor);
      }
    }
  }

  const outPng = await sharp(out, { raw: { width: TARGET, height: TARGET, channels: 4 } }).png().toBuffer();
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, outPng);
}

/**
 * Slice a 2×2 character expression sheet with 2% quadrant insets, run 3-tier transparency + 960×960
 * normalization, and validate foreground pixel occupancy inside `[0.08, 0.85]`.
 */
export async function slice2x2ExpressionSheet(
  sheetPath: string,
  expressionOrder: [string, string, string, string],
  outputDir: string,
): Promise<SlicedExpressionItem[]> {
  fs.mkdirSync(outputDir, { recursive: true });
  const buf = fs.readFileSync(sheetPath);
  const meta = await sharp(buf).metadata();
  const width = meta.width ?? 1024;
  const height = meta.height ?? 1024;

  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);
  const insetX = Math.max(2, Math.round(halfW * 0.02));
  const insetY = Math.max(2, Math.round(halfH * 0.02));

  const coords: Array<[number, number]> = [
    [0, 0],
    [halfW, 0],
    [0, halfH],
    [halfW, halfH],
  ];

  const results: SlicedExpressionItem[] = [];
  for (let i = 0; i < 4; i++) {
    const expr = expressionOrder[i]!;
    if (expr.startsWith("__pad_")) {
      results.push({ expression: expr, filePath: "", occupancy: 0, valid: false });
      continue;
    }
    const [qx, qy] = coords[i]!;
    const destPath = path.join(outputDir, `${expr}.png`);
    const cropBuf = await sharp(buf)
      .extract({
        left: qx + insetX,
        top: qy + insetY,
        width: Math.max(16, halfW - insetX * 2),
        height: Math.max(16, halfH - insetY * 2),
      })
      .png()
      .toBuffer();
    fs.writeFileSync(destPath, cropBuf);

    await processCharacterTransparency(destPath, destPath);
    const norm = await normalizeSpriteTo960(destPath, destPath);
    results.push({
      expression: expr,
      filePath: destPath,
      occupancy: norm.occupancy,
      valid: norm.occupancy >= 0.08 && norm.occupancy <= 0.85,
    });
  }

  return results;
}
