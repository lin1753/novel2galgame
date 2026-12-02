import type { NarrativeUnitType, WorldBible } from "@novel2gal/core";

export interface SplitUnitDraft {
  unitId: string;
  chapterId: string;
  order: number;
  originalText: string;
  suggestedType: NarrativeUnitType;
  rawStart: number;
  rawEnd: number;
  confidence: number;
  preAttributedSpeakerId?: string;
  preAttributedActorId?: string;
  preAttributedName?: string;
  attributionSource?: "rule";
}

interface CharMatcher {
  characterId: string;
  canonicalName: string;
  aliasesByLength: string[];
}

const SPEECH_TAG_VERB_RE =
  /^(?:他|她|[一-龥]{1,4})?.*?(?:说|道|问|笑|叹|喊|叫|嘀咕|回|答|喃喃|冷哼|开口|接话|低语|轻声|冷冷|淡淡|笑着|皱眉|挑眉|顿了顿)/;

const NON_ACTION_PURE_NARRATION_RE = /^(?:其实|原来|后来|于是|但是|然而|不过|因为|所以|大约|此时|那时)/;

function buildCharMatchers(worldBible?: WorldBible | null): {
  list: CharMatcher[];
  allNamesSorted: Array<{ name: string; characterId: string; canonicalName: string }>;
} {
  if (!worldBible?.characters) return { list: [], allNamesSorted: [] };
  const list: CharMatcher[] = [];
  const flat: Array<{ name: string; characterId: string; canonicalName: string }> = [];
  for (const c of Object.values(worldBible.characters)) {
    const aliases = Array.from(new Set([c.canonicalName, ...(c.aliases ?? [])].filter((a) => a && a.length >= 2)));
    aliases.sort((a, b) => b.length - a.length);
    list.push({ characterId: c.characterId, canonicalName: c.canonicalName, aliasesByLength: aliases });
    for (const name of aliases) {
      flat.push({ name, characterId: c.characterId, canonicalName: c.canonicalName });
    }
  }
  flat.sort((a, b) => b.name.length - a.name.length);
  return { list, allNamesSorted: flat };
}

function matchUniqueCharacter(
  text: string,
  allNamesSorted: Array<{ name: string; characterId: string; canonicalName: string }>,
): { characterId: string; canonicalName: string } | null {
  if (!text) return null;
  const matchedIds = new Set<string>();
  let winner: { characterId: string; canonicalName: string } | null = null;
  let masked = text;
  for (const item of allNamesSorted) {
    if (masked.includes(item.name)) {
      matchedIds.add(item.characterId);
      if (!winner) winner = { characterId: item.characterId, canonicalName: item.canonicalName };
      masked = masked.split(item.name).join(" ");
      if (matchedIds.size > 1) return null; // Ambiguous multiple characters in same tag
    }
  }
  return matchedIds.size === 1 ? winner : null;
}

