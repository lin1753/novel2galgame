import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  FetchLLMProvider,
  createImageProvider,
  IMAGE_PROVIDER_CATALOG,
  type ImageProviderKind,
  type LLMProvider,
  type ImageProvider,
} from "@novel2gal/providers";
import type { AgentModelConfig } from "../orchestrator/project-config.js";

/** Resolve monorepo root cleanly regardless of current working directory. */
export function findRepoRoot(startDir = path.dirname(fileURLToPath(import.meta.url))): string {
  let dir = path.resolve(startDir);
  while (dir !== path.parse(dir).root) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return path.resolve(startDir, "../../../..");
}

export const REPO_ROOT = findRepoRoot();

export const config = {
  port: parseInt(process.env.PORT ?? "3002", 10),
  dataDir: process.env.DATA_DIR ?? path.join(REPO_ROOT, "data"),
};

export type TextProviderKind = "openai-compatible" | "local-sft" | "ollama";
export type ProviderKind = TextProviderKind | ImageProviderKind;
export type RoleSlotKey = "textDirector" | "textFast" | "imageCloud";

export interface ProviderConnection {
  id: string;
  name: string;
  category: "text" | "image";
  providerKind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  enabled: boolean;
}

export interface RoleSlotAssignment {
  connectionId: string;
  model: string;
}

export interface RoleSlotAssignments {
  textDirector: RoleSlotAssignment;
  textFast: RoleSlotAssignment;
  imageCloud: RoleSlotAssignment;
}

// Legacy interfaces preserved for backward-compatible routes/scripts
export interface ModelProfile {
  name: string;
  type: "cloud" | "local";
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  imageModel?: string;
  videoModel?: string;
  enabled: boolean;
  providerKind?: ProviderKind;
}

export interface ModelAssignment {
  profile: string;
  model: string;
}

export interface ModelAssignments {
  text?: ModelAssignment;
  image?: ModelAssignment;
  video?: ModelAssignment;
}

export interface ProviderConfigV2 {
  version: 2;
  connections: ProviderConnection[];
  roleSlots: RoleSlotAssignments;
  // Legacy mirror fields so old callers reading profiles/activeProfile stay in sync
  profiles?: ModelProfile[];
  activeProfile?: string;
  modelAssignments?: ModelAssignments;
}

export interface ModelProfilesConfig {
  version?: number;
  connections?: ProviderConnection[];
  roleSlots?: RoleSlotAssignments;
  profiles: ModelProfile[];
  activeProfile: string;
  modelAssignments?: ModelAssignments;
}

const IMAGE_KIND_SET = new Set<string>(IMAGE_PROVIDER_CATALOG.map((c) => c.providerKind));

export function isImageProviderKind(kind: string): kind is ImageProviderKind {
  return IMAGE_KIND_SET.has(kind);
}

const PROFILES_PATH = () => path.join(config.dataDir, "config", "model-profiles.json");

function defaultProviderConfigV2(): ProviderConfigV2 {
  const envKey = process.env.OPENAI_API_KEY ?? "";
  const envBase = process.env.OPENAI_BASE_URL ?? "https://apihub.agnes-ai.com/v1";
  const envModel = process.env.DEFAULT_MODEL ?? "agnes-2.0-flash";
  const envImgModel = process.env.DEFAULT_IMAGE_MODEL ?? "agnes-image-2.1-flash";

  const inferredImgKind = inferImageKindFromHints("default", envBase);

  return {
    version: 2,
    connections: [
      {
        id: "cloud-text-default",
        name: "云端文本默认源",
        category: "text",
        providerKind: "openai-compatible",
        baseUrl: envBase,
        apiKey: envKey,
        defaultModel: envModel,
        enabled: true,
      },
      {
        id: "local-sft-default",
        name: "本地冻结 SFT+LoRA (serve-sft.py)",
        category: "text",
        providerKind: "local-sft",
        baseUrl: "http://127.0.0.1:8000/v1",
        apiKey: "not-needed",
        defaultModel: "qwen3-8b-sft",
        enabled: false,
      },
      {
        id: "local-ollama-default",
        name: "本地 Ollama / vLLM",
        category: "text",
        providerKind: "ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: "not-needed",
        defaultModel: "qwen3:8b",
        enabled: false,
      },
      {
        id: "cloud-image-default",
        name: inferredImgKind === "agnes-image" ? "Agnes 测试免费生图预设" : "云端生图默认源",
        category: "image",
        providerKind: inferredImgKind,
        baseUrl: envBase,
        apiKey: envKey,
        defaultModel: envImgModel,
        enabled: true,
      },
    ],
    roleSlots: {
      textDirector: { connectionId: "cloud-text-default", model: envModel },
      textFast: { connectionId: "cloud-text-default", model: envModel },
      imageCloud: { connectionId: "cloud-image-default", model: envImgModel },
    },
  };
}

