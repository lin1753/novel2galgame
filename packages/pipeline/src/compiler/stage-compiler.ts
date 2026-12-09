import type {
  BgmTrackId,
  CanonicalExpression,
  ShowStep,
  TimeOfDay,
  VNScript,
  VNStep,
  WorldBible,
} from "@novel2gal/core";
import { normalizeExpression } from "@novel2gal/agents";

export interface StageCompileOptions {
  worldBible?: WorldBible | null;
  sceneMood?: string;
  defaultTimeOfDay?: TimeOfDay;
  previousBgmTrack?: BgmTrackId | null;
  sceneTextHint?: string;
}

export interface StageCompileResult {
  script: VNScript;
  activeBgmTrack: BgmTrackId | null;
}

const TO_8_CANONICAL: Record<string, CanonicalExpression> = {
  neutral: "neutral",
  default: "neutral",
  normal: "neutral",
  calm: "neutral",
  casual: "neutral",
  relieved: "neutral",
  indifferent: "neutral",
  cold: "neutral",
  happy: "happy",
  smile: "happy",
  smiling: "happy",
  gentle: "happy",
  warm: "happy",
  friendly: "happy",
  cheerful: "happy",
  excited: "happy",
  joyful: "happy",
  delighted: "happy",
  laughing: "happy",
  smug: "happy",
  shy: "shy",
  blushing: "shy",
  embarrassed: "shy",
  bashful: "shy",
  angry: "angry",
  annoyed: "angry",
  furious: "angry",
  irritated: "angry",
  exasperated: "angry",
  indignant: "angry",
  sad: "sad",
  crying: "sad",
  sorrowful: "sad",
  downcast: "sad",
  melancholy: "sad",
  dejected: "sad",
  tearful: "sad",
  sobbing: "sad",
  weeping: "sad",
  surprised: "surprised",
  shocked: "surprised",
  amazed: "surprised",
  astonished: "surprised",
  startled: "surprised",
  stunned: "surprised",
  dazed: "surprised",
  speechless: "surprised",
  serious: "serious",
  stern: "serious",
  solemn: "serious",
  grave: "serious",
  determined: "serious",
  resolute: "serious",
  focused: "serious",
  firm: "serious",
  thinking: "serious",
  thoughtful: "serious",
  contemplative: "serious",
  pensive: "serious",
  worried: "worried",
  troubled: "worried",
  concerned: "worried",
  anxious: "worried",
  nervous: "worried",
  uneasy: "worried",
  fearful: "worried",
  afraid: "worried",
  scared: "worried",
  panicked: "worried",
  terrified: "worried",
};

export function toCanonical8Expression(raw?: string): CanonicalExpression {
  if (!raw) return "neutral";
  const key = raw.trim().toLowerCase();
  if (TO_8_CANONICAL[key]) return TO_8_CANONICAL[key]!;
  const m5 = normalizeExpression(raw).label.toLowerCase();
  return TO_8_CANONICAL[m5] ?? "neutral";
}

export function inferBgmTrack(mood?: string, textHint?: string): BgmTrackId {
  const combined = `${mood ?? ""} ${textHint ?? ""}`.toLowerCase();
  if (!combined.trim()) return "daily";
  if (/tense|conflict|争吵|危机|愤怒|紧张|危险|逼近|质问/.test(combined)) return "tense";
  if (/sad|grief|泪|哭|悲伤|离别|失落|雨夜|孤独/.test(combined)) return "sad";
  if (/romantic|confess|告白|心动|吻|暧昧|浪漫|脸红/.test(combined)) return "romantic";
  if (/mystery|mysterious|悬疑|秘密|陌生|奇怪|阴暗|深夜/.test(combined)) return "mysterious";
  if (/warm|gentle|温馨|回忆|温暖|微笑|陪伴|夕阳/.test(combined)) return "warm";
  return "daily";
}

const VALID_SHOT_TYPES = new Set<NonNullable<ShowStep["shotType"]>>([
  "full_body",
  "thigh",
  "waist",
  "bust",
  "closeup",
]);

