import type {
  VNStep,
  BgStep,
  ShowStep,
  HideStep,
  NarrationStep,
  SayStep,
  ThoughtStep,
  PauseStep,
  TransitionStep,
  BgmStep,
} from "@novel2gal/core";

export type RenderAction =
  | { type: "setBackground"; id: string; label?: string; timeOfDay?: string; atmosphere?: string }
  | { type: "showCharacter"; id: string; expression?: string; position?: "left_far" | "left" | "center" | "right" | "right_far"; shotType?: string; scale?: number; emphasis?: string; enterEffect?: string }
  | { type: "hideCharacter"; id: string }
  | { type: "showNarration"; text: string }
  | { type: "showDialogue"; characterId?: string; displayName?: string; text: string }
  | { type: "showThought"; characterId?: string; displayName?: string; text: string }
  | { type: "wait"; durationMs: number }
  | { type: "transition"; name?: string; cameraEffect?: string }
  | { type: "setBgm"; trackId: string; fadeMs?: number };

export type {
  VNStep,
  BgStep,
  ShowStep,
  HideStep,
  NarrationStep,
  SayStep,
  ThoughtStep,
  PauseStep,
  TransitionStep,
  BgmStep,
} from "@novel2gal/core";
