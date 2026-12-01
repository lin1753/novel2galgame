import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeCharacterProfiles } from "@novel2gal/storage";
import {
  narrativeNode,
  attributionNode,
  segmentationNode,
  sceneWorkerNode,
} from "../../graph/chapter-nodes.js";
import type { ChapterGraphStateType } from "../../graph/chapter-state.js";
import type { ChapterGraphDeps } from "../../graph/chapter-deps.js";
import { metaPathFor } from "../stage-cache.js";
import {
  ScriptedProvider,
  whenNarrative,
  whenAttribution,
  whenSegmentation,
  whenVNMapping,
  whenFidelity,
  whenVisualPrompt,
  FIXTURE_CHAPTER,
  FIXTURE_NARRATIVE,
  FIXTURE_ATTRIBUTION,
  FIXTURE_SEGMENTATION,
  FIXTURE_VN_SCRIPT,
  FIXTURE_FIDELITY,
  FIXTURE_VISUAL_PROMPT,
} from "./fixtures.js";

/**
 * §S4 前置门 (c) / U-7：stage-cache key 敏感性故障注入测试。
 *
 * 真实调用新图节点（narrativeNode / attributionNode / segmentationNode /
 * sceneWorkerNode），逐个变动 6 个缓存阶段的每一项有效输入（包含文本、
 * units、RAG slots、bibleProfiles、styleTemplate、repairContext、model 等），
 * 断言 `.meta.json` 的缓存 key 必须随之改变。
 *
 * 额外覆盖：
 * - 带 `degraded` 标记的缓存产物在默认 `keepDegraded=false` 下视为 miss 并重跑；
 * - `fallbackPolicy="fail"` 下节点报告失败（chapter-level 写 `state.error`，
 *   sceneWorker 写 `sceneResults[sid].failed`）。
 */

const PROJ = "sensproj";
const CHAPTER = FIXTURE_CHAPTER.chapterId;
const SID1 = `${CHAPTER}_scene_0001`;

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function makeWorkspace(tag: string) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `n2g-sens-${tag}-`));
  const chDir = path.join(dataDir, "projects", PROJ, "chapters", CHAPTER);
  fs.mkdirSync(chDir, { recursive: true });
  fs.writeFileSync(path.join(chDir, "source.txt"), FIXTURE_CHAPTER.chapterText, "utf-8");
  return {
    dataDir,
    chDir,
    cleanup: () => fs.rmSync(dataDir, { recursive: true, force: true }),
  };
}

function makeState(over: Partial<ChapterGraphStateType> = {}): ChapterGraphStateType {
  return {
    projectId: PROJ,
    chapterId: CHAPTER,
    runId: "run_sens",
    chapterIndex: 0,
    chapterTitle: FIXTURE_CHAPTER.chapterTitle,
    chapterTextPath: path.join("chapters", CHAPTER, "source.txt"),
    narrativePath: null,
    attributionPath: null,
    segmentationPath: null,
    sceneIds: [],
    sceneResults: {},
    bibleProposals: [],
    bibleCommitted: false,
    pendingProposals: [],
    styleTemplate: "urban-romance",
    projectTitle: "敏感性测试",
    projectGenreHint: null,
    detectedGenreHint: null,
    currentStage: "narrative_parsing",
    consistencySkipped: false,
    degradedStages: [],
    reviewMode: false,
    fallbackPolicy: "allow",
    error: null,
    cancelled: false,
    nodeExecutions: {},
    ...over,
  };
}

function makeDeps(dataDir: string, provider: ScriptedProvider, over: Partial<ChapterGraphDeps> = {}): ChapterGraphDeps {
  return {
    dataDir,
    provider,
    model: "model-v1",
    sceneConcurrency: 1,
    rag: null,
    sceneRepo: { create: () => {}, updateStatus: () => {}, getById: () => null },
    ...over,
  };
}

function readKey(artifactPath: string): string {
  const meta = JSON.parse(fs.readFileSync(metaPathFor(artifactPath), "utf-8")) as { key: string };
  return meta.key;
}

