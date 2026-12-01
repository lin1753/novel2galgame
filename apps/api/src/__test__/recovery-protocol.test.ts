import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pairKey, PendingProposalStore } from "@novel2gal/pipeline";
import { runChapterWithGraph } from "../orchestrator/run-chapter-graph.js";
import { applyPendingMerge } from "../routes/pending-merge.js";
import { writeCharacterProfiles, readCharacterProfiles } from "@novel2gal/storage";
import type { ProjectState } from "@novel2gal/core";
import {
  ScriptedProvider,
  whenNarrative,
  whenAttribution,
  whenSegmentation,
  whenFidelity,
  whenVisualPrompt,
  FIXTURE_NARRATIVE,
  FIXTURE_ATTRIBUTION,
  FIXTURE_SEGMENTATION,
  FIXTURE_VN_SCRIPT,
  FIXTURE_FIDELITY,
  FIXTURE_VISUAL_PROMPT,
} from "../../../../packages/pipeline/src/stages/__test__/fixtures.js";

const PROJ_ID = "recproj";
const CHAPTER = "recproj_chapter_0001";

let dataDir: string;

const TEXT = `林晓走进咖啡馆，窗外的雨还没停。
“一杯拿铁，谢谢。”她对着店员说。
店员周明笑了笑：“好的，请稍等。”
她找了个靠窗的位置坐下。`;

beforeAll(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "n2g-2c-"));
});
afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function makeProject(): ProjectState {
  return {
    projectId: PROJ_ID,
    title: "恢复协议测试",
    status: "processing",
    config: { visualStyleTemplate: "" } as any,
  } as ProjectState;
}

function happyProvider(): ScriptedProvider {
  return new ScriptedProvider([
    whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE }),
    whenAttribution({ kind: "json", value: FIXTURE_ATTRIBUTION }),
    whenSegmentation({ kind: "json", value: FIXTURE_SEGMENTATION }),
    whenFidelity({ kind: "json", value: FIXTURE_FIDELITY("any") }),
    whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT("any") }),
    ...[`${CHAPTER}_scene_0001`, `${CHAPTER}_scene_0002`].map((sid) => ({
      when: `场景ID: ${sid}`,
      response: { kind: "json" as const, value: FIXTURE_VN_SCRIPT(sid) },
    })),
  ]);
}

function sceneRepoStub() {
  const statuses = new Map<string, any>();
  return {
    create: () => {},
    updateStatus: (sid: string, u: any) => statuses.set(sid, { ...(statuses.get(sid) ?? {}), ...u }),
    getById: (sid: string) => statuses.get(sid) ?? null,
  };
}

function clearStageCache(dir: string): void {
  const stack: string[] = [path.join(dir, "projects", PROJ_ID)];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name.endsWith(".meta.json")) fs.unlinkSync(p);
    }
  }
}

