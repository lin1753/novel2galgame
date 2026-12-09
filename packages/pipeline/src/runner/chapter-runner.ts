import fs from "node:fs";
import path from "node:path";
import type { LLMProvider } from "@novel2gal/providers";
import type { WorldBible } from "@novel2gal/core";
import { CanonicalEntityResolver, DIR_NAMES, FILE_NAMES } from "@novel2gal/core";
import {
  readCharacterProfiles,
  readChapterJson,
  readSceneJson,
  readWorldBible,
  writeCharacterProfiles,
} from "@novel2gal/storage";
import { resolveProjectStyle, formatWorldBibleForPrompt } from "@novel2gal/agents";
import {
  runAttributionStage,
  runFidelityStage,
  runNarrativeStage,
  runSceneFixup,
  runSegmentationStage,
  runVisualPromptStage,
  runVNMappingStage,
} from "../stages/chapter-stages.js";
import type { ChapterRunAccumulator } from "../stages/run-manifest.js";
import type { CacheMissDiagnosis } from "../stages/stage-cache.js";
import { buildSubHashes, inputHashOf, promptHashFor, withStageCache } from "../stages/stage-cache.js";
import {
  attributionOutputSchema,
  fidelityOutputSchema,
  narrativeOutputSchema,
  segmentationOutputSchema,
  visualPromptOutputSchema,
  vnMappingOutputSchema,
} from "../stages/schemas.js";
import type { StageAgent, StageCtx } from "../stages/types.js";
import { STAGE_VERSIONS } from "../stages/types.js";
import { compileStageScript, inferBgmTrack } from "../compiler/stage-compiler.js";
import { Semaphore } from "./semaphore.js";
import { PendingProposalStore, type PendingProposalRecord } from "./pending-store.js";

export interface SceneResultEntry {
  sceneId: string;
  vnScriptPath: string;
  fidelityReportPath?: string;
  visualPromptPath?: string;
  fidelityPassed: boolean;
  severity?: string;
  repairCount: number;
  degraded?: string;
  failed?: string;
}

export interface BibleProposalEntry {
  characterId: string;
  profile: Record<string, unknown>;
  isGroup: boolean;
  newlyLocked: boolean;
  sceneId: string;
}

export interface ChapterRunnerDeps {
  dataDir: string;
  attempt?: number;
  provider: LLMProvider;
  model: string;
  agentModels?: Partial<Record<string, StageAgent>>;
  sceneConcurrency?: number;
  /** Optional WorldBible override (defaults to reading world_bible.json from disk). */
  worldBible?: WorldBible | null;
  /** Optional legacy stub for backward-compatible unit tests. Null in production. */
  rag?: {
    extractor?: any;
    knowledgeStore?: any;
  } | null;
  sceneRepo?: {
    create?: (scene: any, index?: number) => void;
    updateStatus?: (sceneId: string, update: any) => void;
    getById?: (sceneId: string) => any;
  } | null;
  pendingStore?: PendingProposalStore | null;
  signal?: AbortSignal;
  onProgress?: (stage: string, message: string, extra?: { sceneId?: string; sceneIndex?: number; sceneCount?: number }) => void;
  runStats?: ChapterRunAccumulator;
  onCacheMiss?: (d: CacheMissDiagnosis) => void;
}

export interface ChapterRunnerInput {
  projectId: string;
  chapterId: string;
  runId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterTextPath: string;
  projectTitle?: string;
  projectGenreHint?: string | null;
  styleTemplate?: string;
  fallbackPolicy?: "allow" | "fail";
  reviewMode?: boolean;
}

export interface ChapterRunnerState {
  projectId: string;
  chapterId: string;
  runId: string;
  chapterIndex: number;
  chapterTitle: string;
  chapterTextPath: string;
  narrativePath: string | null;
  attributionPath: string | null;
  segmentationPath: string | null;
  sceneIds: string[];
  sceneResults: Record<string, SceneResultEntry>;
  bibleProposals: BibleProposalEntry[];
  bibleCommitted: boolean;
  pendingProposals: PendingProposalRecord[];
  styleTemplate: string;
  projectTitle: string;
  projectGenreHint: string | null;
  detectedGenreHint: string | null;
  currentStage: string;
  consistencySkipped: boolean;
  degradedStages: string[];
  reviewMode: boolean;
  fallbackPolicy: "allow" | "fail";
  error: string | null;
  cancelled: boolean;
  waitingReview: boolean;
  nodeExecutions: Record<string, number>;
}

