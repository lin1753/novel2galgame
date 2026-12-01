export type CharacterRoleTier = "protagonist" | "main" | "supporting" | "cameo";

export type AgeGroup = "child" | "teen" | "young_adult" | "middle_aged" | "elderly";

export const CANONICAL_EXPRESSIONS = [
  "neutral",
  "happy",
  "shy",
  "angry",
  "sad",
  "surprised",
  "serious",
  "worried",
] as const;

export type CanonicalExpression = (typeof CANONICAL_EXPRESSIONS)[number];

export type TimeOfDay = "day" | "sunset" | "night";

export type WorldGenre = "modern" | "school" | "ancient" | "xianxia";

export type WorldArtStyleKey =
  | "modern-2d-galgame"
  | "school-2d-galgame"
  | "ancient-2d-galgame";

export interface CharacterVisualSpec {
  hair: string;
  eyes: string;
  faceAndBuild: string;
  defaultOutfit: string;
}

export interface CharacterBibleEntry {
  characterId: string;
  canonicalName: string;
  aliases: string[];
  roleTier: CharacterRoleTier;
  gender: "female" | "male" | "unknown";
  ageGroup: AgeGroup;
  personaSummary: string;
  firstSeenChapterIndex?: number;
  isGroup?: boolean;
  visualSpec?: CharacterVisualSpec;
}

export interface LocationBibleEntry {
  locationId: string;
  canonicalName: string;
  supportedTimes: TimeOfDay[];
  visualDescription: string;
}

export interface WorldBible {
  version: "2.0";
  projectId: string;
  genre: WorldGenre;
  artStyleKey: WorldArtStyleKey;
  characters: Record<string, CharacterBibleEntry>;
  locations: Record<string, LocationBibleEntry>;
  lockedByUser?: boolean;
  updatedAt: string;
}