const VALID_ENTER_EFFECTS = new Set<NonNullable<ShowStep["enterEffect"]>>([
  "none",
  "fade_in",
  "slide_in_left",
  "slide_in_right",
  "bounce",
]);

const ENTER_EFFECT_ALIASES: Record<string, NonNullable<ShowStep["enterEffect"]>> = {
  cut: "none",
  instant: "none",
  fade: "fade_in",
  dissolve: "fade_in",
  slide_left: "slide_in_left",
  slide_right: "slide_in_right",
};

export function normalizeEnterEffect(raw: unknown): ShowStep["enterEffect"] | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase();
  if (!key) return undefined;
  if (VALID_ENTER_EFFECTS.has(key as NonNullable<ShowStep["enterEffect"]>)) {
    return key as NonNullable<ShowStep["enterEffect"]>;
  }
  return ENTER_EFFECT_ALIASES[key];
}

const POSITION_SLOTS: Array<NonNullable<ShowStep["position"]>> = [
  "center",
  "left",
  "right",
  "left_far",
  "right_far",
];

function chooseOpenPosition(occupied: Set<string>): NonNullable<ShowStep["position"]> {
  if (occupied.size === 0) return "center";
  if (occupied.size === 1) {
    return occupied.has("left") || occupied.has("left_far") ? "right" : "left";
  }
  for (const pos of POSITION_SLOTS) {
    if (!occupied.has(pos)) return pos;
  }
  return "center";
}

/**
 * Deterministic Stage Compiler (StageCompiler):
 * 1. Normalizes all expressions to the 8 canonical labels.
 * 2. Strips `show`/`hide` for `cameo` characters; pins `supporting` to `"neutral"`.
 * 3. Ensures non-cameo speakers have an on-stage `show` in non-overlapping positions.
 * 4. Automatically applies Yuzusoft/DDLC focus/dim speaker highlighting (>=2 sprites on screen)
 *    and resets emphasis gently on pure narration.
 * 5. Enforces automatic `cameraEffect: "reset"` on background switch, 3 non-camera steps
 *    after zoom, and before scene end.
 * 6. Injects deduplicated scene BGM step from mood/hints.
 * 7. Re-indexes sequential `order` and deterministic `stepId`.
 */
