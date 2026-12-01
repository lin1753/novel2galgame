import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * §S4 前置门 (e)：Stage 4 零残留扫描 + LangGraph 0.2.74 maxConcurrency 禁令。
 *
 * 1. 验证 legacy 双轨文件/目录已彻底删除；
 * 2. 剥离单行/多行注释后，断言代码中零残留 legacy 标识符与导出路径；
 * 3. 禁止在任何 `.invoke(` / `.stream(` 调用的 options 对象中传入 `maxConcurrency`
 *    （0.2.74 实测 defect D1：会静默丢弃 Send worker 写入，详见 known-defects.test.ts）。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../../../..");

function stripComments(src: string): string {
  // 保留字符串字面量，只移除 // 与 /* ... */ 注释，防止字符串内合法文本或正则误判
  let out = "";
  let mode: "code" | "line" | "block" | "single" | "double" | "template" = "code";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const next = src[i + 1];
    if (mode === "line") {
      if (c === "\n") {
        mode = "code";
        out += "\n";
      }
      continue;
    }
    if (mode === "block") {
      if (c === "*" && next === "/") {
        mode = "code";
        i++;
      } else if (c === "\n") {
        out += "\n";
      }
      continue;
    }
    if (mode === "single" || mode === "double" || mode === "template") {
      out += c;
      if (c === "\\") {
        if (i + 1 < src.length) out += src[++i];
        continue;
      }
      if (
        (mode === "single" && c === "'") ||
        (mode === "double" && c === '"') ||
        (mode === "template" && c === "`")
      ) {
        mode = "code";
      }
      continue;
    }
    if (c === "/" && next === "/") {
      mode = "line";
      i++;
      continue;
    }
    if (c === "/" && next === "*") {
      mode = "block";
      i++;
      continue;
    }
    if (c === "'") mode = "single";
    else if (c === '"') mode = "double";
    else if (c === "`") mode = "template";
    out += c;
  }
  return out;
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".turbo") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function collectRepoSourceFiles(): string[] {
  return [
    ...walkSourceFiles(path.join(REPO_ROOT, "apps")),
    ...walkSourceFiles(path.join(REPO_ROOT, "packages")),
  ];
}

/**
 * 检查去除注释后的源码是否在 `.invoke(` 或 `.stream(` 调用的参数列表中传入 `maxConcurrency`。
 * 提取 `.invoke(` / `.stream(` 对应的完整括号调用片段后再匹配 `\bmaxConcurrency\b`。
 */