/** Split narration paragraphs longer than 65 chars along Chinese sentence stops into 30~65 char chunks. */
export function splitLongNarration(text: string, maxLen = 65): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const sentences = trimmed.split(/(?<=[。！？；])/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length <= 1) {
    // Hard fallback on commas if a single mega-sentence exceeds maxLen * 1.4
    if (trimmed.length > Math.round(maxLen * 1.4)) {
      const clauses = trimmed.split(/(?<=[，,])/).map((s) => s.trim()).filter(Boolean);
      const out: string[] = [];
      let buf = "";
      for (const c of clauses) {
        if (buf.length + c.length > maxLen && buf.length >= 25) {
          out.push(buf);
          buf = c;
        } else {
          buf += c;
        }
      }
      if (buf) out.push(buf);
      return out;
    }
    return [trimmed];
  }

  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (buf.length > 0 && buf.length + s.length > maxLen) {
      out.push(buf);
      buf = s;
    } else {
      buf += s;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/**
 * Normalize outer dialogue quotes cleanly while preserving inner content.
 */
function cleanQuoteSegment(raw: string): string {
  const t = raw.trim();
  if (
    (t.startsWith("“") && t.endsWith("”")) ||
    (t.startsWith("「") && t.endsWith("」")) ||
    (t.startsWith("『") && t.endsWith("』")) ||
    (t.startsWith('"') && t.endsWith('"'))
  ) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function cleanActionTag(raw: string): string {
  return raw
    .trim()
    .replace(/^[，,：:\s]+/, "")
    .replace(/[：:,，\s]+$/, "");
}

function isLikelySpeechTag(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && t.length <= 40 && SPEECH_TAG_VERB_RE.test(t) && !NON_ACTION_PURE_NARRATION_RE.test(t);
}

/**
 * Deterministic 0-token Chinese quote-stack splitter & speech-tag stripper.
 * Splits `"台词。"她低头小声说。` into clean `action` + pure `dialogue`, splits >65-char
 * narration along sentence stops, and pre-attributes unambiguous speakers from WorldBible.
 */
export function splitChapterDeterministically(
  chapterId: string,
  chapterText: string,
  worldBible?: WorldBible | null,
): SplitUnitDraft[] {
  const results: SplitUnitDraft[] = [];
  const { allNamesSorted } = buildCharMatchers(worldBible);

  const pushUnit = (
    originalText: string,
    suggestedType: NarrativeUnitType,
    rawStart: number,
    rawEnd: number,
    attrs?: { speakerId?: string; actorId?: string; name?: string },
  ) => {
    const clean = originalText.trim();
    if (!clean) return;
    const order = results.length;
    results.push({
      unitId: `unit_${chapterId.replace(/^.*?chapter_/, "").replace(/[^a-zA-Z0-9_]/g, "")}_${String(order).padStart(4, "0")}`,
      chapterId,
      order,
      originalText: clean,
      suggestedType,
      rawStart,
      rawEnd,
      confidence: attrs?.speakerId || attrs?.actorId ? 0.92 : 0.85,
      ...(attrs?.speakerId ? { preAttributedSpeakerId: attrs.speakerId, attributionSource: "rule" as const } : {}),
      ...(attrs?.actorId ? { preAttributedActorId: attrs.actorId, attributionSource: "rule" as const } : {}),
      ...(attrs?.name ? { preAttributedName: attrs.name } : {}),
    });
  };

  // Walk paragraphs tracking offsets
  const lines = chapterText.split(/\r?\n/);
  let cursor = 0;
  let seenFirstNonEmpty = false;

  for (const rawLine of lines) {
    const lineLen = rawLine.length;
    const lineStart = cursor;
    cursor += lineLen + 1;
    const line = rawLine.trim();
    if (!line) continue;
    if (!seenFirstNonEmpty) {
      seenFirstNonEmpty = true;
      if (/^第[零一二三四五六七八九十百千万0-9]+[章节回卷部篇](?:[\s：:·\-—].{0,25})?$/.test(line)) {
        continue;
      }
    }

    // Pairwise quote scan using quote-pair stack
    const segments: Array<{ kind: "quote" | "text"; text: string; start: number; end: number }> = [];
    const quotePairs: Record<string, string> = { "“": "”", "「": "」", "『": "』" };
    let idx = 0;
    let textStart = 0;

    while (idx < line.length) {
      const ch = line[idx]!;
      const closeChar = quotePairs[ch];
      if (closeChar) {
        if (idx > textStart) {
          segments.push({
            kind: "text",
            text: line.slice(textStart, idx),
            start: lineStart + textStart,
            end: lineStart + idx,
          });
        }
        const closeIdx = line.indexOf(closeChar, idx + 1);
        if (closeIdx !== -1) {
          segments.push({
            kind: "quote",
            text: line.slice(idx, closeIdx + 1),
            start: lineStart + idx,
            end: lineStart + closeIdx + 1,
          });
          idx = closeIdx + 1;
          textStart = idx;
          continue;
        }
      }
      idx++;
    }
    if (textStart < line.length) {
      segments.push({
        kind: "text",
        text: line.slice(textStart),
        start: lineStart + textStart,
        end: lineStart + line.length,
      });
    }

    // Keep short inline proper-noun/emphasis quotes (e.g. `落在“萧灼”两个字上。`) merged into surrounding narration
    const normalizedSegments: typeof segments = [];
    for (const seg of segments) {
      if (seg.kind === "quote") {
        const inner = cleanQuoteSegment(seg.text);
        const prev = normalizedSegments[normalizedSegments.length - 1];
        const prevEndsSpeechIntro =
          prev?.kind === "text" &&
          (/[：:]\s*$/.test(prev.text) || isLikelySpeechTag(cleanActionTag(prev.text)));
        const hasSentencePunct = /[。！？…—~～!?.]$/.test(inner);
        const isInlineTerm =
          inner.length <= 10 &&
          !hasSentencePunct &&
          line !== seg.text &&
          !prevEndsSpeechIntro;
        if (isInlineTerm) {
          if (prev && prev.kind === "text") {
            prev.text += seg.text;
            prev.end = seg.end;
          } else {
            normalizedSegments.push({ kind: "text", text: seg.text, start: seg.start, end: seg.end });
          }
          continue;
        }
      }
      const prev = normalizedSegments[normalizedSegments.length - 1];
      if (seg.kind === "text" && prev && prev.kind === "text") {
        prev.text += seg.text;
        prev.end = seg.end;
      } else {
        normalizedSegments.push({ ...seg });
      }
    }

    // No quotes in paragraph -> pure narration / action with >65-char sentence splitting
    if (!normalizedSegments.some((s) => s.kind === "quote")) {
      for (const chunk of splitLongNarration(line, 65)) {
        const matched = matchUniqueCharacter(chunk, allNamesSorted);
        pushUnit(chunk, "narration", lineStart, lineStart + lineLen, matched ? { actorId: matched.characterId, name: matched.canonicalName } : undefined);
      }
      continue;
    }

    // Paragraph contains quotes: detect speech tags adjacent to quotes and strip into clean action + dialogue
    for (let sIdx = 0; sIdx < normalizedSegments.length; sIdx++) {
      const seg = normalizedSegments[sIdx]!;
      if (seg.kind === "quote") {
        const inner = cleanQuoteSegment(seg.text);
        if (!inner) continue;

        // Check preceding or following text segment for unambiguous speech-tag character attribution
        const prevSeg = sIdx > 0 && normalizedSegments[sIdx - 1]?.kind === "text" ? normalizedSegments[sIdx - 1] : undefined;
        const nextSeg = sIdx + 1 < normalizedSegments.length && normalizedSegments[sIdx + 1]?.kind === "text" ? normalizedSegments[sIdx + 1] : undefined;
        const preSpeaker =
          (prevSeg ? matchUniqueCharacter(prevSeg.text, allNamesSorted) : null) ??
          (nextSeg ? matchUniqueCharacter(nextSeg.text, allNamesSorted) : null);

        // If next segment is a trailing speech tag (e.g. `“台词。”她低头说。`), emit clean action first, then pure dialogue
        const nextClean = nextSeg ? cleanActionTag(nextSeg.text) : "";
        if (nextSeg && nextClean && isLikelySpeechTag(nextClean)) {
          const actionText = /[。！？]$/.test(nextClean) ? nextClean : `${nextClean}。`;
          const actor = matchUniqueCharacter(actionText, allNamesSorted) ?? preSpeaker;
          pushUnit(actionText, "action", nextSeg.start, nextSeg.end, actor ? { actorId: actor.characterId, name: actor.canonicalName } : undefined);
          pushUnit(
            `“${inner}”`,
            "dialogue",
            seg.start,
            seg.end,
            (actor ?? preSpeaker) ? { speakerId: (actor ?? preSpeaker)!.characterId, name: (actor ?? preSpeaker)!.canonicalName } : undefined,
          );
          sIdx++; // Consume trailing speech tag already emitted
          continue;
        }

        pushUnit(
          `“${inner}”`,
          "dialogue",
          seg.start,
          seg.end,
          preSpeaker ? { speakerId: preSpeaker.characterId, name: preSpeaker.canonicalName } : undefined,
        );
      } else {
        const cleaned = cleanActionTag(seg.text);
        if (!cleaned) continue;
        const nextIsQuote = normalizedSegments[sIdx + 1]?.kind === "quote";
        if (nextIsQuote && isLikelySpeechTag(cleaned)) {
          const actionText = /[。！？]$/.test(cleaned) ? cleaned : `${cleaned}。`;
          const actor = matchUniqueCharacter(actionText, allNamesSorted);
          pushUnit(actionText, "action", seg.start, seg.end, actor ? { actorId: actor.characterId, name: actor.canonicalName } : undefined);
        } else {
          for (const chunk of splitLongNarration(cleaned, 65)) {
            pushUnit(chunk, "narration", seg.start, seg.end);
          }
        }
      }
    }
  }

  return results;
}
