import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { WorldBible } from "@novel2gal/core";
import { writeWorldBible, readCharacterProfiles } from "@novel2gal/storage";
import { runChapterPipeline } from "../chapter-runner.js";
import { PendingProposalStore } from "../pending-store.js";
import { createRunAccumulator } from "../../stages/run-manifest.js";
import {
  ScriptedProvider,
  whenNarrative,
  whenAttribution,
  whenSegmentation,
  whenFidelity,
  whenVisualPrompt,
  FIXTURE_CHAPTER,
  FIXTURE_NARRATIVE,
  FIXTURE_ATTRIBUTION,
  FIXTURE_SEGMENTATION,
  FIXTURE_VN_SCRIPT,
  FIXTURE_FIDELITY,
  FIXTURE_VISUAL_PROMPT,
} from "../../stages/__test__/fixtures.js";

const PROJ = "runnerproj";
const CHAPTER = FIXTURE_CHAPTER.chapterId;
const SID1 = `${CHAPTER}_scene_0001`;
const SID2 = `${CHAPTER}_scene_0002`;

function makeWorkspace(tag: string) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `n2g-runner-${tag}-`));
  const chDir = path.join(dataDir, "projects", PROJ, "chapters", CHAPTER);
  fs.mkdirSync(chDir, { recursive: true });
  fs.writeFileSync(path.join(chDir, "source.txt"), FIXTURE_CHAPTER.chapterText, "utf-8");
  return {
    dataDir,
    chapterTextPath: path.join("chapters", CHAPTER, "source.txt"),
    cleanup: () => fs.rmSync(dataDir, { recursive: true, force: true }),
  };
}

function happyProvider(extra?: Array<{ when: string; response: any }>) {
  return new ScriptedProvider([
    whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE }),
    whenAttribution({ kind: "json", value: FIXTURE_ATTRIBUTION }),
    whenSegmentation({ kind: "json", value: FIXTURE_SEGMENTATION }),
    whenFidelity({ kind: "json", value: FIXTURE_FIDELITY("any") }),
    whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT("any") }),
    ...[SID1, SID2].map((sid) => ({
      when: `场景ID: ${sid}`,
      response: { kind: "json" as const, value: FIXTURE_VN_SCRIPT(sid) },
    })),
    ...(extra ?? []),
  ]);
}