/** Migration-only helper to infer image ProviderKind from legacy profiles missing providerKind. */
function inferImageKindFromHints(name: string, baseUrl: string,explicitKind?: ProviderKind): ImageProviderKind {
  if (explicitKind && isImageProviderKind(explicitKind)) return explicitKind;
  const n = name.toLowerCase();
  const u = (baseUrl || "").toLowerCase();
  if (n.includes("zhipu") || u.includes("bigmodel.cn")) return "zhipu-image";
  if (n.includes("siliconflow") || u.includes("siliconflow")) return "siliconflow-image";
  if (n.includes("agnes") || u.includes("agnes")) return "agnes-image";
  if (u.includes("api.openai.com") || n === "openai") return "openai-image";
  return u ? "custom-image" : "openai-image";
}

function inferTextKindFromLegacy(profile: ModelProfile): TextProviderKind {
  if (profile.providerKind && !isImageProviderKind(profile.providerKind)) {
    return profile.providerKind;
  }
  const u = (profile.baseUrl || "").toLowerCase();
  if (profile.type === "local") {
    return u.includes(":11434") ? "ollama" : "local-sft";
  }
  return "openai-compatible";
}

function normalizeUrl(url: string): string {
  return (url ?? "").trim().replace(/\/+$/, "");
}

/** Migrate legacy { profiles, activeProfile, modelAssignments } into ProviderConfigV2. */
function migrateLegacyToV2(raw: Partial<ModelProfilesConfig>): ProviderConfigV2 {
  const profiles = Array.isArray(raw.profiles) && raw.profiles.length > 0 ? raw.profiles : [];
  if (profiles.length === 0) return defaultProviderConfigV2();

  const connections: ProviderConnection[] = [];
  const textConnByProfile = new Map<string, ProviderConnection>();
  const imageConnByProfile = new Map<string, ProviderConnection>();

  for (const p of profiles) {
    const textKind = inferTextKindFromLegacy(p);
    const textConn: ProviderConnection = {
      id: `text_${p.name}`,
      name: p.name,
      category: "text",
      providerKind: textKind,
      baseUrl: normalizeUrl(p.baseUrl) || "https://api.openai.com/v1",
      apiKey: p.apiKey ?? "",
      defaultModel: p.defaultModel ?? "",
      enabled: p.enabled ?? true,
    };
    connections.push(textConn);
    textConnByProfile.set(p.name, textConn);

    const assignedImgModel = raw.modelAssignments?.image?.profile === p.name ? raw.modelAssignments.image.model : "";
    const effectiveImgModel = p.imageModel || assignedImgModel;
    if (effectiveImgModel || p.type === "cloud") {
      const imgKind = inferImageKindFromHints(p.name, p.baseUrl, p.providerKind);
      const imgConn: ProviderConnection = {
        id: `image_${p.name}`,
        name: `${p.name} (Image)`,
        category: "image",
        providerKind: imgKind,
        baseUrl: normalizeUrl(p.baseUrl) || "https://api.openai.com/v1",
        apiKey: p.apiKey ?? "",
        defaultModel: effectiveImgModel || "gpt-image-1",
        enabled: p.enabled ?? true,
      };
      connections.push(imgConn);
      imageConnByProfile.set(p.name, imgConn);
    }
  }

  const activeName = raw.activeProfile && textConnByProfile.has(raw.activeProfile)
    ? raw.activeProfile
    : profiles[0].name;

  const textAssign = raw.modelAssignments?.text;
  const textTarget = (textAssign?.profile && textConnByProfile.get(textAssign.profile)) || textConnByProfile.get(activeName)!;
  const textModel = textAssign?.model || textTarget.defaultModel;

  const imageAssign = raw.modelAssignments?.image;
  const imageTarget =
    (imageAssign?.profile && imageConnByProfile.get(imageAssign.profile)) ||
    imageConnByProfile.get(activeName) ||
    connections.find((c) => c.category === "image") ||
    defaultProviderConfigV2().connections.find((c) => c.category === "image")!;

  if (!connections.some((c) => c.id === imageTarget.id)) {
    connections.push(imageTarget);
  }
  const imageModel = imageAssign?.model || imageTarget.defaultModel;

  return {
    version: 2,
    connections,
    roleSlots: {
      textDirector: { connectionId: textTarget.id, model: textModel },
      textFast: { connectionId: textTarget.id, model: textModel },
      imageCloud: { connectionId: imageTarget.id, model: imageModel },
    },
    profiles,
    activeProfile: activeName,
    modelAssignments: raw.modelAssignments,
  };
}

