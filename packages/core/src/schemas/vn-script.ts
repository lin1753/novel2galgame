import { z } from "zod";

export const vnStepTypeSchema = z.enum([
  "bg",
  "show",
  "hide",
  "narration",
  "say",
  "thought",
  "pause",
  "transition",
  "action",
  "scene_description",
  "bgm",
]);

const baseVNStepSchema = z.object({
  stepId: z.string(),
  type: vnStepTypeSchema,
  order: z.number().int().nonnegative(),
  sourceUnitIds: z.array(z.string()).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const bgStepSchema = baseVNStepSchema.extend({
  type: z.literal("bg"),
  backgroundId: z.string(),
  backgroundLabel: z.string().optional(),
  timeOfDay: z.enum(["day", "sunset", "night"]).optional(),
  atmosphere: z.enum(["normal", "flashback", "rain", "sunset_glow"]).optional(),
});

export const showStepSchema = baseVNStepSchema.extend({
  type: z.literal("show"),
  characterId: z.string(),
  expression: z.string().optional(),
  position: z.enum(["left_far", "left", "center", "right", "right_far"]).optional(),
  shotType: z.enum(["full_body", "thigh", "waist", "bust", "closeup"]).optional(),
  scale: z.number().positive().optional(),
  enterEffect: z.enum(["none", "fade_in", "slide_in_left", "slide_in_right", "bounce"]).optional(),
  emphasis: z.enum(["normal", "focus", "dim"]).optional(),
});

export const hideStepSchema = baseVNStepSchema.extend({
  type: z.literal("hide"),
  characterId: z.string(),
});

export const narrationStepSchema = baseVNStepSchema.extend({
  type: z.literal("narration"),
  text: z.string(),
});

export const sayStepSchema = baseVNStepSchema.extend({
  type: z.literal("say"),
  characterId: z.string().optional(),
  displayName: z.string().optional(),
  text: z.string(),
});

export const thoughtStepSchema = baseVNStepSchema.extend({
  type: z.literal("thought"),
  characterId: z.string().optional(),
  displayName: z.string().optional(),
  text: z.string(),
});

export const actionStepSchema = baseVNStepSchema.extend({
  type: z.literal("action"),
  characterId: z.string().optional(),
  characterName: z.string().optional(),
  text: z.string(),
});

export const sceneDescriptionStepSchema = baseVNStepSchema.extend({
  type: z.literal("scene_description"),
  participantIds: z.array(z.string()).optional(),
  text: z.string(),
});

export const pauseStepSchema = baseVNStepSchema.extend({
  type: z.literal("pause"),
  durationMs: z.number().int().positive().optional(),
});

export const transitionStepSchema = baseVNStepSchema.extend({
  type: z.literal("transition"),
  name: z.string().nullish(),
  cameraEffect: z
    .enum(["none", "shake_light", "shake_heavy", "zoom_in_slow", "zoom_punch", "flash_white", "reset"])
    .nullish(),
});

export const bgmStepSchema = baseVNStepSchema.extend({
  type: z.literal("bgm"),
  trackId: z.enum(["daily", "warm", "romantic", "tense", "sad", "mysterious", "stop"]),
  fadeMs: z.number().nonnegative().optional(),
});

export const vnStepSchema = z.discriminatedUnion("type", [
  bgStepSchema,
  showStepSchema,
  hideStepSchema,
  narrationStepSchema,
  sayStepSchema,
  thoughtStepSchema,
  actionStepSchema,
  sceneDescriptionStepSchema,
  pauseStepSchema,
  transitionStepSchema,
  bgmStepSchema,
]);

export const vnScriptSchema = z.object({
  sceneId: z.string(),
  chapterId: z.string(),
  steps: z.array(vnStepSchema),
  mappingMode: z.enum(["standard", "conservative"]),
  overallConfidence: z.number().min(0).max(1).optional(),
  suspiciousExpansions: z.array(z.string()).optional(),
});

export const unitToStepMapSchema = z.object({
  sceneId: z.string(),
  map: z.array(
    z.object({
      unitId: z.string(),
      stepIds: z.array(z.string()),
    }),
  ),
});
