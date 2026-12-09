import type {
  AgeGroup,
  CharacterBibleEntry,
  CharacterRoleTier,
  LocationBibleEntry,
  TimeOfDay,
  WorldArtStyleKey,
  WorldBible,
  WorldGenre,
} from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";
import type { AgentResult } from "../shared/agent-types.js";
import { sanitizeForPrompt, sanitizeMultilineBlock } from "../shared/normalize.js";
import { applyIdiomDictionary, repairLiteralResidue } from "../visual-prompt/visual-prompt-agent.js";
import {
  prescanNovelForCasting,
  isInvalidCharacterFragment,
  type PrescanChapterInput,
  type PrescanExcerpts,
} from "./prescanner.js";

export interface BookCastingInput {
  projectId: string;
  title: string;
  chapters: PrescanChapterInput[];
  genreHint?: string;
}

const VALID_GENRES = new Set<WorldGenre>(["modern", "school", "ancient", "xianxia"]);
const VALID_TIERS = new Set<CharacterRoleTier>(["protagonist", "main", "supporting", "cameo"]);
const VALID_AGES = new Set<AgeGroup>(["child", "teen", "young_adult", "middle_aged", "elderly"]);
const VALID_TIMES = new Set<TimeOfDay>(["day", "sunset", "night"]);

export function genreToArtStyleKey(genre: WorldGenre): WorldArtStyleKey {
  switch (genre) {
    case "school":
      return "school-2d-galgame";
    case "ancient":
    case "xianxia":
      return "ancient-2d-galgame";
    default:
      return "modern-2d-galgame";
  }
}

export function normalizeGenre(hint?: string): WorldGenre {
  const h = (hint ?? "").toLowerCase().trim();
  if (VALID_GENRES.has(h as WorldGenre)) return h as WorldGenre;
  if (/校园|学园|大学|高中|青春|教室/.test(h)) return "school";
  if (/仙侠|玄幻|修真|武侠/.test(h)) return "xianxia";
  if (/古风|古代|宫廷|王爷|侯府/.test(h)) return "ancient";
  return "modern";
}

function sanitizeAsciiSlug(raw: string, prefix: string, fallbackIndex: number): string {
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  if (ascii && ascii.length >= 2) {
    return ascii.startsWith(prefix) ? ascii : `${prefix}${ascii}`;
  }
  // Stable deterministic codepoints hash for non-ASCII names
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  }
  return `${prefix}${Math.abs(hash).toString(36) || String(fallbackIndex)}`;
}

const DEFAULT_BOOK_CASTING_PROMPT = `你是视觉小说改编的总选角导演与世界观架构师（Pass 0 全书建档）。
你的任务是基于全书角色统计摘要与抽样章节文本，输出唯一、统一的全书世界观设定圣经 WorldBible v2.0（纯 JSON）。

核心原则:
1. 同人异名合并：同一角色在早期未具名时的代称（如“神秘女人”、“黑衣男子”）或小名/称呼，必须归入其真名条目的 aliases 数组，严禁拆分为两个角色！绝不可把“我对他”、“我笑”之类代词或动作短语写入角色或别名。characterId 必须按该角色真实姓名拼音/英文生成（如 "char_hubayi"），严禁照搬示例 ID。
2. 角色分级 roleTier（决定后续立绘与舞台资源分配）：
   - "protagonist": 男女主角（1~2人）
   - "main": 核心主要配角（2~6人，全书反复出场）
   - "supporting": 具名次要配角（仅需单张标准立绘）
   - "cameo": 龙套/路人/群众/一闪而过的店员或医生（无需立绘）
3. 视觉特征锁定：所有非 cameo 角色必须填写具体的英文 visualSpec（hair, eyes, faceAndBuild, defaultOutfit），若原著未详细描写衣着，请按题材与身份合理固定一套常服穿搭（严禁写 "No specific clothing" 或留空）。
4. 标准地点母表 locations：收敛全书高频地点为 8~20 个可复用标准地点（校园开篇请务必保留教学楼走廊/楼梯间如 school_stairwell 或 school_hallway），locationId 必须为英文蛇形 ID（如 "school_classroom", "cafe_interior", "city_street"），supportedTimes 从 ["day", "sunset", "night"] 选择，visualDescription 写纯英文 2D 空间环境描述（严禁出现任何人群/路人/观众与文字招牌）。
5. 请直接输出 JSON，禁止思考过程或 markdown 包装。

输出 JSON 格式:
{
  "genre": "modern|school|ancient|xianxia",
  "characters": [
    {
      "characterId": "char_zhangsan",
      "canonicalName": "张三",
      "aliases": ["小三", "靠窗的青年"],
      "roleTier": "protagonist",
      "gender": "female|male|unknown",
      "ageGroup": "child|teen|young_adult|middle_aged|elderly",
      "personaSummary": "一句话性格与人物关系",
      "visualSpec": {
        "hair": "short dark brown hair",
        "eyes": "clear expressive dark eyes",
        "faceAndBuild": "young man with composed expression",
        "defaultOutfit": "cream knit cardigan over white shirt and dark trousers"
      }
    }
  ],
  "locations": [
    {
      "locationId": "cafe_interior",
      "canonicalName": "街角咖啡馆",
      "supportedTimes": ["day", "sunset", "night"],
      "visualDescription": "cozy wooden cafe interior, glass windows facing street, warm pendant lamps, coffee counter"
    }
  ]
}`;

