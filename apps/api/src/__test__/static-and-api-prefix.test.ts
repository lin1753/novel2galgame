import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createDatabase } from "@novel2gal/storage";
import { createServer } from "../server/server.js";

const tmpDirs: string[] = [];

function makeTempFixtures(): { dataDir: string; distDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "n2g-api-static-"));
  tmpDirs.push(root);
  const dataDir = path.join(root, "data");
  const distDir = path.join(root, "workbench-dist");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(distDir, "assets"), { recursive: true });
  fs.writeFileSync(
    path.join(distDir, "index.html"),
    "<!doctype html><html><head><title>N2G Workbench</title></head><body><div id='root'></div></body></html>",
    "utf-8",
  );
  fs.writeFileSync(path.join(distDir, "assets", "app.js"), "console.log('n2g');", "utf-8");
  return { dataDir, distDir };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Single-port SPA static hosting & /api prefix stripping", () => {
  it("serves index.html for browser navigation, keeps JSON APIs working on both / and /api, and serves static assets", async () => {
    const { dataDir, distDir } = makeTempFixtures();
    const db = createDatabase(dataDir);
    const app = createServer(db, null, undefined, { workbenchDistDir: distDir, serveStatic: true });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });

    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;

      // 1. Root & SPA route with text/html -> index.html
      const rootRes = await fetch(`${base}/`, { headers: { Accept: "text/html" } });
      expect(rootRes.status).toBe(200);
      expect(await rootRes.text()).toContain("N2G Workbench");

      const spaRes = await fetch(`${base}/config`, { headers: { Accept: "text/html,application/xhtml+xml" } });
      expect(spaRes.status).toBe(200);
      expect(spaRes.headers.get("content-type")).toContain("text/html");
      expect(await spaRes.text()).toContain("N2G Workbench");

      // 2. Static asset under /assets/*
      const jsRes = await fetch(`${base}/assets/app.js`);
      expect(jsRes.status).toBe(200);
      expect(await jsRes.text()).toContain("console.log('n2g');");

      // 3. /api prefix works even with Accept: text/html (never intercepted by SPA fallback)
      const apiHealth = await fetch(`${base}/api/health`, { headers: { Accept: "text/html" } });
      expect(apiHealth.status).toBe(200);
      const apiHealthJson = (await apiHealth.json()) as any;
      expect(apiHealthJson.status).toBe("ok");

      const directHealth = await fetch(`${base}/health`);
      expect(directHealth.status).toBe(200);
      expect(((await directHealth.json()) as any).status).toBe("ok");

      const apiProjects = await fetch(`${base}/api/projects`, { headers: { Accept: "application/json" } });
      expect(apiProjects.status).toBe(200);
      expect(Array.isArray(await apiProjects.json())).toBe(true);

      const directProjects = await fetch(`${base}/projects`, { headers: { Accept: "application/json" } });
      expect(directProjects.status).toBe(200);
      expect(Array.isArray(await directProjects.json())).toBe(true);

      const apiConfigProfiles = await fetch(`${base}/api/config/profiles`, { headers: { Accept: "text/html" } });
      expect(apiConfigProfiles.status).toBe(200);
      const cfgJson = (await apiConfigProfiles.json()) as any;
      expect(Array.isArray(cfgJson.connections)).toBe(true);

      const directConfigJson = await fetch(`${base}/config/profiles`, { headers: { Accept: "application/json" } });
      expect(directConfigJson.status).toBe(200);
      expect(Array.isArray(((await directConfigJson.json()) as any).connections)).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    }
  });
});
