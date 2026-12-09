import { describe, it, expect } from "vitest";
import type { VNScript, WorldBible } from "@novel2gal/core";
import { validateIR } from "@novel2gal/ir";
import { compileStageScript, toCanonical8Expression } from "../stage-compiler.js";

const BIBLE: WorldBible = {
  version: "2.0",
  projectId: "p1",
  genre: "modern",
  artStyleKey: "modern-2d-galgame",
  characters: {
    char_a: {
      characterId: "char_a",
      canonicalName: "林晓",
      aliases: [],
      roleTier: "protagonist",
      gender: "female",
      ageGroup: "young_adult",
      personaSummary: "女主",
    },
    char_b: {
      characterId: "char_b",
      canonicalName: "周明",
      aliases: [],
      roleTier: "main",
      gender: "male",
      ageGroup: "young_adult",
      personaSummary: "男主",
    },
    char_sup: {
      characterId: "char_sup",
      canonicalName: "同事",
      aliases: [],
      roleTier: "supporting",
      gender: "female",
      ageGroup: "young_adult",
      personaSummary: "配角",
    },
    char_cam: {
      characterId: "char_cam",
      canonicalName: "路人甲",
      aliases: [],
      roleTier: "cameo",
      gender: "male",
      ageGroup: "young_adult",
      personaSummary: "龙套",
    },
  },
  locations: {},
  updatedAt: "2026-12-01T00:00:00Z",
};