function cleanEnglishVisualField(raw: string | undefined, fallback: string): string {
  const text = (raw ?? "").trim();
  if (!text || /no specific|not mentioned|unknown|unspecified|n\/a/i.test(text)) {
    return fallback;
  }
  const translated = applyIdiomDictionary(text).text;
  return repairLiteralResidue(translated);
}

function defaultOutfitFor(genre: WorldGenre, gender: "female" | "male" | "unknown"): string {
  if (genre === "school") {
    return gender === "male"
      ? "crisp white school shirt with dark navy trousers and loose tie"
      : "navy blazer school uniform with white collared blouse, ribbon tie, and pleated skirt";
  }
  if (genre === "ancient" || genre === "xianxia") {
    return gender === "male"
      ? "flowing dark ink-blue traditional Hanfu robe with jade waist pendant"
      : "elegant pastel traditional Hanfu robe with layered silk sash and subtle embroidery";
  }
  return gender === "male"
    ? "tailored charcoal casual blazer over white dress shirt and dark slacks"
    : "refined beige trench coat over cream silk blouse and high-waisted skirt";
}

function normalizeCharacterEntry(
  raw: any,
  idx: number,
  genre: WorldGenre,
  prescan?: PrescanExcerpts,
): CharacterBibleEntry | null {
  const canonicalName = String(raw?.canonicalName ?? raw?.name ?? "").trim();
  if (!canonicalName || isInvalidCharacterFragment(canonicalName)) return null;

  const rawId = String(raw?.characterId ?? "").trim();
  const isStolenExampleId =
    (rawId === "char_linxiao" && canonicalName !== "林晓") ||
    (rawId === "char_zhangsan" && canonicalName !== "张三");
  const characterId =
    !isStolenExampleId && rawId.startsWith("char_") && /^[a-z0-9_]+$/.test(rawId)
      ? rawId
      : sanitizeAsciiSlug(isStolenExampleId ? canonicalName : rawId || canonicalName, "char_", idx + 1);

  const roleTier: CharacterRoleTier = VALID_TIERS.has(raw?.roleTier)
    ? raw.roleTier
    : idx < 2
      ? "protagonist"
      : idx < 6
        ? "main"
        : "supporting";

  const gender: "female" | "male" | "unknown" =
    raw?.gender === "female" || raw?.gender === "male" ? raw.gender : "unknown";
  const ageGroup: AgeGroup = VALID_AGES.has(raw?.ageGroup) ? raw.ageGroup : "young_adult";

  const aliases: string[] = Array.from(
    new Set<string>(
      (Array.isArray(raw?.aliases) ? raw.aliases : [])
        .map((a: unknown) => String(a ?? "").trim())
        .filter((a: string) => {
          if (!a || a === canonicalName || isInvalidCharacterFragment(a)) return false;
          // Reject accidental canonicalName + 1 adverb/verb suffix (e.g. "江屿轻", "萧灼冷", "萧灼气")
          if (
            a.startsWith(canonicalName) &&
            a.length === canonicalName.length + 1 &&
            /[轻冷气淡微皱抬低笑问说叹喊叫骂奇]$/.test(a)
          ) {
            return false;
          }
          return true;
        }),
    ),
  );

  const candidateMatch = prescan?.characterCandidates.find(
    (c) => c.name === canonicalName || aliases.includes(c.name),
  );

  const entry: CharacterBibleEntry = {
    characterId,
    canonicalName,
    aliases,
    roleTier,
    gender,
    ageGroup,
    personaSummary: String(raw?.personaSummary ?? raw?.persona ?? `${canonicalName}`).trim(),
    ...(candidateMatch ? { firstSeenChapterIndex: candidateMatch.firstChapterIndex } : {}),
  };

  if (roleTier !== "cameo") {
    const spec = raw?.visualSpec ?? {};
    const defaultHair = gender === "male" ? "neat short dark hair" : "long soft dark hair";
    const defaultBuild =
      gender === "male"
        ? "tall lean young man, calm composed demeanor"
        : "slender graceful young woman, delicate features";
    entry.visualSpec = {
      hair: cleanEnglishVisualField(spec.hair, defaultHair),
      eyes: cleanEnglishVisualField(spec.eyes, "clear expressive dark eyes"),
      faceAndBuild: cleanEnglishVisualField(spec.faceAndBuild, defaultBuild),
      defaultOutfit: cleanEnglishVisualField(spec.defaultOutfit, defaultOutfitFor(genre, gender)),
    };
  }

  return entry;
}

