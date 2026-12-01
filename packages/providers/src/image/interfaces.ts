export type ImageAspectRatio = "landscape_16_9" | "portrait_3_4" | "square_1_1";

export type ImageProviderKind =
  | "openai-image"
  | "siliconflow-image"
  | "zhipu-image"
  | "agnes-image"
  | "custom-image";

export interface ImageProviderCapabilities {
  aspectRatios: Record<ImageAspectRatio, string>;
  supportsTransparentBg: boolean;
  supportsImageEditRef: boolean;
  supportsSeed: boolean;
  responseFormat: "b64_json" | "url" | "auto";
}

export interface ImageGenerationRequest {
  prompt: string;
  negativePrompt?: string;
  width?: number;
  height?: number;
  aspectRatio?: ImageAspectRatio;
  numImages?: number;
  model?: string;
  style?: string;
  seed?: number;
  transparentBg?: boolean;
  referenceImageBase64?: string;
}

export interface GeneratedImage {
  url?: string;
  base64?: string;
  revisedPrompt?: string;
  metadata?: Record<string, unknown>;
}

export interface ImageGenerationResult {
  images: GeneratedImage[];
  model: string;
  provider: string;
  usage?: { promptTokens?: number; totalTokens?: number };
}

export type ImageGenerationStatus = "pending" | "processing" | "completed" | "failed";

export interface ImageGenerationTask {
  taskId: string;
  status: ImageGenerationStatus;
  request: ImageGenerationRequest;
  result?: ImageGenerationResult;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

export interface ImageProvider {
  readonly name: string;
  readonly capabilities: ImageProviderCapabilities;
  generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
  generateImageAsync?(request: ImageGenerationRequest): Promise<ImageGenerationTask>;
  checkTaskStatus?(taskId: string): Promise<ImageGenerationTask>;
  getSupportedModels(): string[];
  getDefaultSize(): { width: number; height: number };
}
