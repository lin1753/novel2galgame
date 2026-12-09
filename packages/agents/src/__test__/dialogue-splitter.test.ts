import { describe, it, expect } from "vitest";
import { schemas, type WorldBible } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import { splitChapterDeterministically, splitLongNarration } from "../shared/dialogue-splitter.js";
import { runNarrativeParsingAgent } from "../narrative-parsing/narrative-parsing-agent.js";
import { runAttributionAgent } from "../attribution/attribution-agent.js";
import { runSceneSegmentationAgent } from "../scene-segmentation/scene-segmentation-agent.js";
import { runVNMappingAgent } from "../vn-mapping/vn-mapping-agent.js";

const SAMPLE_BIBLE: WorldBible = {
  version: "2.0",
  projectId: "p1",
  genre: "modern",
  artStyleKey: "modern-2d-galgame",
  characters: {
    char_linxiao: {
      characterId: "char_linxiao",
      canonicalName: "林晓",
      aliases: ["晓晓"],
      roleTier: "protagonist",
      gender: "female",
      ageGroup: "young_adult",
      personaSummary: "女主",
    },
    char_zhouming: {
      characterId: "char_zhouming",
      canonicalName: "周明",
      aliases: ["店员"],
      roleTier: "main",
      gender: "male",
      ageGroup: "young_adult",
      personaSummary: "咖啡馆老板",
    },
  },
  locations: {
    cafe_interior: {
      locationId: "cafe_interior",
      canonicalName: "街角咖啡馆",
      supportedTimes: ["day", "sunset", "night"],
      visualDescription: "warm cozy cafe interior",
    },
  },
  updatedAt: "2026-12-01T00:00:00Z",
};