describe("Pure-TS runChapterPipeline (Phase 2.1)", () => {
  it("runs complete chapter end-to-end, injects WorldBible characterId/locs, commits write-once bible, and hits stage cache on rerun", async () => {
    const ws = makeWorkspace("happy");
    try {
      const worldBible: WorldBible = {
        version: "2.0",
        projectId: PROJ,
        genre: "modern",
        artStyleKey: "modern-2d-galgame",
        characters: {
          char_linxiao: {
            characterId: "char_linxiao",
            canonicalName: "林晓",
            aliases: ["晓晓"],
            roleTier: "protagonist",
            gender: "female",
            ageGroup: "young_adult",
            personaSummary: "女主角",
            visualSpec: {
              hair: "long black hair",
              eyes: "clear dark eyes",
              faceAndBuild: "slender young woman",
              defaultOutfit: "cream knit cardigan",
            },
          },
          char_zhouming: {
            characterId: "char_zhouming",
            canonicalName: "周明",
            aliases: ["店员"],
            roleTier: "main",
            gender: "male",
            ageGroup: "young_adult",
            personaSummary: "咖啡馆店员",
            visualSpec: {
              hair: "short black hair",
              eyes: "warm brown eyes",
              faceAndBuild: "tall young man",
              defaultOutfit: "cafe apron over white shirt",
            },
          },
        },
        locations: {
          cafe_interior: {
            locationId: "cafe_interior",
            canonicalName: "咖啡馆",
            supportedTimes: ["day"],
            visualDescription: "cozy modern coffee shop interior",
          },
        },
        updatedAt: new Date().toISOString(),
      };
      writeWorldBible(ws.dataDir, PROJ, worldBible);

      const p1 = happyProvider();
      const events: string[] = [];
      const runStats1 = createRunAccumulator();
      const state1 = await runChapterPipeline(
        {
          projectId: PROJ,
          chapterId: CHAPTER,
          runId: "run_1",
          chapterIndex: 0,
          chapterTitle: FIXTURE_CHAPTER.chapterTitle,
          chapterTextPath: ws.chapterTextPath,
        },
        {
          dataDir: ws.dataDir,
          provider: p1 as any,
          model: "test-model",
          sceneConcurrency: 2,
          pendingStore: new PendingProposalStore(ws.dataDir, PROJ),
          runStats: runStats1,
          onProgress: (stage) => events.push(stage),
        },
      );

      expect(state1.error).toBeNull();
      expect(state1.currentStage).toBe("done");
      expect(state1.sceneIds).toEqual([SID1, SID2]);
      expect(state1.consistencySkipped).toBe(true);
      expect(state1.styleTemplate).toBe("modern-2d-galgame");
      expect(p1.calls.length).toBeGreaterThan(0);

      // Verify attribution received real WorldBible knowledge prefix (including characterId)
      const attrCall = p1.calls.find((c) => c.userPrompt.includes("标注角色归属"));
      expect(attrCall?.userPrompt).toContain("char_linxiao");

      // Verify write-once character_profiles.json committed
      const profiles = readCharacterProfiles(ws.dataDir, PROJ);
      expect(profiles?.char_linxiao).toBeDefined();

      // Verify cross-scene BGM deduplication: scene 1 emits daily BGM, scene 2 skips redundant duplicate daily BGM
      const vn1 = JSON.parse(fs.readFileSync(path.join(ws.dataDir, "projects", PROJ, "scenes", SID1, "vn_script.json"), "utf-8"));
      const vn2 = JSON.parse(fs.readFileSync(path.join(ws.dataDir, "projects", PROJ, "scenes", SID2, "vn_script.json"), "utf-8"));
      expect(vn1.steps.some((s: any) => s.type === "bgm" && s.trackId === "daily")).toBe(true);
      expect(vn2.steps.some((s: any) => s.type === "bgm" && s.trackId === "daily")).toBe(false);

      // Re-run with identical inputs should hit cache on all LLM stages (0 LLM calls once baseline exists)
      // First run after commit locks characterKnowledge -> 2nd run updates vp -> 3rd run = 0 calls
      const p2 = happyProvider();
      await runChapterPipeline(
        {
          projectId: PROJ,
          chapterId: CHAPTER,
          runId: "run_2",
          chapterIndex: 0,
          chapterTitle: FIXTURE_CHAPTER.chapterTitle,
          chapterTextPath: ws.chapterTextPath,
        },
        { dataDir: ws.dataDir, provider: p2 as any, model: "test-model" },
      );

      const p3 = happyProvider();
      const runStats3 = createRunAccumulator();
      await runChapterPipeline(
        {
          projectId: PROJ,
          chapterId: CHAPTER,
          runId: "run_3",
          chapterIndex: 0,
          chapterTitle: FIXTURE_CHAPTER.chapterTitle,
          chapterTextPath: ws.chapterTextPath,
        },
        { dataDir: ws.dataDir, provider: p3 as any, model: "test-model", runStats: runStats3 },
      );
      expect(p3.calls.length).toBe(0);
      expect(runStats3.stats.cached).toBe(9);
    } finally {
      ws.cleanup();
    }
  });

  it("enforces fallbackPolicy='fail' when a stage degrades", async () => {
    const ws = makeWorkspace("fail");
    try {
      const provider = new ScriptedProvider([whenNarrative({ kind: "error", message: "boom" })]);
      const state = await runChapterPipeline(
        {
          projectId: PROJ,
          chapterId: CHAPTER,
          runId: "run_fail",
          chapterIndex: 0,
          chapterTitle: "Ch1",
          chapterTextPath: ws.chapterTextPath,
          fallbackPolicy: "fail",
        },
        { dataDir: ws.dataDir, provider: provider as any, model: "test-model" },
      );
      expect(state.currentStage).toBe("failed");
      expect(state.error).toContain("fallbackPolicy=fail");
    } finally {
      ws.cleanup();
    }
  });

  it("propagates AbortError immediately on abort signal", async () => {
    const ws = makeWorkspace("abort");
    try {
      const ac = new AbortController();
      ac.abort();
      const provider = happyProvider();
      await expect(
        runChapterPipeline(
          {
            projectId: PROJ,
            chapterId: CHAPTER,
            runId: "run_abort",
            chapterIndex: 0,
            chapterTitle: "Ch1",
            chapterTextPath: ws.chapterTextPath,
          },
          { dataDir: ws.dataDir, provider: provider as any, model: "test-model", signal: ac.signal },
        ),
      ).rejects.toThrow(/Abort/i);
    } finally {
      ws.cleanup();
    }
  });

  it("pauses with waitingReview=true when reviewMode=true and pending proposals exist", async () => {
    const ws = makeWorkspace("review");
    try {
      // Seed profile so attribution emits a pending dupe proposal for 林晓
      fs.writeFileSync(
        path.join(ws.dataDir, "projects", PROJ, "character_profiles.json"),
        JSON.stringify({
          char_linxiao: {
            characterId: "char_linxiao",
            canonicalName: "林晓",
            aliasSet: ["林晓"],
            gender: "female",
            baseline: { version: 1, basePrompt: "A young woman with long hair.", firstSeenChapter: CHAPTER, lockedAt: "t" },
            history: [],
          },
        }),
        "utf-8",
      );
      const attrDupe = JSON.parse(JSON.stringify(FIXTURE_ATTRIBUTION));
      attrDupe.units[1].attribution.speakerId = "char_linxiao2";
      attrDupe.characters.push({ characterId: "char_linxiao2", canonicalName: "林晓", aliases: [], gender: "female" });

      const provider = new ScriptedProvider([
        whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE }),
        whenAttribution({ kind: "json", value: attrDupe }),
      ]);

      const state = await runChapterPipeline(
        {
          projectId: PROJ,
          chapterId: CHAPTER,
          runId: "run_review",
          chapterIndex: 0,
          chapterTitle: "Ch1",
          chapterTextPath: ws.chapterTextPath,
          reviewMode: true,
        },
        {
          dataDir: ws.dataDir,
          provider: provider as any,
          model: "test-model",
          pendingStore: new PendingProposalStore(ws.dataDir, PROJ),
        },
      );
      expect(state.waitingReview).toBe(true);
      expect(state.currentStage).toBe("waiting_review");
      expect(state.pendingProposals.length).toBeGreaterThan(0);
    } finally {
      ws.cleanup();
    }
  });
});