export interface SceneRunnerInput {
  sceneId: string;
  sceneIndex: number;
  sceneCount: number;
  projectId: string;
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  styleTemplate: string;
  fallbackPolicy: "allow" | "fail";
  previousBgmTrack?: string | null;
}

function stageCtx(state: ChapterRunnerState, deps: ChapterRunnerDeps, over: Partial<StageCtx> = {}): StageCtx {
  const stats = deps.runStats?.stats ?? { run: 0, cached: 0, degraded: 0 };
  return {
    projectId: state.projectId,
    chapterId: state.chapterId,
    chapterIndex: state.chapterIndex,
    dataDir: deps.dataDir,
    attempt: deps.attempt,
    signal: deps.signal,
    onProgress: deps.onProgress,
    tokenAcc: deps.runStats?.tokens,
    cache: {
      stats,
      ...(deps.onCacheMiss ? { onMiss: deps.onCacheMiss } : {}),
    },
    ...over,
  };
}

function agent(deps: ChapterRunnerDeps, key: string): StageAgent {
  return deps.agentModels?.[key] ?? { provider: deps.provider, model: deps.model };
}

function resolveProjectPath(deps: ChapterRunnerDeps, state: ChapterRunnerState, rel: string): string {
  if (path.isAbsolute(rel)) return rel;
  return path.join(deps.dataDir, "projects", state.projectId, rel);
}

function chapterArtifactPath(deps: ChapterRunnerDeps, state: ChapterRunnerState, fileName: string): string {
  return path.join(deps.dataDir, "projects", state.projectId, DIR_NAMES.chapters, state.chapterId, fileName);
}

function sceneArtifactPath(deps: ChapterRunnerDeps, state: ChapterRunnerState, sceneId: string, fileName: string): string {
  return path.join(deps.dataDir, "projects", state.projectId, DIR_NAMES.scenes, sceneId, fileName);
}

function sceneInputHash(sceneId: string, scene: unknown, sceneUnits: unknown, extra?: Record<string, unknown>): string {
  return inputHashOf({
    sceneId,
    sceneContentHash: inputHashOf({ scene, units: sceneUnits }),
    ...(extra ?? {}),
  });
}

function isGroupCharacterName(name: string, gender: unknown): boolean {
  if (!name) return false;
  if (/^(众|诸|大家|.*豪杰|人群|众人|弟子们|观众)/.test(name)) return true;
  if ((gender === undefined || gender === "unknown") && /豪杰|众人|大家/.test(name)) return true;
  return false;
}

function loadWorldBible(deps: ChapterRunnerDeps, projectId: string): WorldBible | null {
  if (deps.worldBible !== undefined) return deps.worldBible;
  try {
    return readWorldBible(deps.dataDir, projectId);
  } catch {
    return null;
  }
}

export interface SceneStepOutput {
  sceneResult: SceneResultEntry;
  bibleProposals: BibleProposalEntry[];
  degradedStages: string[];
}

function stageCacheModelKey(stageAgent: StageAgent): string {
  if (stageAgent.provider.name?.toLowerCase().startsWith("local-sft")) {
    return `local-sft:${stageAgent.model}`;
  }
  return stageAgent.model;
}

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

