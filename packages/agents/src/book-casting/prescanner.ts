export interface PrescanChapterInput {
  chapterId: string;
  title: string;
  text: string;
}

export interface PrescanCharacterCandidate {
  name: string;
  mentions: number;
  speechMentions: number;
  firstChapterIndex: number;
  chapterIndices: number[];
  genderHints: { female: number; male: number };
  appearanceSnippets: string[];
}

export interface PrescanLocationCandidate {
  name: string;
  mentions: number;
  chapterIndices: number[];
  timeHints: Array<"day" | "sunset" | "night">;
}

export interface PrescanExcerpts {
  statsSummary: string;
  characterCandidates: PrescanCharacterCandidate[];
  locationCandidates: PrescanLocationCandidate[];
  coOccurrences: Array<{ a: string; b: string; count: number }>;
  sampledExcerpts: Array<{ chapterIndex: number; title: string; excerpt: string }>;
}

const STOP_NAMES = new Set([
  "我们", "你们", "他们", "她们", "自己", "大家", "什么", "怎么", "为什么",
  "这时", "此时", "此刻", "忽然", "突然", "连忙", "赶紧", "微笑", "冷笑",
  "轻声", "低声", "大声", "心里", "心中", "抬头", "低头", "转身", "起身",
  "伸手", "点头", "摇头", "叹气", "开口", "继续", "说道", "问道", "答道",
  "看着", "望着", "听着", "想着", "觉得", "知道", "以为", "看见", "听到",
  "没有", "不是", "可以", "已经", "只是", "但是", "然而", "如果", "因为",
  "虽然", "不过", "之后", "然后", "一边", "一面", "同时", "最后", "其实",
  // 日轻翻译高频虚词/过渡语，避免被说话动词正则误捕为角色名
  "老实", "坦白", "换句话", "该怎么", "应该", "简单来", "严格来", "准确来",
  "一般来", "相对来", "具体来", "反过来", "俗话", "话虽", "比如", "例如", "有人",
  "顺便", "先不", "再怎么", "话虽如此", "总而言之", "实际上", "事实上",
  "基本上", "理论上", "原本", "本来", "当然", "总之", "据说", "听说",
  "难怪", "幸好", "恐怕", "大概", "或许", "也许", "果然", "竟然", "居然",
  "难道", "到底", "毕竟", "稍微", "简直", "几乎", "仿佛", "似乎", "好像",
  "可能", "肯定", "一定", "必须", "需要", "希望", "感觉", "发现", "明白",
  "了解", "记住", "忘记", "决定", "准备", "开始", "结束", "刚才", "现在",
  "以前", "以后", "今天", "明天", "昨天", "别人", "对方", "双方", "彼此",
  "其中", "这里", "那里", "哪里", "这样", "那样", "这么", "那么", "于是",
  "接着", "随即", "最终", "无论", "不管", "只要", "只有", "不仅", "甚至",
  "房间", "教室", "客厅", "门口", "窗外", "走廊", "办公室", "咖啡馆", "电话",
  "手机", "声音", "眼神", "背影", "表情", "目光", "女孩", "男孩", "女人", "男人",
  "店员", "服务员", "路人", "老师", "同学", "医生", "司机", "老板",
]);

const ROLE_NOUNS_RE = /(女孩|男孩|女人|男人|女生|男生|少女|少年|服务员|店员|医生|护士|老师|老板|司机|秘书|助理|房东|阿姨|大叔|青年|老人)/g;

const SPEECH_NAME_RE = /(?:^|[\n\r，。！？；：“”‘’」』\s])([\u4e00-\u9fa5]{2,5}?(?:·[\u4e00-\u9fa5]{1,4})?)(?:(?:对着|向|朝|冲)[\u4e00-\u9fa5]{1,5})?(?:淡淡|轻轻|冷冷|低声|轻声|小声|大声|笑着|微笑着|微笑|苦笑着|皱眉|抬头|低头|忍不住|沉默片刻|顿了顿|急忙|连忙|无奈|冷笑|挑眉|转身|双手叉腰|一边|一面|这样|如此|这么|那样|随即|接着|认真|平静|吐槽|反问|追问|附和|补充|打断|[轻冷气淡微沉忙])?(?:地)?(?:大笑道|苦笑道|冷笑道|微笑道|摇头道|点头道|回答道|插嘴道|这样说道|如此说道|笑道|说道|问道|答道|喊道|叫道|奇道|骂道|怒道|喝道|叹道|接道|嘀咕|喃喃|冷哼|接话|接过话|说|道|问|笑|叹|喊|叫)[道着了一：:，]/g;

