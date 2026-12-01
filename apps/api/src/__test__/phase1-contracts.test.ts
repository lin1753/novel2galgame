import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type http from "node:http";
import { createDatabase, writeProjectState, writeChapterSource, writeSegmentationResult, writeVNScript } from "@novel2gal/storage";
import type { ImageProvider } from "@novel2gal/providers";
import { createServer } from "../server/server.js";
import { config } from "../config/index.js";
import {
  generateSingleAsset,
  saveUploadedAsset,
  syncProjectAssetsToExport,
} from "../services/asset-generation-service.js";
import { reindexAllProjects } from "../services/reindex-service.js";

// Valid 1x1 transparent PNG base64
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

describe("Phase 1 Contracts (Config V2, IR Validation, Reindex, Asset Sync)", () => {
  let tmpDataDir: string;
  let originalDataDir: string;
  let db: ReturnType<typeof createDatabase>;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    originalDataDir = config.dataDir;
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "n2g-phase1-"));
    config.dataDir = tmpDataDir;

    db = createDatabase(tmpDataDir);
    const app = createServer(db, null);
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      db.close();
    } catch {}
    config.dataDir = originalDataDir;
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it("1) Config V2: rejects invalid URL with 400 and allows connection creation + slot binding", async () => {
    const badRes = await fetch(`${baseUrl}/config/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "bad-conn",
        name: "Bad",
        category: "image",
        providerKind: "siliconflow-image",
        baseUrl: "not-a-valid-url",
        apiKey: "k",
        defaultModel: "flux",
      }),
    });
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as any;
    expect(badJson.code).toBe("VALIDATION_ERROR");

    const addTextRes = await fetch(`${baseUrl}/config/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "conn-local-sft",
        name: "Local SFT Test",
        category: "text",
        providerKind: "local-sft",
        baseUrl: "http://127.0.0.1:8000/v1/",
        apiKey: "not-needed",
        defaultModel: "qwen3-8b-sft",
      }),
    });
    expect(addTextRes.status).toBe(200);

    const addImgRes = await fetch(`${baseUrl}/config/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "conn-custom-img",
        name: "Custom Gateway Image",
        category: "image",
        providerKind: "custom-image",
        baseUrl: "https://my-image-gateway.example/v1/",
        apiKey: "sk-img-test",
        defaultModel: "my-flux-model",
      }),
    });
    expect(addImgRes.status).toBe(200);
    const addImgJson = (await addImgRes.json()) as any;
    const savedImg = addImgJson.connections.find((c: any) => c.id === "conn-custom-img");
    expect(savedImg.baseUrl).toBe("https://my-image-gateway.example/v1");

    const v2Res = await fetch(`${baseUrl}/config/v2`);
    const v2Json = (await v2Res.json()) as any;
    const firstCloudText = v2Json.connections.find((c: any) => c.category === "text");

    const slotsRes = await fetch(`${baseUrl}/config/slots`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        textDirector: { connectionId: firstCloudText.id, model: "deepseek-chat" },
        textFast: { connectionId: "conn-local-sft", model: "qwen3-8b-sft" },
        imageCloud: { connectionId: "conn-custom-img", model: "my-flux-model" },
      }),
    });
    expect(slotsRes.status).toBe(200);
    const slotsJson = (await slotsRes.json()) as any;
    expect(slotsJson.roleSlots.textFast.connectionId).toBe("conn-local-sft");
    expect(slotsJson.roleSlots.imageCloud.connectionId).toBe("conn-custom-img");
  });

  it("2) PUT /scenes/:sceneId/script rejects invalid IR with 400 and persists valid IR v1.1", async () => {
    const projectId = "project_ir_test";
    const chapterId = `${projectId}_chapter_0001`;
    const sceneId = `${chapterId}_scene_0001`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO projects (project_id, title, source_file_name, source_file_path, status, config_json, total_chapters, ready_chapters, failed_chapters, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)`,
    ).run(projectId, "IR Test", "ir.txt", "", "structured", "{}", now, now);
    db.prepare(
      `INSERT INTO chapters (chapter_id, project_id, chapter_index, title, status, scene_count, created_at, updated_at)
       VALUES (?, ?, 0, 'Ch1', 'raw', 1, ?, ?)`,
    ).run(chapterId, projectId, now, now);
    db.prepare(
      `INSERT INTO scenes (scene_id, chapter_id, project_id, scene_index, status, updated_at)
       VALUES (?, ?, ?, 0, 'pending', ?)`,
    ).run(sceneId, chapterId, projectId, now);

    // Invalid step type / missing required field
    const badScriptRes = await fetch(`${baseUrl}/projects/${projectId}/scenes/${sceneId}/script`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        steps: [{ stepId: "s1", order: 0, type: "say" }], // missing text
      }),
    });
    expect(badScriptRes.status).toBe(400);
    const badScriptJson = (await badScriptRes.json()) as any;
    expect(badScriptJson.code).toBe("INVALID_VN_SCRIPT_IR");
    expect(
      fs.existsSync(path.join(tmpDataDir, "projects", projectId, "scenes", sceneId, "vn_script.json")),
    ).toBe(false);

    // Valid IR v1.1 including action & scene_description
    const validRes = await fetch(`${baseUrl}/projects/${projectId}/scenes/${sceneId}/script`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sceneId,
        chapterId,
        mappingMode: "standard",
        steps: [
          { stepId: "s0", order: 0, type: "bg", backgroundId: "classroom", backgroundLabel: "教室" },
          { stepId: "s1", order: 1, type: "scene_description", text: "午后的阳光洒在课桌上。" },
          { stepId: "s2", order: 2, type: "action", characterId: "char_a", characterName: "女主", text: "她轻声叹了口气。" },
          { stepId: "s3", order: 3, type: "say", characterId: "char_a", displayName: "女主", text: "下午好。" },
        ],
      }),
    });
    expect(validRes.status).toBe(200);
    expect(
      fs.existsSync(path.join(tmpDataDir, "projects", projectId, "scenes", sceneId, "vn_script.json")),
    ).toBe(true);
  });

  it("3) AssetGenerationService saves to single source of truth & syncs to export; failures return 502", async () => {
    const projectId = "project_asset_test";
    const projectDir = path.join(tmpDataDir, "projects", projectId);
    fs.mkdirSync(projectDir, { recursive: true });

    const mockProvider: ImageProvider = {
      name: "mock-cloud-image",
      capabilities: {
        aspectRatios: { landscape_16_9: "1024x768", portrait_3_4: "768x1024", square_1_1: "1024x1024" },
        supportsTransparentBg: true,
        supportsImageEditRef: false,
        supportsSeed: false,
        responseFormat: "b64_json",
      },
      async generateImage() {
        return {
          images: [{ base64: TINY_PNG_BASE64 }],
          model: "mock-model",
          provider: "mock-cloud-image",
        };
      },
      getSupportedModels: () => ["mock-model"],
      getDefaultSize: () => ({ width: 1024, height: 1024 }),
    };

    const genOut = await generateSingleAsset(
      projectDir,
      { type: "bg", assetId: "classroom_day", label: "教室白天", prompt: "sunny anime classroom" },
      { provider: mockProvider, model: "mock-model" },
    );
    expect(genOut.file).toBe("bg/classroom_day.png");
    const truthPng = path.join(projectDir, "assets", "images", "bg", "classroom_day.png");
    expect(fs.existsSync(truthPng)).toBe(true);

    // Manual upload replaces sprite cleanly with manual status
    const uploadOut = await saveUploadedAsset(projectDir, {
      type: "character",
      assetId: "char_hero",
      expression: "happy",
      buffer: Buffer.from(TINY_PNG_BASE64, "base64"),
    });
    expect(uploadOut.file).toBe("char/char_hero/happy.png");

    // Sync to Ren'Py game/images
    const exportDir = path.join(projectDir, "export", "TestGame");
    const synced = syncProjectAssetsToExport(projectDir, exportDir);
    expect(synced).toBe(2);
    expect(fs.existsSync(path.join(exportDir, "game", "images", "bg", "classroom_day.png"))).toBe(true);
    expect(fs.existsSync(path.join(exportDir, "game", "images", "char", "char_hero", "happy.png"))).toBe(true);

    // Non-200 error propagation when image provider fails
    await fetch(`${baseUrl}/config/connections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "conn-unreachable-img",
        name: "Unreachable Image",
        category: "image",
        providerKind: "custom-image",
        baseUrl: "http://127.0.0.1:19999/v1",
        apiKey: "sk-bad",
        defaultModel: "bad-img",
      }),
    });
    const v2Cfg = (await (await fetch(`${baseUrl}/config/v2`)).json()) as any;
    await fetch(`${baseUrl}/config/slots`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...v2Cfg.roleSlots,
        imageCloud: { connectionId: "conn-unreachable-img", model: "bad-img" },
      }),
    });

    const failAssetRes = await fetch(`${baseUrl}/projects/${projectId}/assets/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "bg", assetId: "classroom_night" }),
    });
    expect(failAssetRes.status).toBe(502);
    const failJson = (await failAssetRes.json()) as any;
    expect(failJson.code).toBe("IMAGE_PROVIDER_ERROR");
  });

  it("4) POST /projects/reindex restores projects, chapters & ready status from disk alone", async () => {
    const diskProjId = "project_disk_orphan";
    const chId = `${diskProjId}_chapter_0001`;
    const scId = `${chId}_scene_0001`;
    const now = new Date().toISOString();

    writeProjectState(tmpDataDir, {
      projectId: diskProjId,
      title: "Orphan Disk Novel",
      sourceFileName: "orphan.txt",
      sourceFilePath: "",
      status: "structured",
      config: {
        fidelityMode: "standard",
        segmentationMode: "standard",
        visualStyleTemplate: "school-romance-anime",
        budgetMode: "balanced",
        autoRunVisualPrompt: true,
        autoRunConsistencyReview: true,
        defaultTextModel: "",
        language: "zh-CN",
      },
      totalChapters: 1,
      readyChapters: 0,
      failedChapters: 0,
      createdAt: now,
      updatedAt: now,
    });
    writeChapterSource(tmpDataDir, diskProjId, chId, {
      chapterId: chId,
      title: "第1章 重生归来",
      text: "清晨的微风拂过校园。",
    });
    writeSegmentationResult(tmpDataDir, diskProjId, chId, {
      chapterId: chId,
      scenes: [
        {
          sceneId: scId,
          chapterId: chId,
          indexInChapter: 0,
          unitIds: ["u_1"],
          startUnitId: "u_1",
          endUnitId: "u_1",
        },
      ],
      boundaryConfidence: 0.9,
      segmentationMode: "standard",
    });
    writeVNScript(tmpDataDir, diskProjId, scId, {
      sceneId: scId,
      chapterId: chId,
      mappingMode: "standard",
      steps: [{ stepId: "s0", order: 0, type: "narration", text: "清晨的微风拂过校园。" }],
    });

    const reindexRes = await fetch(`${baseUrl}/projects/reindex`, { method: "POST" });
    expect(reindexRes.status).toBe(200);
    const rj = (await reindexRes.json()) as any;
    expect(rj.projectIds).toContain(diskProjId);

    const projRes = await fetch(`${baseUrl}/projects/${diskProjId}`);
    expect(projRes.status).toBe(200);
    const proj = (await projRes.json()) as any;
    expect(proj.readyChapters).toBe(1);
    expect(proj.totalChapters).toBe(1);
    expect(proj.status).toBe("preview_ready");

    // Re-running reindexAllProjects directly is idempotent
    const second = reindexAllProjects(db, tmpDataDir);
    expect(second.projectIds).toContain(diskProjId);
  });
});
