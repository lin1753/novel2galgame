/**
 * L0 Chapter Detector - 规则层章节识别
 *
 * 职责: 章节标题模式匹配, 卷/章/节层级识别, 特殊章节标记, 章节正文分割
 * 禁止: 不改动正文内容, 不编造章节标题
 */

import type { ChapterMeta } from "@novel2gal/core";

// 章节标题正则模式, 按优先级排序
const CHAPTER_PATTERNS: Array<{ pattern: RegExp; confidence: number }> = [
  // 日轻复合卷章标题: 第一部 第一话 樱花抄 / 第一卷 凉宫春日的忧郁 第一章 / 第一只 序章 / 第一卷 Pure White Love 1 Sweet Kiss / 第三卷 ... Chapter5 / Epilogue
  {
    pattern: /^第[零一二三四五六七八九十百千万\d]+[卷部只册辑季](?:\s+\S.{0,45})?\s+(?:第?[零一二三四五六七八九十百千万\d]+[章节话回篇集]|序曲|序章|序言|序幕|楔子|引子|终章|尾声|后记|原作者后记|番外|插图|Prologue|Epilogue|Interlude|Chapter\s*\d+|\d{1,2}\s+[A-Za-z]).*$/i,
    confidence: 0.96,
  },
  // 标准格式: 第X章 / 第X话 (支持无空格副标题如 "第一章我是你而你是我")
  {
    pattern: /^第[零一二三四五六七八九十百千万\d]+[章话](?:$|\s.{0,50}|[：:·\-—].{0,50}|[\u4e00-\u9fff《「『“].{0,35})$/m,
    confidence: 0.95,
  },
  // 标准格式: 第X节 / 第X卷 / 第X回 / 第X篇 / 第X集 / 第X部 (量词后必须为空白/标点/行尾，避免误伤 "第四节下课"、"第一回合"、"第八集接在...")
  {
    pattern: /^第[零一二三四五六七八九十百千万\d]+[节卷回篇集部](?:$|\s.{0,50}|[：:·\-—].{0,50})$/m,
    confidence: 0.95,
  },
  // 特殊章节标题: 楔子/序章/序曲/序言/前言/番外/后记/尾声/终章 等
  {
    pattern: /^[（(]?\s*(楔子|序章|序曲|序言|序幕|前言|引子|番外|番外篇|特别篇|剧场版|后记|原作者后记|尾声|终章|完结感言|完结感想|完本感言|作者的话|作者说)\s*[）)]?(?:$|\s.{0,35}|[：:·\-—].{0,35})$/m,
    confidence: 0.85,
  },
  // 英文 Chapter X / Prologue / Epilogue / Interlude
  {
    pattern: /^(?:[Cc]hapter\s+\d+|[Pp]rologue|[Ee]pilogue|[Ii]nterlude)(?:$|\s.{0,45}|[：:·\-—].{0,45})$/m,
    confidence: 0.85,
  },
  // 带序号: 一、二、三、 (限短标题，排除正文清单句)
  { pattern: /^[一二三四五六七八九十]+[、.．]\s*.{1,30}$/m, confidence: 0.8 },
  // 两位及以上纯数字后直接接中文标题 (如 "01质量最好", "02酒吧再遇")
  { pattern: /^\d{2,3}\s*[\u4e00-\u9fa5].{1,25}$/m, confidence: 0.75 },
  // 数字 + 特殊符号/emoji + 标题 (如 "1 ☪ 穿越", "2 ◇ 相遇")
  { pattern: /^\d{1,3}\s+[^\w\s\d\u4e00-\u9fa5]+\s*.{1,30}$/m, confidence: 0.75 },
  // 数字编号: 1. 2. 3.
  { pattern: /^\d{1,3}[.、．]\s*.{1,30}$/m, confidence: 0.7 },
  // 纯数字行作为章节分隔 (低置信度, 如 "001" .. "032")
  { pattern: /^\d{1,3}$/m, confidence: 0.5 },
];

// 特殊章节标记 (支持复合卷章格式如 "第一卷 终章"、"第三卷 ... Epilogue")
const SPECIAL_PATTERNS = {
  extra: /(?:^|\s|[（(])(番外篇|番外|特别篇|剧场版)(?:$|\s|[）)：:·\-—])/m,
  afterword: /(?:^|\s|[（(])(原作者后记|后记|尾声|终章|完结感言|完结感想|完本感言|[Ee]pilogue)(?:$|\s|[）)：:·\-—])/m,
  authorNote: /(?:^|\s|[（(])(作者的话|作者说|前言|序言|序章|序曲|序幕|楔子|引子|[Pp]rologue)(?:$|\s|[）)：:·\-—])/m,
};

function isLikelyProseLine(line: string): boolean {
  if (line.length > 75) return true;
  if (/[。，,：:；]$/.test(line)) return true;
  if (/^第[零一二三四五六七八九十百千万\d]+(?:节课|节下课|节结束|节体育|节数学|节英语|节国语|回合|次|天|日|年|月|周|个|名|位|排|行|列|步|遍|声|眼|口|下|手|脚|枪|刀|剑|拳|击)/.test(line)) {
    return true;
  }
  return false;
}

function isSpecialChapterTitle(title: string): boolean {
  return Object.values(SPECIAL_PATTERNS).some((p) => p.test(title));
}

export interface DetectResult {
  chapters: ChapterMeta[];
  bookTitle?: string;
  structureConfidence: number;
  warnings: string[];
}