function normalizeLocationEntry(raw: any, idx: number, genre: WorldGenre): LocationBibleEntry | null {
  const canonicalName = String(raw?.canonicalName ?? raw?.name ?? "").trim();
  if (!canonicalName) return null;
  const rawId = String(raw?.locationId ?? "").trim();
  const locationId = /^[a-z][a-z0-9_]{1,}$/.test(rawId)
    ? rawId
    : sanitizeAsciiSlug(rawId || canonicalName, "loc_", idx + 1);

  const times = (Array.isArray(raw?.supportedTimes) ? raw.supportedTimes : ["day"])
    .filter((t: unknown): t is TimeOfDay => VALID_TIMES.has(t as TimeOfDay));

  const fallbackDesc = genre === "ancient" || genre === "xianxia"
    ? "traditional wooden courtyard and tiled eaves garden setting, calm atmosphere"
    : "modern indoor architectural space with clean furniture and natural lighting";

  const rawLocDesc = typeof raw?.visualDescription === "string"
    ? raw.visualDescription
        .replace(/\bwith\s+(?:a\s+)?(?:crowd|crowds|group|groups|lots|dozens)\s+of\s+(?:students|teachers|people|passengers|travelers|pedestrians|visitors|workers|guests|bystanders)[^,.]*/gi, "")
        .replace(/\b(?:busy|crowded)\s+(?:travelers|passengers|pedestrians|students|shoppers|commuters|crowds)\b/gi, "")
        .replace(/,\s*,+/g, ", ")
        .trim()
    : undefined;

  return {
    locationId,
    canonicalName,
    supportedTimes: times.length > 0 ? Array.from(new Set(times)) : ["day"],
    visualDescription: cleanEnglishVisualField(rawLocDesc, fallbackDesc),
  };
}

