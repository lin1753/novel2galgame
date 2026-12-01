import { z } from "zod";

// ===== VN Step Types (IR v1.2) =====

const BaseStepFields = {
  stepId: z.string(),
  order: z.number(),
  sourceUnitIds: z.array(z.string()).optional(),
  confidence: z.number().optional(),
};

export const BgStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("bg"),
  backgroundId: z.string(),
  backgroundLabel: z.string().optional(),
  timeOfDay: z.enum(["day", "sunset", "night"]).optional(),
  atmosphere: z.enum(["normal", "flashback", "rain", "sunset_glow"]).optional(),
});

export const ShowStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("show"),
  characterId: z.string(),
  expression: z.string().optional(),
  position: z.enum(["left_far", "left", "center", "right", "right_far"]).optional(),
  shotType: z.enum(["full_body", "thigh", "waist", "bust", "closeup"]).optional(),
  scale: z.number().optional(),
  enterEffect: z.enum(["none", "fade_in", "slide_in_left", "slide_in_right", "bounce"]).optional(),
  emphasis: z.enum(["normal", "focus", "dim"]).optional(),
});

export const HideStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("hide"),
  characterId: z.string(),
});

export const NarrationStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("narration"),
  text: z.string(),
});

export const SayStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("say"),
  characterId: z.string().optional(),
  displayName: z.string().optional(),
  text: z.string(),
});

export const ThoughtStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("thought"),
  characterId: z.string().optional(),
  displayName: z.string().optional(),
  text: z.string(),
});

export const PauseStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("pause"),
  durationMs: z.number().optional(),
});

export const TransitionStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("transition"),
  name: z.string().nullish(),
  cameraEffect: z
    .enum(["none", "shake_light", "shake_heavy", "zoom_in_slow", "zoom_punch", "flash_white", "reset"])
    .nullish(),
});

export const ActionStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("action"),
  characterId: z.string().optional(),
  characterName: z.string().optional(),
  text: z.string(),
});

export const SceneDescriptionStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("scene_description"),
  participantIds: z.array(z.string()).optional(),
  text: z.string(),
});

export const BgmStepSchema = z.object({
  ...BaseStepFields,
  type: z.literal("bgm"),
  trackId: z.enum(["daily", "warm", "romantic", "tense", "sad", "mysterious", "stop"]),
  fadeMs: z.number().nonnegative().optional(),
});

// ===== Discriminated Union =====

export const VNStepSchema = z.discriminatedUnion("type", [
  BgStepSchema,
  ShowStepSchema,
  HideStepSchema,
  NarrationStepSchema,
  SayStepSchema,
  ThoughtStepSchema,
  PauseStepSchema,
  TransitionStepSchema,
  ActionStepSchema,
  SceneDescriptionStepSchema,
  BgmStepSchema,
]);

// ===== VNScript =====

export const VNScriptSchema = z.object({
  sceneId: z.string(),
  chapterId: z.string(),
  steps: z.array(VNStepSchema),
  mappingMode: z.enum(["standard", "conservative"]),
  overallConfidence: z.number().min(0).max(1).optional(),
  suspiciousExpansions: z.array(z.string()).optional(),
});

// ===== IR Version =====

/** v1.2 (additive): bgm step + cameraEffect "reset" + BgStep timeOfDay/atmosphere. */
export const IR_VERSION = "1.2" as const;
