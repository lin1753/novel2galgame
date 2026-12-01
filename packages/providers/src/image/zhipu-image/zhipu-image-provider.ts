import OpenAI from "openai";
import type {
  ImageProvider,
  ImageProviderCapabilities,
  ImageGenerationRequest,
  ImageGenerationResult,
} from "../interfaces.js";

export interface ZhipuImageProviderConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}

export class ZhipuImageProvider implements ImageProvider {
  readonly name = "zhipu-image";
  readonly capabilities: ImageProviderCapabilities = {
    aspectRatios: {
      landscape_16_9: "1344x768",
      portrait_3_4: "768x1344",
      square_1_1: "1024x1024",
    },
    supportsTransparentBg: false,
    supportsImageEditRef: false,
    supportsSeed: false,
    responseFormat: "url",
  };
  private client: OpenAI;
  private defaultModel: string;

  constructor(config: ZhipuImageProviderConfig) {
    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl?.trim() || "https://open.bigmodel.cn/api/paas/v4",
    });
    this.defaultModel = config.defaultModel?.trim() || "cogview-4-250304";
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
    return ["cogview-4-250304", "cogview-4", "cogview-3-flash"];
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
