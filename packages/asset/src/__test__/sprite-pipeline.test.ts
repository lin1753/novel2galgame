import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { ImageProvider } from "@novel2gal/providers";
import {
  processCharacterTransparency,
  normalizeSpriteTo960,
  compositeFaceOverAnchor,
  slice2x2ExpressionSheet,
} from "../alpha-processor.js";
import { ProviderImageProducer } from "../provider-image-producer.js";

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "n2g-sprite-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** Build a synthetic sprite PNG: white outer backdrop + dark lineart enclosing a white shirt torso + colored head. */
async function createSyntheticSpriteBuffer(
  width: number,
  height: number,
  options: { headColor?: [number, number, number]; shirtColor?: [number, number, number] } = {},
): Promise<Buffer> {
  const [hr, hg, hb] = options.headColor ?? [235, 190, 175];
  const [sr, sg, sb] = options.shirtColor ?? [255, 255, 255];
  const raw = Buffer.alloc(width * height * 4, 255); // opaque pure white canvas

  const setPx = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const o = (y * width + x) * 4;
    raw[o] = r;
    raw[o + 1] = g;
    raw[o + 2] = b;
    raw[o + 3] = a;
  };

  // Head region with dark outline
  const hx0 = Math.round(width * 0.36);
  const hx1 = Math.round(width * 0.64);
  const hy0 = Math.round(height * 0.14);
  const hy1 = Math.round(height * 0.35);
  for (let y = hy0; y <= hy1; y++) {
    for (let x = hx0; x <= hx1; x++) {
      const border = x - hx0 < 3 || hx1 - x < 3 || y - hy0 < 3 || hy1 - y < 3;
      if (border) setPx(x, y, 25, 25, 30);
      else setPx(x, y, hr, hg, hb);
    }
  }

  // Torso (enclosed white shirt) with dark 3px outline down to bottom edge
  const tx0 = Math.round(width * 0.28);
  const tx1 = Math.round(width * 0.72);
  const ty0 = Math.round(height * 0.36);
  const ty1 = height - 1;
  for (let y = ty0; y <= ty1; y++) {
    for (let x = tx0; x <= tx1; x++) {
      const border = x - tx0 < 3 || tx1 - x < 3 || y - ty0 < 3 || y >= ty1 - 2;
      if (border) setPx(x, y, 20, 20, 25);
      else setPx(x, y, sr, sg, sb);
    }
  }

  return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