describe("Pure-TS recovery protocol — runChapterWithGraph", () => {
  beforeEach(() => {
    clearStageCache(dataDir);
  });

  it("happy run: succeeded", async () => {
    const res = await runChapterWithGraph({
      dataDir,
      project: makeProject(),
      chapterId: CHAPTER,
      chapterIndex: 0,
      chapterTitle: "第1章",
      chapterText: TEXT,
      provider: happyProvider() as any,
      model: "m",
      signal: new AbortController().signal,
      sceneRepo: sceneRepoStub() as any,
    });
    expect(res.outcome).toBe("succeeded");
    expect(res.sceneCount).toBe(2);
  });

  it("user cancel: throws AbortError immediately", async () => {
    const ac = new AbortController();
    const provider = new (class extends ScriptedProvider {
      async chatJson(options: any) {
        const user = options.messages.filter((m: any) => m.role === "user").map((m: any) => m.content).join("\n");
        if (user.includes("转换为 VN 脚本")) {
          await new Promise((_r, rej) => {
            const t = setTimeout(() => rej(new Error("late")), 30_000);
            options.signal?.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("Aborted", "AbortError")); }, { once: true });
          });
        }
        return super.chatJson(options);
      }
    })([
      whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE }),
      whenAttribution({ kind: "json", value: FIXTURE_ATTRIBUTION }),
      whenSegmentation({ kind: "json", value: FIXTURE_SEGMENTATION }),
      whenFidelity({ kind: "json", value: FIXTURE_FIDELITY("any") }),
      whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT("any") }),
    ]);

    const p = runChapterWithGraph({
      dataDir,
      project: makeProject(),
      chapterId: CHAPTER,
      chapterIndex: 0,
      chapterTitle: "第1章",
      chapterText: TEXT,
      provider: provider as any,
      model: "m",
      signal: ac.signal,
      sceneRepo: sceneRepoStub() as any,
    });
    setTimeout(() => ac.abort(), 80);
    await expect(p).rejects.toThrow(/Abort/i);
  });

  it("soft failure (fallbackPolicy=fail): outcome failed", async () => {
    const provider = new ScriptedProvider([
      whenNarrative({ kind: "error", message: "hard: broken" }),
      whenAttribution({ kind: "json", value: FIXTURE_ATTRIBUTION }),
      whenSegmentation({ kind: "json", value: FIXTURE_SEGMENTATION }),
      whenFidelity({ kind: "json", value: FIXTURE_FIDELITY("any") }),
      whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT("any") }),
    ]);
    const res = await runChapterWithGraph({
      dataDir,
      project: makeProject(),
      chapterId: CHAPTER,
      chapterIndex: 0,
      chapterTitle: "第1章",
      chapterText: TEXT,
      provider: provider as any,
      model: "m",
      signal: new AbortController().signal,
      fallbackPolicy: "fail",
      sceneRepo: sceneRepoStub() as any,
    });
    expect(res.outcome).toBe("failed");
    expect((res.state as any).error).toContain("fallbackPolicy=fail");
  });

  it("crash mid-run → rerun hits completed stage cache on disk and completes", async () => {
    const ac = new AbortController();
    const hanging = new (class extends ScriptedProvider {
      async chatJson(options: any) {
        const user = options.messages.filter((m: any) => m.role === "user").map((m: any) => m.content).join("\n");
        if (user.includes("转换为 VN 脚本")) {
          await new Promise((_r, rej) => {
            const t = setTimeout(() => rej(new Error("late")), 30_000);
            options.signal?.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("Aborted", "AbortError")); }, { once: true });
          });
        }
        return super.chatJson(options);
      }
    })([
      whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE }),
      whenAttribution({ kind: "json", value: FIXTURE_ATTRIBUTION }),
      whenSegmentation({ kind: "json", value: FIXTURE_SEGMENTATION }),
      whenFidelity({ kind: "json", value: FIXTURE_FIDELITY("any") }),
      whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT("any") }),
    ]);

    const p = runChapterWithGraph({
      dataDir,
      project: makeProject(),
      chapterId: CHAPTER,
      chapterIndex: 0,
      chapterTitle: "第1章",
      chapterText: TEXT,
      provider: hanging as any,
      model: "m",
      signal: ac.signal,
      sceneRepo: sceneRepoStub() as any,
    });
    setTimeout(() => ac.abort(), 150);
    await expect(p).rejects.toThrow(/Abort/i);

    const happy = happyProvider();
    const resumed = await runChapterWithGraph({
      dataDir,
      project: makeProject(),
      chapterId: CHAPTER,
      chapterIndex: 0,
      chapterTitle: "第1章",
      chapterText: TEXT,
      provider: happy as any,
      model: "m",
      signal: new AbortController().signal,
      sceneRepo: sceneRepoStub() as any,
    });
    expect(resumed.outcome).toBe("succeeded");
    expect(resumed.sceneCount).toBe(2);
    // narrative / attribution / segmentation already cached on disk before abort
    expect(resumed.manifest.stagesCached).toBeGreaterThanOrEqual(3);
  });

  it("waiting_review: reviewMode pauses when pending dupe proposals exist", async () => {
    const attrDupe = JSON.parse(JSON.stringify(FIXTURE_ATTRIBUTION));
    attrDupe.units[1].attribution.speakerId = "char_linxiao2";
    attrDupe.characters.push({ characterId: "char_linxiao2", canonicalName: "林晓", aliases: [], gender: "female" });

    writeCharacterProfiles(dataDir, PROJ_ID, {
      char_linxiao: {
        characterId: "char_linxiao", canonicalName: "林晓", aliasSet: ["林晓"],
        gender: "female", baseline: { version: 1, basePrompt: "A young woman with long dark hair.", firstSeenChapter: CHAPTER, lockedAt: "t" },
        history: [], updatedAt: "t",
      },
    } as any);

    const provider = new ScriptedProvider([
      whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE }),
      whenAttribution({ kind: "json", value: attrDupe }),
      whenSegmentation({ kind: "json", value: FIXTURE_SEGMENTATION }),
    ]);

    let pausedHookCalled = false;
    const res = await runChapterWithGraph({
      dataDir,
      project: makeProject(),
      chapterId: CHAPTER,
      chapterIndex: 0,
      chapterTitle: "第1章",
      chapterText: TEXT,
      provider: provider as any,
      model: "m",
      signal: new AbortController().signal,
      reviewMode: true,
      onWaitingReview: () => { pausedHookCalled = true; },
      sceneRepo: sceneRepoStub() as any,
    });
    expect(res.outcome).toBe("waiting_review");
    expect(pausedHookCalled).toBe(true);

    const store = new PendingProposalStore(dataDir, PROJ_ID);
    const pendings = store.listFor(CHAPTER);
    expect(pendings.length).toBeGreaterThan(0);

    const cand = pendings[0]!;
    expect(store.resolve(cand.candidateId, cand.targetCharacterId, "reject")).toBe(true);
    expect(store.isPairRejected(cand.candidateId, cand.targetCharacterId)).toBe(true);
    expect(store.save("ch2", [{ ...cand, sourceChapterId: "ch2" }])).toBe(0);
  });
});

