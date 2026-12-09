import { describe, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STAGE_VERSIONS } from "../types.js";
import type { CacheStageType } from "../types.js";
import { sha256Hex, stableStringify } from "../stage-cache.js";

/**
 * §S4 前置门 (d) / U-8：阶段源码逻辑版本防漏门（零 token）。
 *
 * 弥补 `schema-version-snapshot.test.ts` 只 hash Zod schema 的盲区：
 * 对 6 个缓存阶段的 stage 函数体 + graph 节点函数体提取源码切片并
 * 归一化 CRLF 后计算 SHA256，与同目录 `stage-source-hashes.json` 对比。
 *
 * 维护协议：
 * 1. 修改任一阶段实现逻辑 / 后处理 / 节点装配 → 先递增 `STAGE_VERSIONS.<stage>`
 *    （`../types.ts`），使旧阶段缓存自动失效；
 * 2. 再以 `UPDATE_STAGE_SOURCE_SNAPSHOT=1` 重跑本测试，重生成
 *    `stage-source-hashes.json` 并随改动一同提交。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.resolve(HERE, "stage-source-hashes.json");
const STAGES_FILE = path.resolve(HERE, "../chapter-stages.ts");
const CHAPTER_STEPS_FILE = path.resolve(HERE, "../../runner/chapter-steps.ts");
const SCENE_STEPS_FILE = path.resolve(HERE, "../../runner/scene-steps.ts");

interface SourceSliceSpec {
  file: string;
  marker: string;
}

const STAGE_SOURCE_SLICES: Record<CacheStageType, SourceSliceSpec[]> = {
  narrative_parsing: [
    { file: STAGES_FILE, marker: "export async function runNarrativeStage(" },
    { file: CHAPTER_STEPS_FILE, marker: "export async function runNarrativeStep(" },
  ],
  attribution: [
    { file: STAGES_FILE, marker: "export async function runAttributionStage(" },
    { file: CHAPTER_STEPS_FILE, marker: "export async function runAttributionStep(" },
  ],
  scene_segmentation: [
    { file: STAGES_FILE, marker: "export async function runSegmentationStage(" },
    { file: STAGES_FILE, marker: "export function runSceneFixup(" },
    { file: CHAPTER_STEPS_FILE, marker: "export async function runSegmentationStep(" },
  ],
  vn_mapping: [
    { file: STAGES_FILE, marker: "export async function runVNMappingStage(" },
    { file: SCENE_STEPS_FILE, marker: "export async function runSceneStep(" },
  ],
  fidelity_review: [
    { file: STAGES_FILE, marker: "export async function runFidelityStage(" },
    { file: SCENE_STEPS_FILE, marker: "export async function runSceneStep(" },
  ],
  visual_prompt: [
    { file: STAGES_FILE, marker: "export async function runVisualPromptStage(" },
    { file: SCENE_STEPS_FILE, marker: "export async function runSceneStep(" },
    { file: SCENE_STEPS_FILE, marker: "export async function buildCharacterKnowledge(" },
    { file: SCENE_STEPS_FILE, marker: "export async function commitBibleProposals(" },
  ],
};

/**
 * 提取从声明 marker 起完整函数体（括号深度匹配；忽略字符串/模板字符串/注释内花括号）。
 * 先统一换行符为 `\n`，避免 Windows CRLF 与 Linux LF 导致哈希漂移。
 */
