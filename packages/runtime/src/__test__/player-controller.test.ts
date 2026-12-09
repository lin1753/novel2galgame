import { describe, it, expect } from "vitest";
import type { VNScript } from "@novel2gal/core";
import { PlayerController } from "../player/player-controller.js";

const SAMPLE_SCRIPT: VNScript = {
  sceneId: "sc1",
  chapterId: "ch1",
  mappingMode: "standard",
  steps: [
    { stepId: "s0", order: 0, type: "bg", backgroundId: "kagoshima_street", backgroundLabel: "鹿儿岛街道", timeOfDay: "day" },
    { stepId: "s1", order: 1, type: "show", characterId: "char_akari", expression: "happy", position: "center", shotType: "bust", scale: 1.35 },
    { stepId: "s2", order: 2, type: "say", characterId: "char_akari", displayName: "明里", text: "第一句台词。" },
    { stepId: "s3", order: 3, type: "transition", name: "fade", cameraEffect: "zoom_in_slow" },
    { stepId: "s4", order: 4, type: "transition", name: "dissolve" },
    { stepId: "s5", order: 5, type: "say", characterId: "char_akari", displayName: "明里", text: "第二句台词。" },
  ],
};

describe("PlayerController goToStep/advance/goBack & v1.2 fields", () => {
  it("goToStep(0) + advance() renders #1 bg immediately instead of falling back to null", () => {
    const ctrl = new PlayerController(SAMPLE_SCRIPT);
    ctrl.goToStep(0);
    expect(ctrl.getState().currentBackground).toBeNull();
    ctrl.advance();
    expect(ctrl.getState().currentBackground).toEqual({
      id: "kagoshima_street",
      label: "鹿儿岛街道",
      timeOfDay: "day",
    });
  });

  it("preserves character scale and active cameraEffect across plain transitions", () => {
    const ctrl = new PlayerController(SAMPLE_SCRIPT);
    ctrl.goToStep(4);
    ctrl.advance();
    const st = ctrl.getState();
    expect(st.charactersOnScreen.get("char_akari")?.scale).toBe(1.35);
    expect(st.currentCameraEffect).toBe("zoom_in_slow");
  });

  it("goBack() returns action aligned with the rebuilt state", () => {
    const ctrl = new PlayerController(SAMPLE_SCRIPT);
    ctrl.advance(); // 0
    ctrl.advance(); // 1
    ctrl.advance(); // 2 (first dialogue)
    ctrl.advance(); // 3
    ctrl.advance(); // 4
    ctrl.advance(); // 5 (second dialogue)
    expect(ctrl.getState().currentText?.text).toBe("第二句台词。");

    const backAction = ctrl.goBack();
    expect(ctrl.getState().currentStepIndex).toBe(5);
    expect(ctrl.getState().currentText?.text).toBe("第一句台词。");
    expect(backAction?.type).toBe("transition");
  });
});
