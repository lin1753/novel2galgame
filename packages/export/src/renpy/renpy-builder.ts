import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { GameBuilder, ExportInput, ExportResult, ExportStats } from "../common/export-types.js";
import { sanitizeAssetId, type TimeOfDay, type WorldBible } from "@novel2gal/core";
import { validateIR } from "@novel2gal/ir";
import { normalizeCanonical8Expression } from "@novel2gal/agents";
import { extractAssets, createEmptyManifest, writeManifest, renderSvgToPngFile } from "@novel2gal/asset";
import { generateScript, isUnknownCharId } from "./script-generator.js";
import { generateCharacters, generateCharacterImagesFromManifest } from "./character-generator.js";
import { generatePlaceholders } from "./asset-manager.js";
import { GUI_RPY, OPTIONS_RPY, SCREENS_RPY } from "./templates.js";

export class RenPyBuilder implements GameBuilder {
  async build(input: ExportInput): Promise<ExportResult> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const generatedFiles: string[] = [];
    const gameDir = path.join(input.outputDir, "game");

    // 1. Validate IR
    for (const script of input.scripts) {
      const validation = validateIR(script);
      for (const e of validation.errors) {
        warnings.push(`[${script.sceneId}] ${e.path}: ${e.message}`);
      }
      warnings.push(...validation.warnings);
    }

    // Create directory structure (preserve existing assets)
    fs.mkdirSync(gameDir, { recursive: true });
    fs.mkdirSync(path.join(gameDir, "images"), { recursive: true });
    fs.mkdirSync(path.join(gameDir, "audio"), { recursive: true });

    const title = input.title;
    const safeName = title.replace(/[^a-zA-Z0-9一-鿿]/g, "_").replace(/_+/g, "_");