export async function buildCharacterKnowledge(
  deps: ChapterRunnerDeps,
  projectId: string,
  attrCharacters: any[],
): Promise<string | undefined> {
  const parts: string[] = [];
  const worldBible = loadWorldBible(deps, projectId);
  const seenCharIds = new Set<string>();

  try {
    const profiles = readCharacterProfiles(deps.dataDir, projectId) || {};
    for (const [cid, prof] of Object.entries<any>(profiles)) {
      const basePrompt = prof.baseline?.basePrompt || prof.basePrompt;
      if (basePrompt) {
        const g = prof.gender;
        const genderTag = g === "female" ? " [性别: 女]" : g === "male" ? " [性别: 男]" : "";
        parts.push(`角色"${prof.canonicalName ?? cid}"${genderTag}: [全局母版] ${basePrompt}`);
        seenCharIds.add(cid);
      }
    }
  } catch { /* optional */ }

  if (worldBible) {
    for (const entry of Object.values(worldBible.characters)) {
      if (seenCharIds.has(entry.characterId) || entry.roleTier === "cameo" || !entry.visualSpec) continue;
      const genderTag = entry.gender === "female" ? " [性别: 女]" : entry.gender === "male" ? " [性别: 男]" : "";
      const spec = `${entry.visualSpec.hair}, ${entry.visualSpec.eyes}, ${entry.visualSpec.faceAndBuild}, ${entry.visualSpec.defaultOutfit}`;
      parts.push(`角色"${entry.canonicalName}"${genderTag}: [WorldBible设定] ${spec}`);
    }
  } else if (deps.rag) {
    try {
      for (const c of attrCharacters) {
        if (!c.canonicalName) continue;
        const results = await deps.rag.knowledgeStore?.searchCharacters?.(c.canonicalName, 3);
        const appearances = new Set<string>();
        let hitGender: string | undefined;
        for (const r of results ?? []) {
          if (Array.isArray(r.appearance)) r.appearance.forEach((a: string) => appearances.add(a));
          else if (typeof r.appearance === "string") appearances.add(r.appearance);
          if (r.embedText) appearances.add(r.embedText);
          if (!hitGender && (r.gender === "female" || r.gender === "male")) hitGender = r.gender;
          else if (!hitGender && typeof r.metadata?.gender === "string") hitGender = r.metadata.gender;
        }
        if (appearances.size > 0) {
          const g = hitGender ?? (c.gender === "female" || c.gender === "male" ? c.gender : undefined);
          const genderTag = g === "female" ? " [性别: 女]" : g === "male" ? " [性别: 男]" : "";
          parts.push(`角色"${c.canonicalName}"${genderTag}: ${Array.from(appearances).join("; ")}`);
        }
      }
    } catch { /* optional */ }
  }

  return parts.length > 0 ? parts.join("\n") : undefined;
}

