import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MemorySaver } from "@langchain/langgraph-checkpoint";
import { buildChapterGraph } from "../chapter-graph.js";
import type { ChapterGraphDeps } from "../chapter-deps.js";
import { createDefaultConfig } from "../../../../../apps/api/src/orchestrator/index.js";
import { replayScript, collectArtifacts } from "../../stages/replay.js";
import { FIXTURE_CHAPTER } from "../../stages/__test__/fixtures.js";

/**
 * Stage-4 parity regression: the unified LangGraph chapter graph vs the
 * committed pre-refactor golden snapshot (`parity-pristine.json`) under the
 * identical scripted replay (`replayScript()`).
 *
 * Legacy monolithic `runChapterPipeline` was deleted in Stage 4 after
 * verifying byte-for-byte parity in Stages 2b and 3. Keeping the comparison
 * against `parity-pristine.json` ensures the graph engine never silently
 * drifts from the original golden baseline.
 */

const PROJ = "testproj";
const CHAPTER = FIXTURE_CHAPTER.chapterId; // "testproj_chapter_0001"
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PRISTINE_PATH = path.resolve(HERE, "../../stages/__test__/parity-pristine.json");

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const r: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      r[k] = sortKeys((v as Record<string, unknown>)[k]);
    }
    return r;
  }
  return v;
}

const canon = (v: unknown) => JSON.stringify(sortKeys(v));

function makeTempProject(): { dir: string; projDir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "n2g-parity-graph-"));
  const projDir = path.join(dir, "projects", PROJ);
  const chaptersDir = path.join(projDir, "chapters", CHAPTER);
  fs.mkdirSync(chaptersDir, { recursive: true });
  fs.writeFileSync(path.join(chaptersDir, "source.txt"), FIXTURE_CHAPTER.chapterText, "utf-8");
  fs.writeFileSync(
    path.join(projDir, "project.json"),
    JSON.stringify(
      {
        projectId: PROJ,
        title: "测试小说",
        status: "processing",
        config: createDefaultConfig(),
      },
      null,
      2,
    ),
    "utf-8",
  );
  return { dir, projDir };
}

describe("chapter graph golden-baseline parity (vs parity-pristine.json)", () => {
  let graphDir: string;

  beforeAll(() => {
    graphDir = makeTempProject().dir;
  });
  afterAll(() => {
    fs.rmSync(graphDir, { recursive: true, force: true });
  });

  it("produces semantically identical artifact set to the committed golden baseline", async () => {
    const pristine = JSON.parse(fs.readFileSync(PRISTINE_PATH, "utf-8")) as Record<string, unknown>;

    const deps: ChapterGraphDeps = {
      dataDir: graphDir,
      provider: replayScript() as any,
      model: "scripted",
      sceneConcurrency: 3,
      rag: null,
      sceneRepo: { create: () => {}, getById: () => null, updateStatus: () => {} },
      onProgress: () => {},
    };
    const graph = buildChapterGraph(deps, new MemorySaver());
    const out: any = await graph.invoke(
      {
        projectId: PROJ,
        chapterId: CHAPTER,
        runId: "run_parity",
        chapterIndex: 0,
        chapterTitle: FIXTURE_CHAPTER.chapterTitle,
        projectTitle: "测试小说",
        chapterTextPath: path.join("chapters", CHAPTER, "source.txt"),
        fallbackPolicy: "allow",
        reviewMode: false,
      },
      { configurable: { thread_id: `${PROJ}:${CHAPTER}:parity` } },
    );
    expect(out.error).toBeNull();

    const graphSnap = collectArtifacts(path.join(graphDir, "projects", PROJ));
    expect(Object.keys(graphSnap).sort()).toEqual(Object.keys(pristine).sort());
    for (const key of Object.keys(pristine)) {
      expect(canon(graphSnap[key]), `artifact parity: ${key}`).toBe(canon(pristine[key]));
    }
  }, 60_000);
});
