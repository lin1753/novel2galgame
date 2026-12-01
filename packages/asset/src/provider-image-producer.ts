import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { ImageProvider, ImageAspectRatio } from "@novel2gal/providers";
import type { AssetEntry, AssetProducer } from "./types.js";
import { removeWhiteBackground, hasTransparency } from "./alpha-processor.js";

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
        const transparent = await hasTransparency(filePath);
        if (!transparent) {
          await removeWhiteBackground(filePath);
        }
      } catch (err) {
        console.warn(`[ProviderImage] Alpha processing failed, keeping original: ${err}`);
      }
    }

    entry.file = pngFile;
    return pngFile;
  }

  getSupportedTypes(): Array<"background" | "character" | "cg" | "music" | "voice"> {
    return ["background", "character", "cg"];
  }

  private resolveAspectRatio(entry: AssetEntry): ImageAspectRatio {
    if (entry.type === "background" || entry.type === "cg") return "landscape_16_9";
    if (entry.type === "character") return "portrait_3_4";
    return "square_1_1";
  }

  private buildPrompt(entry: AssetEntry): string {
    let p = "";
    switch (entry.type) {
      case "background": {
        if (entry.prompt && entry.prompt.trim().length > 10) {
          p = entry.prompt.replace(/painted (?:scenery|environment|background)/gi, "anime background art");
          p = p.replace(/oil painting|painterly|brushstrokes/gi, "clean lineart");
          if (!p.includes("no humans")) p += ", no humans, scenery";
          p = `Anime visual novel background, game CG style, 2D illustration, vibrant colors, detailed environment, no humans present. ${p}`;
        } else {
          p = `masterpiece, best quality, highres, visual novel background, 2D anime illustration, no humans, scenery, ${entry.label || "empty scenery"}, clean lineart, eye-level perspective`;
        }
        break;
      }
      case "character": {
        if (entry.file.includes("char_unknown") || entry.label === "未知") {
          throw new Error("SKIP_UNKNOWN_CHARACTER");
        }
        if (entry.prompt && entry.prompt.trim().length > 10) {
          p = entry.prompt;
          if (entry.expression && entry.expression !== "default" && !p.includes(`expression: ${entry.expression}`)) {
            p = `${p}, expression: ${entry.expression}`;
          }
          if (!p.toLowerCase().includes("solo")) {
            p = `solo, 1person, thigh-up portrait, looking at viewer, simple white background, ${p}`;
          }
        } else {
          p = `masterpiece, best quality, highres, ${genderTokenForEntry(entry)}, solo, sprite, visual novel, 2D anime illustration, thigh-up portrait, looking at viewer, ${entry.label || "character"}, expression: ${entry.expression || "neutral"}, clean fine lineart, cel shading, solid white background`;
        }
        break;
      }
      case "cg":
        p = `masterpiece, best quality, highres, cinematic visual novel CG, dramatic composition, emotional scene, ${entry.label}, clean 2D illustration`;
        break;
      default:
        p = `masterpiece, best quality, highres, visual novel asset, ${entry.label}, clean 2D lineart, solid white background`;
        break;
    }

    if (p.trim().endsWith(",")) {
      p += " visual novel";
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