export async function runSceneStep(
  input: SceneRunnerInput,
  deps: ChapterRunnerDeps,
): Promise<SceneStepOutput> {
  const state: ChapterRunnerState = {
    projectId: input.projectId,
    chapterId: input.chapterId,
    runId: "",
    chapterIndex: input.chapterIndex,
    chapterTitle: input.chapterTitle,
    chapterTextPath: "",
    narrativePath: null,
    attributionPath: null,
    segmentationPath: null,
    sceneIds: [],
    sceneResults: {},
    bibleProposals: [],
    bibleCommitted: false,
    pendingProposals: [],
    styleTemplate: input.styleTemplate,
    projectTitle: "",
    projectGenreHint: null,
    detectedGenreHint: null,
    currentStage: "vn_mapping",
    consistencySkipped: false,
    degradedStages: [],
    reviewMode: false,
    fallbackPolicy: input.fallbackPolicy,
    error: null,
    cancelled: false,
    waitingReview: false,
    nodeExecutions: {},
  };

  const signal = deps.signal;
  const worldBible = loadWorldBible(deps, state.projectId);
  const sceneExtra = { sceneId: input.sceneId, sceneIndex: input.sceneIndex, sceneCount: input.sceneCount };
  const workerCtx = stageCtx(state, deps, {
    worldBible,
    onProgress: (stage, message, extra) => deps.onProgress?.(stage, message, { ...sceneExtra, ...extra }),
  });

  const seg = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "segmentation.json");
  const attr = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "attributed_units.json");
  const scene = seg?.scenes?.find((s: any) => s.sceneId === input.sceneId);
  if (!scene) {
    throw new Error(`scene ${input.sceneId} not found in segmentation.json`);
  }

  const sceneUnits = (attr?.units ?? []).filter((u: any) => scene.unitIds.includes(u.unitId));
  const vnAgent = agent(deps, "vnMapping");
  const fidelityAgent = agent(deps, "fidelityReview");
  const vnArtifactPath = sceneArtifactPath(deps, state, input.sceneId, FILE_NAMES.vnScript);

  const runMapping = (repairContext?: string) => {
    const stageInput = {
      sceneId: input.sceneId,
      chapterId: state.chapterId,
      scene,
      units: sceneUnits,
      characters: attr?.characters ?? [],
      mappingMode: "standard",
      repairContext,
    };
    return withStageCache(
      {
        stage: "vn_mapping",
        stageVersion: STAGE_VERSIONS.vn_mapping,
        artifactPath: vnArtifactPath,
        outputSchema: vnMappingOutputSchema,
        inputHash: sceneInputHash(input.sceneId, scene, sceneUnits, {
          mappingMode: "standard",
          repairContext,
          previousBgmTrack: input.previousBgmTrack ?? null,
        }),
        inputSubHashes: buildSubHashes([
          ["sceneContent", { scene, units: sceneUnits }],
          ["mappingMode", "standard"],
          ["repairContext", repairContext],
          ["previousBgmTrack", input.previousBgmTrack ?? null],
        ]),
        sceneId: input.sceneId,
        promptHash: promptHashFor("vn-mapping"),
        model: vnAgent.model,
        ctx: workerCtx,
      },
      async () => {
        const mapped = await runVNMappingStage(stageInput as any, vnAgent, workerCtx);
        const compiled = compileStageScript(mapped as any, {
          worldBible,
          sceneMood: scene.summary?.mood ?? scene.summary?.moodHint,
          defaultTimeOfDay: scene.summary?.timeOfDay,
          previousBgmTrack: (input.previousBgmTrack as any) ?? undefined,
          sceneTextHint: sceneUnits.map((u: any) => u.originalText ?? u.text ?? "").join(" ").slice(0, 600),
        });
        return compiled.script as any;
      },
    );
  };

  let vnData: any;
  const hit0 = await runMapping();
  if (hit0.cached) {
    vnData = hit0.data;
    if (vnData.degraded) delete vnData.degraded;
    try { deps.sceneRepo?.updateStatus?.(input.sceneId, { mappingStatus: "done" }); } catch {}
  } else {
    vnData = hit0.data;
    if (!vnData.degraded) {
      try { deps.sceneRepo?.updateStatus?.(input.sceneId, { mappingStatus: "done" }); } catch {}
    }
  }

  // Fidelity review + max 2 critical repairs
  let fidelity: any = null;
  let fidelityPassed = true;
  let repairCount = 0;
  const fidelityArtifactPath = sceneArtifactPath(deps, state, input.sceneId, FILE_NAMES.fidelityReport);
  for (let round = 0; round < 3; round++) {
    const stageInput = { sceneId: input.sceneId, chapterId: state.chapterId, vnScript: vnData, originalUnits: sceneUnits };
    try {
      const hit = await withStageCache(
        {
          stage: "fidelity_review",
          stageVersion: STAGE_VERSIONS.fidelity_review,
          artifactPath: fidelityArtifactPath,
          outputSchema: fidelityOutputSchema,
          inputHash: sceneInputHash(input.sceneId, scene, sceneUnits, { vnScript: vnData }),
          inputSubHashes: buildSubHashes([
            ["sceneContent", { scene, units: sceneUnits }],
            ["vnScript", vnData],
          ]),
          sceneId: input.sceneId,
          promptHash: promptHashFor("fidelity-review"),
          model: fidelityAgent.model,
          ctx: workerCtx,
        },
        () => runFidelityStage(stageInput as any, fidelityAgent, workerCtx),
      );
      fidelity = hit.data;
    } catch (err) {
      if (signal?.aborted) throw err;
      deps.onProgress?.("fidelity_review", `Fidelity errored for ${input.sceneId} (continuing): ${err instanceof Error ? err.message : err}`, sceneExtra);
      fidelityPassed = false;
      break;
    }
    fidelityPassed = fidelity.passed;
    try { deps.sceneRepo?.updateStatus?.(input.sceneId, { reviewStatus: fidelityPassed ? "passed" : "failed" }); } catch {}

    if (fidelityPassed || fidelity.severity !== "critical" || repairCount >= 2) break;

    repairCount++;
    const repairContext = (fidelity.issues ?? [])
      .map((iss: any) => `[${iss.severity}] ${iss.message}${iss.suggestion ? ` (建议: ${iss.suggestion})` : ""}`)
      .join("\n")
      .slice(0, 2000);
    deps.onProgress?.("vn_mapping", `Repairing ${input.sceneId} (attempt ${repairCount}/2)`, sceneExtra);
    const repaired = await runMapping(repairContext);
    vnData = repaired.data;
  }

  // Visual prompt generation + bible baseline proposals
  const bibleProposals: BibleProposalEntry[] = [];
  let visualPromptPath: string | undefined;
  try {
    const characterKnowledge = await buildCharacterKnowledge(deps, state.projectId, attr?.characters ?? []);
    const vpAgent = agent(deps, "visualPrompt");
    const vpInput = {
      sceneId: input.sceneId,
      chapterId: state.chapterId,
      scene,
      units: sceneUnits,
      characters: attr?.characters ?? [],
      styleTemplate: state.styleTemplate,
      characterKnowledge,
    };
    const vpHit = await withStageCache(
      {
        stage: "visual_prompt",
        stageVersion: STAGE_VERSIONS.visual_prompt,
        artifactPath: sceneArtifactPath(deps, state, input.sceneId, FILE_NAMES.visualPrompt),
        outputSchema: visualPromptOutputSchema,
        inputHash: sceneInputHash(input.sceneId, scene, sceneUnits, {
          characters: attr?.characters ?? [],
          styleTemplate: state.styleTemplate,
          characterKnowledge,
        }),
        inputSubHashes: buildSubHashes([
          ["sceneContent", { scene, units: sceneUnits }],
          ["characters", attr?.characters ?? []],
          ["styleTemplate", state.styleTemplate],
          ["characterKnowledge", characterKnowledge],
        ]),
        sceneId: input.sceneId,
        promptHash: promptHashFor("visual-prompt"),
        model: vpAgent.model,
        ctx: workerCtx,
      },
      () => runVisualPromptStage(vpInput as any, vpAgent, workerCtx),
    );
    const vp = vpHit.data;
    visualPromptPath = path.join("scenes", input.sceneId, "visual_prompt.json");

    const profiles = readCharacterProfiles(deps.dataDir, state.projectId) || {};
    for (const cp of (vp.characterPrompts ?? []) as any[]) {
      const cid = cp.characterId;
      const prompt =
        cp.promptPack?.appearancePrompt ||
        cp.promptPack?.basePrompt ||
        (typeof cp.finalPrompt === "string"
          ? cp.finalPrompt.replace(/\s*They have a [^.]*expression\.?/gi, "").trim()
          : "");
      if (!cid || !prompt) continue;
      const existing = profiles[cid];
      const newlyLocked = !(existing?.baseline?.basePrompt || existing?.basePrompt);
      if (!newlyLocked) continue;

      const attrChar = (attr?.characters ?? []).find((c: any) => c.characterId === cid);
      const incomingGender =
        cp.gender === "female" || cp.gender === "male"
          ? cp.gender
          : attrChar?.gender === "female" || attrChar?.gender === "male"
            ? attrChar.gender
            : "unknown";
      const cpIsGroup = attrChar?.isGroup === true || isGroupCharacterName(cp.canonicalName || "", incomingGender);
      bibleProposals.push({
        characterId: cid,
        profile: {
          characterId: cid,
          canonicalName: cp.canonicalName || cid,
          aliasSet: existing?.aliasSet ?? [],
          gender: incomingGender,
          baseline: {
            version: 1,
            basePrompt: prompt,
            firstSeenChapter: state.chapterId,
            lockedAt: new Date().toISOString(),
          },
          basePrompt: prompt,
          history: existing?.history ?? [],
          evidence: cp.evidence || [],
          updatedAt: new Date().toISOString(),
          ...(cpIsGroup ? { isGroup: true } : {}),
        },
        isGroup: cpIsGroup,
        newlyLocked: true,
        sceneId: input.sceneId,
      });
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    deps.onProgress?.("visual_prompt", `Visual prompt failed for ${input.sceneId} (skipping): ${err instanceof Error ? err.message : err}`, sceneExtra);
  }

  const degraded = vnData.degraded as string | undefined;
  const failedDetail =
    input.fallbackPolicy === "fail" && degraded
      ? `degraded: ${degraded} (fallbackPolicy=fail)`
      : undefined;

  return {
    sceneResult: {
      sceneId: input.sceneId,
      vnScriptPath: path.join("scenes", input.sceneId, "vn_script.json"),
      fidelityReportPath: fidelity ? path.join("scenes", input.sceneId, "fidelity_report.json") : undefined,
      visualPromptPath,
      fidelityPassed,
      severity: fidelity?.severity,
      repairCount,
      degraded,
      failed: failedDetail,
    },
    bibleProposals,
    degradedStages: degraded ? [degraded] : [],
  };
}

