import type { RenderAction } from "../step-engine/step-types.js";
import type { TextDisplay } from "../renderer/text-renderer.js";

export interface PlayerState {
  status: "idle" | "playing" | "paused" | "waiting" | "ended";
  currentSceneId: string | null;
  currentChapterId: string | null;
  currentStepIndex: number;
  totalSteps: number;
  autoPlay: boolean;
  autoPlayDelay: number;
  charactersOnScreen: Map<string, { expression?: string; position?: string; shotType?: string; scale?: number; emphasis?: string; enterEffect?: string }>;
  currentBackground: { id: string; label?: string; timeOfDay?: string; atmosphere?: string } | null;
  currentBgm: string | null;
  currentCameraEffect: string | null;
  lastAction: RenderAction | null;
  currentText: TextDisplay | null;
}

export function createPlayerState(): PlayerState {
  return {
    status: "idle",
    currentSceneId: null,
    currentChapterId: null,
    currentStepIndex: 0,
    totalSteps: 0,
    autoPlay: false,
    autoPlayDelay: 2000,
    charactersOnScreen: new Map(),
    currentBackground: null,
    currentBgm: null,
    currentCameraEffect: null,
    lastAction: null,
    currentText: null,
  };
}

