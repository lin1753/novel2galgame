import "dotenv/config";
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { createDatabase, precheckExistingDatabase } from "@novel2gal/storage";

// Force IPv4 DNS resolution to avoid proxy/VPN IPv6 TLS issues
dns.setDefaultResultOrder("ipv4first");
import { FetchLLMProvider } from "@novel2gal/providers";
import type { LLMProvider } from "@novel2gal/providers";
import { createServer } from "./server/server.js";
import { config, getActiveProfile, createLLMProviderForSlot } from "./config/index.js";
import { auditExternalPrompts, AGENT_PROMPT_DEFAULTS } from "@novel2gal/agents";

if (fs.existsSync(path.join(config.dataDir, "config", "app.db"))) {
  const precheck = precheckExistingDatabase(config.dataDir);
  if (!precheck.ok) {
    console.error(`[DB Gate] ⚠️ integrity check FAILED (${precheck.detail}).`);
    console.error(`[DB Gate] A pre-open copy was saved to ${precheck.backupDir}.`);
    console.error("[DB Gate] Recovery: stop ALL processes holding data/config/app.db,");
    console.error("[DB Gate] verify the backup, then restore a known-good app.db + its");
    console.error("[DB Gate] -wal/-shm TOGETHER (never mix lineages), or let a fresh");
    console.error("[DB Gate] app.db be created and re-import projects via the API.");
    process.exit(1);
  }
  console.log("[DB Gate] integrity OK (quick_check, pre-open)");
}

const db = createDatabase(config.dataDir);

try {
  const audit = auditExternalPrompts(AGENT_PROMPT_DEFAULTS);
  const drifted = audit.filter((e) => e.drifted);
  const missing = audit.filter((e) => !e.fileExists);
  if (missing.length > 0) {
    console.log(`[Prompt Gate] ${missing.length} prompt file(s) will be created from code defaults on first use: ${missing.map((e) => e.agentName).join(", ")}`);
  }
  if (drifted.length > 0) {
    console.warn(`[Prompt Gate] ⚠️ ${drifted.length} external prompt file(s) differ from code defaults (external file wins at runtime — sync after changing code): ${drifted.map((e) => e.agentName).join(", ")}`);
  }
  if (drifted.length === 0 && missing.length === 0) {
    console.log(`[Prompt Gate] OK — all ${audit.length} prompt files match code defaults`);
  }
} catch (e) {
  console.warn("[Prompt Gate] audit skipped:", (e as Error).message);
}

const slotDirector = createLLMProviderForSlot("textDirector");
const activeProfile = getActiveProfile();
let provider: LLMProvider | null = slotDirector?.provider ?? null;
if (slotDirector) {
  console.log(`LLM provider (textDirector slot): ${slotDirector.connection.name} (${slotDirector.model})`);
} else {
  const apiKey = activeProfile?.apiKey ?? process.env.OPENAI_API_KEY;
  if (apiKey) {
    provider = new FetchLLMProvider({
      apiKey,
      baseUrl: activeProfile?.baseUrl ?? (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1"),
      defaultModel: activeProfile?.defaultModel ?? process.env.DEFAULT_MODEL ?? "",
      name: activeProfile?.name ?? process.env.LLM_PROVIDER_NAME ?? "default",
    });
    console.log(`LLM provider: ${provider.name} (${activeProfile?.defaultModel ?? process.env.DEFAULT_MODEL ?? ""})`);
  } else {
    console.log("WARNING: No OPENAI_API_KEY or textDirector connection set. Chapter processing will be unavailable.");
  }
}

function setProvider(newProvider: LLMProvider) {
  provider = newProvider;
}

const app = createServer(db, provider, setProvider);

app.listen(config.port, () => {
  console.log(`API server running on http://localhost:${config.port}`);
  console.log(`Data directory: ${config.dataDir}`);
});
