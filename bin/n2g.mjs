#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ENTRY_FILE = fs.realpathSync(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(path.dirname(ENTRY_FILE), "..");
const IS_WIN = process.platform === "win32";

function readPkg() {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
}

function runCmd(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    cwd: opts.cwd ?? REPO_ROOT,
    stdio: opts.stdio ?? "pipe",
    encoding: "utf8",
    shell: IS_WIN && !path.isAbsolute(cmd) && cmd !== process.execPath,
    env: opts.env ?? process.env,
  });
}

function runOrThrow(cmd, args, label) {
  console.log(`\n==> ${label} (${cmd} ${args.join(" ")})`);
  const res = runCmd(cmd, args, { stdio: "inherit" });
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status ?? "unknown"}`);
  }
}

function parseFlags(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("-")) {
      positionals.push(token);
      continue;
    }
    if (token === "--no-open") {
      flags.open = false;
      continue;
    }
    if (token === "--check" || token === "--dev" || token === "--help" || token === "-h" || token === "--version" || token === "-v") {
      flags[token.replace(/^-+/, "")] = true;
      continue;
    }
    const key = token.replace(/^-+/, "");
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("-")) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { positionals, flags };
}

function isPortInUse(port) {
  return new Promise((resolve) => {
    let settled = false;
    const conn = net.createConnection({ port, host: "127.0.0.1" });
    const done = (busy) => {
      if (settled) return;
      settled = true;
      conn.destroy();
      resolve(busy);
    };
    const probeBind = () => {
      if (settled) return;
      conn.destroy();
      const tester = net.createServer();
      tester.once("error", () => done(true));
      tester.once("listening", () => {
        tester.close(() => done(false));
      });
      // Match Express default wildcard listen (no host) so dual-stack binds are detected on Windows
      tester.listen(port);
    };
    conn.setTimeout(300);
    conn.once("connect", () => done(true));
    conn.once("timeout", probeBind);
    conn.once("error", probeBind);
  });
}

function openBrowser(url) {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // Non-fatal in headless environments
  }
}

async function waitForHealth(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/health`;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return true;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function buildArtifactsReady() {
  const required = [
    path.join(REPO_ROOT, "packages", "pipeline", "dist", "index.js"),
    path.join(REPO_ROOT, "apps", "api", "dist", "index.js"),
    path.join(REPO_ROOT, "apps", "workbench", "dist", "index.html"),
  ];
  return required.filter((p) => !fs.existsSync(p));
}

async function cmdStart(flags) {
  const port = Number(flags.port ?? flags.p ?? process.env.PORT ?? 3002);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid port: ${flags.port ?? flags.p}`);
  }
  const dataDir = path.resolve(String(flags["data-dir"] ?? process.env.DATA_DIR ?? path.join(REPO_ROOT, "data")));
  const devMode = Boolean(flags.dev);
  const autoOpen = flags.open !== false;

  if (devMode) {
    console.log(`[n2g] Starting dev servers (cwd=${REPO_ROOT}, DATA_DIR=${dataDir})...`);
    const child = spawn("pnpm", ["dev"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
      shell: IS_WIN,
      env: { ...process.env, DATA_DIR: dataDir },
    });
    if (autoOpen) {
      setTimeout(() => openBrowser("http://localhost:5173"), 3500);
    }
    const forward = (sig) => child.kill(sig);
    process.on("SIGINT", forward);
    process.on("SIGTERM", forward);
    await new Promise((resolve) => child.on("exit", (code) => resolve(code ?? 0)));
    return;
  }

  if (await isPortInUse(port)) {
    throw new Error(`Port ${port} is already in use. Stop the existing server or run: n2g start --port ${port + 1}`);
  }

  const missing = buildArtifactsReady();
  if (missing.length > 0) {
    console.log(`[n2g] Missing build artifacts (${missing.map((m) => path.relative(REPO_ROOT, m)).join(", ")}); building workspace...`);
    runOrThrow("pnpm", ["build"], "Build workspace");
  }

  const entry = path.join(REPO_ROOT, "apps", "api", "dist", "index.js");
  console.log(`[n2g] Starting All Novel Can Be Galgame on http://localhost:${port}`);
  console.log(`[n2g] Data directory: ${dataDir}`);

  const child = spawn(process.execPath, [entry], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      SERVE_STATIC: "1",
    },
  });

  const forward = (sig) => {
    try {
      child.kill(sig);
    } catch {}
  };
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);

  if (autoOpen) {
    waitForHealth(port).then((ready) => {
      if (ready) {
        openBrowser(`http://localhost:${port}`);
      }
    });
  }

  const exitCode = await new Promise((resolve) => child.on("exit", (code) => resolve(code ?? 0)));
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