describe("StageCompiler (Phase 3.3)", () => {
  it("maps legacy expressions strictly to the 8 canonical labels", () => {
    expect(toCanonical8Expression("blushing")).toBe("shy");
    expect(toCanonical8Expression("smug")).toBe("happy");
    expect(toCanonical8Expression("thinking")).toBe("serious");
    expect(toCanonical8Expression("fearful")).toBe("worried");
  });

  it("strips cameo sprites, pins supporting to neutral, rotates multi-speaker focus/dim without dual focus, auto-resets zoom, and injects deduplicated BGM", () => {
    const raw: VNScript = {
      sceneId: "s1",
      chapterId: "ch1",
      mappingMode: "standard",
      steps: [
        { stepId: "0", type: "bg", order: 0, backgroundId: "cafe_interior", backgroundLabel: "咖啡馆" },
        { stepId: "1", type: "show", order: 1, characterId: "char_a", expression: "smile", position: "left" },
        { stepId: "2", type: "show", order: 2, characterId: "char_b", expression: "thinking", position: "right" },
        { stepId: "3", type: "show", order: 3, characterId: "char_sup", expression: "angry", position: "right_far" },
        { stepId: "4", type: "show", order: 4, characterId: "char_cam", expression: "neutral", position: "left_far" },
        { stepId: "5", type: "hide", order: 5, characterId: "char_cam" },
        { stepId: "6", type: "transition", order: 6, name: "dissolve", cameraEffect: "zoom_in_slow" },
        { stepId: "7", type: "say", order: 7, characterId: "char_a", displayName: "林晓", text: "你好" },
        { stepId: "8", type: "say", order: 8, characterId: "char_b", displayName: "周明", text: "欢迎光临" },
        { stepId: "9", type: "narration", order: 9, text: "窗外的雨停了。" },
        { stepId: "10", type: "say", order: 10, characterId: "char_cam", displayName: "路人甲", text: "结账！" },
      ],
    };

    const { script, activeBgmTrack } = compileStageScript(raw, {
      worldBible: BIBLE,
      sceneMood: "warm",
      defaultTimeOfDay: "sunset",
      previousBgmTrack: null,
    });

    // Cameo show/hide stripped, say preserved
    expect(script.steps.some((s) => (s.type === "show" || s.type === "hide") && s.characterId === "char_cam")).toBe(false);
    expect(script.steps.some((s) => s.type === "say" && s.characterId === "char_cam")).toBe(true);

    // Supporting expression pinned to neutral
    const supShow = script.steps.find((s) => s.type === "show" && s.characterId === "char_sup") as any;
    expect(supShow?.expression).toBe("neutral");

    // 8 canonical expressions enforced
    const aShow = script.steps.find((s) => s.type === "show" && s.characterId === "char_a") as any;
    const bShow = script.steps.find((s) => s.type === "show" && s.characterId === "char_b") as any;
    expect(aShow?.expression).toBe("happy");
    expect(bShow?.expression).toBe("serious");

    // Focus rotation before char_a speaks: only char_a has focus, char_b & char_sup have dim
    const sayAIdx = script.steps.findIndex((s) => s.type === "say" && s.characterId === "char_a");
    const showsBeforeA = script.steps.slice(0, sayAIdx).filter((s) => s.type === "show") as any[];
    const lastEmpA = new Map<string, string>();
    for (const s of showsBeforeA) lastEmpA.set(s.characterId, s.emphasis);
    const focusedAtA = [...lastEmpA.values()].filter((e) => e === "focus");
    expect(focusedAtA).toEqual(["focus"]);
    expect(lastEmpA.get("char_a")).toBe("focus");
    expect(lastEmpA.get("char_b")).toBe("dim");

    // Camera reset auto-injected after 3 steps following zoom_in_slow
    expect(script.steps.some((s) => s.type === "transition" && s.cameraEffect === "reset")).toBe(true);

    // BGM injected and deduplicated on second call
    expect(activeBgmTrack).toBe("warm");
    expect(script.steps.filter((s) => s.type === "bgm")).toHaveLength(1);
    const second = compileStageScript(
      { sceneId: "s2", chapterId: "ch1", mappingMode: "standard", steps: [{ stepId: "x0", type: "bg", order: 0, backgroundId: "cafe_interior" }] },
      { worldBible: BIBLE, sceneMood: "warm", previousBgmTrack: activeBgmTrack },
    );
    expect(second.script.steps.some((s) => s.type === "bgm")).toBe(false);
  });

  it("merges consecutive show + say focus updates in-place instead of emitting duplicate show steps", () => {
    const withPriorShow: VNScript = {
      sceneId: "s_merge",
      chapterId: "ch1",
      mappingMode: "standard",
      steps: [
        { stepId: "0", type: "bg", order: 0, backgroundId: "cafe_interior" },
        { stepId: "1", type: "show", order: 1, characterId: "char_a", expression: "neutral", position: "center" },
        { stepId: "2", type: "say", order: 2, characterId: "char_a", displayName: "林晓", text: "你好。" },
      ],
    };
    const res1 = compileStageScript(withPriorShow, { worldBible: BIBLE });
    const shows1 = res1.script.steps.filter((s) => s.type === "show") as any[];
    expect(shows1).toHaveLength(1);
    expect(shows1[0].emphasis).toBe("focus");

    const autoInserted: VNScript = {
      sceneId: "s_auto",
      chapterId: "ch1",
      mappingMode: "standard",
      steps: [
        { stepId: "0", type: "bg", order: 0, backgroundId: "cafe_interior" },
        { stepId: "1", type: "say", order: 1, characterId: "char_a", displayName: "林晓", text: "直接出场说话。" },
      ],
    };
    const res2 = compileStageScript(autoInserted, { worldBible: BIBLE });
    const shows2 = res2.script.steps.filter((s) => s.type === "show") as any[];
    expect(shows2).toHaveLength(1);
    expect(shows2[0].emphasis).toBe("focus");
  });

  it("sanitizes invalid enterEffect ('cut') and shotType values to keep IR strictly schema-valid", () => {
    const raw: VNScript = {
      sceneId: "s_sanitize",
      chapterId: "ch1",
      mappingMode: "standard",
      steps: [
        { stepId: "0", type: "bg", order: 0, backgroundId: "cafe_interior" },
        { stepId: "1", type: "show", order: 1, characterId: "char_a", expression: "neutral", position: "center", enterEffect: "cut" as any, shotType: "extreme_wide" as any },
        { stepId: "2", type: "show", order: 2, characterId: "char_b", expression: "neutral", position: "right", enterEffect: "zoom_warp" as any, shotType: "bust" },
      ],
    };

    const { script } = compileStageScript(raw, { worldBible: BIBLE });
    const val = validateIR(script);
    expect(val.valid).toBe(true);
    expect(val.errors).toEqual([]);

    const showA = script.steps.find((s) => s.type === "show" && s.characterId === "char_a") as any;
    const showB = script.steps.find((s) => s.type === "show" && s.characterId === "char_b") as any;
    expect(showA.enterEffect).toBe("none");
    expect(showA.shotType).toBeUndefined();
    expect(showB.enterEffect).toBeUndefined();
    expect(showB.shotType).toBe("bust");
  });
});
