import fs from "node:fs";
import path from "node:path";
import { CanonicalEntityResolver, FILE_NAMES } from "@novel2gal/core";
import { readCharacterProfiles, readChapterJson } from "@novel2gal/storage";
import { formatWorldBibleForPrompt } from "@novel2gal/agents";
import {
  runAttributionStage,
  runNarrativeStage,
  runSceneFixup,
  runSegmentationStage,
} from "../stages/chapter-stages.js";
import { buildSubHashes, inputHashOf, promptHashFor, withStageCache } from "../stages/stage-cache.js";
import {
  attributionOutputSchema,
  narrativeOutputSchema,
  segmentationOutputSchema,
} from "../stages/schemas.js";
import { STAGE_VERSIONS } from "../stages/types.js";
import { type PendingProposalRecord } from "./pending-store.js";
import {
  agent,
  chapterArtifactPath,
  isGroupCharacterName,
  loadWorldBible,
  resolveProjectPath,
  stageCacheModelKey,
  stageCtx,
  type ChapterRunnerDeps,
  type ChapterRunnerState,
} from "./runner-context.js";

export async function runNarrativeStep(
  state: ChapterRunnerState,
  deps: ChapterRunnerDeps,
): Promise<Partial<ChapterRunnerState>> {
  const text = fs.readFileSync(resolveProjectPath(deps, state, state.chapterTextPath), "utf-8");
  const stageInput = { chapterId: state.chapterId, chapterTitle: state.chapterTitle, chapterText: text };
  const stageAgent = agent(deps, "narrative");
  const sctx = stageCtx(state, deps);

  const cached = await withStageCache(
    {
      stage: "narrative_parsing",
      stageVersion: STAGE_VERSIONS.narrative_parsing,
      artifactPath: chapterArtifactPath(deps, state, FILE_NAMES.narrativeUnits),
      outputSchema: narrativeOutputSchema,
      inputHash: inputHashOf(stageInput),
      inputSubHashes: buildSubHashes([
        ["chapterText", text],
        ["chapterTitle", state.chapterTitle],
      ]),
      promptHash: promptHashFor("narrative-parsing"),
      model: stageCacheModelKey(stageAgent),
      ctx: sctx,
    },
    () => runNarrativeStage(stageInput, stageAgent, sctx),
  );

  const out = cached.data;
  if (cached.cached) deps.onProgress?.("narrative_parsing", "Cache hit (skipped LLM call)");
  if (out.degraded) deps.onProgress?.("narrative_parsing", `L0 fallback: ${out.degraded}`);

  const patch: Partial<ChapterRunnerState> = {
    narrativePath: path.join("chapters", state.chapterId, "narrative_units.json"),
    currentStage: "attribution",
  };
  if (out.degraded) {
    if (state.fallbackPolicy === "fail") {
      patch.error = `stage degraded: ${out.degraded} (fallbackPolicy=fail)`;
    } else {
      patch.degradedStages = [...state.degradedStages, out.degraded];
    }
  }
  return patch;
}