export function compileStageScript(
  inputScript: VNScript,
  opts: StageCompileOptions = {},
): StageCompileResult {
  const worldBible = opts.worldBible ?? null;
  const charMeta = worldBible?.characters ?? {};
  const cameoSet = new Set<string>();
  const supportingSet = new Set<string>();
  for (const c of Object.values(charMeta)) {
    if (c.roleTier === "cameo") cameoSet.add(c.characterId);
    else if (c.roleTier === "supporting") supportingSet.add(c.characterId);
  }

  interface OnStageEntry {
    characterId: string;
    expression: CanonicalExpression;
    position: NonNullable<ShowStep["position"]>;
    shotType?: ShowStep["shotType"];
    emphasis: "normal" | "focus" | "dim";
  }

  const onStage = new Map<string, OnStageEntry>();
  const outSteps: VNStep[] = [];
  let seq = 0;
  const nextStepId = (tag = "c") => `step_${inputScript.sceneId}_${tag}_${String(seq++).padStart(4, "0")}`;

  // Track active camera zoom state for reset guard
  let cameraZoomActive = false;
  let stepsSinceZoom = 0;

  // Determine scene mood BGM & inject once after initial bg
  const desiredTrack = inferBgmTrack(
    opts.sceneMood,
    opts.sceneTextHint ??
      inputScript.steps
        .slice(0, 8)
        .map((s: any) => s.text || s.backgroundLabel || "")
        .join(" "),
  );
  let activeBgmTrack: BgmTrackId | null = opts.previousBgmTrack ?? null;
  let bgmHandled = false;

  const maybeInjectBgmAfterBg = () => {
    if (bgmHandled) return;
    bgmHandled = true;
    if (desiredTrack && desiredTrack !== activeBgmTrack) {
      outSteps.push({
        stepId: nextStepId("bgm"),
        type: "bgm",
        order: 0,
        trackId: desiredTrack,
        fadeMs: 1000,
      });
      activeBgmTrack = desiredTrack;
    }
  };

  const emitCameraReset = (sourceUnitIds: string[] = []) => {
    if (!cameraZoomActive) return;
    outSteps.push({
      stepId: nextStepId("camrst"),
      type: "transition",
      order: 0,
      name: "dissolve",
      cameraEffect: "reset",
      sourceUnitIds,
    });
    cameraZoomActive = false;
    stepsSinceZoom = 0;
  };

  const pushOrMergeTrailingShow = (
    cid: string,
    st: OnStageEntry,
    targetEmphasis: "normal" | "focus" | "dim",
  ) => {
    for (let i = outSteps.length - 1; i >= 0; i--) {
      const prevStep = outSteps[i] as any;
      if (prevStep.type !== "show") break;
      if (prevStep.characterId === cid) {
        prevStep.emphasis = targetEmphasis;
        return;
      }
    }
    outSteps.push({
      stepId: nextStepId("emp"),
      type: "show",
      order: 0,
      characterId: cid,
      expression: st.expression,
      position: st.position,
      ...(st.shotType ? { shotType: st.shotType } : {}),
      emphasis: targetEmphasis,
    });
  };

  const applyFocusRotation = (activeSpeakerId: string | null) => {
    if (onStage.size < 2) {
      // Single character on screen stays crisp "focus" when speaking, "normal" on narration
      for (const [cid, st] of onStage.entries()) {
        const targetEmphasis: "normal" | "focus" =
          activeSpeakerId && cid === activeSpeakerId ? "focus" : "normal";
        if (st.emphasis !== targetEmphasis) {
          st.emphasis = targetEmphasis;
          pushOrMergeTrailingShow(cid, st, targetEmphasis);
        }
      }
      return;
    }

    // >= 2 characters on stage: active speaker gets focus; all listeners get dim; narration resets to normal
    for (const [cid, st] of onStage.entries()) {
      const targetEmphasis: "normal" | "focus" | "dim" = activeSpeakerId
        ? cid === activeSpeakerId
          ? "focus"
          : "dim"
        : "normal";
      if (st.emphasis !== targetEmphasis) {
        st.emphasis = targetEmphasis;
        pushOrMergeTrailingShow(cid, st, targetEmphasis);
      }
    }
  };

  for (const rawStep of inputScript.steps) {
    const step = structuredClone(rawStep) as any;

    if (step.type === "bg") {
      emitCameraReset();
      onStage.clear();
      if (!step.timeOfDay && opts.defaultTimeOfDay) {
        step.timeOfDay = opts.defaultTimeOfDay;
      }
      if (!step.atmosphere) {
        step.atmosphere = "normal";
      }
      outSteps.push(step);
      maybeInjectBgmAfterBg();
      continue;
    }

    if (step.type === "bgm") {
      activeBgmTrack = step.trackId;
      bgmHandled = true;
      outSteps.push(step);
      continue;
    }

    if (step.type === "hide") {
      const cid = step.characterId as string;
      if (!cid || cameoSet.has(cid) || !onStage.has(cid)) continue;
      onStage.delete(cid);
      outSteps.push(step);
      continue;
    }

    if (step.type === "show") {
      const cid = step.characterId as string;
      if (!cid || cameoSet.has(cid)) continue;

      const expr: CanonicalExpression = supportingSet.has(cid)
        ? "neutral"
        : toCanonical8Expression(step.expression);

      const prev = onStage.get(cid);
      let pos: NonNullable<ShowStep["position"]> | undefined = step.position;
      if (pos && !POSITION_SLOTS.includes(pos)) pos = undefined;
      if (!pos) {
        if (prev) {
          pos = prev.position;
        } else {
          const occupied = new Set(Array.from(onStage.values()).map((s) => s.position));
          pos = chooseOpenPosition(occupied);
        }
      }

      // Avoid emitting two characters stacked on exact same position slot when adding a new one
      if (!prev) {
        const collision = Array.from(onStage.values()).some((s) => s.position === pos);
        if (collision) {
          const occupied = new Set(Array.from(onStage.values()).map((s) => s.position));
          pos = chooseOpenPosition(occupied);
        }
      }

      const normalizedShot =
        typeof step.shotType === "string" && VALID_SHOT_TYPES.has(step.shotType as NonNullable<ShowStep["shotType"]>)
          ? (step.shotType as NonNullable<ShowStep["shotType"]>)
          : undefined;
      const normalizedEnter = normalizeEnterEffect(step.enterEffect);

      const nextEntry: OnStageEntry = {
        characterId: cid,
        expression: expr,
        position: pos,
        shotType: normalizedShot ?? prev?.shotType,
        emphasis: "normal",
      };
      onStage.set(cid, nextEntry);

      const sanitizedShow: Record<string, unknown> = {
        ...step,
        characterId: cid,
        expression: expr,
        position: pos,
        emphasis: "normal",
      };
      if (normalizedShot) sanitizedShow.shotType = normalizedShot;
      else delete sanitizedShow.shotType;
      if (normalizedEnter) sanitizedShow.enterEffect = normalizedEnter;
      else delete sanitizedShow.enterEffect;

      outSteps.push(sanitizedShow as unknown as VNStep);
      continue;
    }

    if (step.type === "transition") {
      if (step.cameraEffect === "zoom_in_slow" || step.cameraEffect === "zoom_punch") {
        cameraZoomActive = true;
        stepsSinceZoom = 0;
      } else if (step.cameraEffect === "reset") {
        cameraZoomActive = false;
        stepsSinceZoom = 0;
      }
      outSteps.push(step);
      continue;
    }

    if (step.type === "say") {
      const cid = step.characterId as string | undefined;
      if (cid && cid !== "unknown" && cid !== "旁白" && !cameoSet.has(cid)) {
        if (!onStage.has(cid)) {
          const occupied = new Set(Array.from(onStage.values()).map((s) => s.position));
          const pos = chooseOpenPosition(occupied);
          onStage.set(cid, {
            characterId: cid,
            expression: "neutral",
            position: pos,
            emphasis: "focus",
          });
          outSteps.push({
            stepId: nextStepId("auto"),
            type: "show",
            order: 0,
            characterId: cid,
            expression: "neutral",
            position: pos,
            emphasis: "focus",
            sourceUnitIds: [],
          });
        }
        applyFocusRotation(cid);
      } else if (cid && cameoSet.has(cid)) {
        // Ensure cameo displayName stays populated even with no sprite
        if (!step.displayName && charMeta[cid]?.canonicalName) {
          step.displayName = charMeta[cid]!.canonicalName;
        }
        applyFocusRotation(null);
      }

      if (!bgmHandled) maybeInjectBgmAfterBg();
      outSteps.push(step);
      if (cameraZoomActive) {
        stepsSinceZoom++;
        if (stepsSinceZoom >= 3) emitCameraReset();
      }
      continue;
    }

    if (step.type === "narration" || step.type === "scene_description") {
      applyFocusRotation(null);
      if (!bgmHandled) maybeInjectBgmAfterBg();
      outSteps.push(step);
      if (cameraZoomActive) {
        stepsSinceZoom++;
        if (stepsSinceZoom >= 3) emitCameraReset();
      }
      continue;
    }

    if (step.type === "thought" || step.type === "action") {
      if (!bgmHandled) maybeInjectBgmAfterBg();
      outSteps.push(step);
      if (cameraZoomActive) {
        stepsSinceZoom++;
        if (stepsSinceZoom >= 3) emitCameraReset();
      }
      continue;
    }

    outSteps.push(step);
  }

  // Always reset dangling zoom before scene exit
  emitCameraReset();

  // Re-index sequential orders & ensure unique deterministic stepIds
  const seenIds = new Set<string>();
  outSteps.forEach((st: any, idx: number) => {
    st.order = idx;
    if (!st.stepId || seenIds.has(st.stepId)) {
      st.stepId = `step_${inputScript.sceneId}_${String(idx).padStart(4, "0")}`;
    }
    seenIds.add(st.stepId);
  });

  return {
    script: {
      ...inputScript,
      steps: outSteps,
    },
    activeBgmTrack,
  };
}
