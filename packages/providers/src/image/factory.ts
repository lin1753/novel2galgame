import type {
  ImageProvider,
  ImageProviderCapabilities,
  ImageProviderKind,
} from "./interfaces.js";
import { OpenAIImageProvider } from "./openai-image/openai-image-provider.js";
import { SiliconFlowImageProvider } from "./siliconflow-image/siliconflow-image-provider.js";
import { ZhipuImageProvider } from "./zhipu-image/zhipu-image-provider.js";
import { AgnesImageProvider } from "./agnes-image/agnes-image-provider.js";
import { CustomImageProvider } from "./custom-image/custom-image-provider.js";

export interface CreateImageProviderOptions {
  providerKind: ImageProviderKind;
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
}

export interface ImageProviderCatalogItem {
  providerKind: ImageProviderKind;
  displayName: string;
  defaultBaseUrl: string;
  defaultModel: string;
  recommendedModels: string[];
  capabilities: ImageProviderCapabilities;
}

export const IMAGE_PROVIDER_CATALOG: ImageProviderCatalogItem[] = [
  {
    providerKind: "openai-image",
    displayName: "OpenAI Image (gpt-image-1)",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-image-1",
    recommendedModels: ["gpt-image-1", "dall-e-3"],
    capabilities: {
      aspectRatios: { landscape_16_9: "1536x1024", portrait_3_4: "1024x1536", square_1_1: "1024x1024" },
      supportsTransparentBg: true,
      supportsImageEditRef: true,
      supportsSeed: false,
      responseFormat: "b64_json",
    },
  },
  {
    providerKind: "siliconflow-image",
    displayName: "SiliconFlow (FLUX / SD3.5)",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "black-forest-labs/FLUX.1-schnell",
    recommendedModels: [
      "black-forest-labs/FLUX.1-schnell",
      "black-forest-labs/FLUX.1-dev",
      "stabilityai/stable-diffusion-3-5-large",
    ],
    capabilities: {
      aspectRatios: { landscape_16_9: "1344x768", portrait_3_4: "768x1024", square_1_1: "1024x1024" },
      supportsTransparentBg: false,
      supportsImageEditRef: false,
      supportsSeed: true,
      responseFormat: "url",
    },
  },
  {
    providerKind: "zhipu-image",
    displayName: "智谱 AI (CogView-4)",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "cogview-4-250304",
    recommendedModels: ["cogview-4-250304", "cogview-4", "cogview-3-flash"],
    capabilities: {
      aspectRatios: { landscape_16_9: "1344x768", portrait_3_4: "768x1344", square_1_1: "1024x1024" },
      supportsTransparentBg: false,
      supportsImageEditRef: false,
      supportsSeed: false,
      responseFormat: "url",
    },
  },
  {
    providerKind: "agnes-image",
    displayName: "Agnes 测试免费生图预设",
    defaultBaseUrl: "https://apihub.agnes-ai.com/v1",
    defaultModel: "agnes-image-2.1-flash",
    recommendedModels: ["agnes-image-2.1-flash"],
    capabilities: {
      aspectRatios: { landscape_16_9: "1024x768", portrait_3_4: "768x1024", square_1_1: "1024x1024" },
      supportsTransparentBg: false,
      supportsImageEditRef: false,
      supportsSeed: false,
      responseFormat: "auto",
    },
  },
  {
    providerKind: "custom-image",
    displayName: "自定义 OpenAI Images 兼容源",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-image-1",
    recommendedModels: ["gpt-image-1"],
    capabilities: {
      aspectRatios: { landscape_16_9: "1024x768", portrait_3_4: "768x1024", square_1_1: "1024x1024" },
      supportsTransparentBg: false,
      supportsImageEditRef: false,
      supportsSeed: false,
      responseFormat: "auto",
    },
  },
];

/** Instantiate an ImageProvider explicitly from its declared providerKind. */
export function createImageProvider(options: CreateImageProviderOptions): ImageProvider {
  const baseUrl = options.baseUrl?.trim() || undefined;
  const defaultModel = options.defaultModel?.trim() || undefined;

  switch (options.providerKind) {
    case "openai-image":
      return new OpenAIImageProvider({ apiKey: options.apiKey, baseUrl, defaultModel });
    case "siliconflow-image":
      return new SiliconFlowImageProvider({ apiKey: options.apiKey, baseUrl, defaultModel });
    case "zhipu-image":
      return new ZhipuImageProvider({ apiKey: options.apiKey, baseUrl, defaultModel });
    case "agnes-image":
      return new AgnesImageProvider({ apiKey: options.apiKey, baseUrl, defaultModel });
    case "custom-image":
      return new CustomImageProvider({
        apiKey: options.apiKey,
        baseUrl: baseUrl ?? "https://api.openai.com/v1",
        defaultModel,
      });
    default: {
      const exhaustive: never = options.providerKind;
      throw new Error(`Unsupported image providerKind: ${String(exhaustive)}`);
    }
  }
}
