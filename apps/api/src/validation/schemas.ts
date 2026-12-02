import { z } from "zod";
import type { Request, Response } from "express";
import { sendApiError } from "./errors.js";

const httpUrlSchema = z
  .string()
  .trim()
  .min(1, "baseUrl 不能为空")
  .refine((val) => {
    try {
      const parsed = new URL(val);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }, "baseUrl 必须是合法的 http:// 或 https:// URL")
  .transform((val) => val.replace(/\/+$/, ""));

export const TextProviderKindSchema = z.enum(["openai-compatible", "local-sft", "ollama"]);
export const ImageProviderKindSchema = z.enum([
  "openai-image",
  "siliconflow-image",
  "zhipu-image",
  "agnes-image",
  "custom-image",
]);
export const ProviderKindSchema = z.union([TextProviderKindSchema, ImageProviderKindSchema]);

export const ProviderConnectionSchema = z
  .object({
    id: z.string().trim().min(1, "connection id 不能为空"),
    name: z.string().trim().min(1, "connection name 不能为空"),
    category: z.enum(["text", "image"]),
    providerKind: ProviderKindSchema,
    baseUrl: httpUrlSchema,
    apiKey: z.string().optional().default(""),
    defaultModel: z.string().trim().optional().default(""),
    enabled: z.boolean().optional().default(true),
  })
  .superRefine((val, ctx) => {
    const isImgKind = ImageProviderKindSchema.safeParse(val.providerKind).success;
    if (val.category === "image" && !isImgKind) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["providerKind"],
        message: `category 为 image 时，providerKind 不能是 ${val.providerKind}`,
      });
    }
    if (val.category === "text" && isImgKind) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["providerKind"],
        message: `category 为 text 时，providerKind 不能是 ${val.providerKind}`,
      });
    }
  });

export const RoleSlotAssignmentSchema = z.object({
  connectionId: z.string().trim().min(1, "connectionId 不能为空"),
  model: z.string().trim().optional().default(""),
});

export const RoleSlotAssignmentsSchema = z.object({
  textDirector: RoleSlotAssignmentSchema,
  textFast: RoleSlotAssignmentSchema,
  imageCloud: RoleSlotAssignmentSchema,
});

export const LegacyProfileSchema = z.object({
  name: z.string().trim().min(1, "name is required"),
  type: z.enum(["cloud", "local"]).optional().default("cloud"),
  providerKind: ProviderKindSchema.optional(),
  baseUrl: httpUrlSchema.optional().default("https://api.openai.com/v1"),
  apiKey: z.string().optional().default(""),
  defaultModel: z.string().trim().optional().default(""),
  imageModel: z.string().trim().optional().default(""),
  videoModel: z.string().trim().optional().default(""),
  enabled: z.boolean().optional().default(true),
});

export const PreflightBodySchema = z.object({
  scope: z.enum(["all", "textDirector", "textFast", "imageCloud"]).optional().default("all"),
  connectionId: z.string().trim().optional(),
  testImageLive: z.boolean().optional().default(false),
});

export const CreateProjectBodySchema = z.object({
  title: z.string().trim().min(1).optional(),
  config: z.record(z.unknown()).optional(),
});

export const AutoExportBodySchema = z.object({
  model: z.string().trim().optional(),
  maxChapters: z.number().int().positive().nullish(),
  generateAssets: z.boolean().optional(),
  onChapterFailure: z.enum(["continue", "stop"]).optional(),
});

export const AssetGenerateBodySchema = z.object({
  type: z.enum(["bg", "character", "cg"]),
  assetId: z.string().trim().min(1, "assetId 不能为空"),
  expression: z.string().trim().optional(),
  label: z.string().trim().optional(),
  prompt: z.string().nullable().optional(),
});

export const AssetGenerateCharSetBodySchema = z.object({
  characterId: z.string().trim().min(1, "characterId 不能为空"),
  regenerateAll: z.boolean().optional().default(true),
});

export const AssetPromptBodySchema = z.object({
  type: z.enum(["bg", "character"]),
  assetId: z.string().trim().min(1, "assetId 不能为空"),
  expression: z.string().trim().optional(),
  prompt: z.string().nullable(),
});

export const MergeWorldBibleCharsBodySchema = z.object({
  sourceCharId: z.string().trim().min(1, "sourceCharId 不能为空"),
  targetCharId: z.string().trim().min(1, "targetCharId 不能为空"),
});

export function parseBody<T extends z.ZodTypeAny>(
  schema: T,
  req: Request,
  res: Response,
): z.infer<T> | null {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const firstMsg = parsed.error.issues[0]?.message ?? "请求参数校验失败";
    sendApiError(res, 400, "VALIDATION_ERROR", firstMsg, parsed.error.issues);
    return null;
  }
  return parsed.data;
}
