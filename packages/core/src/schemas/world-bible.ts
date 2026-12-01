import { z } from "zod";
import { CANONICAL_EXPRESSIONS } from "../domain/world-bible.js";

export const characterRoleTierSchema = z.enum(["protagonist", "main", "supporting", "cameo"]);

export const ageGroupSchema = z.enum(["child", "teen", "young_adult", "middle_aged", "elderly"]);

export const canonicalExpressionSchema = z.enum(CANONICAL_EXPRESSIONS);

export const timeOfDaySchema = z.enum(["day", "sunset", "night"]);

export const worldGenreSchema = z.enum(["modern", "school", "ancient", "xianxia"]);

export const worldArtStyleKeySchema = z.enum([
  "modern-2d-galgame",
  "school-2d-galgame",
  "ancient-2d-galgame",
]);

export const characterVisualSpecSchema = z.object({
  hair: z.string().min(1),
  eyes: z.string().min(1),
  faceAndBuild: z.string().min(1),
  defaultOutfit: z.string().min(1),
});

export const characterBibleEntrySchema = z.object({
  characterId: z.string().min(1),
  canonicalName: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  roleTier: characterRoleTierSchema,
  gender: z.enum(["female", "male", "unknown"]),
  ageGroup: ageGroupSchema,
  personaSummary: z.string().default(""),
  firstSeenChapterIndex: z.number().int().nonnegative().optional(),
  isGroup: z.boolean().optional(),
  visualSpec: characterVisualSpecSchema.optional(),
});

export const locationBibleEntrySchema = z.object({
  locationId: z.string().min(1),
  canonicalName: z.string().min(1),
  supportedTimes: z.array(timeOfDaySchema).min(1),
  visualDescription: z.string().min(1),
});

export const worldBibleSchema = z.object({
  version: z.literal("2.0"),
  projectId: z.string().min(1),
  genre: worldGenreSchema,
  artStyleKey: worldArtStyleKeySchema,
  characters: z.record(characterBibleEntrySchema),
  locations: z.record(locationBibleEntrySchema),
  lockedByUser: z.boolean().optional(),
  updatedAt: z.string(),
});