function buildLegacyMirror(v2: ProviderConfigV2, existingProfiles?: ModelProfile[]): ModelProfilesConfig {
  const directorConn =
    v2.connections.find((c) => c.id === v2.roleSlots.textDirector.connectionId) ??
    v2.connections.find((c) => c.category === "text");
  const imageConn =
    v2.connections.find((c) => c.id === v2.roleSlots.imageCloud.connectionId) ??
    v2.connections.find((c) => c.category === "image");

  const byName = new Map<string, ModelProfile>();
  for (const old of existingProfiles ?? []) {
    byName.set(old.name, { ...old });
  }

  for (const conn of v2.connections) {
    if (conn.category === "text") {
      const prev = byName.get(conn.name);
      byName.set(conn.name, {
        name: conn.name,
        type: conn.providerKind === "openai-compatible" ? "cloud" : "local",
        providerKind: conn.providerKind,
        baseUrl: conn.baseUrl,
        apiKey: conn.apiKey,
        defaultModel: conn.defaultModel,
        imageModel: prev?.imageModel ?? (imageConn?.id === conn.id ? v2.roleSlots.imageCloud.model : undefined),
        videoModel: prev?.videoModel,
        enabled: conn.enabled,
      });
    } else if (!byName.has(conn.name)) {
      byName.set(conn.name, {
        name: conn.name,
        type: "cloud",
        providerKind: conn.providerKind,
        baseUrl: conn.baseUrl,
        apiKey: conn.apiKey,
        defaultModel: directorConn?.defaultModel ?? "",
        imageModel: conn.defaultModel,
        enabled: conn.enabled,
      });
    }
  }

  const activeProfile = directorConn?.name ?? Array.from(byName.keys())[0] ?? "default";
  return {
    version: 2,
    connections: v2.connections,
    roleSlots: v2.roleSlots,
    profiles: Array.from(byName.values()),
    activeProfile,
    modelAssignments: {
      text: { profile: directorConn?.name ?? activeProfile, model: v2.roleSlots.textDirector.model },
      image: { profile: imageConn?.name ?? activeProfile, model: v2.roleSlots.imageCloud.model },
      video: v2.modelAssignments?.video ?? { profile: activeProfile, model: "" },
    },
  };
}

