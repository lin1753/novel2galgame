import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateScript } from "../renpy/script-generator.js";
import { RenPyBuilder } from "../renpy/renpy-builder.js";

const tmpDirs: string[] = [];
function makeTmpProject(): { projectDir: string; exportDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "n2g-renpy-v12-"));
  tmpDirs.push(root);
  const projectDir = path.join(root, "projects", "p1");
  const exportDir = path.join(projectDir, "export", "build1");
  fs.mkdirSync(projectDir, { recursive: true });
  return { projectDir, exportDir };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Ren'Py IR v1.2 export, GUI skin & exact WorldBible lookup (Phase 4.2/4.4)", () => {
  it("emits bgm, timeOfDay tint, flashback filter, camera_reset, and {w=0.25} pauses in script.rpy", () => {
    const out = generateScript([
      {
        sceneId: "scene_1",
        chapterId: "ch1",
        mappingMode: "standard",
        steps: [
          { stepId: "s0", order: 0, type: "bg", backgroundId: "cafe_sunset", timeOfDay: "sunset" },
          { stepId: "s1", order: 1, type: "bgm", trackId: "warm", fadeMs: 1200 },
          { stepId: "s2", order: 2, type: "show", characterId: "char_linxiao", expression: "neutral", position: "left", shotType: "bust", emphasis: "focus" },
          { stepId: "s3", order: 3, type: "say", characterId: "char_linxiao", displayName: "林晓", text: "等了很久吧……真的对不起——" },
          { stepId: "s4", order: 4, type: "transition", name: "cut", cameraEffect: "reset" },
          { stepId: "s5", order: 5, type: "bg", backgroundId: "alley_past", timeOfDay: "night", atmosphere: "flashback" },
          { stepId: "s6", order: 6, type: "bgm", trackId: "none", fadeMs: 1000 },
        ] as any,
      },
    ]);

    expect(out).toContain("scene bg cafe_sunset at tint_sunset with fade");
    expect(out).toContain('play music "audio/bgm_warm.wav" fadein 1.2 fadeout 1.2');
    expect(out).toContain("shot_bust");
    expect(out).toContain("……{w=0.25}真的对不起——{w=0.25}");
    expect(out).toContain("camera at camera_reset");
    expect(out).toContain("scene bg alley_past at bg_flashback");
    expect(out).toContain("stop music fadeout 1.0");
  });

  it("builds procedural GUI PNGs, copies 6 WAV BGMs, removes xysize (300, 400), skips cameo, and forbids substring BG cross-match", async () => {
    const { projectDir, exportDir } = makeTmpProject();

    // Seed WorldBible with cameo + exact location
    fs.writeFileSync(
      path.join(projectDir, "world_bible.json"),
      JSON.stringify({
        version: "2.0",
        projectId: "p1",
        genre: "modern",
        artStyleKey: "modern-2d-galgame",
        characters: {
          char_linxiao: {
            characterId: "char_linxiao",
            canonicalName: "林晓",
            aliases: [],
            roleTier: "protagonist",
            gender: "female",
            ageGroup: "young_adult",
            personaSummary: "女主",
          },
          char_waiter: {
            characterId: "char_waiter",
            canonicalName: "路人甲",
            aliases: [],
            roleTier: "cameo",
            gender: "male",
            ageGroup: "adult",
            personaSummary: "龙套",
          },
        },
        locations: {
          cafe_interior: {
            locationId: "cafe_interior",
            canonicalName: "咖啡馆",
            supportedTimes: ["day", "sunset"],
            visualDescription: "warm cozy timber cafe counter with rain droplets on glass windows",
          },
        },
        updatedAt: "2026-12-01T00:00:00Z",
      }),
      "utf-8",
    );

    const builder = new RenPyBuilder();
    const res = await builder.build({
      projectId: "p1",
      title: "测试恋爱作",
      outputDir: exportDir,
      characters: [
        { characterId: "char_linxiao", canonicalName: "林晓", aliases: [], gender: "female" },
        { characterId: "char_waiter", canonicalName: "路人甲", aliases: [], gender: "male" },
      ],
      scripts: [
        {
          sceneId: "scene_0001",
          chapterId: "ch1",
          mappingMode: "standard",
          steps: [
            { stepId: "s0", order: 0, type: "bg", backgroundId: "cafe_interior_sunset", backgroundLabel: "街角", timeOfDay: "sunset" },
            { stepId: "s1", order: 1, type: "bg", backgroundId: "office_room", backgroundLabel: "街角对面办公室" },
            { stepId: "s2", order: 2, type: "show", characterId: "char_linxiao", expression: "neutral", position: "center" },
            { stepId: "s3", order: 3, type: "say", characterId: "char_waiter", displayName: "路人甲", text: "请进。" },
          ] as any,
        },
      ],
    });

    expect(res.success).toBe(true);

    // GUI PNGs procedurally rendered (valid PNG signature)
    const tb = fs.readFileSync(path.join(exportDir, "game", "gui", "textbox.png"));
    const nb = fs.readFileSync(path.join(exportDir, "game", "gui", "namebox.png"));
    expect(tb.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(nb.subarray(1, 4).toString("ascii")).toBe("PNG");

    // 6 CC0 WAV BGM files present with RIFF header
    for (const track of ["daily", "warm", "romantic", "tense", "sad", "mysterious"]) {
      const wav = fs.readFileSync(path.join(exportDir, "game", "audio", `bgm_${track}.wav`));
      expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    }

    // GUI templates match Phase 4 spec
    const guiRpy = fs.readFileSync(path.join(exportDir, "game", "gui.rpy"), "utf-8");
    expect(guiRpy).toContain("gui.textbox_height = 160");
    expect(guiRpy).toContain("zoom 0.72");
    expect(guiRpy).toContain("yanchor 0.25");
    expect(guiRpy).not.toContain("xysize (300, 400)");

    // Manifest exact WorldBible lookup (office_room must NOT inherit cafe_interior prompt via substring!) & cameo skipped
    const manifest = JSON.parse(fs.readFileSync(path.join(exportDir, "assets", "manifest.json"), "utf-8"));
    expect(manifest.assets.background.cafe_interior_sunset.prompt).toContain("timber cafe counter");
    expect(manifest.assets.background.cafe_interior_sunset.prompt).toContain("golden hour sunset");
    expect(manifest.assets.background.office_room.prompt).not.toContain("timber cafe counter");
    expect(manifest.assets.character.char_linxiao).toBeDefined();
    expect(manifest.assets.character.char_waiter).toBeUndefined();
  });
});