export async function commitBibleProposals(
  state: ChapterRunnerState,
  deps: ChapterRunnerDeps,
): Promise<Partial<ChapterRunnerState>> {
  const order = new Map(state.sceneIds.map((sid, i) => [sid, i]));
  const proposals = [...state.bibleProposals].sort(
    (a, b) => (order.get(a.sceneId) ?? 999) - (order.get(b.sceneId) ?? 999),
  );
  if (proposals.length === 0) {
    return { bibleCommitted: true, currentStage: "consistency_review" };
  }

  const profiles = readCharacterProfiles(deps.dataDir, state.projectId) || {};
  const newlyLockedIds: string[] = [];
  for (const p of proposals) {
    const existing = profiles[p.characterId];
    if (existing?.baseline?.basePrompt) continue;
    profiles[p.characterId] = p.profile;
    newlyLockedIds.push(p.characterId);
  }

  if (newlyLockedIds.length > 0) {
    writeCharacterProfiles(deps.dataDir, state.projectId, profiles);
    deps.onProgress?.("visual_prompt", `Bible committed ${newlyLockedIds.length} baseline(s): ${newlyLockedIds.join(", ")}`);
  }

  return {
    bibleCommitted: true,
    bibleProposals: [],
    currentStage: "consistency_review",
  };
}