function buildFallbackWorldBible(
  input: BookCastingInput,
  prescan: PrescanExcerpts,
): WorldBible {
  const genre = normalizeGenre(input.genreHint ?? input.title);
  const characters: Record<string, CharacterBibleEntry> = {};

  prescan.characterCandidates.slice(0, 16).forEach((cand, idx) => {
    const gender: "female" | "male" | "unknown" =
      cand.genderHints.female > cand.genderHints.male
        ? "female"
        : cand.genderHints.male > cand.genderHints.female
          ? "male"
          : "unknown";
    const isLikelyRoleNoun = /^(女孩|男孩|女人|男人|店员|服务员|医生|司机|路人)$/.test(cand.name);
    const roleTier: CharacterRoleTier = isLikelyRoleNoun
      ? "cameo"
      : idx < 2
        ? "protagonist"
        : idx < 6
          ? "main"
          : "supporting";
    const entry = normalizeCharacterEntry(
      {
        canonicalName: cand.name,
        roleTier,
        gender,
        ageGroup: genre === "school" ? "teen" : "young_adult",
        personaSummary: `登场于第${cand.firstChapterIndex + 1}章，全书提及${cand.mentions}次`,
      },
      idx,
      genre,
      prescan,
    );
    if (entry && !characters[entry.characterId]) {
      characters[entry.characterId] = entry;
    }
  });

  const locations: Record<string, LocationBibleEntry> = {};
  for (let i = 0; i < Math.min(prescan.locationCandidates.length, 12); i++) {
    const lc = prescan.locationCandidates[i]!;
    const loc = normalizeLocationEntry(
      {
        canonicalName: lc.name,
        supportedTimes: lc.timeHints,
        visualDescription: `2D visual novel interior/exterior scene of ${lc.name}`,
      },
      i,
      genre,
    );
    if (loc && !locations[loc.locationId]) {
      locations[loc.locationId] = loc;
    }
  }
  if (Object.keys(locations).length === 0) {
    locations.main_hall = {
      locationId: "main_hall",
      canonicalName: "主场景室内",
      supportedTimes: ["day", "sunset", "night"],
      visualDescription: "clean indoor living room and hallway setting with large window",
    };
  }

  return {
    version: "2.0",
    projectId: input.projectId,
    genre,
    artStyleKey: genreToArtStyleKey(genre),
    characters,
    locations,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Pass 0 full-book casting & location registry agent.
 * Uses 0-token prescan + 1~3 compact cloud LLM calls to produce WorldBible v2.0.
 */
export async function runBookCastingAgent(
  input: BookCastingInput,
  provider: LLMProvider,
  model: string,
): Promise<AgentResult<WorldBible>> {
  if (!input.chapters || input.chapters.length === 0) {
    return { success: false, failureLevel: "hard", errorMessage: "No chapters available for book casting" };
  }

  const prescan = prescanNovelForCasting(input.chapters, 8500);
  const initialGenre = normalizeGenre(input.genreHint ?? input.title);

  // Split sampled excerpts into 1~2 chunks if book is very long
  const excerptChunks: Array<typeof prescan.sampledExcerpts> = [];
  if (prescan.sampledExcerpts.length <= 4) {
    excerptChunks.push(prescan.sampledExcerpts);
  } else {
    const mid = Math.ceil(prescan.sampledExcerpts.length / 2);
    excerptChunks.push(prescan.sampledExcerpts.slice(0, mid));
    excerptChunks.push(prescan.sampledExcerpts.slice(mid));
  }

  let mergedChars: any[] = [];
  let mergedLocs: any[] = [];
  let detectedGenre: WorldGenre = initialGenre;
  let anySuccess = false;

  for (let bIdx = 0; bIdx < excerptChunks.length; bIdx++) {
    const batchExcerpts = excerptChunks[bIdx]!;
    const excerptText = batchExcerpts
      .map((e) => `### 第${e.chapterIndex + 1}章 ${sanitizeForPrompt(e.title)}\n${sanitizeMultilineBlock(e.excerpt)}`)
      .join("\n\n");

    const existingCharNames = mergedChars.map((c) => c.canonicalName).filter(Boolean).join("、");
    const userPrompt = `小说书名：《${sanitizeForPrompt(input.title)}》
题材提示：${input.genreHint || "自动判断"}
批次：${bIdx + 1}/${excerptChunks.length}
${existingCharNames ? `前批已建档角色（若为同人请直接复用并在 aliases 补充别名）：${existingCharNames}\n` : ""}
=== 全书零成本预统计摘要 ===
${sanitizeMultilineBlock(prescan.statsSummary)}

=== 关键章节抽样原文 ===
${excerptText}

请输出 WorldBible JSON（包含 genre, characters, locations）。`;

    try {
      const res = await provider.chatJson<any>({
        model,
        messages: [
          { role: "system", content: DEFAULT_BOOK_CASTING_PROMPT },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        maxTokens: 8192,
        jsonMode: true,
      });

      if (res && typeof res === "object") {
        if (bIdx === 0 && res.genre) {
          detectedGenre = normalizeGenre(res.genre);
        }
        if (Array.isArray(res.characters)) mergedChars.push(...res.characters);
        if (Array.isArray(res.locations)) mergedLocs.push(...res.locations);
        anySuccess = true;
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || err?.message?.includes("Aborted")) throw err;
      console.warn(`[BookCasting] Batch ${bIdx + 1} LLM failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  if (!anySuccess || (mergedChars.length === 0 && mergedLocs.length === 0)) {
    const fallback = buildFallbackWorldBible(input, prescan);
    return {
      success: true,
      degraded: "l0_book_casting",
      fallbackReason: "LLM book casting failed or returned empty; built from 0-token prescan",
      data: fallback,
    };
  }

  const charByName = new Map<string, CharacterBibleEntry>();
  const characters: Record<string, CharacterBibleEntry> = {};
  mergedChars.forEach((raw, idx) => {
    const entry = normalizeCharacterEntry(raw, idx, detectedGenre, prescan);
    if (!entry) return;
    const existingByName = charByName.get(entry.canonicalName);
    if (existingByName) {
      existingByName.aliases = Array.from(new Set([...existingByName.aliases, ...entry.aliases]));
      return;
    }
    let finalId = entry.characterId;
    if (characters[finalId] && characters[finalId]!.canonicalName !== entry.canonicalName) {
      finalId = `${entry.characterId}_${idx + 1}`;
      entry.characterId = finalId;
    }
    characters[finalId] = entry;
    charByName.set(entry.canonicalName, entry);
  });

  const locations: Record<string, LocationBibleEntry> = {};
  mergedLocs.forEach((raw, idx) => {
    const loc = normalizeLocationEntry(raw, idx, detectedGenre);
    if (!loc) return;
    if (locations[loc.locationId]) {
      const existing = locations[loc.locationId]!;
      existing.supportedTimes = Array.from(new Set([...existing.supportedTimes, ...loc.supportedTimes]));
      return;
    }
    locations[loc.locationId] = loc;
  });

  if (Object.keys(locations).length === 0) {
    const fb = buildFallbackWorldBible(input, prescan);
    Object.assign(locations, fb.locations);
  }

  return {
    success: true,
    data: {
      version: "2.0",
      projectId: input.projectId,
      genre: detectedGenre,
      artStyleKey: genreToArtStyleKey(detectedGenre),
      characters,
      locations,
      updatedAt: new Date().toISOString(),
    },
  };
}

/**
 * Format compact WorldBible summary for stable prompt prefix / KV Cache reuse
 * across chapter stages (replaces top-K vector RAG lookup).
 */
export function formatWorldBibleForPrompt(bible: WorldBible): string {
  const charLines = Object.values(bible.characters).map((c) => {
    const aliasText = c.aliases.length > 0 ? ` 别名:[${c.aliases.join("/")}]` : "";
    const specText = c.visualSpec
      ? ` | 外貌: ${c.visualSpec.hair}, ${c.visualSpec.eyes}, ${c.visualSpec.defaultOutfit}`
      : "";
    return `- ${c.characterId} | ${c.canonicalName} (${c.gender}, ${c.roleTier})${aliasText}${specText}`;
  });
  const locLines = Object.values(bible.locations).map(
    (l) => `- ${l.locationId} | ${l.canonicalName} [${l.supportedTimes.join("/")}] | ${l.visualDescription}`,
  );
  return [
    `[WorldBible v2.0 风格=${bible.artStyleKey}]`,
    "角色表:",
    ...charLines,
    "标准地点表:",
    ...locLines,
  ].join("\n");
}