export function readProviderConfig(): ProviderConfigV2 {
  try {
    const raw = JSON.parse(fs.readFileSync(PROFILES_PATH(), "utf-8")) as Partial<ModelProfilesConfig>;
    if (Array.isArray(raw.connections) && raw.connections.length > 0 && raw.roleSlots) {
      const normalizedConnections = raw.connections.map((c) => ({
        ...c,
        baseUrl: normalizeUrl(c.baseUrl),
        apiKey: c.apiKey ?? "",
        defaultModel: c.defaultModel ?? "",
        enabled: c.enabled ?? true,
      }));
      return {
        version: 2,
        connections: normalizedConnections,
        roleSlots: raw.roleSlots,
        profiles: raw.profiles,
        activeProfile: raw.activeProfile,
        modelAssignments: raw.modelAssignments,
      };
    }
    return migrateLegacyToV2(raw);
  } catch {
    return defaultProviderConfigV2();
  }
}

export function writeProviderConfig(cfg: ProviderConfigV2): ProviderConfigV2 {
  const cleaned: ProviderConfigV2 = {
    version: 2,
    connections: cfg.connections.map((c) => ({
      ...c,
      baseUrl: normalizeUrl(c.baseUrl),
      apiKey: c.apiKey ?? "",
      defaultModel: c.defaultModel ?? "",
      enabled: c.enabled ?? true,
    })),
    roleSlots: cfg.roleSlots,
  };
  const persisted = buildLegacyMirror(cleaned, cfg.profiles);
  fs.mkdirSync(path.dirname(PROFILES_PATH()), { recursive: true });
  fs.writeFileSync(PROFILES_PATH(), JSON.stringify(persisted, null, 2), "utf-8");
  return { ...cleaned, profiles: persisted.profiles, activeProfile: persisted.activeProfile, modelAssignments: persisted.modelAssignments };
}

export function resolveSlotConnection(
  slot: RoleSlotKey,
  cfg?: ProviderConfigV2,
): { connection: ProviderConnection | null; model: string } {
  const v2 = cfg ?? readProviderConfig();
  const assign = v2.roleSlots?.[slot];
  if (!assign) return { connection: null, model: "" };
  const conn = v2.connections.find((c) => c.id === assign.connectionId) ?? null;
  const model = assign.model?.trim() || conn?.defaultModel || "";
  return { connection: conn, model };
}

export function createLLMProviderForSlot(
  slot: "textDirector" | "textFast",
  cfg?: ProviderConfigV2,
): { provider: LLMProvider; model: string; connection: ProviderConnection } | null {
  const { connection, model } = resolveSlotConnection(slot, cfg);
  if (!connection || connection.category !== "text") return null;

  const isLocal = connection.providerKind === "local-sft" || connection.providerKind === "ollama";
  const apiKey = connection.apiKey || (!isLocal ? process.env.OPENAI_API_KEY ?? "" : "not-needed");
  if (!isLocal && !apiKey) return null;

  const effectiveModel = model || connection.defaultModel || process.env.DEFAULT_MODEL || "";
  const provider = new FetchLLMProvider({
    apiKey: apiKey || "not-needed",
    baseUrl: connection.baseUrl || "https://api.openai.com/v1",
    defaultModel: effectiveModel,
    name: connection.providerKind === "local-sft" ? `local-sft:${connection.id}` : connection.name,
  });

  return { provider, model: effectiveModel, connection };
}

export function createImageProviderForSlot(
  cfg?: ProviderConfigV2,
): { provider: ImageProvider; model: string; connection: ProviderConnection } | null {
  const { connection, model } = resolveSlotConnection("imageCloud", cfg);
  if (!connection || connection.category !== "image") return null;
  if (!isImageProviderKind(connection.providerKind)) return null;

  const apiKey = connection.apiKey || process.env.OPENAI_API_KEY || "";
  if (!apiKey) return null;

  const effectiveModel = model || connection.defaultModel;
  const provider = createImageProvider({
    providerKind: connection.providerKind,
    apiKey,
    baseUrl: connection.baseUrl || undefined,
    defaultModel: effectiveModel || undefined,
  });

  return { provider, model: effectiveModel, connection };
}

/**
 * Derive per-agent model routing from textDirector / textFast slots.
 * When textFast points to a separate connection or model (e.g. local-sft),
 * narrative / attribution / segmentation automatically route to textFast.
 */
