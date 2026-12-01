import OpenAI from "openai";
import type {
  ImageProvider,
  ImageProviderCapabilities,
  ImageGenerationRequest,
  ImageGenerationResult,
} from "../interfaces.js";

export interface AgnesImageProviderConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}

export class AgnesImageProvider implements ImageProvider {
  readonly name = "agnes-image";
  readonly capabilities: ImageProviderCapabilities = {
    aspectRatios: {
      landscape_16_9: "1024x768",
      portrait_3_4: "768x1024",
      square_1_1: "1024x1024",
    },
    supportsTransparentBg: false,
    supportsImageEditRef: false,
    supportsSeed: false,
    responseFormat: "auto",
  };
  private client: OpenAI;
  private defaultModel: string;

  constructor(config: AgnesImageProviderConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl?.trim() || "https://apihub.agnes-ai.com/v1",
    });
    this.defaultModel = config.defaultModel?.trim() || "agnes-image-2.1-flash";
  }

  async generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const model = request.model?.trim() || this.defaultModel;
    const size = this.resolveSize(request);

    const response = await this.client.images.generate({
      model,
      prompt: request.prompt,
      n: request.numImages ?? 1,
      size: size as any,
    });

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
    return ["agnes-image-2.1-flash"];
  }

  getDefaultSize(): { width: number; height: number } {
    return { width: 768, height: 1024 };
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