describe("Deterministic dialogue-splitter & 2500-char index protocol (Phase 3.1/3.2)", () => {
  it("strips trailing speech tags into action + pure dialogue and pre-attributes unambiguous speakers", () => {
    const text = `“一杯热拿铁，谢谢。”林晓低头对店员说。\n周明笑了笑：“请稍等，马上就好。”`;
    const units = splitChapterDeterministically("ch1", text, SAMPLE_BIBLE);

    const actions = units.filter((u) => u.suggestedType === "action");
    const dialogues = units.filter((u) => u.suggestedType === "dialogue");

    expect(actions.length).toBeGreaterThanOrEqual(2);
    expect(dialogues.length).toBe(2);
    expect(dialogues[0]!.originalText).not.toContain("林晓低头对店员说");
    expect(dialogues[0]!.originalText).toContain("一杯热拿铁");
    // Unambiguous second dialogue by 周明 pre-attributed by 0-token rule
    expect(dialogues[1]!.preAttributedSpeakerId).toBe("char_zhouming");
  });

  it("skips leading chapter header lines and merges short inline quoted terms back into narration", () => {
    const text = `第1章\n他走到书桌前，目光再次落在“萧灼”两个字上。\n江屿移开了目光，“走吧。”`;
    const units = splitChapterDeterministically("ch_inline", text, SAMPLE_BIBLE);
    expect(units.some((u) => u.originalText === "第1章")).toBe(false);
    expect(units[0]!.originalText).toBe("他走到书桌前，目光再次落在“萧灼”两个字上。");
    expect(units[0]!.suggestedType).toBe("narration");
    expect(units.some((u) => u.suggestedType === "dialogue" && u.originalText.includes("走吧"))).toBe(true);
  });

  it("splits long narration paragraphs > 65 chars cleanly along sentence stops", () => {
    const longPara =
      "窗外的秋雨顺着咖啡馆的玻璃窗缓缓滑落。街道对面的梧桐树被风吹得摇曳不止。她坐在靠窗的角落里看着热气从杯口袅袅升起。手机屏幕亮了又暗却始终没有新消息。";
    expect(longPara.length).toBeGreaterThan(65);
    const chunks = splitLongNarration(longPara, 65);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(65);
    }
  });

  it("processes a ~3,000-char chapter in <= 7 cloud LLM calls via 2500-char index protocol + stateful scene director", async () => {
    const basePara =
      "傍晚的秋雨斜斜打在街角咖啡馆的玻璃窗上，暖黄色的灯光将室内照得格外宁静。“今天的雨怎么还没停？”林晓轻轻叹了口气说道。周明端着一杯刚磨好的手冲咖啡走过来：“傍晚前应该会放晴，别着急。”\n";
    // Build a ~3,000-char chapter
    const chapterText = basePara.repeat(Math.ceil(3000 / basePara.length));
    expect(chapterText.length).toBeGreaterThanOrEqual(2900);

    let llmCalls = 0;
    const provider: Partial<LLMProvider> = {
      name: "cloud-test",
      chatJson: async (req) => {
        llmCalls++;
        const user = req.messages.find((m) => m.role === "user")?.content ?? "";
        if (user.includes("标注每个单元的叙事类型")) {
          // Ensure prompt asks for index-only without originalText echo
          const matches = [...user.matchAll(/\[(\d+)\]/g)];
          return {
            labels: matches.map((m) => ({ i: Number(m[1]), type: Number(m[1]) % 2 === 0 ? "action" : "dialogue" })),
          } as any;
        }
        if (user.includes("标注角色归属")) {
          const matches = [...user.matchAll(/\[(\d+)\]/g)];
          return {
            attributions: matches.map((m) => ({
              i: Number(m[1]),
              speakerId: "char_linxiao",
              actorId: "char_linxiao",
              participantIds: ["char_linxiao", "char_zhouming"],
              uncertain: false,
            })),
            newCharacters: [],
          } as any;
        }
        if (user.includes("分割为场景")) {
          const totalMatch = user.match(/单元总数=(\d+)/);
          const total = totalMatch ? Number(totalMatch[1]) : 10;
          return {
            scenes: [
              {
                startIndex: 0,
                endIndex: total - 1,
                locationId: "cafe_interior",
                timeOfDay: "sunset",
                mood: "warm",
                boundaryReason: "location_change",
                shortSummary: "傍晚咖啡馆交流",
              },
            ],
          } as any;
        }
        if (user.includes("场景转换为 VN 脚本")) {
          return {
            steps: [
              { stepId: "s0", type: "bg", order: 0, backgroundId: "cafe_interior_sunset", timeOfDay: "sunset" },
              { stepId: "s1", type: "show", order: 1, characterId: "char_linxiao", expression: "worried", position: "left" },
              { stepId: "s2", type: "say", order: 2, characterId: "char_linxiao", displayName: "林晓", text: "今天的雨怎么还没停？" },
            ],
          } as any;
        }
        return {} as any;
      },
    };

    const p = provider as LLMProvider;
    const nRes = await runNarrativeParsingAgent({ chapterId: "ch1", chapterTitle: "第一章", chapterText }, p, "gpt-4o");
    expect(nRes.success).toBe(true);
    const aRes = await runAttributionAgent({ chapterId: "ch1", units: nRes.data!.units as any, worldBible: SAMPLE_BIBLE }, p, "gpt-4o");
    expect(aRes.success).toBe(true);
    const sRes = await runSceneSegmentationAgent({ chapterId: "ch1", units: aRes.data!.units, worldBible: SAMPLE_BIBLE }, p, "gpt-4o");
    expect(sRes.success).toBe(true);
    const scene = sRes.data!.scenes[0]!;
    const vRes = await runVNMappingAgent(
      { sceneId: scene.sceneId, chapterId: "ch1", scene, units: aRes.data!.units.slice(0, 15), worldBible: SAMPLE_BIBLE, mappingMode: "standard" },
      p,
      "gpt-4o",
    );
    expect(vRes.success).toBe(true);

    // 3,000-char chapter total LLM requests <= 7 (down from 50+!)
    expect(llmCalls).toBeLessThanOrEqual(7);
  });

  it("normalizes arbitrary LLM boundaryReason strings into valid segmentationResultSchema enum values", async () => {
    const units = Array.from({ length: 8 }, (_, idx) => ({
      unitId: `u_${idx + 1}`,
      chapterId: "ch_norm",
      indexInChapter: idx,
      type: "narration" as const,
      originalText: `叙事段落 ${idx + 1}`,
      attribution: { speakerId: null, speakerName: null, confidence: 0.9, evidence: "narration" },
    }));

    const provider: Partial<LLMProvider> = {
      name: "cloud-norm",
      chatJson: async () =>
        ({
          scenes: [
            {
              startIndex: 0,
              endIndex: 1,
              locationId: "cafe_interior",
              timeOfDay: "day",
              mood: "daily",
              boundaryReason: "section_opening",
              shortSummary: "开篇",
            },
            {
              startIndex: 2,
              endIndex: 3,
              locationId: "cafe_interior",
              timeOfDay: "sunset",
              mood: "warm",
              boundaryReason: "location_context_shift",
              shortSummary: "转场",
            },
            {
              startIndex: 4,
              endIndex: 5,
              locationId: "cafe_interior",
              timeOfDay: "night",
              mood: "tense",
              boundaryReason: "none_single_continuous_narration",
              shortSummary: "延续",
            },
            {
              startIndex: 6,
              endIndex: 7,
              locationId: "cafe_interior",
              timeOfDay: "night",
              mood: "mysterious",
              boundaryReason: "end_of_chapter",
              shortSummary: "尾声",
            },
          ],
        }) as any,
    };

    const res = await runSceneSegmentationAgent(
      { chapterId: "ch_norm", units, worldBible: SAMPLE_BIBLE },
      provider as LLMProvider,
      "mock-model",
    );
    expect(res.success).toBe(true);
    const parsed = schemas.segmentationResultSchema.safeParse(res.data);
    expect(parsed.success).toBe(true);
    expect(res.data!.scenes.map((s) => s.boundaryReason)).toEqual([
      "event_shift",
      "location_change",
      "unknown",
      "event_shift",
    ]);
  });

  it("does not duplicate prefix narration when a quote is left unclosed", () => {
    const text = "她轻声说：“你好";
    const units = splitChapterDeterministically("ch_unclosed", text, SAMPLE_BIBLE);
    expect(units).toHaveLength(1);
    expect(units[0]!.originalText).toBe("她轻声说：“你好");
  });

  it("extracts single curly quotes ‘…’ as dialogue while preserving inline quoted emphasis in narration and stripping period-ending leading headers", () => {
    const text = [
      "第一卷 想跟实体化的小铃一起作曲。",
      "‘从很久以前就喜欢你了！’明里笑着说。",
      "但愿这份‘麻烦’不会成为你的人生意义。",
    ].join("\n");

    const units = splitChapterDeterministically("ch_single_curly", text, SAMPLE_BIBLE);
    expect(units.some((u) => u.originalText.includes("第一卷 想跟实体化的小铃一起作曲"))).toBe(false);

    const dialogues = units.filter((u) => u.suggestedType === "dialogue");
    expect(dialogues).toHaveLength(1);
    expect(dialogues[0]!.originalText).toContain("从很久以前就喜欢你了！");

    const narrations = units.filter((u) => u.suggestedType === "narration");
    expect(narrations.some((u) => u.originalText === "但愿这份‘麻烦’不会成为你的人生意义。")).toBe(true);
  });
});