export function resolveAgentModelsFromSlots(cfg?: ProviderConfigV2): AgentModelConfig | undefined {
  const v2 = cfg ?? readProviderConfig();
  const dir = resolveSlotConnection("textDirector", v2);
  const fast = resolveSlotConnection("textFast", v2);
  if (!fast.connection) return undefined;

  const sameConnection = dir.connection?.id === fast.connection.id;
  const sameModel = (dir.model || "") === (fast.model || "");
  if (sameConnection && sameModel && fast.connection.providerKind !== "local-sft") {
    return undefined;
  }

  const fastCreated = createLLMProviderForSlot("textFast", v2);
  if (!fastCreated) return undefined;

  if (fast.connection.providerKind === "local-sft") {
    return {
      narrative: { provider: fastCreated.provider, model: "narrative" },
      attribution: { provider: fastCreated.provider, model: "attribution" },
      segmentation: { provider: fastCreated.provider, model: "scene" },
    };
  }

  return {
    narrative: { provider: fastCreated.provider, model: fastCreated.model },
    attribution: { provider: fastCreated.provider, model: fastCreated.model },
    segmentation: { provider: fastCreated.provider, model: fastCreated.model },
  };
}

// ===== Legacy Compatibility Wrappers =====

export function readProfilesConfig(): ModelProfilesConfig {
  const v2 = readProviderConfig();
  return buildLegacyMirror(v2, v2.profiles);
}

export function writeProfilesConfig(cfg: ModelProfilesConfig) {
  const migrated =
    Array.isArray(cfg.connections) && cfg.connections.length > 0 && cfg.roleSlots
      ? ({
          version: 2,
          connections: cfg.connections,
          roleSlots: cfg.roleSlots,
          profiles: cfg.profiles,
          activeProfile: cfg.activeProfile,
          modelAssignments: cfg.modelAssignments,
        } satisfies ProviderConfigV2)
      : migrateLegacyToV2(cfg);
  writeProviderConfig(migrated);
}

export function getActiveProfile(): ModelProfile | null {
  const cfg = readProfilesConfig();
  return cfg.profiles.find((p) => p.name === cfg.activeProfile) ?? null;
}

export function resolveModelConfig(
  type: "text" | "image" | "video",
  cfg?: ModelProfilesConfig,
): ModelAssignment {
  if (cfg && !cfg.connections) {
    const active = cfg.profiles.find((p) => p.name === cfg.activeProfile);
    const assignment = cfg.modelAssignments?.[type];
    if (type === "text") {
      return {
        profile: assignment?.profile ?? cfg.activeProfile,
        model: assignment?.model ?? active?.defaultModel ?? "",
      };
    }
    if (type === "image") {
      return {
        profile: assignment?.profile ?? cfg.activeProfile,
        model: assignment?.model ?? active?.imageModel ?? "",
      };
    }
    return {
      profile: assignment?.profile ?? cfg.activeProfile,
      model: assignment?.model ?? active?.videoModel ?? "",
    };
  }

  const v2 = readProviderConfig();
  if (type === "text") {
    const { connection, model } = resolveSlotConnection("textDirector", v2);
    return { profile: connection?.name ?? v2.activeProfile ?? "default", model };
  }
  if (type === "image") {
    const { connection, model } = resolveSlotConnection("imageCloud", v2);
    return { profile: connection?.name ?? v2.activeProfile ?? "default", model };
  }
  const c = readProfilesConfig();
  const active = c.profiles.find((p) => p.name === c.activeProfile);
  const assignment = c.modelAssignments?.video;
  return {
    profile: assignment?.profile ?? c.activeProfile,
    model: assignment?.model ?? active?.videoModel ?? "",
  };
}

export function readModelAssignments(): ModelAssignments {
  return {
    text: resolveModelConfig("text"),
    image: resolveModelConfig("image"),
    video: resolveModelConfig("video"),
  };
}

export function writeModelAssignments(assignments: ModelAssignments) {
  const cfg = readProfilesConfig();
  cfg.modelAssignments = assignments;
  writeProfilesConfig({
    profiles: cfg.profiles,
    activeProfile: cfg.activeProfile,
    modelAssignments: assignments,
  });
}