export function findMaxConcurrencyInInvokeCalls(codeWithoutComments: string): string[] {
  const hits: string[] = [];
  const callRe = /\.(?:invoke|stream)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(codeWithoutComments)) !== null) {
    const start = m.index;
    const openIdx = codeWithoutComments.indexOf("(", start);
    if (openIdx === -1) continue;
    let depth = 0;
    let mode: "code" | "single" | "double" | "template" = "code";
    let endIdx = -1;
    for (let i = openIdx; i < codeWithoutComments.length; i++) {
      const c = codeWithoutComments[i];
      if (mode !== "code") {
        if (c === "\\") {
          i++;
          continue;
        }
        if (
          (mode === "single" && c === "'") ||
          (mode === "double" && c === '"') ||
          (mode === "template" && c === "`")
        ) {
          mode = "code";
        }
        continue;
      }
      if (c === "'") mode = "single";
      else if (c === '"') mode = "double";
      else if (c === "`") mode = "template";
      else if (c === "(") depth++;
      else if (c === ")") {
        depth--;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
    const callSlice =
      endIdx !== -1
        ? codeWithoutComments.slice(start, endIdx)
        : codeWithoutComments.slice(start, start + 300);
    if (/\bmaxConcurrency\b/.test(callSlice)) {
      hits.push(callSlice.slice(0, 140).replace(/\s+/g, " "));
    }
  }
  return hits;
}

describe("Stage 4 cleanup & LangGraph 0.2.74 guardrails (S4-e)", () => {
  it("legacy 文件与目录均已删除", () => {
    const deletedTargets = [
      "apps/api/src/orchestrator/chapter-pipeline.ts",
      "apps/api/src/scripts/capture-parity-baseline.ts",
      "packages/pipeline/src/graph.ts",
      "packages/pipeline/src/state.ts",
      "packages/pipeline/src/nodes",
      "packages/pipeline/src/routes",
    ];
    for (const rel of deletedTargets) {
      expect(fs.existsSync(path.join(REPO_ROOT, rel)), `应已删除: ${rel}`).toBe(false);
    }
  });

  it("apps/ 与 packages/ 源码（去注释）零 legacy 标识符与旧导入残留", () => {
    const files = collectRepoSourceFiles();
    const selfPath = path.normalize(fileURLToPath(import.meta.url));
    const violations: string[] = [];

    for (const full of files) {
      if (path.normalize(full) === selfPath) continue;
      const rel = path.relative(REPO_ROOT, full).replace(/\\/g, "/");
      const code = stripComments(fs.readFileSync(full, "utf-8"));

      for (const token of [
        /\bN2G_ENGINE\b/,
        /\bbuildChapterPipelineGraph\b/,
        /\bChapterPipelineState\b/,
        /chapter-pipeline/,
      ]) {
        if (token.test(code)) {
          violations.push(`${rel}: 残留 ${token}`);
        }
      }

      // runChapterPipeline 仅排查后端/包代码（前端 ScenesPage.tsx 有同名 local useMutation 变量）
      if (!rel.startsWith("apps/workbench/") && /\brunChapterPipeline\b/.test(code)) {
        violations.push(`${rel}: 残留 runChapterPipeline`);
      }

      // packages/pipeline 内部严禁引用已删旧目录/文件
      if (rel.startsWith("packages/pipeline/")) {
        if (/from\s+["']\.\.?\/(?:nodes|routes)(?:\/|["'])/.test(code)) {
          violations.push(`${rel}: 引用已删 nodes/routes 目录`);
        }
        if (/from\s+["']\.\.?\/(?:graph|state)\.js["']/.test(code)) {
          violations.push(`${rel}: 引用已删 graph.ts/state.ts`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("全局禁止在 .invoke() / .stream() 中传入 maxConcurrency（排除 D1 pin 自测）", () => {
    const files = collectRepoSourceFiles();
    const selfPath = path.normalize(fileURLToPath(import.meta.url));
    const knownDefectsPath = path.normalize(path.join(HERE, "known-defects.test.ts"));
    const violations: string[] = [];

    for (const full of files) {
      const norm = path.normalize(full);
      if (norm === selfPath || norm === knownDefectsPath) continue;
      const rel = path.relative(REPO_ROOT, full).replace(/\\/g, "/");
      const code = stripComments(fs.readFileSync(full, "utf-8"));
      const hits = findMaxConcurrencyInInvokeCalls(code);
      for (const h of hits) {
        violations.push(`${rel}: ${h}`);
      }
    }

    expect(violations).toEqual([]);
  });

  it("禁令检测自检：合法队列 maxConcurrency 不误报，invoke 传参必命中", () => {
    const benign = `const queue = new PipelineTaskQueue({ dataDir, project, maxConcurrency: 1 });`;
    expect(findMaxConcurrencyInInvokeCalls(benign)).toEqual([]);

    const offending = `await graph.invoke(input, { configurable: { thread_id: "t" }, maxConcurrency: 1 });`;
    expect(findMaxConcurrencyInInvokeCalls(offending).length).toBe(1);

    const offendingStream = `for await (const chunk of await graph.stream(input, { maxConcurrency: 2 })) {}`;
    expect(findMaxConcurrencyInInvokeCalls(offendingStream).length).toBe(1);
  });
});
