import type { VNScript } from "@novel2gal/core";
import type { RenderAction } from "../step-engine/step-types.js";
import type { PlayerState } from "./player-state.js";
import { createPlayerState } from "./player-state.js";
import { executeStep } from "../step-engine/execute-step.js";

export class PlayerController {
  private script: VNScript | null = null;
  private state: PlayerState;

  constructor(script?: VNScript) {
    this.state = createPlayerState();
    if (script) {
      this.loadScript(script);
    }
  }

  loadScript(script: VNScript): void {
    this.script = script;
    this.state = createPlayerState();
    this.state.currentSceneId = script.sceneId;
    this.state.currentChapterId = script.chapterId;
    this.state.totalSteps = script.steps.length;
    this.state.status = script.steps.length > 0 ? "playing" : "ended";
  }

  getCurrentStep() {
    if (!this.script || this.state.currentStepIndex >= this.script.steps.length) return null;
    return this.script.steps[this.state.currentStepIndex];
  }

  getCurrentRenderAction(): RenderAction | null {
    const step = this.getCurrentStep();
    if (!step) return null;
    return executeStep(step);
  }

  advance(): { action: RenderAction | null; autoWait: boolean } {
    if (!this.script || this.state.status === "ended") {
      return { action: null, autoWait: false };
    }

    const step = this.script.steps[this.state.currentStepIndex];
    if (!step) {
      this.state.status = "ended";
      return { action: null, autoWait: false };
    }

    const action = executeStep(step);
    this.applyAction(action);
    this.state.lastAction = action;
    this.state.currentStepIndex++;

    if (this.state.currentStepIndex >= this.script.steps.length) {
      this.state.status = "ended";
    }

    const autoWait = action.type === "wait" || action.type === "transition" || action.type === "setBgm";
    return { action, autoWait };
  }

  goBack(): RenderAction | null {
    if (!this.script || this.state.currentStepIndex <= 0) return null;

    const targetIndex = this.state.currentStepIndex - 1;
    // Replay [0, targetIndex) so getState() and lastAction reflect the exact state after stepping back
    this.rebuildStateToIndex(targetIndex);
    this.state.currentStepIndex = targetIndex;
    this.state.status = "playing";

    return this.state.lastAction;
  }

  goToStep(index: number): RenderAction | null {
    if (!this.script || index < 0 || index >= this.script.steps.length) return null;

    this.rebuildStateToIndex(index);
    this.state.currentStepIndex = index;
    this.state.status = "playing";

    const step = this.script.steps[index];
    return step ? executeStep(step) : null;
  }

  getState(): PlayerState {
    return this.state;
  }

  setAutoPlay(enabled: boolean, delay?: number): void {
    this.state.autoPlay = enabled;
    if (delay !== undefined) {
      this.state.autoPlayDelay = delay;
    }
  }

  private applyAction(action: RenderAction): void {
    switch (action.type) {
      case "setBackground":
        this.state.currentBackground = {
          id: action.id,
          label: action.label,
          ...(action.timeOfDay ? { timeOfDay: action.timeOfDay } : {}),
          ...(action.atmosphere ? { atmosphere: action.atmosphere } : {}),
        };
        break;
      case "showCharacter": {
        const prev = this.state.charactersOnScreen.get(action.id) ?? {};
        this.state.charactersOnScreen.set(action.id, {
          ...prev,
          ...(action.expression !== undefined ? { expression: action.expression } : {}),
          ...(action.position !== undefined ? { position: action.position } : {}),
          ...(action.shotType !== undefined ? { shotType: action.shotType } : {}),
          ...(action.scale !== undefined ? { scale: action.scale } : {}),
          ...(action.emphasis !== undefined ? { emphasis: action.emphasis } : {}),
          ...(action.enterEffect !== undefined ? { enterEffect: action.enterEffect } : {}),
        });
        break;
      }
      case "hideCharacter":
        this.state.charactersOnScreen.delete(action.id);
        break;
      case "showNarration":
        this.state.currentText = { mode: "narration", text: action.text };
        break;
      case "showDialogue":
        this.state.currentText = { mode: "dialogue", text: action.text, characterId: action.characterId, displayName: action.displayName };
        break;
      case "showThought":
        this.state.currentText = { mode: "thought", text: action.text, characterId: action.characterId, displayName: action.displayName };
        break;
      case "setBgm":
        this.state.currentBgm =
          action.trackId === "stop" || action.trackId === "none" ? null : action.trackId;
        break;
      case "transition":
        if (action.cameraEffect === "reset" || action.cameraEffect === "none") {
          this.state.currentCameraEffect = null;
        } else if (action.cameraEffect !== undefined && action.cameraEffect !== null) {
          this.state.currentCameraEffect = action.cameraEffect;
        }
        break;
      default:
        break;
    }
  }

  private rebuildStateToIndex(targetIndex: number): void {
    if (!this.script) return;

    const fresh = createPlayerState();
    fresh.currentSceneId = this.script.sceneId;
    fresh.currentChapterId = this.script.chapterId;
    fresh.totalSteps = this.script.steps.length;
    fresh.autoPlay = this.state.autoPlay;
    fresh.autoPlayDelay = this.state.autoPlayDelay;

    this.state = fresh;

    for (let i = 0; i < targetIndex; i++) {
      const action = executeStep(this.script.steps[i]);
      this.applyAction(action);
      this.state.lastAction = action;
    }

    this.state.status = "playing";
  }
}
