import { describe, it, expect } from "vitest";
import type { LLMProvider } from "@novel2gal/providers";
import { prescanNovelForCasting, runBookCastingAgent, formatWorldBibleForPrompt } from "../book-casting/index.js";

describe("Pass 0 BookCasting & WorldBible v2.0 (Phase 2.2)", () => {
  const sampleChapters = [
    {
      chapterId: "p1_chapter_0001",
      title: "第1章 初遇",
      text: `林晓推开街角咖啡馆的木门，窗外的雨还在下。她长发披肩，穿着白色针织开衫。
“一杯热拿铁，谢谢。”林晓对着吧台说道。
站在吧台后的年轻女人抬起头，微笑道：“好的，请稍等。”
店员替她端来咖啡，顺手放在靠窗的桌面上。`,
    },
    {
      chapterId: "p1_chapter_0002",
      title: "第2章 重逢",
      text: `第二天傍晚，林晓再次来到图书馆和咖啡馆附近的街道。
昨天咖啡馆里的那个年轻女人原来叫苏晚，她正坐在办公室窗前整理文件。
苏晚轻声笑道：“没想到今天又在街道口遇见你。”`,
    },
  ];

  it("prescanNovelForCasting extracts candidates, co-occurrences, and locations with 0 LLM tokens", () => {
    const res = prescanNovelForCasting(sampleChapters);
    const names = res.characterCandidates.map((c) => c.name);
    expect(names).toContain("林晓");
    expect(names).toContain("苏晚");
    const locs = res.locationCandidates.map((l) => l.name);
    expect(locs).toContain("咖啡馆");
    expect(locs).toContain("图书馆");
    expect(res.sampledExcerpts.length).toBe(2);
  });

  it("runBookCastingAgent builds valid WorldBible v2.0 merging aliases and fixing placeholder attire", async () => {
    const mockProvider: Partial<LLMProvider> = {
      name: "mock-cloud",
      chatJson: async () =>
        ({
          genre: "modern",
          characters: [
            {
              characterId: "char_linxiao",
              canonicalName: "林晓",
              aliases: ["林小姐"],
              roleTier: "protagonist",
              gender: "female",
              ageGroup: "young_adult",
              personaSummary: "温柔细致的女主角",
              visualSpec: {
                hair: "long dark hair",
                eyes: "桃花眼",
                faceAndBuild: "slender young woman",
                defaultOutfit: "white knit cardigan over cream dress",
              },
            },
            {
              characterId: "char_suwan",
              canonicalName: "苏晚",
              aliases: ["年轻女人"],
              roleTier: "main",
              gender: "female",
              ageGroup: "young_adult",
              personaSummary: "咖啡馆老板兼旧识",
              visualSpec: {
                hair: "shoulder-length brown wavy hair",
                eyes: "amber eyes",
                faceAndBuild: "graceful young woman",
                defaultOutfit: "No specific clothing mentioned",
              },
            },
            {
              characterId: "char_waiter",
              canonicalName: "店员",
              aliases: [],
              roleTier: "cameo",
              gender: "unknown",
              ageGroup: "young_adult",
              personaSummary: "路人店员",
            },
          ],
          locations: [
            {
              locationId: "cafe_interior",
              canonicalName: "街角咖啡馆",
              supportedTimes: ["day", "sunset"],
              visualDescription: "warm wooden coffee shop interior with glass windows",
            },
          ],
        }) as any,
    };

    const result = await runBookCastingAgent(
      { projectId: "p1", title: "雨夜咖啡馆", chapters: sampleChapters },
      mockProvider as LLMProvider,
      "mock-model",
    );

    expect(result.success).toBe(true);
    const bible = result.data!;
    expect(bible.version).toBe("2.0");
    expect(bible.artStyleKey).toBe("modern-2d-galgame");
    expect(bible.characters.char_suwan?.aliases).toContain("年轻女人");
    expect(bible.characters.char_waiter?.roleTier).toBe("cameo");
    expect(bible.characters.char_waiter?.visualSpec).toBeUndefined();
    // Literal/idiom cleaned & placeholder clothing replaced
    expect(bible.characters.char_linxiao?.visualSpec?.eyes).toContain("double-eyelid");
    expect(bible.characters.char_suwan?.visualSpec?.defaultOutfit).not.toMatch(/no specific/i);

    const promptText = formatWorldBibleForPrompt(bible);
    expect(promptText).toContain("char_linxiao | 林晓");
    expect(promptText).toContain("cafe_interior | 街角咖啡馆");
  });

  it("filters pronoun/verb fragments in prescan and guards against char_linxiao example leak", async () => {
    const noisyChapters = [
      {
        chapterId: "p1_ch1",
        title: "第1章 白纸人",
        text: `胡八一看着墙上的照片，“这事儿有点蹊跷。”\n我对他说：“别胡思乱想。”\n我奇道：“怎么少了一张？”\n胖子奇道：“真邪门了！”\n我摇头道：“先看看再说。”`,
      },
    ];
    const prescan = prescanNovelForCasting(noisyChapters);
    const names = prescan.characterCandidates.map((c) => c.name);
    expect(names).not.toContain("我对他");
    expect(names).not.toContain("我奇");
    expect(names).not.toContain("胖子奇");
    expect(names).not.toContain("我摇头");

    const leakyProvider: Partial<LLMProvider> = {
      name: "mock-leaky",
      chatJson: async () =>
        ({
          genre: "modern",
          characters: [
            {
              characterId: "char_linxiao",
              canonicalName: "胡八一",
              aliases: ["我对他", "胡爷", "我笑", "他", "胡八一冷", "胡八一轻"],
              roleTier: "protagonist",
              gender: "male",
              ageGroup: "young_adult",
              personaSummary: "摸金校尉传人",
            },
          ],
          locations: [
            {
              locationId: "old_hall",
              canonicalName: "老宅正厅",
              supportedTimes: ["night"],
              visualDescription: "dim traditional wooden hall with a crowd of students and teachers gathered around",
            },
          ],
        }) as any,
    };

    const res = await runBookCastingAgent(
      { projectId: "p_leaky", title: "鬼吹灯", chapters: noisyChapters },
      leakyProvider as LLMProvider,
      "mock-model",
    );
    expect(res.success).toBe(true);
    expect(res.data!.characters.char_linxiao).toBeUndefined();
    const hu = Object.values(res.data!.characters).find((c) => c.canonicalName === "胡八一");
    expect(hu).toBeDefined();
    expect(hu!.characterId).not.toBe("char_linxiao");
    expect(hu!.aliases).toEqual(["胡爷"]);
    expect(res.data!.locations.old_hall?.visualDescription).not.toMatch(/crowd of students/i);
  });

  it("falls back deterministically when LLM throws", async () => {
    const failingProvider: Partial<LLMProvider> = {
      name: "failing",
      chatJson: async () => {
        throw new Error("network failure");
      },
    };
    const result = await runBookCastingAgent(
      { projectId: "p1", title: "测试书名", chapters: sampleChapters },
      failingProvider as LLMProvider,
      "mock-model",
    );
    expect(result.success).toBe(true);
    expect(result.degraded).toBe("l0_book_casting");
    expect(Object.keys(result.data!.characters).length).toBeGreaterThan(0);
    expect(Object.keys(result.data!.locations).length).toBeGreaterThan(0);
  });
});
