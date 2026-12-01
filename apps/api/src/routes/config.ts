import { Router } from "express";
import type { Request, Response } from "express";
import {
  readProviderConfig,
  writeProviderConfig,
  readProfilesConfig,
  writeProfilesConfig,
  readModelAssignments,
  writeModelAssignments,
  createLLMProviderForSlot,
  createImageProviderForSlot,
  resolveSlotConnection,
  isImageProviderKind,
  type ModelProfile,
  type ProviderConnection,
  type RoleSlotKey,
} from "../config/index.js";
import {
  FetchLLMProvider,
  AgnesVideoProvider,
  IMAGE_PROVIDER_CATALOG,
  createImageProvider,
  type LLMProvider,
  type VideoProvider,
} from "@novel2gal/providers";
import { sendApiError } from "../validation/errors.js";
import {
  parseBody,
  ProviderConnectionSchema,
  RoleSlotAssignmentsSchema,
  LegacyProfileSchema,
  PreflightBodySchema,
} from "../validation/schemas.js";

function param(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? val[0] : val;
}

async function testTextSlot(
  connection: ProviderConnection | null,
  model: string,
  slotLabel: string,
): Promise<{ ok: boolean; latencyMs: number; message: string; details?: Record<string, unknown> }> {
  const started = Date.now();
  if (!connection) {
    return { ok: false, latencyMs: 0, message: `${slotLabel} 未绑定连接` };
  }
  const isLocal = connection.providerKind === "local-sft" || connection.providerKind === "ollama";
  if (!isLocal && !connection.apiKey) {
    return { ok: false, latencyMs: 0, message: `${connection.name} 缺少 API Key` };
  }

  try {
    if (connection.providerKind === "local-sft") {
      const modelsUrl = `${connection.baseUrl.replace(/\/+$/, "")}/models`;
      const res = await fetch(modelsUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: `本地 SFT 服务不可达 (HTTP ${res.status})`,
        };
      }
      const data = (await res.json()) as { data?: Array<{ id: string }> };
      const availableIds = new Set((data.data ?? []).map((m) => m.id));
      const required = ["narrative", "attribution", "scene"];
      const missing = required.filter((id) => !availableIds.has(id));
      if (missing.length > 0) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: `本地 SFT 缺少 LoRA Adapter: ${missing.join(", ")}`,
          details: { availableModels: Array.from(availableIds) },
        };
      }
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: "本地 SFT 服务及 3 个 LoRA Adapter 就绪",
        details: { adapters: required },
      };
    }

    const llm = new FetchLLMProvider({
      apiKey: connection.apiKey || "not-needed",
      baseUrl: connection.baseUrl,
      defaultModel: model || connection.defaultModel,
      name: connection.name,
    });
    const effectiveModel = model || connection.defaultModel;
    if (!effectiveModel) {
      return { ok: false, latencyMs: 0, message: `${connection.name} 未指定默认模型名称` };
    }
    await llm.chatJson<{ ok: boolean }>({
      model: effectiveModel,
      messages: [
        { role: "system", content: "Reply ONLY with JSON {\"ok\":true}" },
        { role: "user", content: "ping" },
      ],
      maxTokens: 20,
      jsonMode: true,
    });
    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: `${connection.name} (${effectiveModel}) 连通且支持 JSON 输出`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

async function testImageSlot(
  connection: ProviderConnection | null,
  model: string,
  live: boolean,
): Promise<{ ok: boolean; latencyMs: number; message: string; details?: Record<string, unknown> }> {
  const started = Date.now();
  if (!connection) {
    return { ok: false, latencyMs: 0, message: "imageCloud 未绑定生图连接" };
  }
  if (!isImageProviderKind(connection.providerKind)) {
    return { ok: false, latencyMs: 0, message: `非法生图类型: ${connection.providerKind}` };
  }
  const apiKey = connection.apiKey || process.env.OPENAI_API_KEY || "";
  if (!apiKey) {
    return { ok: false, latencyMs: 0, message: `${connection.name} 缺少 API Key` };
  }

  const effectiveModel = model || connection.defaultModel;
  const provider = createImageProvider({
    providerKind: connection.providerKind,
    apiKey,
    baseUrl: connection.baseUrl,
    defaultModel: effectiveModel,
  });

  if (!live) {
    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: `${connection.name} (${provider.name}) 配置完整（轻量预检通过；可勾选实时生图测试）`,
      details: { capabilities: provider.capabilities },
    };
  }

  try {
    const result = await provider.generateImage({
      prompt: "minimalist flat sky background, clean 2d illustration",
      model: effectiveModel || undefined,
      aspectRatio: "square_1_1",
      numImages: 1,
    });
    const hasImg = Boolean(result.images?.[0]?.base64 || result.images?.[0]?.url);
    return {
      ok: hasImg,
      latencyMs: Date.now() - started,
      message: hasImg ? `${connection.name} 实时生图测试成功` : "生图接口返回为空",
      details: { capabilities: provider.capabilities, model: result.model },
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : String(err),
      details: { capabilities: provider.capabilities },
    };
  }
}