function extractPlaceholderAssets(state: ChapterRunnerState, deps: ChapterRunnerDeps): void {
  try {
    const assetDir = path.join(deps.dataDir, "projects", state.projectId, "assets", "images");
    const bgDir = path.join(assetDir, "bg");
    const charDir = path.join(assetDir, "char");
    fs.mkdirSync(bgDir, { recursive: true });
    fs.mkdirSync(charDir, { recursive: true });

    for (const sid of state.sceneIds) {
      let bgId = sid;
      try {
        const vn = readSceneJson<any>(deps.dataDir, state.projectId, sid, "vn_script.json");
        const bgStep = (vn?.steps ?? []).find((s: any) => s.type === "bg" && s.backgroundId);
        if (bgStep) bgId = bgStep.backgroundId;
      } catch { /* keep sid */ }
      const safeId = bgId.replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g, "_").toLowerCase();
      const pngPath = path.join(bgDir, `${safeId}.png`);
      const svgPath = path.join(bgDir, `${safeId}.svg`);
      if (!fs.existsSync(pngPath) && !fs.existsSync(svgPath)) {
        fs.writeFileSync(
          svgPath,
          `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="1920" height="1080" fill="#1a1a2e"/><text x="960" y="540" text-anchor="middle" fill="#e0e0e0" font-size="48">${bgId}</text></svg>`,
          "utf-8",
        );
      }
    }

    const attr = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "attributed_units.json");
    for (const char of attr?.characters ?? []) {
      const charId = char.characterId.replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g, "_").toLowerCase();
      const exprs = new Set<string>(["default"]);
      for (const sid of state.sceneIds) {
        try {
          const vn = readSceneJson<any>(deps.dataDir, state.projectId, sid, "vn_script.json");
          for (const step of vn?.steps ?? []) {
            if (step?.type === "show" && step.characterId === char.characterId && step.expression) {
              exprs.add(step.expression);
            }
          }
        } catch { /* skip scene */ }
      }
      const charExprDir = path.join(charDir, charId);
      fs.mkdirSync(charExprDir, { recursive: true });
      for (const expr of exprs) {
        const exprSafe = expr.replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g, "_").toLowerCase();
        const pngPath = path.join(charExprDir, `${exprSafe}.png`);
        const svgPath = path.join(charExprDir, `${exprSafe}.svg`);
        if (!fs.existsSync(pngPath) && !fs.existsSync(svgPath)) {
          fs.writeFileSync(
            svgPath,
            `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="500"><rect width="300" height="500" fill="#2d2d44"/><text x="150" y="240" text-anchor="middle" fill="#aaa" font-size="20">${char.canonicalName || char.characterId}</text><text x="150" y="280" text-anchor="middle" fill="#666" font-size="14">${expr}</text></svg>`,
            "utf-8",
          );
        }
      }
    }
  } catch (e) {
    deps.onProgress?.("extract_assets", `Asset extraction failed (non-fatal): ${e instanceof Error ? e.message : e}`);
  }
}

