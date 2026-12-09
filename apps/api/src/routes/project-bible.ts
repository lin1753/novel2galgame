import type { Request, Response } from "express";
import {
  writeProjectState,
  getProjectPaths,
  readAttributionResult,
  readSegmentationResult,
  readVisualPromptResult,
  writeConsistencyReport,
  readConsistencyReport,
  readCharacterProfiles,
  writeCharacterProfiles,
  readWorldBible,
  writeWorldBible,
} from "@novel2gal/storage";
import { schemas } from "@novel2gal/core";
import { runConsistencyReviewAgent } from "@novel2gal/agents";
import type { ChapterConsistencyData } from "@novel2gal/agents";
import { PendingProposalStore } from "@novel2gal/pipeline";
import { config, resolveModelConfig, createLLMProviderForSlot } from "../config/index.js";
import {
  buildWorldBibleDraftFromProfiles,
  syncWorldBibleToCharacterProfiles,
  runAndPersistWorldBible,
  mergeWorldBibleCharacters,
} from "../services/world-bible-service.js";
import { parseBody, MergeWorldBibleCharsBodySchema } from "../validation/schemas.js";
import { sendApiError } from "../validation/errors.js";
import { applyPendingMerge } from "./pending-merge.js";
import type { ProjectRouteContext } from "./project-chapters.js";

