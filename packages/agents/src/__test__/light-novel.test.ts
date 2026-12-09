import { describe, it, expect } from "vitest";
import type { ProjectConfig, WorldBible } from "@novel2gal/core";
import { cleanText } from "../structure/cleaner.js";
import { detectChapters } from "../structure/chapter-detector.js";
import { runStructureAgent } from "../structure/structure-agent.js";
import { prescanNovelForCasting, isInvalidCharacterFragment } from "../book-casting/prescanner.js";
import { splitChapterDeterministically } from "../shared/dialogue-splitter.js";

const DEFAULT_CFG: ProjectConfig = {
  fidelityMode: "standard",
  segmentationMode: "standard",
  visualStyleTemplate: "school-romance-anime",
  budgetMode: "balanced",
  autoRunVisualPrompt: false,
  autoRunConsistencyReview: false,
  defaultTextModel: "gpt-4o",
  language: "zh-CN",
};

describe("Japanese Light Novel adaptations (WenKu8 / 轻之国度)", () => {
  it("strips WenKu8 banners and 轻之国度 uploader credits without dropping book title or Ch1 header", () => {
    const raw = [
      "★☆★☆★☆轻小说文库(Www.WenKu8.Com)☆★☆★☆★",
      "<前略。我与猫和天使同居>",
      "第一只 序章",
      "台版 转自 阳子ようこ@轻之国度",
      "图源：某位好心人",
      "录入：测试君",
      "「准备好了吗?」少女问道。",
      "◆◇◆◇◆◇◆◇轻小说文库(Www.WenKu8.Com)◆◇◆◇◆◇◆◇",
    ].join("\n");

    const res = cleanText(raw);
    expect(res.cleanedText).not.toContain("轻小说文库");
    expect(res.cleanedText).not.toContain("轻之国度");
    expect(res.cleanedText).not.toContain("图源");
    expect(res.cleanedText).not.toContain("录入");
    expect(res.cleanedText).toContain("<前略。我与猫和天使同居>");
    expect(res.cleanedText).toContain("第一只 序章");
    expect(res.cleanedText).toContain("“准备好了吗?”少女问道。");
  });

  it("parses Japanese light-novel compound chapters while blocking prose false positives and empty 插图 stubs", () => {
    const sample = `
★☆★☆★☆轻小说文库(Www.WenKu8.Com)☆★☆★☆★
<测试轻小说>

第一部 第一话 樱花抄
“看，好像雪一样呢！”明里这样说道。
第四节下课，我冲出教室去买炒面面包。
第五节课，吃完便当后特别想睡。
第八集接在这本小说的结尾之后，展开后续故事。

1、大学（A、四年制大学 B、短期大学）
2、专科学校

第一部 第二话 宇航员
第一回合的哨声吹响。花苗盯着远野贵树看。

第一卷 终章
风吹过樱花坡道，列车驶向远方。

第一卷 后记
感谢各位读者一直以来的支持。

第一卷 插图
(本页为插图说明)
`;
    const res = runStructureAgent({ rawText: sample, fileName: "test_ln.txt", config: DEFAULT_CFG });
    expect(res.success).toBe(true);
    const titles = res.data!.chapters.map((c) => c.title);
    expect(res.data!.bookTitle).toBe("测试轻小说");
    expect(titles).toEqual([
      "第一部 第一话 樱花抄",
      "第一部 第二话 宇航员",
      "第一卷 终章",
      "第一卷 后记",
    ]);
    expect(res.data!.chapters.some((c) => c.isAfterword)).toBe(true);
  });

  it("handles volume+chapter formats like 第一只 一章, Pure White Love 1, and Chapter5/Epilogue", () => {
    const sample = [
      "<合集轻小说>",
      "第一只 序章",
      "早晨四点，胸口压着三只小猫。",
      "第一只 一章 猫与少女与『起始之夜』",
      "水上的天空逐渐亮起。",
      "第一卷 Pure White Love 1 Sweet Kiss",
      "星野爽歌站在走廊尽头。",
      "第三卷 Multiple Choice～贵明私生子风波!?～ Chapter5 美智留的对决",
      "贵明君无可奈何地叹了口气。",
      "第三卷 Multiple Choice～贵明私生子风波!?～ Epilogue",
      "夕阳西下，大家都笑了起来。",
    ].join("\n\n");

    const detect = detectChapters(sample);
    expect(detect.chapters.map((c) => c.title)).toEqual([
      "第一只 序章",
      "第一只 一章 猫与少女与『起始之夜』",
      "第一卷 Pure White Love 1 Sweet Kiss",
      "第三卷 Multiple Choice～贵明私生子风波!?～ Chapter5 美智留的对决",
      "第三卷 Multiple Choice～贵明私生子风波!?～ Epilogue",
    ]);
  });

  it("extracts 4-char Japanese names, honorifics, post-quote verbs, and light-novel locations while filtering discourse phrases", () => {
    expect(isInvalidCharacterFragment("有希子")).toBe(false);
    expect(isInvalidCharacterFragment("长门有希")).toBe(false);
    expect(isInvalidCharacterFragment("换句话")).toBe(true);

    const prescan = prescanNovelForCasting([
      {
        chapterId: "ch1",
        title: "第一话",
        text: [
          "“看，好像雪一样呢！”明里这样说道。",
          "老实说，我根本不相信圣诞老人。换句话说，这只是个开始。",
          "凉宫春日双手叉腰笑道：“我是东中毕业的凉宫春日，对普通人类没兴趣！”",
          "长门有希一言不发地坐在社团教室窗边看书，傍晚时两人沿着电车站月台和铁道平交道走回家。",
          "“明天社团活动见。”铃木辉同学笑着挥手，走向教职员室和玄关。",
        ].join("\n"),
      },
    ]);

    const names = prescan.characterCandidates.map((c) => c.name);
    expect(names).toContain("凉宫春日");
    expect(names).toContain("明里");
    expect(names).toContain("铃木辉");
    expect(names).not.toContain("老实");
    expect(names).not.toContain("换句话");
    expect(names).not.toContain("该怎么");

    const locs = prescan.locationCandidates.map((l) => l.name);
    expect(locs).toContain("社团教室");
    expect(locs).toContain("电车站");
    expect(locs).toContain("月台");
    expect(locs).toContain("平交道");
  });

  it("skips compound light-novel chapter header, stitches wrapped multi-line quotes, and classifies parenthetical thought", () => {
    const bible: WorldBible = {
      version: "2.0",
      projectId: "ln1",
      genre: "school",
      artStyleKey: "school-2d-galgame",
      characters: {
        char_akari: {
          characterId: "char_akari",
          canonicalName: "明里",
          aliases: ["篠原明里"],
          roleTier: "protagonist",
          gender: "female",
          ageGroup: "teen",
          personaSummary: "转学生",
        },
      },
      locations: {},
      updatedAt: "2026-12-02T00:00:00Z",
    };

    const chapterText = [
      "第一部 第一话 樱花抄",
      "（为什么会突然想起十七年前的那场大雪呢？）",
      "「明天的电车班次很多，",
      "即使迟了一点也没关系的。」",
      "「是啊，我们一起走吧。」明里轻声道。",
    ].join("\n");

    const units = splitChapterDeterministically("ln1_chapter_0001", chapterText, bible);
    expect(units.some((u) => u.originalText.includes("第一部 第一话"))).toBe(false);
    expect(units[0]!.suggestedType).toBe("thought");
    expect(units[0]!.originalText).toBe("（为什么会突然想起十七年前的那场大雪呢？）");

    const dialogues = units.filter((u) => u.suggestedType === "dialogue");
    expect(dialogues.length).toBe(2);
    expect(dialogues[0]!.originalText).toContain("明天的电车班次很多，即使迟了一点也没关系的。");
    expect(dialogues[1]!.preAttributedSpeakerId).toBe("char_akari");
  });

  it("supports period-ending compound chapter titles, drops bare volume stubs, and detects full-width-space numbered chapters", () => {
    const sample = [
      "<求婚物语>",
      "",
      "第一卷 勇者大人突然向我求婚了！？",
      "",
      "序曲",
      "在王城的花园里，微风轻轻吹过。",
      "阳光洒在白色的石阶上，一切都显得那样宁静。",
      "远处传来了钟楼正午的钟声。",
      "露娜停下脚步，抬头望向阳台。",
      "",
      "1　来自勇者大人的求婚",
      "「请你嫁给我吧！」勇者突然单膝跪地。",
      "周围的卫兵和女仆全都露出了惊愕的表情。",
      "大厅里一时间安静得连呼吸声都听得见。",
      "露娜眨了眨眼睛，似乎还没反应过来。",
      "",
      "2　　侍女A的疑惑",
      "这到底是怎么一回事啊。",
      "昨天晚上明明还在讨论讨伐魔王的路线。",
      "为什么清晨一醒来就变成求婚现场了呢。",
      "旁边的侍女B悄悄拉了拉她的衣袖。",
      "",
      "第一卷 爱上27岁的JK 第一章 很久很久以前，有位非常美丽的公主。",
      "夜幕降临在城市上方。",
      "街角的霓虹灯一盏接着一盏亮了起来。",
      "便利店的自动门随着客人的进出发出清脆声响。",
      "结束了加班的她走在回家的夜路上。",
    ].join("\n");

    const detect = detectChapters(sample);
    const titles = detect.chapters.map((c) => c.title);
    expect(titles).not.toContain("第一卷 勇者大人突然向我求婚了！？");
    expect(titles).toEqual([
      "序曲",
      "1　来自勇者大人的求婚",
      "2　　侍女A的疑惑",
      "第一卷 爱上27岁的JK 第一章 很久很久以前，有位非常美丽的公主。",
    ]);
  });

  it("splits oversized chapters (>35,000 chars) at paragraph boundaries losslessly while leaving normal chapters intact", () => {
    const para = "放学后的走廊阳光温柔地倾泻而下，两人的影子在木地板上拉得很长。\n";
    const bigBody = para.repeat(Math.ceil(48000 / para.length));
    const smallBody = para.repeat(50);
    const sample = `第一章 超长篇章\n${bigBody}\n第二章 正常短章\n${smallBody}`;

    const detect = detectChapters(sample);
    const part1Slices = detect.chapters.filter((c) => c.title.startsWith("第一章 超长篇章"));
    expect(part1Slices.length).toBeGreaterThanOrEqual(2);
    for (const part of detect.chapters) {
      expect(part.charCount).toBeLessThanOrEqual(35000);
    }

    const reconstructed = detect.chapters.map((c) => sample.slice(c.startOffset, c.endOffset)).join("");
    expect(reconstructed).toBe(sample);
    expect(detect.chapters.some((c) => c.title === "第二章 正常短章")).toBe(true);
  });
});