describe("Dual-track sprite transparency, 960x960 normalizer & compositing (Phase 4.3)", () => {
  it("Tier-3 lineart-protected floodfill clears outer white backdrop while preserving enclosed white shirts", async () => {
    const dir = makeTmpDir();
    const spritePath = path.join(dir, "char.png");
    fs.writeFileSync(spritePath, await createSyntheticSpriteBuffer(200, 200));

    const res = await processCharacterTransparency(spritePath, spritePath);
    expect(res.tier).toBe(3);

    const { data, info } = await sharp(fs.readFileSync(spritePath)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // Outer top-left corner cleared
    expect(data[3]).toBe(0);
    // Enclosed white shirt center (100, 120) must remain 100% opaque
    const shirtAlpha = data[(120 * info.width + 100) * 4 + 3];
    expect(shirtAlpha).toBe(255);
  });

  it("normalizeSpriteTo960 produces exact 960x960 PNG with ~7% headroom and bottom alignment", async () => {
    const dir = makeTmpDir();
    const rawPath = path.join(dir, "raw.png");
    const normPath = path.join(dir, "norm.png");
    fs.writeFileSync(rawPath, await createSyntheticSpriteBuffer(300, 400));

    await processCharacterTransparency(rawPath, rawPath);
    const norm = await normalizeSpriteTo960(rawPath, normPath);
    expect(norm.width).toBe(960);
    expect(norm.height).toBe(960);
    expect(norm.occupancy).toBeGreaterThan(0.15);

    const { data } = await sharp(fs.readFileSync(normPath)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let minY = 960;
    let maxY = -1;
    for (let y = 0; y < 960; y++) {
      for (let x = 0; x < 960; x++) {
        if (data[(y * 960 + x) * 4 + 3]! > 16) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    expect(minY).toBeGreaterThanOrEqual(64); // ~7% empty headroom
    expect(maxY).toBeGreaterThanOrEqual(955); // anchored at bottom edge
  });

  it("compositeFaceOverAnchor locks torso pixels below y=365 100% bit-identical to anchor", async () => {
    const dir = makeTmpDir();
    const anchorPath = path.join(dir, "anchor.png");
    const variantPath = path.join(dir, "variant.png");
    const outPath = path.join(dir, "composited.png");

    // Different head colors, slightly different torso noise on variant
    fs.writeFileSync(anchorPath, await createSyntheticSpriteBuffer(960, 960, { headColor: [240, 200, 180], shirtColor: [245, 245, 250] }));
    fs.writeFileSync(variantPath, await createSyntheticSpriteBuffer(960, 960, { headColor: [250, 160, 170], shirtColor: [200, 210, 230] }));

    await compositeFaceOverAnchor(anchorPath, variantPath, outPath);

    const anchorRaw = await sharp(fs.readFileSync(anchorPath)).ensureAlpha().raw().toBuffer();
    const outRaw = await sharp(fs.readFileSync(outPath)).ensureAlpha().raw().toBuffer();

    // Face center (x=480, y=220) takes variant red blush color [250, 160, 170]
    const faceIdx = (220 * 960 + 480) * 4;
    expect(outRaw[faceIdx]).toBe(250);
    expect(outRaw[faceIdx + 1]).toBe(160);

    // Every single pixel from y = 365 down to 959 must match anchor byte-for-byte
    const startByte = 365 * 960 * 4;
    expect(outRaw.subarray(startByte).equals(anchorRaw.subarray(startByte))).toBe(true);
  });

  it("slice2x2ExpressionSheet crops 4 quadrants into valid 960x960 sprites", async () => {
    const dir = makeTmpDir();
    const cell = await createSyntheticSpriteBuffer(512, 512);
    const sheetBuf = await sharp({
      create: { width: 1024, height: 1024, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 255 } },
    })
      .composite([
        { input: cell, left: 0, top: 0 },
        { input: cell, left: 512, top: 0 },
        { input: cell, left: 0, top: 512 },
        { input: cell, left: 512, top: 512 },
      ])
      .png()
      .toBuffer();
    const sheetPath = path.join(dir, "sheet.png");
    fs.writeFileSync(sheetPath, sheetBuf);

    const outDir = path.join(dir, "out");
    const sliced = await slice2x2ExpressionSheet(sheetPath, ["neutral", "happy", "angry", "sad"], outDir);
    expect(sliced).toHaveLength(4);
    for (const item of sliced) {
      expect(item.valid).toBe(true);
      expect(fs.existsSync(item.filePath)).toBe(true);
      const meta = await sharp(fs.readFileSync(item.filePath)).metadata();
      expect(meta.width).toBe(960);
      expect(meta.height).toBe(960);
    }
  });

  it("ProviderImageProducer routes Track A (supportsImageEditRef=true) vs Track B (2x2 sheet)", async () => {
    const dir = makeTmpDir();
    const singleSpriteB64 = (await createSyntheticSpriteBuffer(300, 400)).toString("base64");
    const cell = await createSyntheticSpriteBuffer(512, 512);
    const sheetB64 = (
      await sharp({
        create: { width: 1024, height: 1024, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 255 } },
      })
        .composite([
          { input: cell, left: 0, top: 0 },
          { input: cell, left: 512, top: 0 },
          { input: cell, left: 0, top: 512 },
          { input: cell, left: 512, top: 512 },
        ])
        .png()
        .toBuffer()
    ).toString("base64");

    // Track A: supportsImageEditRef = true -> passes referenceImageBase64 after neutral anchor
    const trackACalls: any[] = [];
    const providerA: ImageProvider = {
      name: "track-a",
      capabilities: {
        aspectRatios: { landscape_16_9: "1280x720", portrait_3_4: "960x1280", square_1_1: "1024x1024" },
        supportsTransparentBg: false,
        supportsImageEditRef: true,
        supportsSeed: false,
        responseFormat: "b64_json",
      },
      generateImage: async (req) => {
        trackACalls.push(req);
        return { images: [{ base64: singleSpriteB64 }], model: "m", provider: "track-a" };
      },
      getSupportedModels: () => ["m"],
      getDefaultSize: () => ({ width: 960, height: 1280 }),
    };

    const producerA = new ProviderImageProducer({ provider: providerA, model: "m" });
    const resA = await producerA.generateCharacterExpressionSet(
      {
        characterId: "char_a",
        baseEntry: { type: "character", label: "女主", file: "char/char_a/neutral.png", status: "placeholder" },
        expressions: [
          { key: "neutral", file: "char/char_a/neutral.png", entry: { type: "character", label: "neutral", file: "char/char_a/neutral.png", status: "placeholder", expression: "neutral" } },
          { key: "happy", file: "char/char_a/happy.png", entry: { type: "character", label: "happy", file: "char/char_a/happy.png", status: "placeholder", expression: "happy" } },
        ],
      },
      path.join(dir, "outA"),
    );
    expect(resA.track).toBe("A_ref_edit");
    expect(resA.generated).toHaveLength(2);
    expect(trackACalls[0].referenceImageBase64).toBeUndefined();
    expect(typeof trackACalls[1].referenceImageBase64).toBe("string");

    // Track B: supportsImageEditRef = false -> 1 square_1_1 2x2 grid call for 4 expressions
    const trackBCalls: any[] = [];
    const providerB: ImageProvider = {
      ...providerA,
      name: "track-b",
      capabilities: { ...providerA.capabilities, supportsImageEditRef: false },
      generateImage: async (req) => {
        trackBCalls.push(req);
        return { images: [{ base64: sheetB64 }], model: "m", provider: "track-b" };
      },
    };
    const producerB = new ProviderImageProducer({ provider: providerB, model: "m" });
    const resB = await producerB.generateCharacterExpressionSet(
      {
        characterId: "char_b",
        baseEntry: { type: "character", label: "男主", file: "char/char_b/neutral.png", status: "placeholder" },
        expressions: ["neutral", "happy", "angry", "sad"].map((k) => ({
          key: k,
          file: `char/char_b/${k}.png`,
          entry: { type: "character", label: k, file: `char/char_b/${k}.png`, status: "placeholder", expression: k },
        })),
      },
      path.join(dir, "outB"),
    );
    expect(resB.track).toBe("B_grid_2x2");
    expect(resB.generated).toHaveLength(4);
    expect(trackBCalls).toHaveLength(1);
    expect(trackBCalls[0].aspectRatio).toBe("square_1_1");
  });

  it("buildPrompt enforces 2D anime cel shading on bare character prompts and strips crowds/text on backgrounds", () => {
    const mockProvider: ImageProvider = {
      name: "mock",
      capabilities: {
        aspectRatios: { landscape_16_9: "1280x720", portrait_3_4: "960x1280", square_1_1: "1024x1024" },
        supportsTransparentBg: false,
        supportsImageEditRef: false,
        supportsSeed: false,
        responseFormat: "b64_json",
      },
      generateImage: async () => ({ images: [], model: "m", provider: "mock" }),
      getSupportedModels: () => ["m"],
      getDefaultSize: () => ({ width: 1024, height: 1024 }),
    };
    const producer = new ProviderImageProducer({ provider: mockProvider });

    const charPrompt = producer.buildPrompt({
      type: "character",
      label: "serious",
      file: "char/char_jiangyu/serious.png",
      status: "placeholder",
      expression: "serious",
      prompt: "1man, young man, sleek black hair, tailored dark navy suit",
    });
    expect(charPrompt).toMatch(/2D Japanese anime/i);
    expect(charPrompt).toMatch(/cel shading/i);
    expect(charPrompt).toMatch(/NOT a photograph/i);
    expect(charPrompt).toContain("facial expression: serious");

    const bgPrompt = producer.buildPrompt({
      type: "background",
      label: "成绩榜前",
      file: "bg/school_ranking_board.png",
      status: "placeholder",
      prompt: "a hallway in front of a large announcement board with a crowd of students and teachers gathered around",
    });
    expect(bgPrompt).not.toMatch(/crowd of students/i);
    expect(bgPrompt).toMatch(/no readable text/i);
    expect(bgPrompt).toMatch(/2D Japanese anime/i);
  });
});