export async function runAttributionStep(
  state: ChapterRunnerState,
  deps: ChapterRunnerDeps,
): Promise<Partial<ChapterRunnerState>> {
  const narrative = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "narrative_units.json");
  if (!narrative) return { error: "narrative_units.json missing before attribution" };

  let knownCharacters: Array<{ characterId?: string; canonicalName: string; aliases?: string[]; gender?: string }> | undefined;
  let characterKnowledge: string | undefined;

  const worldBible = loadWorldBible(deps, state.projectId);
  if (worldBible && Object.keys(worldBible.characters).length > 0) {
    knownCharacters = Object.values(worldBible.characters).map((c) => ({
      characterId: c.characterId,
      canonicalName: c.canonicalName,
      aliases: c.aliases,
      gender: c.gender,
    }));
    characterKnowledge = formatWorldBibleForPrompt(worldBible);
  } else if (deps.rag) {
    try {
      const recs: any[] = deps.rag.knowledgeStore?.characters?.records ?? [];
      const seen = new Map<string, { characterId?: string; canonicalName: string }>();
      for (const rec of recs) {
        if (rec.metadata?.projectId !== state.projectId) continue;
        const cname = rec.metadata?.canonicalName as string | undefined;
        const cid = rec.metadata?.characterId as string | undefined;
        if (cname && /[\u4e00-\u9fff]/.test(cname)) {
          seen.set(cname, { ...(cid ? { characterId: cid } : {}), canonicalName: cname });
        }
      }
      if (seen.size > 0) knownCharacters = Array.from(seen.values());
      const hybrid = await deps.rag.knowledgeStore?.searchCharactersHybrid?.(`${state.chapterTitle} characters`, 8, 0.6);
      if (Array.isArray(hybrid) && hybrid.length > 0) {
        characterKnowledge = hybrid
          .slice(0, 3)
          .map((c: any) => `角色"${c.canonicalName}"(首次出现: ${c.firstSeenIn}): ${c.appearance?.join("; ") ?? ""}`)
          .join("\n");
      }
    } catch { /* legacy optional */ }
  }

  const stageInput = { chapterId: state.chapterId, units: narrative.units, characterKnowledge, knownCharacters };
  const stageAgent = agent(deps, "attribution");
  const sctx = stageCtx(state, deps, { rag: { knownCharacters: knownCharacters as any }, worldBible });
  const artifactPath = chapterArtifactPath(deps, state, FILE_NAMES.attributedUnits);

  const cached = await withStageCache(
    {
      stage: "attribution",
      stageVersion: STAGE_VERSIONS.attribution,
      artifactPath,
      outputSchema: attributionOutputSchema,
      inputHash: inputHashOf(stageInput),
      inputSubHashes: buildSubHashes([
        ["units", narrative.units],
        ["knownCharacters", knownCharacters],
        ["characterKnowledge", characterKnowledge],
      ]),
      promptHash: promptHashFor("attribution"),
      model: stageCacheModelKey(stageAgent),
      ctx: sctx,
    },
    () => runAttributionStage(stageInput, stageAgent, sctx),
  );

  if (cached.cached) deps.onProgress?.("attribution", "Cache hit (skipped LLM call)");
  const out = cached.data as typeof cached.data & { aliasMap?: Record<string, string>; speakerIdToCharId?: Record<string, string> };

  // Deterministic entity alignment (M4)
  const pending: PendingProposalRecord[] = [];
  try {
    const stored = readCharacterProfiles(deps.dataDir, state.projectId) || {};
    const existingProfilesMap: Record<string, any> = {};
    for (const [cid, prof] of Object.entries<any>(stored)) {
      if (!prof) continue;
      existingProfilesMap[cid] = {
        characterId: prof.characterId ?? cid,
        canonicalName: prof.canonicalName ?? cid,
        aliasSet: Array.isArray(prof.aliasSet) ? prof.aliasSet : [],
      };
    }
    const hasKnown = Object.keys(existingProfilesMap).length > 0;
    const speakerIds = new Set<string>();
    for (const u of out.units as any[]) {
      const a = u.attribution ?? {};
      if (a.speakerId) speakerIds.add(a.speakerId);
      for (const pid of a.participantIds ?? []) speakerIds.add(pid);
    }
    const coScenes = [{
      sceneId: state.chapterId,
      characterIds: out.characters.map((c: any) => c.characterId),
      speakerIds: Array.from(speakerIds),
    }];

    const renames = new Map<string, string>();
    const nowIso = new Date().toISOString();
    for (const char of out.characters as any[]) {
      if (!char?.characterId) continue;
      if (!char.isGroup && isGroupCharacterName(char.canonicalName, char.gender)) {
        char.isGroup = true;
      }
      if (!hasKnown) continue;
      const rawId = char.characterId as string;
      const rawName = (char.canonicalName ?? rawId) as string;
      const res = CanonicalEntityResolver.resolve(rawName, rawId, existingProfilesMap, { scenes: coScenes });
      if (res.action === "matched_existing" && res.characterId !== rawId) {
        renames.set(rawId, res.characterId);
        char.characterId = res.characterId;
        char.canonicalName = res.canonicalName;
      } else if (res.action === "pending_confirmation") {
        pending.push({
          candidateId: rawId,
          candidateName: rawName,
          targetCharacterId: res.pendingProposal?.targetCharacterId ?? res.characterId,
          targetCanonicalName: res.pendingProposal?.targetCanonicalName ?? "",
          similarityScore: res.pendingProposal?.similarityScore ?? res.confidence,
          matchedBy: res.pendingProposal?.matchedBy ?? "levenshtein",
          sourceChapterId: state.chapterId,
          createdAt: nowIso,
        });
      }
    }

    if (renames.size > 0) {
      for (const u of out.units as any[]) {
        const a = u.attribution;
        if (!a) continue;
        if (a.speakerId && renames.has(a.speakerId)) a.speakerId = renames.get(a.speakerId);
        if (a.actorId && renames.has(a.actorId)) a.actorId = renames.get(a.actorId);
        if (a.thinkerId && renames.has(a.thinkerId)) a.thinkerId = renames.get(a.thinkerId);
        if (Array.isArray(a.participantIds)) {
          a.participantIds = a.participantIds.map((p: string) => renames.get(p) ?? p);
        }
      }
      if (out.aliasMap) {
        for (const [k, v] of Object.entries(out.aliasMap)) {
          if (typeof v === "string" && renames.has(v)) out.aliasMap[k] = renames.get(v)!;
        }
      }
      if (out.speakerIdToCharId) {
        for (const [k, v] of Object.entries(out.speakerIdToCharId)) {
          if (typeof v === "string" && renames.has(v)) out.speakerIdToCharId[k] = renames.get(v)!;
        }
      }
    }
  } catch (e) {
    deps.onProgress?.("attribution", `Entity alignment skipped: ${e instanceof Error ? e.message : e}`);
  }

  if (pending.length > 0 && deps.pendingStore) {
    const added = deps.pendingStore.save(state.chapterId, pending);
    if (added > 0) {
      deps.onProgress?.("attribution", `${added} pending merge proposal(s) persisted`);
    }
  }

  if (!cached.cached) {
    fs.writeFileSync(artifactPath, JSON.stringify(out, null, 2), "utf-8");
  }

  const patch: Partial<ChapterRunnerState> = {
    attributionPath: path.join("chapters", state.chapterId, "attributed_units.json"),
    pendingProposals: pending,
    currentStage: "scene_segmentation",
  };
  if (out.degraded) {
    if (state.fallbackPolicy === "fail") {
      patch.error = `stage degraded: ${out.degraded} (fallbackPolicy=fail)`;
    } else {
      patch.degradedStages = [...state.degradedStages, out.degraded];
    }
  }
  return patch;
}

