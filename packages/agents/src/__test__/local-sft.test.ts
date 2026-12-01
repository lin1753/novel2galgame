import { describe, it, expect } from "vitest";
import type { LLMProvider } from "@novel2gal/providers";
import {
  LOCAL_SFT_SYSTEM_PROMPTS,
  isLocalSftAgent,
  normalizeQuotesForLocalSft,
  runLocalSftNarrative,
  runLocalSftAttribution,
  runLocalSftSegmentation,
} from "../local-sft/index.js";

describe("Frozen Local SFT/LoRA adapters (Phase 2.3)", () => {
  it("detects local-sft models and provider names accurately", () => {
    expect(isLocalSftAgent("narrative", "cloud")).toBe(true);
    expect(isLocalSftAgent("attribution", "cloud")).toBe(true);
    expect(isLocalSftAgent("scene", "cloud")).toBe(true);
    expect(isLocalSftAgent("qwen3-8b-sft", "local-sft:default")).toBe(true);
    expect(isLocalSftAgent("deepseek-chat", "deepseek")).toBe(false);
  });

  it("runLocalSftNarrative normalizes quotes to 「」 and uses exact frozen system prompt", async () => {
    let capturedSystem = "";
    let capturedUser = "";
    const provider: Partial<LLMProvider> = {
      name: "local-sft:default",
      chatJson: async (req) => {
        capturedSystem = req.messages.find((m) => m.role === "system")?.content ?? "";
        capturedUser = req.messages.find((m) => m.role === "user")?.content ?? "";
        expect(req.model).toBe("narrative");
        return {
          labels: [
            { unit_id: "1", type: "dialogue" },
            { unit_id: "2", type: "action" },
          ],
        } as any;
      },
    };

    expect(normalizeQuotesForLocalSft("“你好！”他说。")).toBe("「你好！」他说。");
    const res = await runLocalSftNarrative(
      { chapterId: "ch1", chapterTitle: "第一章", chapterText: "“你好！”\n她微微笑了笑。" },
      provider as LLMProvider,
      "narrative",
    );

    expect(res.success).toBe(true);
    expect(capturedSystem).toBe(LOCAL_SFT_SYSTEM_PROMPTS.narrative);
    expect(capturedUser).toContain("「你好！」");
    expect(res.data?.units[0]?.type).toBe("dialogue");
    expect(res.data?.units[1]?.type).toBe("action");
  });

  it("runLocalSftAttribution builds 候选/上下文/【目标对话】 prompt and resolves candidate to characterId", async () => {
    let capturedUser = "";
    const provider: Partial<LLMProvider> = {
      name: "local-sft:default",
      chatJson: async (req) => {
        capturedUser = req.messages.find((m) => m.role === "user")?.content ?? "";
        expect(req.messages[0]?.content).toBe(LOCAL_SFT_SYSTEM_PROMPTS.attribution);
        expect(req.model).toBe("attribution");
        return { best_candidate: "林晓", uncertain: false } as any;
      },
    };

    const res = await runLocalSftAttribution(
      {
        chapterId: "ch1",
        knownCharacters: [
          { characterId: "char_linxiao", canonicalName: "林晓", aliases: [] },
          { characterId: "char_zhouming", canonicalName: "周明", aliases: [] },
        ],
        units: [
          { unitId: "u0", chapterId: "ch1", order: 0, type: "action", originalText: "林晓放下书包。" },
          { unitId: "u1", chapterId: "ch1", order: 1, type: "dialogue", originalText: "“今天下课好晚。”" },
        ],
      },
      provider as LLMProvider,
      "attribution",
    );

    expect(capturedUser).toContain("候选:\n- 林晓\n- 周明");
    expect(capturedUser).toContain("【目标对话】");
    expect(res.data?.units[1]?.attribution?.speakerId).toBe("char_linxiao");
  });

  it("runLocalSftSegmentation enforces min-6-unit merge guard against 8B over-splitting", async () => {
    const provider: Partial<LLMProvider> = {
      name: "local-sft:default",
      chatJson: async (req) => {
        expect(req.messages[0]?.content).toBe(LOCAL_SFT_SYSTEM_PROMPTS.scene);
        expect(req.model).toBe("scene");
        // Model proposes tiny 2-unit scenes; merge guard must consolidate slices < 6 units
        return { boundaries: [2, 4, 8] } as any;
      },
    };

    const units = Array.from({ length: 14 }, (_, i) => ({
      unitId: `u_${i}`,
      chapterId: "ch1",
      order: i,
      type: "narration" as const,
      originalText: `第${i + 1}句`,
    }));

    const res = await runLocalSftSegmentation(
      { chapterId: "ch1", units },
      provider as LLMProvider,
      "scene",
    );

    expect(res.success).toBe(true);
    const scenes = res.data!.scenes;
    expect(scenes.length).toBeLessThanOrEqual(2);
    for (const s of scenes) {
      expect(s.unitIds.length).toBeGreaterThanOrEqual(6);
    }
    expect(scenes.flatMap((s) => s.unitIds)).toHaveLength(14);
  });
});
