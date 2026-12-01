import OpenAI from "openai";
import type {
  ImageProvider,
  ImageProviderCapabilities,
  ImageGenerationRequest,
  ImageGenerationResult,
} from "../interfaces.js";

export interface OpenAIImageProviderConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}

export class OpenAIImageProvider implements ImageProvider {
  readonly name = "openai-image";
  readonly capabilities: ImageProviderCapabilities = {
    aspectRatios: {
      landscape_16_9: "1536x1024",
      portrait_3_4: "1024x1536",
      square_1_1: "1024x1024",
    },
    supportsTransparentBg: true,
    supportsImageEditRef: true,
    supportsSeed: false,
    responseFormat: "b64_json",
  };
  private client: OpenAI;
  private defaultModel: string;

  constructor(config: OpenAIImageProviderConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey,
      ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
    });
    this.defaultModel = config.defaultModel?.trim() || "gpt-image-1";
  }

  async generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const model = request.model?.trim() || this.defaultModel;
    const size = this.resolveSize(request);
    const isGptImage = model.startsWith("gpt-image");

    const params: Record<string, unknown> = {
      model,
      prompt: request.prompt,
      n: request.numImages ?? 1,
      size,
    };

    if (isGptImage) {
      params.quality = "high";
      if (request.transparentBg) {
        params.background = "transparent";
        params.output_format = "png";
      }
    }

    const response = await this.client.images.generate(params as any);

    return {
      images: (response.data ?? []).map((img) => ({
        url: img.url ?? undefined,
        base64: img.b64_json ?? undefined,
        revisedPrompt: img.revised_prompt ?? undefined,
      })),
      model,
      provider: this.name,
    };
  }

  getSupportedModels(): string[] {
    return ["gpt-image-1", "dall-e-3"];
  }

  getDefaultSize(): { width: number; height: number } {
    return { width: 1024, height: 1536 };
  }

  private resolveSize(request: ImageGenerationRequest): string {
    if (request.aspectRatio) {
      return this.capabilities.aspectRatios[request.aspectRatio];
    }
    const { width, height } = request;
    if (width && height) {
      if (width === height) return this.capabilities.aspectRatios.square_1_1;
      if (width > height) return this.capabilities.aspectRatios.landscape_16_9;
      return this.capabilities.aspectRatios.portrait_3_4;
    }
    return this.capabilities.aspectRatios.portrait_3_4;
  }
}