function extractFunctionSource(filePath: string, marker: string): string {
  const src = fs.readFileSync(filePath, "utf-8").replace(/\r\n/g, "\n");
  const start = src.indexOf(marker);
  if (start === -1) {
    throw new Error(`找不到源码切片标记 "${marker}" (${filePath})`);
  }

  // 跳过参数列表的 `(...)` 与返回类型注解，定位函数体首个 `{`
  let parenDepth = 0;
  let i = start;
  let bodyStart = -1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")") parenDepth--;
    else if (ch === "{" && parenDepth === 0) {
      // 跳过参数/返回类型中的对象字面量类型：仅在 `)` 之后出现的第一个 `{` 才是函数体，
      // 但若返回类型本身含 `{ ... }`（如 `Promise<Partial<...>>` 通常不含 `{`，若含对象类型 `): { ... } {`），
      // 简单识别：如果前面刚经过 `=>` 或只剩 `{` 块，则找匹配的最外层。此处各 target 函数返回均为简单类型或 Promise<...>，
      // 为保险起见跳过类型参数 `<...>` 中的 `< >` 与 `: ReturnType {` 判定：
      const before = src.slice(start, i);
      const lastCloseParen = before.lastIndexOf(")");
      if (lastCloseParen !== -1) {
        // 检查 `)` 到当前 `{` 之间是否出现了 `{`（例如返回类型 `: { a: string } {`）
        const between = before.slice(lastCloseParen + 1);
        const colonIdx = between.indexOf(":");
        if (colonIdx === -1) {
          bodyStart = i;
          break;
        }
        // 有返回类型注解时，如果返回类型里含 `{` 就需配对跳过；否则当前 `{` 就是函数体
        if (!between.includes("{")) {
          bodyStart = i;
          break;
        }
      }
    }
    i++;
  }
  if (bodyStart === -1) {
    throw new Error(`无法定位函数体起始 '{' (${marker} in ${filePath})`);
  }

  let depth = 0;
  let mode: "code" | "line_comment" | "block_comment" | "single" | "double" | "template" = "code";
  for (let idx = bodyStart; idx < src.length; idx++) {
    const c = src[idx];
    const next = src[idx + 1];
    if (mode === "line_comment") {
      if (c === "\n") mode = "code";
      continue;
    }
    if (mode === "block_comment") {
      if (c === "*" && next === "/") {
        mode = "code";
        idx++;
      }
      continue;
    }
    if (mode === "single" || mode === "double") {
      if (c === "\\") {
        idx++;
        continue;
      }
      if ((mode === "single" && c === "'") || (mode === "double" && c === '"')) {
        mode = "code";
      }
      continue;
    }
    if (mode === "template") {
      if (c === "\\") {
        idx++;
        continue;
      }
      if (c === "`") {
        mode = "code";
      }
      continue;
    }

    if (c === "/" && next === "/") {
      mode = "line_comment";
      idx++;
      continue;
    }
    if (c === "/" && next === "*") {
      mode = "block_comment";
      idx++;
      continue;
    }
    if (c === "'") {
      mode = "single";
      continue;
    }
    if (c === '"') {
      mode = "double";
      continue;
    }
    if (c === "`") {
      mode = "template";
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        return src.slice(start, idx + 1);
      }
    }
  }
  throw new Error(`函数体括号未闭合 (${marker} in ${filePath})`);
}

function computeStageSourceHash(specs: SourceSliceSpec[]): string {
  const parts = specs.map((s) => extractFunctionSource(s.file, s.marker));
  return sha256Hex(stableStringify(parts));
}

interface SourceSnapshotEntry {
  stageVersion: number;
  sourceHash: string;
}

describe("stage source logic version gate (S4-d / U-8)", () => {
  it("阶段逻辑/后处理源码与快照一致；改动必须递增 STAGE_VERSIONS.<stage>", () => {
    const live: Record<string, SourceSnapshotEntry> = {};
    for (const stage of Object.keys(STAGE_SOURCE_SLICES) as CacheStageType[]) {
      live[stage] = {
        stageVersion: STAGE_VERSIONS[stage],
        sourceHash: computeStageSourceHash(STAGE_SOURCE_SLICES[stage]),
      };
    }

    if (process.env.UPDATE_STAGE_SOURCE_SNAPSHOT === "1") {
      fs.writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(live, null, 2)}\n`, "utf-8");
    }
    if (!fs.existsSync(SNAPSHOT_PATH)) {
      throw new Error(
        "stage-source-hashes.json 缺失：请先运行 UPDATE_STAGE_SOURCE_SNAPSHOT=1 生成快照并随变更提交",
      );
    }

    const saved = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf-8")) as Record<string, SourceSnapshotEntry>;
    const problems: string[] = [];
    for (const [stage, entry] of Object.entries(live)) {
      const s = saved[stage];
      if (!s) {
        problems.push(`${stage}：快照缺失 → 递增 STAGE_VERSIONS.${stage} 并重生成快照`);
      } else if (s.stageVersion !== entry.stageVersion) {
        problems.push(
          `${stage}：STAGE_VERSIONS 已更新为 ${entry.stageVersion}、快照仍为 ${s.stageVersion} → 用 UPDATE_STAGE_SOURCE_SNAPSHOT=1 重生成快照`,
        );
      } else if (s.sourceHash !== entry.sourceHash) {
        problems.push(
          `${stage}：阶段源码或后处理已变化而 STAGE_VERSIONS.${stage} 仍为 ${entry.stageVersion} → 先递增 STAGE_VERSIONS.${stage}，再用 UPDATE_STAGE_SOURCE_SNAPSHOT=1 重生成快照`,
        );
      }
    }
    if (problems.length > 0) {
      throw new Error(`阶段源码版本门禁不一致：\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    }
  });
});
