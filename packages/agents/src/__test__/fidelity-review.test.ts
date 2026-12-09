import { describe, it, expect } from "vitest";
import type { LLMProvider } from "@novel2gal/providers";
import { runFidelityReviewAgent } from "../fidelity-review/fidelity-review-agent.js";

describe("Fidelity review character ID/name mapping", () => {
  it("injects 角色ID对照表 and dual-annotates character IDs with canonical names in userPrompt", async () => {
    let capturedUserPrompt = "";
    const provider: Partial<LLMProvider> = {
      name: "mock-fidelity",
      chatJson: async (opts) => {
        capturedUserPrompt = opts.messages.find((m) => m.role === "user")?.content ?? "";
        return { passed: true, severity: "pass", issues: [] } as any;
      },
    };

    const res = await runFidelityReviewAgent(
      {
        sceneId: "scene_0001",
        chapterId: "ch_0001",
        vnScript: {
          sceneId: "scene_0001",
          chapterId: "ch_0001",
          mappingMode: "standard",
          steps: [
            { stepId: "s0", order: 0, type: "show", characterId: "char_aitokuni", expression: "neutral", position: "center" },
            { stepId: "s1", order: 1, type: "say", characterId: "char_aitokuni", displayName: "斋藤一", text: "别动。" },
          ],
        } as any,
        originalUnits: [
          {
            unitId: "u0",
            chapterId: "ch_0001",
            order: 0,
            indexInChapter: 0,
            type: "dialogue",
            originalText: "“别动。”",
            attribution: { speakerId: "char_aitokuni", confidence: 0.9, evidence: "speaker" },
          } as any,
        ],
      },
      provider as LLMProvider,
      "mock-model",
    );

    expect(res.success).toBe(true);
    expect(capturedUserPrompt).toContain("角色ID对照表:");
    expect(capturedUserPrompt).toContain("- char_aitokuni = 斋藤一");
    expect(capturedUserPrompt).toContain("[char_aitokuni/斋藤一]");
  });
});
