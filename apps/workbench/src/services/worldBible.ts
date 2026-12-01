import { request } from './api'

export type CharacterRoleTier = 'protagonist' | 'main' | 'supporting' | 'cameo'
export type AgeGroup = 'child' | 'teen' | 'young_adult' | 'middle_aged' | 'elderly'
export type TimeOfDay = 'day' | 'sunset' | 'night'
export type WorldGenre = 'modern' | 'school' | 'ancient' | 'xianxia'
export type WorldArtStyleKey = 'modern-2d-galgame' | 'school-2d-galgame' | 'ancient-2d-galgame'

export interface CharacterVisualSpec {
  hair: string
  eyes: string
  faceAndBuild: string
  defaultOutfit: string
}

export interface CharacterBibleEntry {
  characterId: string
  canonicalName: string
  aliases: string[]
  roleTier: CharacterRoleTier
  gender: 'female' | 'male' | 'unknown'
  ageGroup: AgeGroup
  personaSummary: string
  firstSeenChapterIndex?: number
  isGroup?: boolean
  visualSpec?: CharacterVisualSpec
}

export interface LocationBibleEntry {
  locationId: string
  canonicalName: string
  supportedTimes: TimeOfDay[]
  visualDescription: string
}

export interface WorldBible {
  version: '2.0'
  projectId: string
  genre: WorldGenre
  artStyleKey: WorldArtStyleKey
  characters: Record<string, CharacterBibleEntry>
  locations: Record<string, LocationBibleEntry>
  lockedByUser?: boolean
  updatedAt: string
}

export const worldBibleApi = {
  get: (projectId: string) =>
    request<{ exists: boolean; worldBible: WorldBible | null }>(`/projects/${projectId}/world-bible`),

  run: (projectId: string) =>
    request<{ success: boolean; worldBible: WorldBible; degraded?: string; fallbackReason?: string }>(
      `/projects/${projectId}/world-bible/run`,
      { method: 'POST', body: '{}' },
    ),

  save: (projectId: string, worldBible: WorldBible) =>
    request<{ success: boolean; worldBible: WorldBible }>(`/projects/${projectId}/world-bible`, {
      method: 'PUT',
      body: JSON.stringify(worldBible),
    }),

  mergeCharacters: (projectId: string, sourceCharId: string, targetCharId: string) =>
    request<{ success: boolean; worldBible: WorldBible }>(
      `/projects/${projectId}/world-bible/merge-characters`,
      {
        method: 'POST',
        body: JSON.stringify({ sourceCharId, targetCharId }),
      },
    ),
}
