import type { VNScript, NarrativeUnit } from "@novel2gal/core";
import { metric, type MetricResult } from "./common.js";

function stripOuterQuotes(s: string): string {
  return s
    .trim()
    .replace(/^[“”‘’「」『』"\s]+|[“”‘’「」『』"\s]+$/g, "")
    .trim();
}

export function evaluateVNMapping(
  vnScript: VNScript,
  originalUnits: NarrativeUnit[]
): MetricResult[] {
  const results: MetricResult[] = [];

  const dialogueUnits = originalUnits.filter((u) => u.type === "dialogue");
  const saySteps = vnScript.steps.filter((s) => s.type === "say");

  // Dialogue retention rate: dialogue units preserved as say steps
  let retainedDialogues = 0;
  for (const du of dialogueUnits) {
    const duText = stripOuterQuotes(du.originalText);
    const found = saySteps.some((ss) => {
      const stepText = stripOuterQuotes((ss as { text?: string }).text ?? "");
      // Empty or single-char texts match almost anything via substring checks,
      // inflating retention to 1.0 — require meaningful overlap
      if (stepText.length < 2 || duText.length < 2) return stepText === duText;
      // Exact match or contains
      return stepText === duText || stepText.includes(duText) || duText.includes(stepText);
    });
    if (found) retainedDialogues++;
  }
  const retentionRate = dialogueUnits.length === 0 ? 1 : retainedDialogues / dialogueUnits.length;
  results.push(metric("dialogue_retention_rate", retentionRate, { target: 0.95 }));

  // Non-original text rate: text in say/narration/thought steps not from original
  const textSteps = vnScript.steps.filter(
    (s) => s.type === "say" || s.type === "narration" || s.type === "thought"
  );
  const originalTexts = new Set(originalUnits.map((u) => stripOuterQuotes(u.originalText)));
  let nonOriginalCount = 0;
  for (const step of textSteps) {
    const stepText = stripOuterQuotes((step as { text?: string }).text ?? "");
    if (!stepText) continue;
    const isOriginal = originalTexts.has(stepText) ||
      [...originalTexts].some((ot) => ot.length >= 2 && (ot.includes(stepText) || stepText.includes(ot)));
    if (!isOriginal) nonOriginalCount++;
  }
  const nonOriginalRate = textSteps.length === 0 ? 0 : nonOriginalCount / textSteps.length;
  results.push(metric("non_original_text_rate", nonOriginalRate, { target: 0.05 }));

  // Step schema validity (all steps have order and type)
  const validSteps = vnScript.steps.filter(
    (s) => typeof s.order === "number" && typeof s.type === "string"
  );
  results.push(metric("step_schema_validity", validSteps.length / Math.max(vnScript.steps.length, 1), { target: 0.98 }));

  // Step type distribution (IR v1.2 11 step types)
  const typeDist: Record<string, number> = {};
  for (const s of vnScript.steps) {
    typeDist[s.type] = (typeDist[s.type] ?? 0) + 1;
  }
  const validTypes = [
    "bg",
    "show",
    "hide",
    "narration",
    "say",
    "thought",
    "action",
    "scene_description",
    "pause",
    "transition",
    "bgm",
  ];
  const invalidSteps = vnScript.steps.filter((s) => !validTypes.includes(s.type));
  results.push(metric("invalid_step_type_rate", invalidSteps.length / Math.max(vnScript.steps.length, 1)));

  return results;
}