/**
 * Pure TypeScript chapter pipeline runner (replaces LangGraph StateGraph & CheckpointManager).
 * Preserves stage-cache hits, Semaphore scene fan-out, AbortSignal cancellation, and write-once Bible locking.
 */
export async function runChapterPipeline(
  input: ChapterRunnerInput,
  deps: ChapterRunnerDeps,
): Promise<ChapterRunnerState> {
  const state: ChapterRunnerState = {
    projectId: input.projectId,
    chapterId: input.chapterId,
    runId: input.runId,
    chapterIndex: input.chapterIndex,
    chapterTitle: input.chapterTitle,
    chapterTextPath: input.chapterTextPath,
    narrativePath: null,
    attributionPath: null,
    segmentationPath: null,
    sceneIds: [],
    sceneResults: {},
    bibleProposals: [],
    bibleCommitted: false,
    pendingProposals: [],
    styleTemplate: input.styleTemplate ?? "",
    projectTitle: input.projectTitle ?? "",
    projectGenreHint: input.projectGenreHint ?? null,
    detectedGenreHint: null,
    currentStage: "narrative_parsing",
    consistencySkipped: false,
    degradedStages: [],
    reviewMode: input.reviewMode ?? false,
    fallbackPolicy: input.fallbackPolicy ?? "allow",
    error: null,
    cancelled: false,
    waitingReview: false,
    nodeExecutions: {},
  };

  const bump = (name: string) => {
    state.nodeExecutions[name] = (state.nodeExecutions[name] ?? 0) + 1;
  };
  const checkAbort = () => {
    if (deps.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  };

  checkAbort();
  if (!state.chapterTextPath) {
    state.error = "chapterTextPath missing — caller must write source.txt and pass its path";
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }
  bump("seed");

  // Stage 1: Narrative parsing
  checkAbort();
  Object.assign(state, await runNarrativeStep(state, deps));
  bump("narrative");
  if (state.error) {
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }

  // Stage 2: Attribution
  checkAbort();
  Object.assign(state, await runAttributionStep(state, deps));
  bump("attribution");
  if (state.error) {
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }

  // Review pause when entity ambiguity needs confirmation in reviewMode
  bump("review_gate");
  if (state.reviewMode && state.pendingProposals.length > 0) {
    state.waitingReview = true;
    state.currentStage = "waiting_review";
    deps.onProgress?.("waiting_review", `${state.pendingProposals.length} character merge proposal(s) awaiting review`);
    return state;
  }

  // Stage 3: Segmentation
  checkAbort();
  Object.assign(state, await runSegmentationStep(state, deps));
  bump("segmentation");
  if (state.error) {
    state.currentStage = "failed";
    deps.onProgress?.("failed", state.error);
    return state;
  }

  // Stage 3b: Style resolution (WorldBible > explicit template > genreHint > text detection)
  const worldBible = loadWorldBible(deps, state.projectId);
  if (!state.styleTemplate || state.styleTemplate === "default") {
    if (worldBible?.artStyleKey) {
      state.styleTemplate = worldBible.artStyleKey;
    } else {
      const text = fs.readFileSync(resolveProjectPath(deps, state, state.chapterTextPath), "utf-8");
      const resolved = resolveProjectStyle(
        {
          title: state.projectTitle,
          config: {
            genreHint: state.projectGenreHint,
            visualStyleTemplate: state.styleTemplate,
          },
        },
        text.slice(0, 2000),
      );
      state.styleTemplate = resolved.styleTemplate;
      state.detectedGenreHint = resolved.genreHint ?? null;
    }
  }

  // Pre-compute deterministic previousBgmTrack per scene index so parallel scene compilation avoids duplicate BGM across consecutive scenes
  const segForBgm = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "segmentation.json");
  const attrForBgm = readChapterJson<any>(deps.dataDir, state.projectId, state.chapterId, "attributed_units.json");
  const unitsByIdForBgm = new Map<string, any>((attrForBgm?.units ?? []).map((u: any) => [u.unitId, u]));
  const expectedPrevBgmByIndex: Array<string | null> = [];
  let runningBgmTrack: string | null = null;
  for (const sceneId of state.sceneIds) {
    expectedPrevBgmByIndex.push(runningBgmTrack);
    const sc = segForBgm?.scenes?.find((s: any) => s.sceneId === sceneId);
    const scText = (sc?.unitIds ?? [])
      .slice(0, 8)
      .map((uid: string) => unitsByIdForBgm.get(uid)?.originalText ?? "")
      .join(" ");
    runningBgmTrack = inferBgmTrack(sc?.summary?.mood ?? sc?.summary?.moodHint, scText);
  }

  // Stage 4: Parallel scene fan-out (vn_mapping -> fidelity -> visual_prompt)
  checkAbort();
  const sem = new Semaphore(deps.sceneConcurrency ?? 3);
  const sceneWorkers = state.sceneIds.map(async (sceneId, idx) => {
    await sem.acquireWithSignal(deps.signal);
    try {
      checkAbort();
      const out = await runSceneStep(
        {
          sceneId,
          sceneIndex: idx,
          sceneCount: state.sceneIds.length,
          projectId: state.projectId,
          chapterId: state.chapterId,
          chapterIndex: state.chapterIndex,
          chapterTitle: state.chapterTitle,
          styleTemplate: state.styleTemplate,
          fallbackPolicy: state.fallbackPolicy,
          previousBgmTrack: expectedPrevBgmByIndex[idx] ?? null,
        },
        deps,
      );
      state.sceneResults[sceneId] = out.sceneResult;
      state.bibleProposals.push(...out.bibleProposals);
      state.degradedStages.push(...out.degradedStages);
      bump("scene_worker");
    } finally {
      sem.release();
    }
  });
  await Promise.all(sceneWorkers);

  // Check if any scene failed under fallbackPolicy="fail"
  const failedSceneId = state.sceneIds.find((sid) => state.sceneResults[sid]?.failed);
  if (failedSceneId) {
    const detail = state.sceneResults[failedSceneId]!.failed!;
    state.error = `scene ${failedSceneId} failed: ${detail}`;
    state.currentStage = "failed";
    deps.onProgress?.("failed", `scene ${failedSceneId} failed`);
    return state;
  }

  // Stage 5: Serial write-once Bible commit
  Object.assign(state, await commitBibleProposals(state, deps));
  bump("bible_commit");

  // Stage 6: Intra-chapter consistency pass-through (cross-chapter runs separately)
  deps.onProgress?.("consistency_review", "Skipped (cross-chapter review runs via POST /projects/:id/consistency/run)");
  state.consistencySkipped = true;
  bump("consistency_review");

  // Stage 7: Placeholder asset extraction (non-fatal)
  extractPlaceholderAssets(state, deps);
  bump("extract_assets");

  state.currentStage = "done";
  return state;
}