async function cmdUpdate(flags) {
  const checkOnly = Boolean(flags.check);
  const branch = String(flags.branch ?? "main");

  if (!fs.existsSync(path.join(REPO_ROOT, ".git"))) {
    throw new Error(`Not a git repository: ${REPO_ROOT}. Re-install via install script or git clone.`);
  }

  console.log(`[n2g] Checking updates for branch "${branch}" in ${REPO_ROOT}...`);
  const fetchRes = runCmd("git", ["fetch", "origin", branch, "--quiet"]);
  if (fetchRes.status !== 0) {
    throw new Error(`git fetch failed: ${fetchRes.stderr?.trim() || "network/remote error"}`);
  }

  const localSha = runCmd("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  const remoteSha = runCmd("git", ["rev-parse", "--short", `origin/${branch}`]).stdout.trim();
  const behind = Number(runCmd("git", ["rev-list", "--count", `HEAD..origin/${branch}`]).stdout.trim() || "0");
  const ahead = Number(runCmd("git", ["rev-list", "--count", `origin/${branch}..HEAD`]).stdout.trim() || "0");

  console.log(`[n2g] Local:  ${localSha}`);
  console.log(`[n2g] Remote: ${remoteSha} (origin/${branch})`);

  if (behind === 0 && ahead === 0) {
    console.log("[n2g] Already up to date.");
    return;
  }

  if (behind > 0) {
    const logOut = runCmd("git", ["log", "--oneline", "-n", "10", `HEAD..origin/${branch}`]).stdout.trim();
    console.log(`\n[n2g] ${behind} new commit(s) available:\n${logOut}\n`);
  }
  if (ahead > 0) {
    console.log(`[n2g] Note: local branch is ahead of origin/${branch} by ${ahead} commit(s).`);
  }

  if (checkOnly) return;

  if (ahead > 0) {
    throw new Error(`Local branch has ${ahead} unpushed commit(s); fast-forward aborted. Merge or rebase manually.`);
  }

  const dirty = runCmd("git", ["status", "--porcelain"])
    .stdout.split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l && !/\sdata(?:\/|\\|$)/.test(l));
  if (dirty.length > 0) {
    throw new Error(
      `Working tree has uncommitted changes outside data/:\n${dirty.join("\n")}\nRun "git stash" first before running "n2g update".`,
    );
  }

  runOrThrow("git", ["pull", "--ff-only", "origin", branch], `Pull origin/${branch}`);
  runOrThrow("pnpm", ["install", "--frozen-lockfile"], "Install workspace dependencies");
  runOrThrow("pnpm", ["build"], "Rebuild packages and workbench");

  const updatedSha = runCmd("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  console.log(`\n[n2g] Update complete (${localSha} -> ${updatedSha}). Your data/ projects and API settings were preserved.`);
  console.log("[n2g] Run `n2g start` to launch the updated workbench.");
}

async function cmdDoctor(flags) {
  const port = Number(flags.port ?? flags.p ?? process.env.PORT ?? 3002);
  const dataDir = path.resolve(String(flags["data-dir"] ?? process.env.DATA_DIR ?? path.join(REPO_ROOT, "data")));
  const pkg = readPkg();
  let failures = 0;

  const logCheck = (status, label, detail) => {
    const tag = status === "OK" ? "[OK]  " : status === "WARN" ? "[WARN]" : "[FAIL]";
    if (status === "FAIL") failures++;
    console.log(`${tag} ${label}: ${detail}`);
  };

  console.log(`=== n2g doctor (${pkg.name} v${pkg.version}) ===`);
  console.log(`Repo root: ${REPO_ROOT}`);
  console.log(`Data dir : ${dataDir}\n`);

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  logCheck(nodeMajor >= 20 ? "OK" : "FAIL", "Node.js", `v${process.versions.node} (requires >= 20)`);

  const pnpmRes = runCmd("pnpm", ["--version"]);
  if (pnpmRes.status === 0) {
    const pv = pnpmRes.stdout.trim();
    const major = Number(pv.split(".")[0]);
    logCheck(major >= 9 ? "OK" : "WARN", "pnpm", `v${pv} (recommended >= 9)`);
  } else {
    logCheck("FAIL", "pnpm", "not found in PATH");
  }

  if (fs.existsSync(path.join(REPO_ROOT, ".git"))) {
    const br = runCmd("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
    const sha = runCmd("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
    logCheck("OK", "Git", `${br}@${sha}`);
  } else {
    logCheck("WARN", "Git", "no .git metadata (update command unavailable)");
  }

  const missingBuild = buildArtifactsReady();
  if (missingBuild.length === 0) {
    logCheck("OK", "Build artifacts", "pipeline + api + workbench dist present");
  } else {
    logCheck("WARN", "Build artifacts", `missing ${missingBuild.map((m) => path.relative(REPO_ROOT, m)).join(", ")} (run pnpm build or n2g start)`);
  }

  let DatabaseCtor = null;
  try {
    const storageReq = createRequire(path.join(REPO_ROOT, "packages", "storage", "package.json"));
    DatabaseCtor = storageReq("better-sqlite3");
    const memDb = new DatabaseCtor(":memory:");
    memDb.pragma("quick_check");
    memDb.close();
    logCheck("OK", "better-sqlite3", "native module loaded and operational");
  } catch (err) {
    logCheck("FAIL", "better-sqlite3", err instanceof Error ? err.message : String(err));
  }

  const dbPath = path.join(dataDir, "config", "app.db");
  if (!fs.existsSync(dbPath)) {
    logCheck("OK", "SQLite app.db", "not created yet (will initialize on first start)");
  } else if (DatabaseCtor) {
    try {
      const db = new DatabaseCtor(dbPath, { readonly: true });
      const rows = db.pragma("quick_check");
      db.close();
      const first = rows?.[0]?.quick_check;
      logCheck(first === "ok" ? "OK" : "FAIL", "SQLite app.db", `quick_check=${first}`);
    } catch (err) {
      logCheck("FAIL", "SQLite app.db", err instanceof Error ? err.message : String(err));
    }
  }

  const profilePath = path.join(dataDir, "config", "model-profiles.json");
  if (!fs.existsSync(profilePath)) {
    logCheck("WARN", "Model config", "model-profiles.json not created yet (configure via UI /config after start)");
  } else {
    try {
      const cfg = JSON.parse(fs.readFileSync(profilePath, "utf8"));
      const slots = cfg.roleSlots ?? {};
      const conns = Array.isArray(cfg.connections) ? cfg.connections : [];
      const configured = ["textDirector", "textFast", "imageCloud"].filter((k) => {
        const c = conns.find((x) => x.id === slots[k]?.connectionId);
        if (!c) return false;
        const isLocal = c.providerKind === "local-sft" || c.providerKind === "ollama";
        return isLocal || Boolean(c.apiKey);
      });
      logCheck(
        configured.length > 0 ? "OK" : "WARN",
        "Model config",
        `${configured.length}/3 slot(s) have keys or local endpoints (${configured.join(", ") || "none"})`,
      );
    } catch (err) {
      logCheck("WARN", "Model config", `unreadable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const portBusy = await isPortInUse(port);
  logCheck(portBusy ? "WARN" : "OK", `Port ${port}`, portBusy ? "currently in use" : "available");

  console.log("");
  if (failures > 0) {
    console.error(`[n2g doctor] ${failures} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log("[n2g doctor] Environment looks healthy.");
  }
}

function cmdVersion() {
  const pkg = readPkg();
  let gitTag = "";
  if (fs.existsSync(path.join(REPO_ROOT, ".git"))) {
    const br = runCmd("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
    const sha = runCmd("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
    if (br && sha) gitTag = ` (${br}@${sha})`;
  }
  console.log(`${pkg.name} v${pkg.version}${gitTag}`);
}

function printHelp() {
  const pkg = readPkg();
  console.log(`${pkg.name} v${pkg.version}

Usage:
  n2g <command> [options]

Commands:
  start                 Start single-port production server (API + Workbench) and open browser
    --port, -p <port>   Port to listen on (default: 3002 or $PORT)
    --data-dir <path>   Override DATA_DIR (default: <repo>/data)
    --dev               Launch Vite HMR + tsx watch development mode instead
    --no-open           Do not automatically open the browser

  update                Check and pull latest updates, install deps, and rebuild (preserves data/)
    --check             Check remote updates without modifying local files
    --branch <name>     Remote branch to track (default: main)

  doctor                Verify Node/pnpm, native SQLite binding, DB integrity, model config & port
  version, -v           Show installed version and git revision
  help, -h              Show this help message`);
}

async function main() {
  const { positionals, flags } = parseFlags(process.argv.slice(2));
  const sub = positionals[0] ?? (flags.version || flags.v ? "version" : flags.help || flags.h ? "help" : "help");

  try {
    switch (sub) {
      case "start":
        await cmdStart(flags);
        break;
      case "update":
        await cmdUpdate(flags);
        break;
      case "doctor":
        await cmdDoctor(flags);
        break;
      case "version":
        cmdVersion();
        break;
      case "help":
        printHelp();
        break;
      default:
        console.error(`Unknown command: ${sub}\n`);
        printHelp();
        process.exitCode = 1;
    }
  } catch (err) {
    console.error(`[n2g] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

main();
