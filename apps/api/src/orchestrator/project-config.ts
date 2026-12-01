import type { ProjectConfig } from "@novel2gal/core";
import type { LLMProvider } from "@novel2gal/providers";

export function createDefaultConfig(): ProjectConfig {
  return {
    fidelityMode: "standard",
    segmentationMode: "standard",
    // Empty = "let the pipeline detect genre" (M3). The chapter pipeline
    // resolves empty/'default' via detectGenreHint → styleForGenre and
    // persists the detected genreHint. 'school-romance-anime' stays
    // available as an explicit override via project config.
    visualStyleTemplate: "",
    budgetMode: "balanced",
    autoRunVisualPrompt: true,
    autoRunConsistencyReview: false,
    defaultTextModel: "",
    language: "zh-CN",
  };
}

export interface AgentModelConfig {
  narrative?: { provider: LLMProvider; model: string };
  attribution?: { provider: LLMProvider; model: string };
  segmentation?: { provider: LLMProvider; model: string };
  vnMapping?: { provider: LLMProvider; model: string };
  fidelityReview?: { provider: LLMProvider; model: string };
  visualPrompt?: { provider: LLMProvider; model: string };
}