function makeFakeRag(opts: {
  knownNames?: string[];
  hybridChars?: Array<{ canonicalName: string; firstSeenIn: string; appearance: string[] }>;
  scenePatterns?: Array<{ chapterTitle: string; sceneCount: number; locationHints: string[]; characterDistribution: Record<string, number> }>;
  sceneSearchChars?: Array<{ canonicalName: string; appearance: string[]; gender?: string }>;
}) {
  return {
    knowledgeStore: {
      characters: {
        records: (opts.knownNames ?? []).map((name) => ({
          metadata: { projectId: PROJ, canonicalName: name },
        })),
      },
      searchCharactersHybrid: async () => opts.hybridChars ?? [],
      searchScenePatterns: async () => opts.scenePatterns ?? [],
      searchCharacters: async (name: string) =>
        (opts.sceneSearchChars ?? []).filter((c) => c.canonicalName === name),
    },
    extractor: {},
  };
}

describe("stage-cache key sensitivity (S4-c / U-7)", () => {
  it("narrative_parsing: chapterText / chapterTitle / model 任一变动必改 key", async () => {
    const ws = makeWorkspace("narr");
    try {
      const artifact = path.join(ws.chDir, "narrative_units.json");
      const runOnce = async (stateOver: Partial<ChapterGraphStateType>, model = "model-v1") => {
        const provider = new ScriptedProvider([whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE })]);
        await narrativeNode({ state: makeState(stateOver), config: {}, deps: makeDeps(ws.dataDir, provider, { model }) });
        return readKey(artifact);
      };

      const baseKey = await runOnce({});

      fs.writeFileSync(path.join(ws.chDir, "source.txt"), `${FIXTURE_CHAPTER.chapterText}\n新增一句话。`, "utf-8");
      const kText = await runOnce({});
      expect(kText).not.toBe(baseKey);

      fs.writeFileSync(path.join(ws.chDir, "source.txt"), FIXTURE_CHAPTER.chapterText, "utf-8");
      const kTitle = await runOnce({ chapterTitle: "第1章 初遇（修订）" });
      expect(kTitle).not.toBe(baseKey);

      const kModel = await runOnce({}, "model-v2");
      expect(kModel).not.toBe(baseKey);
    } finally {
      ws.cleanup();
    }
  });

  it("attribution: units / knownCharacters / characterKnowledge / model 任一变动必改 key", async () => {
    const ws = makeWorkspace("attr");
    try {
      const narrPath = path.join(ws.chDir, "narrative_units.json");
      const attrPath = path.join(ws.chDir, "attributed_units.json");
      const writeNarr = (units: unknown) =>
        fs.writeFileSync(narrPath, JSON.stringify({ ...FIXTURE_NARRATIVE, units }, null, 2), "utf-8");

      const runOnce = async (ragOpts: Parameters<typeof makeFakeRag>[0], model = "model-v1") => {
        const provider = new ScriptedProvider([whenAttribution({ kind: "json", value: FIXTURE_ATTRIBUTION })]);
        await attributionNode({
          state: makeState(),
          config: {},
          deps: makeDeps(ws.dataDir, provider, { model, rag: makeFakeRag(ragOpts) }),
        });
        return readKey(attrPath);
      };

      writeNarr(FIXTURE_NARRATIVE.units);
      const baseRag = {
        knownNames: ["林晓"],
        hybridChars: [{ canonicalName: "林晓", firstSeenIn: "第1章", appearance: ["黑长直"] }],
      };
      const baseKey = await runOnce(baseRag);

      const alteredUnits = clone(FIXTURE_NARRATIVE.units);
      alteredUnits[0].originalText = "林晓推开咖啡馆木门。";
      writeNarr(alteredUnits);
      expect(await runOnce(baseRag)).not.toBe(baseKey);

      writeNarr(FIXTURE_NARRATIVE.units);
      expect(await runOnce({ ...baseRag, knownNames: ["林晓", "周明"] })).not.toBe(baseKey);

      expect(
        await runOnce({
          ...baseRag,
          hybridChars: [{ canonicalName: "林晓", firstSeenIn: "第1章", appearance: ["短发马尾"] }],
        }),
      ).not.toBe(baseKey);

      expect(await runOnce(baseRag, "model-v2")).not.toBe(baseKey);
    } finally {
      ws.cleanup();
    }
  });

  it("scene_segmentation: units / sceneHints / model 任一变动必改 key", async () => {
    const ws = makeWorkspace("seg");
    try {
      const attrPath = path.join(ws.chDir, "attributed_units.json");
      const segPath = path.join(ws.chDir, "segmentation.json");
      const writeAttr = (units: unknown) =>
        fs.writeFileSync(attrPath, JSON.stringify({ ...FIXTURE_ATTRIBUTION, units }, null, 2), "utf-8");

      const runOnce = async (sceneHints: Parameters<typeof makeFakeRag>[0]["scenePatterns"], model = "model-v1") => {
        const provider = new ScriptedProvider([whenSegmentation({ kind: "json", value: FIXTURE_SEGMENTATION })]);
        await segmentationNode({
          state: makeState(),
          config: {},
          deps: makeDeps(ws.dataDir, provider, { model, rag: makeFakeRag({ scenePatterns: sceneHints }) }),
        });
        return readKey(segPath);
      };

      writeAttr(FIXTURE_ATTRIBUTION.units);
      const baseHints = [{ chapterTitle: "序章", sceneCount: 2, locationHints: ["咖啡馆"], characterDistribution: { char_linxiao: 2 } }];
      const baseKey = await runOnce(baseHints);

      const alteredUnits = clone(FIXTURE_ATTRIBUTION.units);
      alteredUnits[1].originalText = "“一杯美式，谢谢。”她对着店员说。";
      writeAttr(alteredUnits);
      expect(await runOnce(baseHints)).not.toBe(baseKey);

      writeAttr(FIXTURE_ATTRIBUTION.units);
      expect(
        await runOnce([{ chapterTitle: "序章", sceneCount: 3, locationHints: ["图书馆"], characterDistribution: { char_linxiao: 1 } }]),
      ).not.toBe(baseKey);

      expect(await runOnce(baseHints, "model-v2")).not.toBe(baseKey);
    } finally {
      ws.cleanup();
    }
  });

  it("vn_mapping / fidelity_review / visual_prompt: 全量场景输入（含 repairContext / bibleProfiles / styleTemplate / RAG）变动必改 key", async () => {
    const ws = makeWorkspace("scene");
    try {
      const attrPath = path.join(ws.chDir, "attributed_units.json");
      const segPath = path.join(ws.chDir, "segmentation.json");
      const sceneDir = path.join(ws.dataDir, "projects", PROJ, "scenes", SID1);
      const vnPath = path.join(sceneDir, "vn_script.json");
      const fidPath = path.join(sceneDir, "fidelity_report.json");
      const vpPath = path.join(sceneDir, "visual_prompt.json");

      const baseSeg = {
        ...FIXTURE_SEGMENTATION,
        scenes: [
          {
            ...FIXTURE_SEGMENTATION.scenes[0],
            sceneId: SID1,
          },
        ],
        sceneUnitMap: { [SID1]: FIXTURE_SEGMENTATION.scenes[0].unitIds },
      };

      const seedChapterFiles = (segOverride = baseSeg, attrOverride = FIXTURE_ATTRIBUTION) => {
        fs.writeFileSync(attrPath, JSON.stringify(attrOverride, null, 2), "utf-8");
        fs.writeFileSync(segPath, JSON.stringify(segOverride, null, 2), "utf-8");
      };

      const seedBible = (promptText: string) => {
        writeCharacterProfiles(ws.dataDir, PROJ, {
          char_linxiao: {
            characterId: "char_linxiao",
            canonicalName: "林晓",
            aliasSet: [],
            gender: "female",
            baseline: { version: 1, basePrompt: promptText, firstSeenChapter: CHAPTER, lockedAt: "2026-10-05T00:00:00.000Z" },
            basePrompt: promptText,
            history: [],
            evidence: [],
            updatedAt: "2026-10-05T00:00:00.000Z",
          },
        });
      };

      const runScene = async (opts: {
        vnValue?: unknown;
        fidelityValue?: unknown;
        styleTemplate?: string;
        model?: string;
        ragSearchChars?: Array<{ canonicalName: string; appearance: string[]; gender?: string }>;
      } = {}) => {
        const provider = new ScriptedProvider([
          whenVNMapping({ kind: "json", value: opts.vnValue ?? FIXTURE_VN_SCRIPT(SID1) }),
          whenFidelity({ kind: "json", value: opts.fidelityValue ?? FIXTURE_FIDELITY(SID1) }),
          whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT(SID1) }),
        ]);
        await sceneWorkerNode(
          {
            sceneId: SID1,
            sceneIndex: 0,
            sceneCount: 1,
            projectId: PROJ,
            chapterId: CHAPTER,
            chapterIndex: 0,
            chapterTitle: FIXTURE_CHAPTER.chapterTitle,
            styleTemplate: opts.styleTemplate ?? "urban-romance",
            fallbackPolicy: "allow",
          },
          {},
          makeDeps(ws.dataDir, provider, {
            model: opts.model ?? "model-v1",
            rag: makeFakeRag({
              sceneSearchChars: opts.ragSearchChars ?? [{ canonicalName: "林晓", appearance: ["黑长直"], gender: "female" }],
            }),
          }),
        );
        return {
          vn: readKey(vnPath),
          fid: readKey(fidPath),
          vp: readKey(vpPath),
        };
      };

      seedChapterFiles();
      seedBible("long black hair, cream coat");
      const base = await runScene();

      // 1) scene summary 变动 → vn / fid / vp 三者均变动
      const segLocChanged = clone(baseSeg);
      segLocChanged.scenes[0].summary.locationHint = "老城区书店";
      seedChapterFiles(segLocChanged, FIXTURE_ATTRIBUTION);
      const kScene = await runScene();
      expect(kScene.vn).not.toBe(base.vn);
      expect(kScene.fid).not.toBe(base.fid);
      expect(kScene.vp).not.toBe(base.vp);

      // 2) units 变动 → vn / fid / vp 三者均变动
      const attrUnitChanged = clone(FIXTURE_ATTRIBUTION);
      attrUnitChanged.units[0].originalText = "林晓走进书店，避开了午后的暴雨。";
      seedChapterFiles(baseSeg, attrUnitChanged);
      const kUnits = await runScene();
      expect(kUnits.vn).not.toBe(base.vn);
      expect(kUnits.fid).not.toBe(base.fid);
      expect(kUnits.vp).not.toBe(base.vp);

      // 3) characters 变动 → visual_prompt 必变动
      const attrCharChanged = clone(FIXTURE_ATTRIBUTION);
      attrCharChanged.characters[0].canonicalName = "林晓（改名）";
      seedChapterFiles(baseSeg, attrCharChanged);
      const kChars = await runScene();
      expect(kChars.vp).not.toBe(base.vp);

      // 恢复基准 chapter 文件
      seedChapterFiles(baseSeg, FIXTURE_ATTRIBUTION);

      // 4) styleTemplate 变动 → visual_prompt 必变动
      const kStyle = await runScene({ styleTemplate: "ancient-wuxia" });
      expect(kStyle.vp).not.toBe(base.vp);

      // 5) bibleProfiles 变动 → visual_prompt 必变动
      seedBible("short silver hair, denim jacket");
      const kBible = await runScene();
      expect(kBible.vp).not.toBe(base.vp);
      seedBible("long black hair, cream coat");

      // 6) RAG searchCharacters 变动 → visual_prompt 必变动
      const kRag = await runScene({
        ragSearchChars: [{ canonicalName: "林晓", appearance: ["红色围巾"], gender: "female" }],
      });
      expect(kRag.vp).not.toBe(base.vp);

      // 7) fidelity critical 触发 repairContext → repair 轮 vn_mapping key 必须不同于初轮
      // 清除 fidelity 缓存文件以模拟首次审核判定为 critical，同时保留完全一致的 scene/units/model，
      // 从而仅因 repairContext 注入而改变 vn_mapping 缓存 key。
      fs.rmSync(fidPath, { force: true });
      fs.rmSync(metaPathFor(fidPath), { force: true });
      let vnRepairCalls = 0;
      let fidCalls = 0;
      const repairProvider = new ScriptedProvider([
        whenVNMapping(() => {
          vnRepairCalls++;
          const script = FIXTURE_VN_SCRIPT(SID1);
          script.steps[2] = { ...script.steps[2], text: "“一杯热拿铁，谢谢。”她对着店员说。" } as any;
          return { kind: "json", value: script };
        }),
        whenFidelity(() => {
          fidCalls++;
          return {
            kind: "json",
            value:
              fidCalls === 1
                ? {
                    sceneId: SID1,
                    chapterId: CHAPTER,
                    passed: false,
                    severity: "critical",
                    issues: [{ issueId: "iss_1", type: "content_omission", severity: "critical", message: "missing line", suggestion: "补全" }],
                    reviewedAt: "2026-10-03T00:00:00.000Z",
                  }
                : FIXTURE_FIDELITY(SID1),
          };
        }),
        whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT(SID1) }),
      ]);
      await sceneWorkerNode(
        {
          sceneId: SID1,
          sceneIndex: 0,
          sceneCount: 1,
          projectId: PROJ,
          chapterId: CHAPTER,
          chapterIndex: 0,
          chapterTitle: FIXTURE_CHAPTER.chapterTitle,
          styleTemplate: "urban-romance",
          fallbackPolicy: "allow",
        },
        {},
        makeDeps(ws.dataDir, repairProvider, {
          rag: makeFakeRag({
            sceneSearchChars: [{ canonicalName: "林晓", appearance: ["黑长直"], gender: "female" }],
          }),
        }),
      );
      expect(vnRepairCalls).toBe(1);
      expect(fidCalls).toBe(2);
      // repair 轮覆盖写入 vn_script.meta.json，其 key 含 repairContext，必不同于 base.vn
      expect(readKey(vnPath)).not.toBe(base.vn);
      // fidelity_review 在 repair 轮输入了新版 vnScript，其 key 也必不同于 base.fid
      expect(readKey(fidPath)).not.toBe(base.fid);

      // 8) model 变动 → vn / fid / vp 三者均变动
      const kModel = await runScene({ model: "model-v2" });
      expect(kModel.vn).not.toBe(base.vn);
      expect(kModel.fid).not.toBe(base.fid);
      expect(kModel.vp).not.toBe(base.vp);
    } finally {
      ws.cleanup();
    }
  });

  it("fallbackPolicy 与 degraded 语义：默认 keepDegraded=false 必重算且 fail 策略阻断", async () => {
    const ws = makeWorkspace("degraded");
    try {
      // 第一轮：触发 L0 降级（LLM 抛出错误，narrative agent 内部降级返回 degraded="l0_narrative"）
      const failProvider = new ScriptedProvider([
        whenNarrative({ kind: "error", message: "provider down" }),
      ]);
      const rFail = await narrativeNode({
        state: makeState({ fallbackPolicy: "fail" }),
        config: {},
        deps: makeDeps(ws.dataDir, failProvider),
      });
      expect(rFail.error).toContain("fallbackPolicy=fail");
      expect(failProvider.calls.length).toBe(1);

      // 第二轮：恢复正常 provider，但同输入；因为磁盘上的 meta.degraded 非空，
      // keepDegraded=false 默认必视为 miss 而不复用降级产物。
      const okProvider = new ScriptedProvider([
        whenNarrative({ kind: "json", value: FIXTURE_NARRATIVE }),
      ]);
      const rRecover = await narrativeNode({
        state: makeState({ fallbackPolicy: "fail" }),
        config: {},
        deps: makeDeps(ws.dataDir, okProvider),
      });
      expect(rRecover.error).toBeUndefined();
      expect(okProvider.calls.length).toBe(1);

      // 第三轮：sceneWorkerNode 在 vn_mapping 降级 + fallbackPolicy="fail" 时写入 sceneResults[sid].failed
      const attrPath = path.join(ws.chDir, "attributed_units.json");
      const segPath = path.join(ws.chDir, "segmentation.json");
      fs.writeFileSync(attrPath, JSON.stringify(FIXTURE_ATTRIBUTION, null, 2), "utf-8");
      fs.writeFileSync(
        segPath,
        JSON.stringify(
          {
            ...FIXTURE_SEGMENTATION,
            scenes: [{ ...FIXTURE_SEGMENTATION.scenes[0], sceneId: SID1 }],
            sceneUnitMap: { [SID1]: FIXTURE_SEGMENTATION.scenes[0].unitIds },
          },
          null,
          2,
        ),
        "utf-8",
      );
      const vnFailProvider = new ScriptedProvider([
        whenVNMapping({ kind: "error", message: "vn down" }),
        whenFidelity({ kind: "json", value: FIXTURE_FIDELITY(SID1) }),
        whenVisualPrompt({ kind: "json", value: FIXTURE_VISUAL_PROMPT(SID1) }),
      ]);
      const rSceneFail = await sceneWorkerNode(
        {
          sceneId: SID1,
          sceneIndex: 0,
          sceneCount: 1,
          projectId: PROJ,
          chapterId: CHAPTER,
          chapterIndex: 0,
          chapterTitle: FIXTURE_CHAPTER.chapterTitle,
          styleTemplate: "urban-romance",
          fallbackPolicy: "fail",
        },
        {},
        makeDeps(ws.dataDir, vnFailProvider),
      );
      expect(rSceneFail.sceneResults?.[SID1]?.failed).toContain("fallbackPolicy=fail");
      expect((rSceneFail as { error?: unknown }).error).toBeUndefined();
    } finally {
      ws.cleanup();
    }
  });
});