describe("pending merge losslessness (2c-8)", () => {
  it("merge: two chapters rewritten via applyPendingMerge, profiles union, evidence kept — idempotent on re-run", async () => {
    const CHAPTER2 = `${PROJ_ID}_chapter_0002`;
    const CAND = "char_dupe";
    const TGT = "char_target";

    writeCharacterProfiles(dataDir, PROJ_ID, {
      char_target: {
        characterId: TGT, canonicalName: "林晓", aliasSet: ["林晓"],
        gender: "female",
        baseline: { version: 1, basePrompt: "A young woman with long dark hair.", firstSeenChapter: CHAPTER, lockedAt: "t" },
        history: [], evidence: [{ sourceUnitId: "u1", quote: "她的长发。", category: "appearance" }],
      },
      char_dupe: {
        characterId: CAND, canonicalName: "林晓儿", aliasSet: ["林晓儿"],
        gender: "female",
        baseline: { version: 1, basePrompt: "A young woman with an elegant bearing.", firstSeenChapter: CHAPTER, lockedAt: "t2" },
        history: [], evidence: [{ sourceUnitId: "u2", quote: "她抱着文件。", category: "appearance" }],
      },
    } as any);

    const mkAttr = (chapterId: string, units: any[], extra?: any) => ({
      chapterId,
      units,
      characters: [
        { characterId: TGT, canonicalName: "林晓", aliases: [] },
        { characterId: CAND, canonicalName: "林晓儿", aliases: [] },
      ],
      aliasMap: {},
      uncertainUnitIds: [],
      ...extra,
    });
    const attr1 = mkAttr(CHAPTER, [
      { unitId: "u1", chapterId: CHAPTER, order: 0, type: "narration", originalText: "她的长发。", attribution: { speakerId: TGT, participantIds: [TGT], uncertain: false } },
      { unitId: "u2", chapterId: CHAPTER, order: 1, type: "dialogue", originalText: "“她抱着文件。”", attribution: { speakerId: CAND, participantIds: [CAND, TGT], uncertain: false } },
    ], { aliasMap: { "晓儿": CAND } });
    const attr2 = mkAttr(CHAPTER2, [
      { unitId: "u3", chapterId: CHAPTER2, order: 0, type: "narration", originalText: "她抱着文件走进房间。", attribution: { speakerId: TGT, actorId: CAND, participantIds: [TGT, CAND], uncertain: false } },
      { unitId: "u4", chapterId: CHAPTER2, order: 1, type: "dialogue", originalText: "“明天见。”", attribution: { speakerId: CAND, thinkerId: CAND, participantIds: [CAND], uncertain: false } },
    ], { speakerIdToCharId: { "晓儿": CAND } });
    for (const [cid, attr] of [[CHAPTER, attr1], [CHAPTER2, attr2]] as const) {
      const dir = path.join(dataDir, "projects", PROJ_ID, "chapters", cid);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "attributed_units.json"), JSON.stringify(attr, null, 2), "utf-8");
    }

    const store = new PendingProposalStore(dataDir, PROJ_ID);
    const proposal = {
      candidateId: CAND, candidateName: "林晓儿",
      targetCharacterId: TGT, targetCanonicalName: "林晓",
      similarityScore: 0.9, matchedBy: "levenshtein", sourceChapterId: CHAPTER,
      createdAt: "2026-10-05T00:00:00Z",
    };
    store.save(CHAPTER, [proposal]);
    store.save(CHAPTER2, [{ ...proposal }]);

    const profiles = readCharacterProfiles(dataDir, PROJ_ID) || {};
    const target = (profiles as any)[TGT];
    const candidate = (profiles as any)[CAND];
    const mergedAliases = Array.from(new Set([...(target.aliasSet ?? []), ...(candidate.aliasSet ?? []), candidate.canonicalName, CAND]));
    target.aliasSet = mergedAliases;
    target.evidence = [...(target.evidence ?? []), ...(candidate.evidence ?? [])];
    target.history = [...(target.history ?? []), { chapterId: CHAPTER, note: "Merged duplicate candidate char_dupe" }];
    target.updatedAt = new Date().toISOString();
    delete (profiles as any)[CAND];
    writeCharacterProfiles(dataDir, PROJ_ID, profiles);

    const cleanup = await applyPendingMerge({
      dataDir,
      projectId: PROJ_ID,
      candidateId: CAND,
      targetId: TGT,
      candidateName: "林晓儿",
      aliasSet: mergedAliases,
    });

    expect(cleanup.affectedChapters).toEqual([CHAPTER, CHAPTER2].sort());
    expect(cleanup.rewrittenChapters).toEqual([CHAPTER, CHAPTER2].sort());
    expect(cleanup.rewrittenUnits).toBe(3);

    const readAttr = (cid: string) => JSON.parse(fs.readFileSync(path.join(dataDir, "projects", PROJ_ID, "chapters", cid, "attributed_units.json"), "utf-8"));
    for (const cid of [CHAPTER, CHAPTER2]) {
      expect(JSON.stringify(readAttr(cid))).not.toContain(CAND);
    }

    const merged = readCharacterProfiles(dataDir, PROJ_ID) as any;
    expect(merged[TGT]).toBeDefined();
    expect(merged[CAND]).toBeUndefined();
    expect(merged[TGT].aliasSet).toContain("林晓儿");
    expect(merged[TGT].evidence.length).toBe(2);

    store.resolve(CAND, TGT, "merge");
    const again = await applyPendingMerge({
      dataDir,
      projectId: PROJ_ID,
      candidateId: CAND,
      targetId: TGT,
      candidateName: "林晓儿",
      aliasSet: mergedAliases,
    });
    expect(again.rewrittenChapters).toEqual([]);
    expect(again.rewrittenUnits).toBe(0);
    expect(pairKey(CAND, TGT)).toBe("char_dupe→char_target");
  });
});
