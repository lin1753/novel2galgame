import OpenAI from "openai";
import type {
  ImageProvider,
  ImageProviderCapabilities,
  ImageGenerationRequest,
  ImageGenerationResult,
} from "../interfaces.js";

export interface SiliconFlowImageProviderConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}

export class SiliconFlowImageProvider implements ImageProvider {
  readonly name = "siliconflow-image";
  readonly capabilities: ImageProviderCapabilities = {
    aspectRatios: {
      landscape_16_9: "1344x768",
      portrait_3_4: "768x1024",
      square_1_1: "1024x1024",
    },
    supportsTransparentBg: false,
    supportsImageEditRef: false,
    supportsSeed: true,
    responseFormat: "url",
  };
  private client: OpenAI;
  private defaultModel: string;

  constructor(config: SiliconFlowImageProviderConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl?.trim() || "https://api.siliconflow.cn/v1",
    });
    this.defaultModel = config.defaultModel?.trim() || "black-forest-labs/FLUX.1-schnell";
  }

  async generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const model = request.model?.trim() || this.defaultModel;
    const size = this.resolveSize(request);

    const params: Record<string, unknown> = {
      model,
      prompt: request.prompt,
      n: request.numImages ?? 1,
      size,
    };
    if (request.seed !== undefined) {
      params.seed = request.seed;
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
    return [
      "black-forest-labs/FLUX.1-schnell",
      "black-forest-labs/FLUX.1-dev",
      "stabilityai/stable-diffusion-3-5-large",
      "stabilityai/stable-diffusion-xl-base-1.0",
    ];
  }

  getDefaultSize(): { width: number; height: number } {
    return { width: 1024, height: 1024 };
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
    return this.capabilities.aspectRatios.square_1_1;
  }
}
