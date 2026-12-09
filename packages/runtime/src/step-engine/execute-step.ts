import type { VNStep } from "@novel2gal/core";
import type { RenderAction } from "./step-types.js";

export function executeStep(step: VNStep): RenderAction {
  switch (step.type) {
    case "bg": {
      const s = step as any;
      return {
        type: "setBackground",
        id: s.backgroundId,
        label: s.backgroundLabel,
        ...(s.timeOfDay ? { timeOfDay: s.timeOfDay } : {}),
        ...(s.atmosphere ? { atmosphere: s.atmosphere } : {}),
      };
    }
    case "show":
      return {
        type: "showCharacter",
        id: step.characterId,
        expression: step.expression,
        position: step.position,
        shotType: step.shotType,
        scale: step.scale,
        emphasis: step.emphasis,
        enterEffect: step.enterEffect,
      };
    case "hide":
      return { type: "hideCharacter", id: step.characterId };
    case "narration":
      return { type: "showNarration", text: step.text };
    case "say":
      return { type: "showDialogue", characterId: step.characterId, displayName: step.displayName, text: step.text };
    case "thought":
      return { type: "showThought", characterId: step.characterId, displayName: step.displayName, text: step.text };
    case "pause":
      return { type: "wait", durationMs: step.durationMs ?? 1000 };
    case "transition":
      return { type: "transition", name: step.name ?? undefined, cameraEffect: step.cameraEffect ?? undefined };
    case "bgm": {
      const s = step as any;
      return {
        type: "setBgm",
        trackId: s.trackId ?? "stop",
        ...(s.fadeMs !== undefined ? { fadeMs: s.fadeMs } : {}),
      };
    }
    case "scene_description":
      // IR v1.1: environmental description reads as narration to the player
      return { type: "showNarration", text: (step as { text?: string }).text ?? "" };
    case "action":
      // IR v1.1: character action line — rendered as narration (italic
      // styling is the player layer's concern)
      return { type: "showNarration", text: (step as { text?: string }).text ?? "" };
    default:
      // Unknown step types are tolerated by validation (warning-level) —
      // a no-op action keeps the player from crashing on action.type
      return { type: "wait", durationMs: 0 };
  }
}