export function detectChapters(text: string): DetectResult {
  const warnings: string[] = [];
  // Normalize line endings: \r\n (Windows) or \r (old Mac) → \n
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  // 收集所有模式的匹配结果, 按行号去重 (高置信度优先)
  const matchMap = new Map<number, { lineIndex: number; title: string; confidence: number }>();

  for (const { pattern, confidence } of CHAPTER_PATTERNS) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line && !isLikelyProseLine(line)) {
        const matched = pattern.test(line);
        if (matched) {
          const existing = matchMap.get(i);
          if (!existing || confidence > existing.confidence) {
            matchMap.set(i, { lineIndex: i, title: line, confidence });
          }
        }
      }
    }
  }

  // 按行号排序
  const allMatches = Array.from(matchMap.values()).sort((a, b) => a.lineIndex - b.lineIndex);

  // 过滤: 存在 >=2 个高置信度卷章标题时，丢弃低置信度数字序号/分段符号噪音（如 "1"、"008"、"1、大学"）；
  // 仅保留高置信度章节与独立特殊章节标题（序章/终章/后记/番外/尾声等）
  const HIGH_CONFIDENCE_THRESHOLD = 0.9;
  const highConfCount = allMatches.filter((m) => m.confidence >= HIGH_CONFIDENCE_THRESHOLD).length;
  const firstHighConfIdx = allMatches.findIndex((m) => m.confidence >= HIGH_CONFIDENCE_THRESHOLD);
  const filteredMatches =
    highConfCount >= 2
      ? allMatches.filter(
          (m) => m.confidence >= HIGH_CONFIDENCE_THRESHOLD || isSpecialChapterTitle(m.title) || m.confidence >= 0.85,
        )
      : firstHighConfIdx > 0
        ? allMatches.filter((m, i) => {
            if (m.confidence >= HIGH_CONFIDENCE_THRESHOLD) return true;
            if (isSpecialChapterTitle(m.title)) return true;
            if (i >= firstHighConfIdx) return true;
            return false;
          })
        : allMatches;

  // 至少需要2个匹配, 且不超过文本行数的25%
  const bestMatches =
    filteredMatches.length >= 2 && filteredMatches.length <= lines.length * 0.25
      ? filteredMatches
      : [];

  // 未检测到章节
  if (bestMatches.length === 0) {
    warnings.push("No chapter titles detected; treating entire text as single chapter");
    return {
      chapters: [
        {
          chapterId: "chapter_0001",
          index: 0,
          title: "全文",
          startOffset: 0,
          endOffset: text.length,
          charCount: text.length,
          confidence: 0.3,
        },
      ],
      structureConfidence: 0.3,
      warnings,
    };
  }

  // 构建章节列表 (剔除无实质正文的 "插图" 空壳节并顺次重排 index)
  const chapters: ChapterMeta[] = [];
  for (let i = 0; i < bestMatches.length; i++) {
    const match = bestMatches[i];
    const nextMatch = bestMatches[i + 1];
    const startOffset = getLineOffset(lines, match.lineIndex);
    const endOffset = nextMatch
      ? getLineOffset(lines, nextMatch.lineIndex)
      : text.length;

    const bodyText = text.slice(
      getLineOffset(lines, match.lineIndex + 1),
      endOffset
    );

    if (/插图\s*$/.test(match.title) && bodyText.trim().length < 150) {
      continue;
    }

    const chapterIdx = chapters.length;
    const chapter: ChapterMeta = {
      chapterId: `chapter_${String(chapterIdx + 1).padStart(4, "0")}`,
      index: chapterIdx,
      title: match.title,
      startOffset,
      endOffset,
      charCount: bodyText.length,
      confidence: match.confidence,
    };

    // 检测特殊章节
    if (SPECIAL_PATTERNS.extra.test(match.title)) {
      chapter.isExtra = true;
    } else if (SPECIAL_PATTERNS.afterword.test(match.title)) {
      chapter.isAfterword = true;
    } else if (SPECIAL_PATTERNS.authorNote.test(match.title)) {
      chapter.isAuthorNote = true;
    }

    chapters.push(chapter);
  }

  // 计算整体置信度
  const avgConfidence =
    chapters.reduce((sum, c) => sum + (c.confidence ?? 0), 0) / chapters.length;

  // 检查章节间距是否均匀 (不均匀降低置信度)
  const charCounts = chapters.map((c) => c.charCount);
  const avgChars = charCounts.reduce((a, b) => a + b, 0) / charCounts.length;
  const variance =
    charCounts.reduce((sum, c) => sum + (c - avgChars) ** 2, 0) / charCounts.length;
  const cv = Math.sqrt(variance) / (avgChars || 1); // coefficient of variation

  let structureConfidence = avgConfidence;
  if (cv > 2) {
    structureConfidence *= 0.7;
    warnings.push(`High chapter length variance (CV=${cv.toFixed(2)}), confidence reduced`);
  }

  // 尝试提取书名 (通常在前几行)
  const bookTitle = extractBookTitle(lines, bestMatches[0]?.lineIndex ?? 0);

  return { chapters, bookTitle, structureConfidence, warnings };
}

function getLineOffset(lines: string[], lineIndex: number): number {
  let offset = 0;
  for (let i = 0; i < lineIndex && i < lines.length; i++) {
    offset += lines[i].length + 1; // +1 for \n
  }
  return offset;
}

function extractBookTitle(lines: string[], firstChapterLine: number): string | undefined {
  // 在第一个章节标题之前的非空行中查找书名
  for (let i = 0; i < Math.min(firstChapterLine, 10); i++) {
    const line = lines[i].trim();
    if (line.length > 0 && line.length < 40 && !/^[=\-~*#★☆◆◇]+$/.test(line)) {
      const stripped = line.replace(/^[<《【\[]|[>》】\]]$/g, "").trim();
      if (stripped.length > 0) return stripped;
      return line;
    }
  }
  return undefined;
}