// 日轻常见敬称/校园称谓线索，帮助提取如 "铃木辉(同学)"、"贵明(君)"、"春日(社长)"
const HONORIFIC_NAME_RE = /(?:^|[\n\r，。！？；：“”‘’」』\s、])([\u4e00-\u9fa5]{2,4}?)(?:同学|学长|学姐|前辈|后辈|君|酱|桑|社长|班长|会长|部长)/g;

const HONORIFIC_SUFFIX_RE = /(同学|学长|学姐|前辈|后辈|君|酱|桑)$/;

/**
 * Reject pronoun + preposition/verb/discourse fragments (e.g. "我对他", "我笑", "老实", "换句话")
 * that are artifacts of Chinese speech-verb regex matching.
 */
export function isInvalidCharacterFragment(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length < 2) return true;
  if (/^[一二三四五六七八九十第这那每各某些另]/.test(trimmed)) return true;
  if (/^[我你他她它咱俺对向朝冲跟和与又再也便就却还已仍正刚先才都只没不把被给让]/.test(trimmed)) return true;
  if (/[我你他她它]/.test(trimmed)) return true;
  if (/[的了着是在把被将从到往与跟也都就还又才只没不很太更最这那吗呢吧啊嘛呀哦嗯]/.test(trimmed)) return true;
  if (/(来|怎么|句话|时候|东西|事情|地方|问题|样子|感觉|关系|情况|意思|方法|办法|原因|结果|可能|应该|必须|可以|已经|正在|刚刚|一边|一面|突然|忽然|立刻|马上)$/.test(trimmed)) return true;
  if (/(回答|摇头|点头|说道|笑道|问道|骂道|奇道|开口|看了|听了|对着|朝他|向我|对我|对他|向他|和我|和他)$/.test(trimmed)) return true;
  if (trimmed.length === 3 && /[说问笑答喊叫骂叹奇道看望听想]$/.test(trimmed)) return true;
  return false;
}

const APPEARANCE_LINE_RE = /(?:长发|短发|黑发|金发|银发|红发|蓝发|茶发|栗发|棕发|紫发|白发|粉发|卷发|马尾|双马尾|单马尾|刘海|呆毛|发带|发卡|眼镜|瞳|眸|眼|眉|高鼻梁|肤|身高|身材|体型|西装|衬衫|白衬衫|长裙|短裙|百褶裙|连衣裙|校服|制服|水手服|运动服|领结|领带|丝袜|过膝袜|浴衣|和服|巫女服|外套|风衣|大衣|毛衣|礼服|长袍|古装|汉服)/;

const LOCATION_NOUN_RE = /(教室|社团教室|部室|办公室|教职员室|职员室|保健室|图书馆|实验室|操场|天台|屋顶|走廊|校门|玄关|中庭|鞋柜|体育馆|游泳池|礼堂|学生会室|活动室|音乐室|美术室|宿舍|食堂|客厅|卧室|厨房|阳台|书房|和室|榻榻米|公寓|别墅|医院|病房|咖啡馆|餐厅|家庭餐厅|饭店|酒店|旅馆|温泉|酒吧|商场|超市|便利店|书店|商店街|电车站|地铁站|公交站|机场|火车站|车站|月台|站台|平交道|铁道|电车|公园|河堤|海边|沙滩|神社|鸟居|街道|巷口|广场|会议室|公司|前台|电梯|车里|停车场|庭院|大殿|书院|茶楼|客栈|岗亭|警局|店铺)/g;

/**
 * Pass 0 deterministic book prescanner (0 LLM tokens).
 * Scans all chapters to extract candidate characters, unnamed descriptors,
 * co-occurrence pairs, appearance evidence lines, candidate locations, and evenly
 * sampled chapter excerpts.
 */