export function createConfigRoutes(
  getProvider: () => LLMProvider | null,
  setProvider?: (p: LLMProvider) => void,
) {
  const router = Router();

  function hotReloadDirectorProvider() {
    if (!setProvider) return;
    const created = createLLMProviderForSlot("textDirector");
    if (created) {
      setProvider(created.provider);
    }
  }

  // ===== V2 Connection + Role-Slot Config Routes =====

  // GET /config/v2 - Full connections, slot bindings & provider capability catalog
  router.get("/v2", (_req: Request, res: Response) => {
    const cfg = readProviderConfig();
    res.json({
      version: 2,
      connections: cfg.connections,
      roleSlots: cfg.roleSlots,
      catalog: {
        imageProviders: IMAGE_PROVIDER_CATALOG,
        textProviders: [
          { providerKind: "openai-compatible", displayName: "云端 OpenAI 兼容文本源 (DeepSeek/Qwen/OpenAI/Agnes)" },
          { providerKind: "local-sft", displayName: "本地冻结 SFT+LoRA (serve-sft.py)" },
          { providerKind: "ollama", displayName: "本地 Ollama / vLLM" },
        ],
      },
    });
  });

  // POST /config/connections - Add or update a connection
  router.post("/connections", (req: Request, res: Response) => {
    const body = parseBody(ProviderConnectionSchema, req, res);
    if (!body) return;

    const cfg = readProviderConfig();
    const idx = cfg.connections.findIndex((c) => c.id === body.id);
    if (idx >= 0) {
      cfg.connections[idx] = body;
    } else {
      cfg.connections.push(body);
    }

    const saved = writeProviderConfig(cfg);
    if (saved.roleSlots.textDirector.connectionId === body.id) {
      hotReloadDirectorProvider();
    }
    res.json({ version: 2, connections: saved.connections, roleSlots: saved.roleSlots });
  });

  // DELETE /config/connections/:id
  router.delete("/connections/:id", (req: Request, res: Response) => {
    const id = param(req, "id");
    const cfg = readProviderConfig();
    const inUseSlots = (Object.entries(cfg.roleSlots) as Array<[RoleSlotKey, { connectionId: string }]>)
      .filter(([, slot]) => slot.connectionId === id)
      .map(([k]) => k);

    if (inUseSlots.length > 0) {
      return sendApiError(
        res,
        409,
        "CONNECTION_IN_USE",
        `连接 "${id}" 仍绑定于槽位 [${inUseSlots.join(", ")}]，请先切换槽位后再删除`,
      );
    }

    const next = cfg.connections.filter((c) => c.id !== id);
    if (next.length === cfg.connections.length) {
      return sendApiError(res, 404, "CONNECTION_NOT_FOUND", `Connection "${id}" not found`);
    }
    cfg.connections = next;
    const saved = writeProviderConfig(cfg);
    res.json({ version: 2, connections: saved.connections, roleSlots: saved.roleSlots });
  });

  // PUT /config/slots - Save roleSlots bindings and hot-reload director LLM
  router.put("/slots", (req: Request, res: Response) => {
    const slots = parseBody(RoleSlotAssignmentsSchema, req, res);
    if (!slots) return;

    const cfg = readProviderConfig();
    const byId = new Map(cfg.connections.map((c) => [c.id, c]));

    for (const key of ["textDirector", "textFast", "imageCloud"] as const) {
      const target = byId.get(slots[key].connectionId);
      if (!target) {
        return sendApiError(res, 400, "INVALID_SLOT_CONNECTION", `槽位 ${key} 引用的连接 "${slots[key].connectionId}" 不存在`);
      }
      const expectedCat = key === "imageCloud" ? "image" : "text";
      if (target.category !== expectedCat) {
        return sendApiError(
          res,
          400,
          "SLOT_CATEGORY_MISMATCH",
          `槽位 ${key} 需要 ${expectedCat} 类型连接，但 "${target.name}" 是 ${target.category}`,
        );
      }
    }

    cfg.roleSlots = {
      textDirector: {
        connectionId: slots.textDirector.connectionId,
        model: slots.textDirector.model || byId.get(slots.textDirector.connectionId)!.defaultModel,
      },
      textFast: {
        connectionId: slots.textFast.connectionId,
        model: slots.textFast.model || byId.get(slots.textFast.connectionId)!.defaultModel,
      },
      imageCloud: {
        connectionId: slots.imageCloud.connectionId,
        model: slots.imageCloud.model || byId.get(slots.imageCloud.connectionId)!.defaultModel,
      },
    };

    const saved = writeProviderConfig(cfg);
    hotReloadDirectorProvider();
    res.json({ version: 2, connections: saved.connections, roleSlots: saved.roleSlots });
  });

  // POST /config/preflight - Verify active slots or single connection
  router.post("/preflight", async (req: Request, res: Response) => {
    const body = parseBody(PreflightBodySchema, req, res);
    if (!body) return;

    const cfg = readProviderConfig();
    if (body.connectionId) {
      const conn = cfg.connections.find((c) => c.id === body.connectionId);
      if (!conn) {
        return sendApiError(res, 404, "CONNECTION_NOT_FOUND", `Connection "${body.connectionId}" not found`);
      }
      const check =
        conn.category === "image"
          ? await testImageSlot(conn, conn.defaultModel, true)
          : await testTextSlot(conn, conn.defaultModel, conn.name);
      return res.json({ ok: check.ok, checks: { [conn.id]: check } });
    }

    const checks: Record<string, Awaited<ReturnType<typeof testTextSlot>>> = {};
    if (body.scope === "all" || body.scope === "textDirector") {
      const dir = resolveSlotConnection("textDirector", cfg);
      checks.textDirector = await testTextSlot(dir.connection, dir.model, "textDirector");
    }
    if (body.scope === "all" || body.scope === "textFast") {
      const fast = resolveSlotConnection("textFast", cfg);
      checks.textFast = await testTextSlot(fast.connection, fast.model, "textFast");
    }
    if (body.scope === "all" || body.scope === "imageCloud") {
      const img = resolveSlotConnection("imageCloud", cfg);
      checks.imageCloud = await testImageSlot(img.connection, img.model, body.testImageLive);
    }

    const ok = Object.values(checks).every((c) => c.ok);
    res.json({ ok, checks });
  });

  // ===== Legacy Compatible Config Routes =====

  router.get("/profiles", (_req: Request, res: Response) => {
    res.json(readProfilesConfig());
  });

  router.post("/profiles", (req: Request, res: Response) => {
    const parsed = parseBody(LegacyProfileSchema, req, res);
    if (!parsed) return;

    const cfg = readProfilesConfig();
    const profile: ModelProfile = {
      ...parsed,
      imageModel: parsed.imageModel || undefined,
      videoModel: parsed.videoModel || undefined,
    };

    const idx = cfg.profiles.findIndex((p) => p.name === profile.name);
    if (idx >= 0) {
      cfg.profiles[idx] = { ...cfg.profiles[idx], ...profile };
    } else {
      cfg.profiles.push(profile);
    }

    if (profile.defaultModel) {
      if (!cfg.modelAssignments) cfg.modelAssignments = {};
      if (!cfg.modelAssignments.text || cfg.modelAssignments.text.profile === profile.name) {
        cfg.modelAssignments.text = { profile: profile.name, model: profile.defaultModel };
      }
    }

    writeProfilesConfig(cfg);
    if (cfg.activeProfile === profile.name && setProvider) {
      setProvider(
        new FetchLLMProvider({
          apiKey: profile.apiKey,
          baseUrl: profile.baseUrl,
          defaultModel: profile.defaultModel,
          name: profile.name,
        }),
      );
    }

    res.json(readProfilesConfig());
  });

  router.post("/profiles/:name/activate", (req: Request, res: Response) => {
    const cfg = readProfilesConfig();
    const profile = cfg.profiles.find((p) => p.name === req.params.name);
    if (!profile) {
      return sendApiError(res, 404, "PROFILE_NOT_FOUND", `Profile "${req.params.name}" not found`);
    }

    cfg.activeProfile = profile.name;
    writeProfilesConfig(cfg);

    if (setProvider) {
      setProvider(
        new FetchLLMProvider({
          apiKey: profile.apiKey,
          baseUrl: profile.baseUrl,
          defaultModel: profile.defaultModel,
          name: profile.name,
        }),
      );
    }

    res.json({ success: true, activeProfile: profile.name, profile });
  });

  router.delete("/profiles/:name", (req: Request, res: Response) => {
    const cfg = readProfilesConfig();
    cfg.profiles = cfg.profiles.filter((p) => p.name !== req.params.name);
    writeProfilesConfig(cfg);
    res.json(readProfilesConfig());
  });

  router.post("/test-connection", async (req: Request, res: Response) => {
    const testProvider = getProvider();
    if (!testProvider) {
      return res.json({ success: false, message: "未配置 LLM Provider (缺少 API Key)" });
    }
    try {
      await testProvider.chat({
        model: req.body?.defaultModel ?? req.body?.model ?? (testProvider as any).defaultModel ?? "",
        messages: [{ role: "user", content: "Reply with 'ok'" }],
        maxTokens: 5,
      });
      res.json({ success: true, message: "连接成功" });
    } catch (err) {
      res.json({ success: false, message: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get("/model-assignments", (_req: Request, res: Response) => {
    res.json(readModelAssignments());
  });

  router.put("/model-assignments", (req: Request, res: Response) => {
    writeModelAssignments(req.body);
    res.json(readModelAssignments());
  });

  router.post("/test-image", async (req: Request, res: Response) => {
    const { connectionId, profile: profileName, model } = req.body ?? {};
    const cfg = readProviderConfig();

    if (connectionId) {
      const conn = cfg.connections.find((c) => c.id === connectionId);
      if (!conn) return sendApiError(res, 404, "CONNECTION_NOT_FOUND", `Connection "${connectionId}" not found`);
      const out = await testImageSlot(conn, model ?? conn.defaultModel, true);
      return res.json({ success: out.ok, message: out.message });
    }

    if (profileName) {
      const legacy = readProfilesConfig();
      const profile = legacy.profiles.find((p) => p.name === profileName);
      if (!profile) return sendApiError(res, 404, "PROFILE_NOT_FOUND", `Profile "${profileName}" not found`);
      const imgConn = cfg.connections.find(
        (c) => c.category === "image" && (c.id === `image_${profileName}` || c.name.startsWith(profileName)),
      );
      if (imgConn) {
        const out = await testImageSlot(imgConn, model ?? imgConn.defaultModel, true);
        return res.json({ success: out.ok, message: out.message });
      }
      if (!profile.apiKey) return res.json({ success: false, message: "API Key 未配置" });
      const kind = isImageProviderKind(profile.providerKind ?? "") ? (profile.providerKind as any) : "custom-image";
      const prov = createImageProvider({
        providerKind: kind,
        apiKey: profile.apiKey,
        baseUrl: profile.baseUrl,
        defaultModel: model ?? profile.imageModel,
      });
      try {
        await prov.generateImage({ prompt: "test", model: model ?? profile.imageModel, aspectRatio: "square_1_1", numImages: 1 });
        return res.json({ success: true, message: "图片生成连接成功" });
      } catch (err) {
        return res.json({ success: false, message: err instanceof Error ? err.message : String(err) });
      }
    }

    const active = createImageProviderForSlot(cfg);
    if (!active) return res.json({ success: false, message: "imageCloud 槽位未配置 API Key" });
    const out = await testImageSlot(active.connection, model ?? active.model, true);
    res.json({ success: out.ok, message: out.message });
  });

  router.post("/test-video", async (req: Request, res: Response) => {
    const { profile: profileName } = req.body ?? {};
    if (!profileName) return sendApiError(res, 400, "VALIDATION_ERROR", "profile is required");

    const profilesCfg = readProfilesConfig();
    const profile = profilesCfg.profiles.find((p) => p.name === profileName);
    if (!profile) return sendApiError(res, 404, "PROFILE_NOT_FOUND", `Profile "${profileName}" not found`);
    if (!profile.apiKey) return res.json({ success: false, message: "API Key 未配置" });

    const videoProvider: VideoProvider = new AgnesVideoProvider({
      apiKey: profile.apiKey,
      baseUrl: profile.baseUrl,
    });

    try {
      await videoProvider.checkTaskStatus("test-connection-ping");
      res.json({ success: true, message: "视频 API 连接成功" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("Agnes Video API")) {
        res.json({ success: true, message: "视频 API 连接成功" });
      } else {
        res.json({ success: false, message: msg });
      }
    }
  });

  return router;
}