export async function runSegmentationStep(
  state: ChapterRunnerState,
  deps: ChapterRunnerDeps,
): Promise<Partial<ChapterRunnerState>> {
  const attr = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "attributed_units.json");
  if (!attr) return { error: "attributed_units.json missing before segmentation" };

  let sceneHints: string | undefined;
  const worldBible = loadWorldBible(deps, state.projectId);
  if (worldBible && Object.keys(worldBible.locations).length > 0) {
    sceneHints = Object.values(worldBible.locations)
      .map((l) => `- ${l.locationId} (${l.canonicalName}) [${l.supportedTimes.join("/")}]`)
      .join("\n");
  } else if (deps.rag) {
    try {
      const patterns = await deps.rag.knowledgeStore?.searchScenePatterns?.(state.chapterTitle, 3);
      if (Array.isArray(patterns) && patterns.length > 0) {
        sceneHints = patterns
          .map((p: any) => `[${p.chapterTitle}] 场景数: ${p.sceneCount}, 地点: ${(p.locationHints ?? []).join(", ")}, 角色分布: ${JSON.stringify(p.characterDistribution ?? {})}`)
          .join("\n");
      }
    } catch { /* legacy optional */ }
  }

  const stageInput = { chapterId: state.chapterId, units: attr.units, sceneHints };
  const stageAgent = agent(deps, "segmentation");
  const sctx = stageCtx(state, deps, { worldBible });
  const artifactPath = chapterArtifactPath(deps, state, FILE_NAMES.segmentation);

  const cached = await withStageCache(
    {
      stage: "scene_segmentation",
      stageVersion: STAGE_VERSIONS.scene_segmentation,
      artifactPath,
      outputSchema: segmentationOutputSchema,
      inputHash: inputHashOf(stageInput),
      inputSubHashes: buildSubHashes([
        ["units", attr.units],
        ["sceneHints", sceneHints],
      ]),
      promptHash: promptHashFor("scene-segmentation"),
      model: stageCacheModelKey(stageAgent),
      ctx: sctx,
    },
    () => runSegmentationStage(stageInput, stageAgent, sctx),
  );

  if (cached.cached) deps.onProgress?.("scene_segmentation", "Cache hit (skipped LLM call)");
  const raw = cached.data;
  const fixed = runSceneFixup({ chapterId: state.chapterId, segResult: raw as any, units: attr.units });

  if (!cached.cached) {
    fs.writeFileSync(artifactPath, JSON.stringify(fixed, null, 2), "utf-8");
  }

  fixed.scenes.forEach((s: any, i: number) => {
    try {
      deps.sceneRepo?.create?.({
        sceneId: s.sceneId,
        chapterId: state.chapterId,
        projectId: state.projectId,
        indexInChapter: s.indexInChapter ?? i,
        status: "pending",
        updatedAt: new Date().toISOString(),
      }, i);
    } catch { /* repo optional */ }
  });

  const patch: Partial<ChapterRunnerState> = {
    segmentationPath: path.join("chapters", state.chapterId, "segmentation.json"),
    sceneIds: fixed.scenes.map((s: any) => s.sceneId),
    currentStage: "vn_mapping",
  };
  if (raw.degraded) {
    if (state.fallbackPolicy === "fail") {
      patch.error = `stage degraded: ${raw.degraded} (fallbackPolicy=fail)`;
    } else {
      patch.degradedStages = [...state.degradedStages, raw.degraded];
    }
  }
  return patch;
}
