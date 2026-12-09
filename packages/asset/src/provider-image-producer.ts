import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { ImageProvider, ImageAspectRatio } from "@novel2gal/providers";
import type { AssetEntry, AssetProducer } from "./types.js";
import {
  processCharacterTransparency,
  normalizeSpriteTo960,
  compositeFaceOverAnchor,
  slice2x2ExpressionSheet,
} from "./alpha-processor.js";

/** Strip people/crowd phrases and painterly terms from a background description so 2D VN scenery stays empty and crisp. */
export function sanitizeBackgroundDescription(desc: string): string {
  return desc
    .replace(/\bwith\s+(?:a\s+)?(?:crowd|crowds|group|groups|lots|dozens)\s+of\s+(?:students|teachers|people|passengers|travelers|pedestrians|visitors|workers|guests|bystanders)[^,.]*/gi, "")
    .replace(/\b(?:busy|crowded)\s+(?:travelers|passengers|pedestrians|students|shoppers|commuters|crowds)\b/gi, "")
    .replace(/\b(?:no\s+humans|no\s+people|no\s+characters|no\s+silhouettes|no\s+readable\s+text|scenery)\b/gi, "")
    .replace(/painted (?:scenery|environment|background)/gi, "2D anime background art")
    .replace(/\b(?:oil painting|painterly|brushstrokes|photorealistic|photorealism|live action)\b/gi, "clean anime cel-shaded art")
    .replace(/,\s*,+/g, ", ")
    .replace(/^[,\s]+|[,\s]+$/g, "")
    .trim();
}

export interface ExpressionSetResult {
  track: "A_ref_edit" | "B_grid_2x2" | "C_single";
  generated: Array<{ expression: string; file: string }>;
  errors: string[];
}

/** Convert an arbitrary image buffer (PNG/JPG/WEBP) into PNG file on disk via sharp. */
export async function saveBufferAsPng(buffer: Buffer, targetPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  await sharp(buffer).png().toFile(targetPath);
}

/**
 * Gender-aware danbooru token for the no-prompt character fallback.
 * female -> 1girl, male -> 1man, unknown/missing -> 1person + console.warn.
 * Entries that carry a prompt are untouched (gender already anchored upstream).
 */
export function genderTokenForEntry(entry: Pick<AssetEntry, "gender" | "label" | "file">): string {
  if (entry.gender === "male") return "1man";
  if (entry.gender === "female") return "1girl";
  console.warn(
    `[ProviderImage] Gender unknown for character ${entry.label || entry.file}; using neutral "1person" fallback - check Bible/attribution gender`,
  );
  return "1person";
}

export interface ProviderImageProducerConfig {
  provider: ImageProvider;
  model?: string;
}

/**
 * Unified AssetProducer delegating all API calls to @novel2gal/providers ImageProvider
 * so every providerKind shares its capabilities, endpoint formatting, and valid aspect sizes.
 */
export class ProviderImageProducer implements AssetProducer {
  readonly name: string;
  private provider: ImageProvider;
  private model?: string;

  constructor(config: ProviderImageProducerConfig) {
    this.provider = config.provider;
    this.model = config.model?.trim() || undefined;
    this.name = config.provider.name;
  }

  async generate(entry: AssetEntry, outputDir: string): Promise<string> {
    const prompt = this.buildPrompt(entry);
    const pngFile = entry.file.replace(/\.svg$/, ".png");
    const filePath = path.join(outputDir, pngFile);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    const aspectRatio = this.resolveAspectRatio(entry);
    const result = await this.provider.generateImage({
      prompt,
      model: this.model,
      aspectRatio,
      numImages: 1,
      transparentBg: entry.type === "character" && this.provider.capabilities.supportsTransparentBg,
    });

    const img = result.images?.[0];
    if (!img?.base64 && !img?.url) {
      throw new Error(`No image data returned by provider "${this.provider.name}"`);
    }

    if (img.base64) {
      fs.writeFileSync(filePath, Buffer.from(img.base64, "base64"));
    } else if (img.url) {
      await this.downloadFile(img.url, filePath);
    }

    if (entry.type === "character" && fs.existsSync(filePath)) {
      try {
        await processCharacterTransparency(filePath, filePath);
        await normalizeSpriteTo960(filePath, filePath);
      } catch (err) {
        console.warn(`[ProviderImage] Sprite normalization failed, keeping original: ${err}`);
      }
    }

    entry.file = pngFile;
    return pngFile;
  }