export function prescanNovelForCasting(
  chapters: PrescanChapterInput[],
  maxSampleChars = 9000,
): PrescanExcerpts {
  const charMap = new Map<string, {
    mentions: number;
    speechMentions: number;
    firstChapterIndex: number;
    chapters: Set<number>;
    female: number;
    male: number;
    snippets: string[];
  }>();

  const locMap = new Map<string, {
    mentions: number;
    chapters: Set<number>;
    times: Set<"day" | "sunset" | "night">;
  }>();

  const coMap = new Map<string, number>();

  const touchChar = (name: string, chIdx: number, isSpeech: boolean) => {
    let entry = charMap.get(name);
    if (!entry) {
      entry = {
        mentions: 0,
        speechMentions: 0,
        firstChapterIndex: chIdx,
        chapters: new Set(),
        female: 0,
        male: 0,
        snippets: [],
      };
      charMap.set(name, entry);
    }
    entry.mentions++;
    if (isSpeech) entry.speechMentions++;
    entry.chapters.add(chIdx);
    if (chIdx < entry.firstChapterIndex) entry.firstChapterIndex = chIdx;
    return entry;
  };

  for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
    const ch = chapters[chIdx]!;
    const text = ch.text || "";
    const chapterChars = new Set<string>();

    // 1. Speech verb extraction
    SPEECH_NAME_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SPEECH_NAME_RE.exec(text)) !== null) {
      let candidate = m[1]!;
      const stripped = candidate.replace(HONORIFIC_SUFFIX_RE, "");
      if (stripped.length >= 2 && stripped !== candidate && !STOP_NAMES.has(stripped)) {
        candidate = stripped;
      }
      if (STOP_NAMES.has(candidate) || isInvalidCharacterFragment(candidate)) continue;
      touchChar(candidate, chIdx, true);
      chapterChars.add(candidate);
    }

    // 1b. Japanese light-novel honorific extraction (e.g. "铃木辉同学", "贵明君", "春日社长")
    HONORIFIC_NAME_RE.lastIndex = 0;
    while ((m = HONORIFIC_NAME_RE.exec(text)) !== null) {
      const candidate = m[1]!;
      if (STOP_NAMES.has(candidate) || isInvalidCharacterFragment(candidate)) continue;
      touchChar(candidate, chIdx, false);
      chapterChars.add(candidate);
    }

    // 2. Unnamed descriptive role nouns (e.g. "女孩", "服务员") to help cross-chapter alias merging
    ROLE_NOUNS_RE.lastIndex = 0;
    while ((m = ROLE_NOUNS_RE.exec(text)) !== null) {
      const noun = m[1]!;
      touchChar(noun, chIdx, false);
    }

    // 3. Line-by-line appearance evidence + pronoun counts + location hints
    const lines = text.split(/\n+/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      if (APPEARANCE_LINE_RE.test(line)) {
        for (const name of chapterChars) {
          if (line.includes(name)) {
            const entry = charMap.get(name);
            if (entry && entry.snippets.length < 5) {
              entry.snippets.push(line.slice(0, 120));
            }
          }
        }
      }

      if (line.includes("她")) {
        for (const name of chapterChars) {
          if (line.includes(name)) charMap.get(name)!.female++;
        }
      }
      if (line.includes("他")) {
        for (const name of chapterChars) {
          if (line.includes(name)) charMap.get(name)!.male++;
        }
      }

      LOCATION_NOUN_RE.lastIndex = 0;
      let lm: RegExpExecArray | null;
      while ((lm = LOCATION_NOUN_RE.exec(line)) !== null) {
        const loc = lm[1]!;
        let le = locMap.get(loc);
        if (!le) {
          le = { mentions: 0, chapters: new Set(), times: new Set() };
          locMap.set(loc, le);
        }
        le.mentions++;
        le.chapters.add(chIdx);
        if (/夜|晚|凌晨|午夜|黑夜|路灯|月光/.test(line)) le.times.add("night");
        else if (/黄昏|傍晚|夕阳|余晖|日落/.test(line)) le.times.add("sunset");
        else le.times.add("day");
      }
    }

    // 4. Co-occurrence among strong named characters in chapter
    const strongNames = [...chapterChars].filter((n) => (charMap.get(n)?.speechMentions ?? 0) >= 1).slice(0, 12);
    for (let i = 0; i < strongNames.length; i++) {
      for (let j = i + 1; j < strongNames.length; j++) {
        const [a, b] = [strongNames[i]!, strongNames[j]!].sort();
        const key = `${a}__${b}`;
        coMap.set(key, (coMap.get(key) ?? 0) + 1);
      }
    }
  }

  const characterCandidates: PrescanCharacterCandidate[] = [...charMap.entries()]
    .map(([name, e]) => ({
      name,
      mentions: e.mentions,
      speechMentions: e.speechMentions,
      firstChapterIndex: e.firstChapterIndex,
      chapterIndices: [...e.chapters].sort((a, b) => a - b),
      genderHints: { female: e.female, male: e.male },
      appearanceSnippets: e.snippets,
    }))
    .sort((a, b) => (b.speechMentions * 3 + b.mentions) - (a.speechMentions * 3 + a.mentions))
    .slice(0, 35);

  const locationCandidates: PrescanLocationCandidate[] = [...locMap.entries()]
    .map(([name, e]) => ({
      name,
      mentions: e.mentions,
      chapterIndices: [...e.chapters].sort((a, b) => a - b),
      timeHints: (e.times.size > 0 ? [...e.times] : ["day"]) as Array<"day" | "sunset" | "night">,
    }))
    .sort((a, b) => b.mentions - a.mentions)
    .slice(0, 25);

  const coOccurrences = [...coMap.entries()]
    .map(([k, count]) => {
      const [a, b] = k.split("__");
      return { a: a!, b: b!, count };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  // Evenly sample representative excerpts from early / middle / late chapters
  const sampledExcerpts: Array<{ chapterIndex: number; title: string; excerpt: string }> = [];
  if (chapters.length > 0) {
    const sampleCount = Math.min(chapters.length, 6);
    const step = chapters.length <= sampleCount ? 1 : (chapters.length - 1) / (sampleCount - 1);
    const chosenIndices = new Set<number>();
    for (let i = 0; i < sampleCount; i++) {
      chosenIndices.add(Math.min(chapters.length - 1, Math.round(i * step)));
    }
    const perBudget = Math.max(600, Math.floor(maxSampleChars / chosenIndices.size));
    for (const idx of [...chosenIndices].sort((a, b) => a - b)) {
      const ch = chapters[idx]!;
      sampledExcerpts.push({
        chapterIndex: idx,
        title: ch.title || `第${idx + 1}章`,
        excerpt: (ch.text || "").slice(0, perBudget),
      });
    }
  }

  const lines: string[] = [];
  lines.push(`全书共 ${chapters.length} 章`);
  lines.push("【候选说话人/角色统计】");
  for (const c of characterCandidates.slice(0, 25)) {
    const gHint = c.genderHints.female > c.genderHints.male ? "女倾向" : c.genderHints.male > c.genderHints.female ? "男倾向" : "待确认";
    lines.push(
      `- ${c.name}: 发言线索=${c.speechMentions}, 总提及=${c.mentions}, 首现第${c.firstChapterIndex + 1}章, 跨章=${c.chapterIndices.length}章, ${gHint}` +
        (c.appearanceSnippets.length > 0 ? ` | 外貌句: ${c.appearanceSnippets[0]}` : ""),
    );
  }
  lines.push("【高频地点候选】");
  for (const l of locationCandidates.slice(0, 18)) {
    lines.push(`- ${l.name}: 提及=${l.mentions}, 时段=${l.timeHints.join("/")}`);
  }
  if (coOccurrences.length > 0) {
    lines.push("【高频共现角色对】");
    lines.push(coOccurrences.slice(0, 12).map((p) => `${p.a}+${p.b}(${p.count}章)`).join("，"));
  }

  return {
    statsSummary: lines.join("\n"),
    characterCandidates,
    locationCandidates,
    coOccurrences,
    sampledExcerpts,
  };
}
