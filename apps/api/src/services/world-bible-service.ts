import fs from "node:fs";
import path from "node:path";
import type { ProjectState, WorldBible, CharacterBibleEntry } from "@novel2gal/core";
import { schemas } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import {
  readWorldBible,
  writeWorldBible,
  readCharacterProfiles,
  writeCharacterProfiles,
  writeProjectState,
  ChapterRepository,
} from "@novel2gal/storage";
import { runBookCastingAgent } from "@novel2gal/agents";

export function buildWorldBibleDraftFromProfiles(
  projectId: string,
  profiles: Record<string, any> | null,
): WorldBible | null {
  if (!profiles || Object.keys(profiles).length === 0) return null;
  const characters: Record<string, CharacterBibleEntry> = {};
  for (const [cid, prof] of Object.entries<any>(profiles)) {
    if (!prof) continue;
    const basePrompt = String(prof.baseline?.basePrompt || prof.basePrompt || "").trim();
    characters[cid] = {
      characterId: prof.characterId || cid,
      canonicalName: prof.canonicalName || cid,
      aliases: Array.isArray(prof.aliasSet) ? prof.aliasSet : [],
      roleTier: prof.isGroup ? "cameo" : "main",
      gender: prof.gender === "female" || prof.gender === "male" ? prof.gender : "unknown",
      ageGroup: "young_adult",
      personaSummary: basePrompt ? basePrompt.slice(0, 120) : prof.canonicalName || cid,
      ...(basePrompt
        ? {
            visualSpec: {
              hair: "see basePrompt",
              eyes: "see basePrompt",
              faceAndBuild: "see basePrompt",
              defaultOutfit: basePrompt,
            },
          }
        : {}),
    };
  }
  return {
    version: "2.0",
    projectId,
    genre: "modern",
    artStyleKey: "modern-2d-galgame",
    characters,
    locations: {},
    updatedAt: new Date().toISOString(),
  };
}

export function syncWorldBibleToCharacterProfiles(
  dataDir: string,
  projectId: string,
  bible: WorldBible,
): void {
  const profiles = readCharacterProfiles(dataDir, projectId) || {};
  const nowIso = new Date().toISOString();
  for (const entry of Object.values(bible.characters)) {
    if (entry.roleTier === "cameo" || !entry.visualSpec) continue;
    const genderToken = entry.gender === "female" ? "1girl, young woman" : entry.gender === "male" ? "1man, young man" : "1person";
    const composedPrompt = `${genderToken}, ${entry.visualSpec.hair}, ${entry.visualSpec.eyes}, ${entry.visualSpec.faceAndBuild}, ${entry.visualSpec.defaultOutfit}`;
    const existing = profiles[entry.characterId];
    if (!existing) {
      profiles[entry.characterId] = {
        characterId: entry.characterId,
        canonicalName: entry.canonicalName,
        aliasSet: entry.aliases,
        gender: entry.gender,
        baseline: {
          version: 1,
          basePrompt: composedPrompt,
          firstSeenChapter: `${projectId}_chapter_${String((entry.firstSeenChapterIndex ?? 0) + 1).padStart(4, "0")}`,
          lockedAt: nowIso,
        },
        basePrompt: composedPrompt,
        history: [],
        evidence: [],
        updatedAt: nowIso,
      };
    } else {
      existing.canonicalName = entry.canonicalName;
      existing.aliasSet = Array.from(new Set([...(existing.aliasSet ?? []), ...entry.aliases]));
      if (entry.gender !== "unknown") existing.gender = entry.gender;
      existing.updatedAt = nowIso;
    }
  }
  writeCharacterProfiles(dataDir, projectId, profiles);
}

export async function runAndPersistWorldBible(opts: {
  dataDir: string;
  project: ProjectState;
  chapterRepo: ChapterRepository;
  provider: LLMProvider;
  model: string;
}): Promise<{ worldBible: WorldBible; degraded?: string; fallbackReason?: string }> {
  const { dataDir, project, chapterRepo, provider, model } = opts;
  const chapters = chapterRepo.listByProject(project.projectId);
  const loadedChapters: Array<{ chapterId: string; title: string; text: string }> = [];

  for (const ch of chapters) {
    const srcPath = path.join(dataDir, "projects", project.projectId, "chapters", ch.chapterId, "source.txt");
    if (fs.existsSync(srcPath)) {
      loadedChapters.push({
        chapterId: ch.chapterId,
        title: ch.title,
        text: fs.readFileSync(srcPath, "utf-8"),
      });
    }
  }

  if (loadedChapters.length === 0) {
    throw new Error("未找到可用章节正文（请先完成文本导入与分章解析）");
  }

  const res = await runBookCastingAgent(
    {
      projectId: project.projectId,
      title: project.title,
      chapters: loadedChapters,
      genreHint: (project.config as any)?.genreHint ?? undefined,
    },
    provider,
    model,
  );

  if (!res.success || !res.data) {
    throw new Error(res.errorMessage || "Pass 0 WorldBible generation failed");
  }

  const validated = schemas.worldBibleSchema.parse(res.data);
  writeWorldBible(dataDir, project.projectId, validated);
  syncWorldBibleToCharacterProfiles(dataDir, project.projectId, validated);

  if (!(project.config as any)?.genreHint) {
    (project.config as any).genreHint = validated.genre;
  }
  if (!(project.config as any)?.visualStyleTemplate || (project.config as any).visualStyleTemplate === "default") {
    (project.config as any).visualStyleTemplate = validated.artStyleKey;
  }
  writeProjectState(dataDir, { ...project, updatedAt: new Date().toISOString() });

  return {
    worldBible: validated,
    degraded: res.degraded,
    fallbackReason: res.fallbackReason,
  };
}

export function mergeWorldBibleCharacters(
  dataDir: string,
  projectId: string,
  sourceCharId: string,
  targetCharId: string,
): WorldBible {
  const bible = readWorldBible(dataDir, projectId);
  if (!bible) throw new Error("WorldBible not found for project");
  const src = bible.characters[sourceCharId];
  const tgt = bible.characters[targetCharId];
  if (!src) throw new Error(`Character not found: ${sourceCharId}`);
  if (!tgt) throw new Error(`Character not found: ${targetCharId}`);
  if (sourceCharId === targetCharId) return bible;

  tgt.aliases = Array.from(
    new Set([
      ...(tgt.aliases ?? []),
      ...(src.aliases ?? []),
      src.canonicalName,
    ].filter((a) => a && a !== tgt.canonicalName)),
  );
  delete bible.characters[sourceCharId];
  bible.updatedAt = new Date().toISOString();
  writeWorldBible(dataDir, projectId, bible);

  const profiles = readCharacterProfiles(dataDir, projectId);
  if (profiles) {
    const pTgt = profiles[targetCharId];
    const pSrc = profiles[sourceCharId];
    if (pTgt && pSrc) {
      pTgt.aliasSet = Array.from(new Set([...(pTgt.aliasSet ?? []), ...(pSrc.aliasSet ?? []), pSrc.canonicalName]));
      pTgt.evidence = [...(pTgt.evidence ?? []), ...(pSrc.evidence ?? [])];
      delete profiles[sourceCharId];
      writeCharacterProfiles(dataDir, projectId, profiles);
    }
  }

  return bible;
}