  /**
   * Capability-adaptive multi-expression character generation:
   * - Track A (`supportsImageEditRef`): neutral anchor first, then reference-edit face swaps + torso-locked compositing
   * - Track B (`!supportsImageEditRef && count >= 2`): 2×2 grid generation -> quadrant slice + fallback retry on empty quadrants
   * - Track C (single expression): direct single generate() + 960×960 normalization
   */
  async generateCharacterExpressionSet(
    input: {
      characterId: string;
      baseEntry: AssetEntry;
      expressions: Array<{ key: string; file: string; entry: AssetEntry }>;
    },
    outputDir: string,
  ): Promise<ExpressionSetResult> {
    const items = input.expressions;
    if (items.length === 0) return { track: "C_single", generated: [], errors: [] };

    if (items.length === 1) {
      const single = items[0]!;
      try {
        const file = await this.generate({ ...single.entry, file: single.file, expression: single.key }, outputDir);
        return { track: "C_single", generated: [{ expression: single.key, file }], errors: [] };
      } catch (err) {
        return {
          track: "C_single",
          generated: [],
          errors: [`char:${input.characterId}:${single.key}: ${err instanceof Error ? err.message : String(err)}`],
        };
      }
    }

    const generated: Array<{ expression: string; file: string }> = [];
    const errors: string[] = [];

    // Track A: Reference-edit providers
    if (this.provider.capabilities.supportsImageEditRef) {
      const anchorItem = items.find((i) => i.key === "neutral" || i.key === "default") ?? items[0]!;
      let anchorAbsPath: string;
      try {
        const anchorRel = await this.generate(
          { ...anchorItem.entry, file: anchorItem.file, expression: anchorItem.key },
          outputDir,
        );
        anchorAbsPath = path.join(outputDir, anchorRel);
        generated.push({ expression: anchorItem.key, file: anchorRel });
      } catch (err) {
        return {
          track: "A_ref_edit",
          generated,
          errors: [`char:${input.characterId}:${anchorItem.key}: ${err instanceof Error ? err.message : String(err)}`],
        };
      }

      const anchorBase64 = fs.readFileSync(anchorAbsPath).toString("base64");
      const basePrompt = this.buildPrompt({ ...input.baseEntry, type: "character", expression: "neutral" });

      for (const item of items) {
        if (item.key === anchorItem.key) continue;
        const destRel = item.file.replace(/\.svg$/, ".png");
        const destAbs = path.join(outputDir, destRel);
        const tmpAbs = `${destAbs}.tmp_ref.png`;
        try {
          const res = await this.provider.generateImage({
            prompt: `Keep identical character design, hairstyle, outfit, pose, lighting and 960x960 framing from reference image. Change ONLY facial expression to ${item.key}. ${basePrompt}`,
            referenceImageBase64: anchorBase64,
            model: this.model,
            aspectRatio: "portrait_3_4",
            numImages: 1,
            transparentBg: this.provider.capabilities.supportsTransparentBg,
          });
          const img = res.images?.[0];
          if (!img?.base64 && !img?.url) throw new Error("Empty image data in Track A edit response");
          fs.mkdirSync(path.dirname(tmpAbs), { recursive: true });
          if (img.base64) {
            fs.writeFileSync(tmpAbs, Buffer.from(img.base64, "base64"));
          } else if (img.url) {
            await this.downloadFile(img.url, tmpAbs);
          }
          await processCharacterTransparency(tmpAbs, tmpAbs);
          await normalizeSpriteTo960(tmpAbs, tmpAbs);
          await compositeFaceOverAnchor(anchorAbsPath, tmpAbs, destAbs);
          if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs);
          generated.push({ expression: item.key, file: destRel });
        } catch (err) {
          if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs);
          errors.push(`char:${input.characterId}:${item.key}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      return { track: "A_ref_edit", generated, errors };
    }

    // Track B: Non-reference providers -> 2×2 expression grid sheet batches (4 per call)
    for (let offset = 0; offset < items.length; offset += 4) {
      const batch = items.slice(offset, offset + 4);
      if (batch.length === 1) {
        const single = batch[0]!;
        try {
          const file = await this.generate({ ...single.entry, file: single.file, expression: single.key }, outputDir);
          generated.push({ expression: single.key, file });
        } catch (err) {
          errors.push(`char:${input.characterId}:${single.key}: ${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }

      const paddedKeys: [string, string, string, string] = [
        batch[0]!.key,
        batch[1]!.key,
        batch[2]?.key ?? "__pad_2",
        batch[3]?.key ?? "__pad_3",
      ];
      const basePrompt = this.buildPrompt({ ...input.baseEntry, type: "character", expression: "neutral" });
      const sheetPrompt =
        `2x2 grid character expression sheet of the exact same 2D Japanese anime character, four equal quadrants separated cleanly with wide pure solid white margins, ` +
        `top-left=${paddedKeys[0]}, top-right=${paddedKeys[1]}, bottom-left=${paddedKeys[2] === "__pad_2" ? batch[0]!.key : paddedKeys[2]}, bottom-right=${paddedKeys[3] === "__pad_3" ? batch[1]!.key : paddedKeys[3]}. ` +
        `Identical face, hair, outfit, thigh-up standing framing across all 4 panels, strictly 2D hand-drawn anime cel-shaded style, clean ink lineart, NOT photorealistic, NOT a photograph. ${basePrompt}`;

      const sheetTmpDir = path.join(outputDir, `.tmp_sheet_${input.characterId}_${offset}`);
      const sheetFile = path.join(sheetTmpDir, "sheet.png");
      try {
        fs.mkdirSync(sheetTmpDir, { recursive: true });
        const res = await this.provider.generateImage({
          prompt: sheetPrompt,
          model: this.model,
          aspectRatio: "square_1_1",
          numImages: 1,
          transparentBg: false,
        });
        const img = res.images?.[0];
        if (!img?.base64 && !img?.url) throw new Error("Empty image data for 2x2 sheet");
        if (img.base64) {
          fs.writeFileSync(sheetFile, Buffer.from(img.base64, "base64"));
        } else if (img.url) {
          await this.downloadFile(img.url, sheetFile);
        }

        const sliceDir = path.join(sheetTmpDir, "slices");
        const sliced = await slice2x2ExpressionSheet(sheetFile, paddedKeys, sliceDir);
        for (let bIdx = 0; bIdx < batch.length; bIdx++) {
          const targetItem = batch[bIdx]!;
          const sliceItem = sliced[bIdx]!;
          const destRel = targetItem.file.replace(/\.svg$/, ".png");
          const destAbs = path.join(outputDir, destRel);
          if (sliceItem.valid && fs.existsSync(sliceItem.filePath)) {
            fs.mkdirSync(path.dirname(destAbs), { recursive: true });
            fs.copyFileSync(sliceItem.filePath, destAbs);
            generated.push({ expression: targetItem.key, file: destRel });
          } else {
            // Quadrant failed occupancy check — fallback single generation
            try {
              const fbFile = await this.generate({ ...targetItem.entry, file: destRel, expression: targetItem.key }, outputDir);
              generated.push({ expression: targetItem.key, file: fbFile });
            } catch (fbErr) {
              errors.push(`char:${input.characterId}:${targetItem.key}: ${fbErr instanceof Error ? fbErr.message : String(fbErr)}`);
            }
          }
        }
      } catch (err) {
        // Sheet call failed -> fallback individual generations
        for (const targetItem of batch) {
          try {
            const fbFile = await this.generate({ ...targetItem.entry, file: targetItem.file, expression: targetItem.key }, outputDir);
            generated.push({ expression: targetItem.key, file: fbFile });
          } catch (fbErr) {
            errors.push(`char:${input.characterId}:${targetItem.key}: ${fbErr instanceof Error ? fbErr.message : String(fbErr)}`);
          }
        }
      } finally {
        fs.rmSync(sheetTmpDir, { recursive: true, force: true });
      }
    }

    return { track: "B_grid_2x2", generated, errors };
  }

  getSupportedTypes(): Array<"background" | "character" | "cg" | "music" | "voice"> {
    return ["background", "character", "cg"];
  }

  private resolveAspectRatio(entry: AssetEntry): ImageAspectRatio {
    if (entry.type === "background" || entry.type === "cg") return "landscape_16_9";
    if (entry.type === "character") return "portrait_3_4";
    return "square_1_1";
  }

  buildPrompt(entry: AssetEntry): string {
    let p = "";
    switch (entry.type) {
      case "background": {
        const cleaned = entry.prompt ? sanitizeBackgroundDescription(entry.prompt) : "";
        if (cleaned.length > 10) {
          p =
            `2D Japanese anime visual novel background illustration, Makoto Shinkai and Key visual novel background art style, clean crisp architectural ink lineart, painted 2D anime cel lighting, flat horizontal eye-level horizon, unobstructed foreground space, strictly no photorealism, no 3D render, no readable text, no gibberish letters or signs, strictly empty scenery with no people or silhouettes. ` +
            `${cleaned}, no humans, no text, no signage`;
        } else {
          p =
            `2D Japanese anime visual novel background illustration, clean crisp architectural ink lineart, flat anime cel lighting, ${entry.label || "empty scenery"}, eye-level perspective, unobstructed foreground, strictly no photorealism, no 3D render, no readable text, no signage, strictly empty scenery with no people`;
        }
        break;
      }
      case "character": {
        if (entry.file.includes("char_unknown") || entry.label === "未知") {
          throw new Error("SKIP_UNKNOWN_CHARACTER");
        }
        const stylePrefix =
          "2D Japanese anime visual novel character sprite, clean crisp fine ink lineart, flat cel shading, commercial otome and galgame illustration style, strictly not photorealistic, not a real photo, no 3D render, solo, 1person, thigh-up cowboy shot, looking directly at viewer, isolated on pure solid white background";
        const styleSuffix =
          "strictly 2D hand-drawn anime illustration, NOT a photograph, NOT live-action, NOT realistic human skin";
        if (entry.prompt && entry.prompt.trim().length > 10) {
          p = entry.prompt.trim();
          const expr = entry.expression && entry.expression !== "default" ? entry.expression : undefined;
          if (expr && !p.includes(`expression: ${expr}`)) {
            p = `${p}, facial expression: ${expr}`;
          }
          if (!/cel shading|galgame illustration|not photorealistic/i.test(p)) {
            p = `${stylePrefix}, ${p}`;
          } else if (!p.toLowerCase().includes("solo")) {
            p = `solo, 1person, thigh-up cowboy shot, ${p}`;
          }
          if (!/not a photograph/i.test(p)) {
            p = `${p}, ${styleSuffix}`;
          }
        } else {
          p = `masterpiece, best quality, ${genderTokenForEntry(entry)}, ${stylePrefix}, ${entry.label || "character"}, facial expression: ${entry.expression || "neutral"}, ${styleSuffix}`;
        }
        break;
      }
      case "cg":
        p = `2D Japanese anime visual novel CG, dramatic cel-shaded illustration, clean crisp lineart, emotional scene, ${entry.label}, strictly not photorealistic, not a real photo`;
        break;
      default:
        p = `2D anime visual novel asset, ${entry.label}, clean ink lineart, cel shading, solid white background, not photorealistic`;
        break;
    }

    if (p.trim().endsWith(",")) {
      p += " 2D anime visual novel";
    }
    return p;
  }

  private async downloadFile(url: string, filePath: string): Promise<void> {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": "Mozilla/5.0", Accept: "image/*" },
        });
        if (!res.ok) throw new Error(`Download failed: ${res.status}`);
        const buffer = await res.arrayBuffer();
        fs.writeFileSync(filePath, Buffer.from(buffer));
        return;
      } catch (err: any) {
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }
}