    try {
      // 2. Generate script.rpy
      const scriptContent = generateScript(input.scripts);
      const scriptPath = path.join(gameDir, "script.rpy");
      fs.writeFileSync(scriptPath, scriptContent, "utf-8");
      generatedFiles.push(scriptPath);

      // 3. Collect valid defined characters (filter unknown/crowd IDs, auto-complete any script speaker missing from input.characters)
      const charById = new Map<string, (typeof input.characters)[number]>();
      for (const ch of input.characters) {
        if (!ch?.characterId || isUnknownCharId(ch.characterId)) continue;
        charById.set(ch.characterId, ch);
      }
      for (const script of input.scripts) {
        for (const step of script.steps) {
          const st = step as any;
          const cid = st?.characterId as string | undefined;
          if (!cid || isUnknownCharId(cid)) continue;
          const fallbackName = String(st.displayName || st.characterName || cid).trim() || cid;
          const existing = charById.get(cid);
          if (!existing) {
            charById.set(cid, { characterId: cid, canonicalName: fallbackName, aliases: [] });
          } else if (existing.canonicalName === cid && fallbackName !== cid) {
            existing.canonicalName = fallbackName;
          }
        }
      }
      const effectiveCharacters = Array.from(charById.values());

      const charContent = generateCharacters(effectiveCharacters);
      const charExpressions = new Map<string, Set<string>>();
      for (const script of input.scripts) {
        for (const step of script.steps) {
          if (step.type === "show" && (step as any).characterId && (step as any).expression) {
            const cid = (step as any).characterId;
            if (isUnknownCharId(cid)) continue;
            const expr = (step as any).expression;
            if (!charExpressions.has(cid)) charExpressions.set(cid, new Set());
            charExpressions.get(cid)!.add(expr);
          }
        }
      }
      const charImagesContent = generateCharacterImagesFromManifest(effectiveCharacters, charExpressions);
      const charPath = path.join(gameDir, "characters.rpy");
      fs.writeFileSync(charPath, charContent + "\n" + charImagesContent, "utf-8");
      generatedFiles.push(charPath);

      // 4. Write template files from embedded constants
      fs.writeFileSync(path.join(gameDir, "gui.rpy"), GUI_RPY, "utf-8");
      generatedFiles.push(path.join(gameDir, "gui.rpy"));
      fs.writeFileSync(path.join(gameDir, "options.rpy"), OPTIONS_RPY(title, safeName), "utf-8");
      generatedFiles.push(path.join(gameDir, "options.rpy"));
      fs.writeFileSync(path.join(gameDir, "screens.rpy"), SCREENS_RPY, "utf-8");
      generatedFiles.push(path.join(gameDir, "screens.rpy"));

      // 5. Generate Asset Manifest from IR and Visual Prompts
      const manifest = createEmptyManifest();
      const projectRoot = path.resolve(input.outputDir, "..", "..");
      const { backgrounds, characters } = extractAssets(input.scripts, manifest, projectRoot);

      // Scan project scene visual_prompt.json files to collect rich appearance prompts
      const characterPromptMap = new Map<string, string>(); // characterId -> basePrompt
      const characterNamePromptMap = new Map<string, string>(); // canonicalName -> basePrompt
      const characterGenderMap = new Map<string, string>(); // characterId/canonicalName -> gender
      const backgroundPromptMap = new Map<string, string>(); // backgroundId/sceneId/label -> prompt
      // M4: group characters (isGroup) belong to the CG/background path, not
      // sprite entries. Populated from input.characters below + the locked
      // global profiles lookup (export routes rebuild input.characters from
      // vn_script steps, so the profiles file is the reliable channel).
      const groupCharIds = new Set<string>();

      const projectScenesDir = path.join(projectRoot, "scenes");
      if (fs.existsSync(projectScenesDir)) {
        try {
          const sceneEntries = fs.readdirSync(projectScenesDir);
          for (const sEntry of sceneEntries) {
            const vpPath = path.join(projectScenesDir, sEntry, "visual_prompt.json");
            if (fs.existsSync(vpPath)) {
              try {
                const vp = JSON.parse(fs.readFileSync(vpPath, "utf-8"));
                if (Array.isArray(vp.characterPrompts)) {
                  for (const cp of vp.characterPrompts) {
                    const prompt = cp.finalPrompt || cp.promptPack?.appearancePrompt || "";
                    if (prompt) {
                      if (cp.characterId && !characterPromptMap.has(cp.characterId)) {
                        characterPromptMap.set(cp.characterId, prompt);
                      }
                      if (cp.canonicalName && !characterNamePromptMap.has(cp.canonicalName)) {
                        characterNamePromptMap.set(cp.canonicalName, prompt);
                      }
                    }
                    if (cp.gender === "female" || cp.gender === "male") {
                      if (cp.characterId && !characterGenderMap.has(cp.characterId)) {
                        characterGenderMap.set(cp.characterId, cp.gender);
                      }
                      if (cp.canonicalName && !characterGenderMap.has(cp.canonicalName)) {
                        characterGenderMap.set(cp.canonicalName, cp.gender);
                      }
                    }
                  }
                }
                if (vp.backgroundPrompt) {
                  const bgPrompt = vp.backgroundPrompt.finalPrompt || vp.backgroundPrompt.description;
                  if (bgPrompt) {
                    if (sEntry) backgroundPromptMap.set(sEntry, bgPrompt);
                    if (vp.backgroundPrompt.sceneId) backgroundPromptMap.set(vp.backgroundPrompt.sceneId, bgPrompt);
                    if (vp.backgroundPrompt.backgroundId) backgroundPromptMap.set(vp.backgroundPrompt.backgroundId, bgPrompt);
                    if (vp.backgroundPrompt.location) backgroundPromptMap.set(vp.backgroundPrompt.location, bgPrompt);
                    if (Array.isArray(vp.backgroundPrompt.evidence)) {
                      for (const ev of vp.backgroundPrompt.evidence) {
                        if (ev.quote) backgroundPromptMap.set(ev.quote.replace(/^\[.*?\]\s*/, "").trim(), bgPrompt);
                      }
                    }
                  }
                }
              } catch {}
            }
            // Also check scene.json for location names
            const scenePath = path.join(projectScenesDir, sEntry, "scene.json");
            if (fs.existsSync(scenePath)) {
              try {
                const sc = JSON.parse(fs.readFileSync(scenePath, "utf-8"));
                const locName = sc.location?.name;
                const locCat = sc.location?.category;
                const existingPrompt = backgroundPromptMap.get(sEntry);
                if (existingPrompt) {
                  if (locName && !backgroundPromptMap.has(locName)) backgroundPromptMap.set(locName, existingPrompt);
                  if (locCat && !backgroundPromptMap.has(locCat)) backgroundPromptMap.set(locCat, existingPrompt);
                  if (sc.id && !backgroundPromptMap.has(sc.id)) backgroundPromptMap.set(sc.id, existingPrompt);
                }
              } catch {}
            }
          }
        } catch {}
      }

      // Load WorldBible v2.0 if present for exact location+time lighting lookup & cameo/supporting rules
      let worldBible: WorldBible | null = null;
      const cameoCharIds = new Set<string>();
      const supportingCharIds = new Set<string>();
      const worldBiblePath = path.join(projectRoot, "world_bible.json");
      if (fs.existsSync(worldBiblePath)) {
        try {
          worldBible = JSON.parse(fs.readFileSync(worldBiblePath, "utf-8")) as WorldBible;
          for (const entry of Object.values(worldBible.characters ?? {})) {
            if (entry.roleTier === "cameo") cameoCharIds.add(entry.characterId);
            else if (entry.roleTier === "supporting") supportingCharIds.add(entry.characterId);
            if (entry.visualSpec && !characterPromptMap.has(entry.characterId)) {
              characterPromptMap.set(
                entry.characterId,
                `2D anime visual novel sprite, clean lineart, cel shading, thigh-up cowboy shot, ${entry.visualSpec.hair}, ${entry.visualSpec.eyes}, ${entry.visualSpec.faceAndBuild}, ${entry.visualSpec.defaultOutfit}, isolated on pure solid white background.`,
              );
            }
            if ((entry.gender === "female" || entry.gender === "male") && !characterGenderMap.has(entry.characterId)) {
              characterGenderMap.set(entry.characterId, entry.gender);
            }
          }
        } catch {}
      }

      const bgTimeMap = new Map<string, TimeOfDay>();
      for (const sc of input.scripts) {
        for (const st of sc.steps as any[]) {
          if (st.type === "bg" && st.backgroundId && st.timeOfDay) {
            bgTimeMap.set(st.backgroundId, st.timeOfDay as TimeOfDay);
          }
        }
      }

      const BG_TIME_LIGHTING: Record<TimeOfDay, string> = {
        day: "bright natural daytime sunlight, crisp clear lighting",
        sunset: "golden hour sunset lighting, warm amber glow",
        night: "quiet nighttime ambiance, cool indigo shadows with warm lights",
      };

      // Also load from locked global character_profiles.json if present
      const globalProfilesPath = path.join(projectRoot, "character_profiles.json");
      if (fs.existsSync(globalProfilesPath)) {
        try {
          const globalProfiles = JSON.parse(fs.readFileSync(globalProfilesPath, "utf-8"));
          for (const [cid, prof] of Object.entries<any>(globalProfiles)) {
            const basePrompt = prof?.baseline?.basePrompt || prof?.basePrompt;
            if (basePrompt) {
              if (!characterPromptMap.has(cid)) characterPromptMap.set(cid, basePrompt);
              if (prof.canonicalName && !characterNamePromptMap.has(prof.canonicalName)) {
                characterNamePromptMap.set(prof.canonicalName, basePrompt);
              }
            }
            if (prof?.gender === "female" || prof?.gender === "male") {
              if (!characterGenderMap.has(cid)) characterGenderMap.set(cid, prof.gender);
              if (prof.canonicalName && !characterGenderMap.has(prof.canonicalName)) {
                characterGenderMap.set(prof.canonicalName, prof.gender);
              }
            }
            // M4: locked profiles are the reliable isGroup channel (export routes
            // rebuild input.characters from vn_script steps, dropping the flag).
            if ((prof as any)?.isGroup === true) {
              groupCharIds.add(cid);
              if (prof.canonicalName) groupCharIds.add(`name:${prof.canonicalName}`);
            }
          }
        } catch {}
      }

      const characterNameMap = new Map(effectiveCharacters.map((c) => [c.characterId, c.canonicalName]));
      // input.characters carry attribution gender — lowest-priority signal for the fallback
      const inputGenderMap = new Map(
        effectiveCharacters
          .filter((c) => (c as { gender?: unknown }).gender === "female" || (c as { gender?: unknown }).gender === "male")
          .map((c) => [c.characterId, (c as { gender?: string }).gender as string]),
      );
      const inputNameGenderMap = new Map(
        effectiveCharacters
          .filter((c) => (c as { gender?: unknown }).gender === "female" || (c as { gender?: unknown }).gender === "male")
          .map((c) => [c.canonicalName, (c as { gender?: string }).gender as string]),
      );

      /** Gender-aware danbooru token for the no-basePrompt fallback (Bible > vp > attribution > unknown). */
      function genderToken(charId: string, charName: string): string {
        const g =
          characterGenderMap.get(charId) ??
          characterGenderMap.get(charName) ??
          inputGenderMap.get(charId) ??
          inputNameGenderMap.get(charName);
        if (g === "male") return "1man";
        if (g === "female") return "1girl";
        console.warn(`[RenPyBuilder] Gender unknown for character ${charName} (${charId}); using neutral "1person" fallback — check Bible/attribution gender`);
        return "1person";
      }

      for (const [id, label] of backgrounds) {
        const todMatch = id.match(/_(day|sunset|night)$/i);
        const inferredTime = (bgTimeMap.get(id) ?? (todMatch ? (todMatch[1]!.toLowerCase() as TimeOfDay) : "day")) as TimeOfDay;
        const baseLocId = id.replace(/_(day|sunset|night)$/i, "");
        const bibleLoc = worldBible?.locations?.[baseLocId] ?? worldBible?.locations?.[id];

        let bgPrompt =
          backgroundPromptMap.get(id) ??
          (bibleLoc
            ? `${bibleLoc.visualDescription}, ${BG_TIME_LIGHTING[inferredTime] ?? BG_TIME_LIGHTING.day}, 2D anime visual novel background art, crisp painterly cel shading, 1.5m human eye-level camera, flat horizontal horizon, unobstructed foreground floor space for standing sprites, empty scenery with strictly no people.`
            : label
              ? backgroundPromptMap.get(label)
              : undefined);
        if (!bgPrompt) {
          const safeDesc = label || id.replace(/_/g, " ");
          bgPrompt = `2D anime visual novel background illustration of ${safeDesc}, ${BG_TIME_LIGHTING[inferredTime] ?? BG_TIME_LIGHTING.day}, crisp painterly cel shading, 1.5m eye-level camera, flat horizontal horizon, unobstructed foreground floor space for standing sprites, empty scenery with strictly no people.`;
        }
        manifest.assets.background[id] = {
          type: "background",
          label,
          file: `bg/${sanitizeAssetId(id)}.png`,
          status: "placeholder",
          ...(bgPrompt ? { prompt: bgPrompt } : {}),
        };
      }

      for (const [charId, expressions] of characters) {
        if (isUnknownCharId(charId)) continue;
        // M4: group tableau belongs to the CG/background path — skip solo
        // sprite entries for isGroup or WorldBible cameo characters.
        const charNamePre = characterNameMap.get(charId) || charId;
        const inputChar = effectiveCharacters.find((c) => c.characterId === charId) as any;
        if (
          cameoCharIds.has(charId) ||
          groupCharIds.has(charId) ||
          (charNamePre && groupCharIds.has(`name:${charNamePre}`)) ||
          inputChar?.isGroup === true
        ) {
          console.log(`[RenPyBuilder] Skipping sprite entries for non-sprite character ${charNamePre} (${charId})`);
          continue;
        }
        manifest.assets.character[charId] = {
          characterId: charId,
          expressions: {},
        };
        const charName = characterNameMap.get(charId) || charId;
        const basePrompt = characterPromptMap.get(charId) || (charName ? characterNamePromptMap.get(charName) : undefined);
        const charGender =
          characterGenderMap.get(charId) ??
          characterGenderMap.get(charName) ??
          inputGenderMap.get(charId) ??
          inputNameGenderMap.get(charName);

        const targetExprs = supportingCharIds.has(charId)
          ? (["neutral"] as Iterable<string>)
          : expressions;

        for (const expr of targetExprs) {
          // M5: normalization happens at manifest/build time only — the
          // vn-mapping IR output is left untouched (downstream compat).
          // `expression` field + file slug use the normalized label; `label`
          // keeps the original alias for display/traceability.
          const { label: normExpr, mapped } = normalizeCanonical8Expression(expr);
          if (!mapped) {
            console.warn(`[RenPyBuilder] Unknown expression "${expr}" for character ${charId} (${charName}); using raw name — consider adding it to EXPRESSION_MAP`);
          }
          let prompt: string;
          if (basePrompt) {
            prompt = (!normExpr || normExpr === "default" || normExpr === "neutral")
              ? basePrompt
              : `${basePrompt}, expression: ${normExpr}`;
          } else {
            prompt = `2D anime visual novel sprite, high-budget cel shading, clean fine lineart, ${genderToken(charId, charName)}, solo, thigh-up cowboy shot, standing straight, looking at viewer, generous empty headroom at top edge, legs reaching bottom edge, ${charName}, expression: ${normExpr || "neutral"}, pure solid white background`;
          }

          manifest.assets.character[charId].expressions[normExpr] = {
            type: "character",
            label: expr,
            file: `char/${sanitizeAssetId(charId)}/${sanitizeAssetId(normExpr)}.png`,
            status: "placeholder",
            expression: normExpr,
            prompt,
            ...(charGender ? { gender: charGender as "female" | "male" } : {}),
          };
        }
      }

      // Save manifest
      writeManifest(input.outputDir, manifest);
      generatedFiles.push(path.join(input.outputDir, "assets", "manifest.json"));

      // 6. Generate placeholder assets
      const assetFiles = generatePlaceholders(input.scripts, effectiveCharacters, input.outputDir);
      generatedFiles.push(...assetFiles);

      // 6b. Copy project-level real assets if available (overrides placeholders)
      const projectAssetDir = path.join(projectRoot, "assets", "images");
      if (fs.existsSync(projectAssetDir)) {
        const copied = this.copyProjectAssets(projectAssetDir, gameDir);
        generatedFiles.push(...copied);
      }

      // 6b-2. Guarantee every declared character expression PNG exists on disk (neutral.png / default.png fallback)
      const exportCharRoot = path.join(gameDir, "images", "char");
      const allDeclaredChars = new Set<string>([
        ...effectiveCharacters.map((c) => c.characterId),
        ...charExpressions.keys(),
      ]);
      for (const charId of allDeclaredChars) {
        const safeId = sanitizeAssetId(charId);
        const charDiskDir = path.join(exportCharRoot, safeId);
        fs.mkdirSync(charDiskDir, { recursive: true });
        const neutralPng = path.join(charDiskDir, "neutral.png");
        const defaultPng = path.join(charDiskDir, "default.png");
        const srcHasRealNeutral = fs.existsSync(path.join(projectAssetDir, "char", safeId, "neutral.png"));
        const srcHasRealDefault = fs.existsSync(path.join(projectAssetDir, "char", safeId, "default.png"));
        if (srcHasRealNeutral && !srcHasRealDefault && fs.existsSync(neutralPng)) {
          fs.copyFileSync(neutralPng, defaultPng);
          generatedFiles.push(defaultPng);
        }
        const fallbackSrc = fs.existsSync(neutralPng) ? neutralPng : fs.existsSync(defaultPng) ? defaultPng : null;
        if (!fallbackSrc) continue;
        for (const rawExpr of charExpressions.get(charId) ?? []) {
          const exprId = sanitizeAssetId(normalizeCanonical8Expression(rawExpr).label);
          const targetPng = path.join(charDiskDir, `${exprId}.png`);
          if (!fs.existsSync(targetPng)) {
            fs.copyFileSync(fallbackSrc, targetPng);
            generatedFiles.push(targetPng);
          }
        }
      }

      // 6c. Procedurally generate commercial-grade Ren'Py GUI skins (100% original SVG -> PNG)
      const guiDir = path.join(gameDir, "gui");
      fs.mkdirSync(guiDir, { recursive: true });
      const textboxSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="160" viewBox="0 0 1280 160">
        <defs>
          <linearGradient id="tbGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#252248" stop-opacity="0.78"/>
            <stop offset="100%" stop-color="#1a1836" stop-opacity="0.86"/>
          </linearGradient>
        </defs>
        <rect x="180" y="6" width="920" height="144" rx="18" ry="18" fill="url(#tbGrad)" stroke="#a5b4fc" stroke-opacity="0.55" stroke-width="2"/>
        <line x1="204" y1="14" x2="1076" y2="14" stroke="#f9a8d4" stroke-opacity="0.35" stroke-width="1.5"/>
      </svg>`;
      const nameboxSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="46" viewBox="0 0 240 46">
        <defs>
          <linearGradient id="nbGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#5b5ce6" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#ec5fa0" stop-opacity="0.95"/>
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="236" height="42" rx="12" ry="12" fill="url(#nbGrad)" stroke="#eef2ff" stroke-opacity="0.75" stroke-width="1.5"/>
      </svg>`;
      const textboxPng = path.join(guiDir, "textbox.png");
      const nameboxPng = path.join(guiDir, "namebox.png");
      const textboxSakuraSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="160" viewBox="0 0 1280 160">
        <defs>
          <linearGradient id="tbsGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.90"/>
            <stop offset="100%" stop-color="#f3f4ff" stop-opacity="0.94"/>
          </linearGradient>
          <linearGradient id="tbsAccent" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#5b5ce6"/>
            <stop offset="50%" stop-color="#ec5fa0"/>
            <stop offset="100%" stop-color="#60a5fa"/>
          </linearGradient>
        </defs>
        <rect x="180" y="6" width="920" height="144" rx="18" ry="18" fill="url(#tbsGrad)" stroke="#c7d2fe" stroke-opacity="0.9" stroke-width="2"/>
        <rect x="200" y="7" width="880" height="3" rx="1.5" fill="url(#tbsAccent)" fill-opacity="0.85"/>
      </svg>`;
      const nameboxSakuraSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="46" viewBox="0 0 240 46">
        <defs>
          <linearGradient id="nbsGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#5b5ce6" stop-opacity="0.96"/>
            <stop offset="100%" stop-color="#ec5fa0" stop-opacity="0.96"/>
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="236" height="42" rx="14" ry="14" fill="url(#nbsGrad)" stroke="#ffffff" stroke-opacity="0.85" stroke-width="1.5"/>
      </svg>`;
      const ctcSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
        <polygon points="4,7 20,7 12,18" fill="#5b5ce6" stroke="#ffffff" stroke-width="1.5"/>
      </svg>`;
      const textboxSakuraPng = path.join(guiDir, "textbox_sakura.png");
      const nameboxSakuraPng = path.join(guiDir, "namebox_sakura.png");
      const ctcPng = path.join(guiDir, "ctc.png");
      await renderSvgToPngFile(textboxSvg, textboxPng);
      await renderSvgToPngFile(nameboxSvg, nameboxPng);
      await renderSvgToPngFile(textboxSakuraSvg, textboxSakuraPng);
      await renderSvgToPngFile(nameboxSakuraSvg, nameboxSakuraPng);
      await renderSvgToPngFile(ctcSvg, ctcPng);
      generatedFiles.push(textboxPng, nameboxPng, textboxSakuraPng, nameboxSakuraPng, ctcPng);

      // 6d. Copy bundled CC0 BGM loops into game/audio/ (project custom audio overrides if already present)
      const audioDstDir = path.join(gameDir, "audio");
      const bundledAudioDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "audio");
      if (fs.existsSync(bundledAudioDir)) {
        fs.mkdirSync(audioDstDir, { recursive: true });
        for (const f of fs.readdirSync(bundledAudioDir)) {
          if (!/\.(wav|ogg|mp3)$/i.test(f)) continue;
          const dst = path.join(audioDstDir, f);
          if (!fs.existsSync(dst)) {
            fs.copyFileSync(path.join(bundledAudioDir, f), dst);
            generatedFiles.push(dst);
          }
        }
      }

      // 7. Copy Chinese font for text rendering across Windows/macOS/Linux; fall back safely if absent
      const fontDir = path.join(gameDir, "fonts");
      fs.mkdirSync(fontDir, { recursive: true });
      const fontCandidates = [
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/msyh.ttc",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/Library/Fonts/Arial Unicode.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
      ];
      let copiedFontExt: string | null = null;
      for (const src of fontCandidates) {
        if (fs.existsSync(src)) {
          const ext = path.extname(src);
          copiedFontExt = ext;
          fs.copyFileSync(src, path.join(fontDir, `simhei${ext}`));
          generatedFiles.push(path.join(fontDir, `simhei${ext}`));
          break;
        }
      }
      if (!copiedFontExt) {
        warnings.push("No system CJK font found; falling back to Ren'Py built-in DejaVuSans.ttf");
        const guiPath = path.join(gameDir, "gui.rpy");
        fs.writeFileSync(guiPath, fs.readFileSync(guiPath, "utf-8").replace(/fonts\/simhei\.ttf/g, "DejaVuSans.ttf"), "utf-8");
        fs.writeFileSync(charPath, fs.readFileSync(charPath, "utf-8").replace(/fonts\/simhei\.ttf/g, "DejaVuSans.ttf"), "utf-8");
      } else if (copiedFontExt !== ".ttf") {
        const guiPath = path.join(gameDir, "gui.rpy");
        fs.writeFileSync(guiPath, fs.readFileSync(guiPath, "utf-8").replace(/fonts\/simhei\.ttf/g, `fonts/simhei${copiedFontExt}`), "utf-8");
        fs.writeFileSync(charPath, fs.readFileSync(charPath, "utf-8").replace(/fonts\/simhei\.ttf/g, `fonts/simhei${copiedFontExt}`), "utf-8");
      }

      // 8. Generate README
      const readme = this.generateReadme(title, input, manifest);
      const readmePath = path.join(input.outputDir, "README.md");
      fs.writeFileSync(readmePath, readme, "utf-8");
      generatedFiles.push(readmePath);

      // 9. Count stats
      const stats: ExportStats = {
        totalScenes: input.scripts.length,
        totalSteps: input.scripts.reduce((sum, s) => sum + s.steps.length, 0),
        totalCharacters: effectiveCharacters.length,
        generatedFiles,
      };

      return { success: true, outputPath: input.outputDir, stats };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      return {
        success: false,
        outputPath: input.outputDir,
        stats: { totalScenes: 0, totalSteps: 0, totalCharacters: 0, generatedFiles },
        errors,
      };
    }
  }

  private generateReadme(title: string, input: ExportInput, manifest: any): string {
    const bgCount = Object.keys(manifest.assets.background).length;
    const charCount = Object.keys(manifest.assets.character).length;
    return `# ${title}

A visual novel generated by **All Novel Can Be Galgame**.

## How to Play

1. Download [Ren'Py SDK](https://www.renpy.org/latest.html)
2. Open Ren'Py Launcher
3. Click "Add Project" and select this directory
4. Click "Launch Project"

## Project Structure

- \`game/script.rpy\` - Main story script
- \`game/characters.rpy\` - Character definitions
- \`game/images/\` - Background and character art
- \`game/gui.rpy\` - GUI configuration
- \`game/options.rpy\` - Game options
- \`game/screens.rpy\` - Screen definitions
- \`assets/manifest.json\` - Asset manifest (IR v1.0)

## Stats

- Scenes: ${input.scripts.length}
- Total Steps: ${input.scripts.reduce((s, sc) => s + sc.steps.length, 0)}
- Characters: ${input.characters.length}
- Backgrounds: ${bgCount}
- IR Version: 1.2
- Audio BGM Tracks: 6 CC0 ambient loops (game/audio/bgm_*.wav)

## About

Generated from: "${title}"
Pipeline: All Novel Can Be Galgame (IR-driven visual novel generation platform)

---

*Replace placeholder images in \`game/images/\` with actual artwork, or run Asset Pipeline to auto-generate.*
`;
  }

  /** Copy project-level real assets (PNG/WebP) to export game dir, overriding placeholders */
  private copyProjectAssets(assetDir: string, gameDir: string): string[] {
    const copied: string[] = [];
    const imagesDir = path.join(gameDir, "images");

    // Copy backgrounds
    const bgSrc = path.join(assetDir, "bg");
    if (fs.existsSync(bgSrc)) {
      const bgDst = path.join(imagesDir, "bg");
      fs.mkdirSync(bgDst, { recursive: true });
      for (const file of fs.readdirSync(bgSrc)) {
        if (/\.(png|jpg|jpeg|webp)$/i.test(file)) {
          fs.copyFileSync(path.join(bgSrc, file), path.join(bgDst, file));
          copied.push(path.join(bgDst, file));
        }
      }
    }

    // Copy character images
    const charSrc = path.join(assetDir, "char");
    if (fs.existsSync(charSrc)) {
      const charDst = path.join(imagesDir, "char");
      for (const charId of fs.readdirSync(charSrc)) {
        const charDir = path.join(charSrc, charId);
        if (!fs.statSync(charDir).isDirectory()) continue;
        const dstCharDir = path.join(charDst, charId);
        fs.mkdirSync(dstCharDir, { recursive: true });
        for (const file of fs.readdirSync(charDir)) {
          if (/\.(png|jpg|jpeg|webp)$/i.test(file)) {
            fs.copyFileSync(path.join(charDir, file), path.join(dstCharDir, file));
            copied.push(path.join(dstCharDir, file));
          }
        }
      }
    }

    return copied;
  }
}
