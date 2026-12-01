import { describe, it, expect } from "vitest";
import { VNScriptSchema, IR_VERSION, validateIR } from "../index.js";

describe("VN Script IR v1.2 schema (backward-compatible extension)", () => {
  it("supports bgm step, cameraEffect=reset, and BgStep timeOfDay/atmosphere", () => {
    expect(IR_VERSION).toBe("1.2");
    const sample = {
      sceneId: "ch1_scene_0001",
      chapterId: "ch1",
      mappingMode: "standard" as const,
      steps: [
        {
          stepId: "s0",
          type: "bg" as const,
          order: 0,
          backgroundId: "cafe_interior",
          backgroundLabel: "街角咖啡馆",
          timeOfDay: "night" as const,
          atmosphere: "rain" as const,
        },
        {
          stepId: "s1",
          type: "bgm" as const,
          order: 1,
          trackId: "romantic" as const,
          fadeMs: 1000,
        },
        {
          stepId: "s2",
          type: "transition" as const,
          order: 2,
          name: "dissolve",
          cameraEffect: "reset" as const,
        },
      ],
    };

    const parsed = VNScriptSchema.safeParse(sample);
    expect(parsed.success).toBe(true);
    const val = validateIR(sample);
    expect(val.valid).toBe(true);
  });
});