export function registerProjectBibleRoutes(ctx: ProjectRouteContext): void {
  const { router, getProvider, projectRepo, chapterRepo, param } = ctx;

  // POST /projects/:id/consistency/run - Run Consistency Review
  router.post("/:id/consistency/run", async (req: Request, res: Response) => {
    const provider = getProvider();
    if (!provider) return res.status(503).json({ error: "No LLM provider configured" });

    const project = projectRepo.getById(param(req, "id"));
    if (!project) return res.status(404).json({ error: "Project not found" });

    const chapters = chapterRepo.listByProject(param(req, "id"));
    if (chapters.length === 0) return res.status(400).json({ error: "No chapters found" });

    const model = req.body.model ?? project.config.defaultTextModel;
    getProjectPaths(config.dataDir, param(req, "id"));

    const chapterData: ChapterConsistencyData[] = [];
    for (const ch of chapters) {
      const attrResult = readAttributionResult(config.dataDir, param(req, "id"), ch.chapterId);
      if (!attrResult) continue;

      const segResult = readSegmentationResult(config.dataDir, param(req, "id"), ch.chapterId);
      const vpResults: import("@novel2gal/core").VisualPromptResult[] = [];
      if (segResult) {
        for (const scene of segResult.scenes) {
          const vp = readVisualPromptResult(config.dataDir, param(req, "id"), scene.sceneId);
          if (vp) vpResults.push(vp);
        }
      }

      chapterData.push({
        chapterId: ch.chapterId,
        characters: attrResult.characters,
        aliasMap: attrResult.aliasMap,
        attributionResult: attrResult,
        segmentationResult: segResult ?? undefined,
        visualPromptResults: vpResults.length > 0 ? vpResults : undefined,
      });
    }

    if (chapterData.length === 0) {
      return res.status(400).json({ error: "No completed chapters with attribution data" });
    }

    try {
      const result = await runConsistencyReviewAgent(
        { projectId: param(req, "id"), chapters: chapterData },
        provider,
        model,
      );
      if (!result.success || !result.data) {
        return res.status(500).json({ error: result.errorMessage });
      }

      writeConsistencyReport(config.dataDir, param(req, "id"), result.data);
      projectRepo.updateStatus(param(req, "id"), "preview_ready");
      writeProjectState(config.dataDir, { ...project, status: "preview_ready", updatedAt: new Date().toISOString() });

      res.json(result.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // GET /projects/:id/consistency - Get consistency report
  router.get("/:id/consistency", (req: Request, res: Response) => {
    const report = readConsistencyReport(config.dataDir, param(req, "id"));
    if (!report) return res.status(404).json({ error: "Consistency report not found" });
    res.json(report);
  });

  // GET /projects/:id/world-bible - Get WorldBible v2.0 (or read-only draft from legacy profiles)
  router.get("/:id/world-bible", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const project = projectRepo.getById(projectId);
    if (!project) return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");

    const existing = readWorldBible(config.dataDir, projectId);
    if (existing) {
      return res.json({ exists: true, worldBible: existing });
    }
    const profiles = readCharacterProfiles(config.dataDir, projectId);
    const draft = buildWorldBibleDraftFromProfiles(projectId, profiles);
    return res.json({ exists: false, worldBible: draft });
  });

  // POST /projects/:id/world-bible/run - Run Pass 0 full-book casting + location registry
  router.post("/:id/world-bible/run", async (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const project = projectRepo.getById(projectId);
    if (!project) return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");

    const slot = createLLMProviderForSlot("textDirector");
    const llm = slot?.provider ?? getProvider();
    const model = slot?.model ?? project.config?.defaultTextModel ?? resolveModelConfig("text").model;
    if (!llm) return sendApiError(res, 503, "LLM_PROVIDER_NOT_CONFIGURED", "No LLM provider configured");

    try {
      const result = await runAndPersistWorldBible({
        dataDir: config.dataDir,
        project,
        chapterRepo,
        provider: llm,
        model,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      return sendApiError(res, 500, "WORLD_BIBLE_FAILED", err instanceof Error ? err.message : String(err));
    }
  });

  // PUT /projects/:id/world-bible - Validate and persist user edits + lock
  router.put("/:id/world-bible", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const project = projectRepo.getById(projectId);
    if (!project) return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");

    const candidate = {
      ...(req.body ?? {}),
      projectId,
      version: "2.0",
      updatedAt: new Date().toISOString(),
    };
    const parsed = schemas.worldBibleSchema.safeParse(candidate);
    if (!parsed.success) {
      const firstMsg = parsed.error.issues[0]?.message ?? "WorldBible schema validation failed";
      return sendApiError(res, 400, "VALIDATION_ERROR", firstMsg, parsed.error.issues);
    }

    writeWorldBible(config.dataDir, projectId, parsed.data);
    syncWorldBibleToCharacterProfiles(config.dataDir, projectId, parsed.data);
    (project.config as any).genreHint = parsed.data.genre;
    (project.config as any).visualStyleTemplate = parsed.data.artStyleKey;
    writeProjectState(config.dataDir, { ...project, updatedAt: new Date().toISOString() });

    res.json({ success: true, worldBible: parsed.data });
  });

  // POST /projects/:id/world-bible/merge-characters - Merge duplicate character into target
  router.post("/:id/world-bible/merge-characters", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const project = projectRepo.getById(projectId);
    if (!project) return sendApiError(res, 404, "PROJECT_NOT_FOUND", "Project not found");

    const parsed = parseBody(MergeWorldBibleCharsBodySchema, req, res);
    if (!parsed) return;

    try {
      const worldBible = mergeWorldBibleCharacters(
        config.dataDir,
        projectId,
        parsed.sourceCharId,
        parsed.targetCharId,
      );
      res.json({ success: true, worldBible });
    } catch (err) {
      return sendApiError(res, 404, "WORLD_BIBLE_MERGE_FAILED", err instanceof Error ? err.message : String(err));
    }
  });

  // GET /projects/:id/pending — list pending proposals (filter: ?chapterId=)
  router.get("/:id/pending", (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const store = new PendingProposalStore(config.dataDir, projectId);
    const chapterId = req.query.chapterId as string | undefined;
    const proposals = chapterId ? store.listFor(chapterId) : store.listAll();
    res.json({ projectId, count: proposals.length, proposals });
  });

  // POST /projects/:id/pending/:candidateId/resolve — { action: "merge"|"reject", targetId? }
  router.post("/:id/pending/:candidateId/resolve", async (req: Request, res: Response) => {
    const projectId = param(req, "id");
    const candidateId = param(req, "candidateId");
    const action = req.body?.action as "merge" | "reject" | undefined;
    if (action !== "merge" && action !== "reject") {
      return res.status(400).json({ error: 'action must be "merge" or "reject"' });
    }

    const store = new PendingProposalStore(config.dataDir, projectId);
    const record = store.listAll().find((p) => p.candidateId === candidateId);
    if (!record) {
      return res.status(404).json({ error: `No pending proposal for candidate ${candidateId}` });
    }
    const targetId = (req.body?.targetId as string | undefined) ?? record.targetCharacterId;

    if (action === "reject") {
      const ok = store.resolve(candidateId, targetId, "reject");
      return res.json({ success: ok, candidateId, targetId, action });
    }

    try {
      const profiles = readCharacterProfiles(config.dataDir, projectId) || {};
      const target = (profiles as any)[targetId];
      const candidate = (profiles as any)[candidateId];

      if (!candidate) {
        store.resolve(candidateId, targetId, "merge");
        return res.json({ success: true, candidateId, targetId, action, alreadyMerged: true });
      }
      if (!target) {
        return res.status(409).json({ error: `Target ${targetId} has no profile; cannot merge into it` });
      }

      const mergedAliases = Array.from(
        new Set([
          ...(target.aliasSet ?? []),
          ...(candidate.aliasSet ?? []),
          candidate.canonicalName,
          candidateId,
        ]),
      );
      target.aliasSet = mergedAliases;
      target.evidence = [...(target.evidence ?? []), ...(candidate.evidence ?? [])];
      target.history = [
        ...(target.history ?? []),
        {
          chapterId: record.sourceChapterId,
          note: `Merged duplicate candidate ${candidateId} (${candidate.canonicalName}) — similarity ${record.similarityScore.toFixed(2)}, matchedBy ${record.matchedBy}`,
        },
      ];
      target.updatedAt = new Date().toISOString();
      delete (profiles as any)[candidateId];
      writeCharacterProfiles(config.dataDir, projectId, profiles);

      const cleanup = await applyPendingMerge({
        dataDir: config.dataDir,
        projectId,
        candidateId,
        targetId,
        candidateName: candidate.canonicalName,
        aliasSet: mergedAliases,
        chapterTitleOf: (cid) => chapterRepo.getById(cid)?.title ?? cid,
      });

      store.resolve(candidateId, targetId, "merge");
      res.json({ success: true, candidateId, targetId, action, mergedAliases, ...cleanup });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}
