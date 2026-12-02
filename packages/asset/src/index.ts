export type { AssetManifest, AssetEntry, CharacterAsset, AssetType, AssetStatus, AssetResolver, AssetProducer } from "./types.js";
export { readManifest, writeManifest, createEmptyManifest, setAssetEntry, setCharacterExpression } from "./manifest.js";
export { extractAssets, defaultAssetPath } from "./extractor.js";
export { DefaultResolver } from "./resolver.js";
export { isAssetCached, getMissingAssets, markAssetGenerated } from "./cache.js";
export {
  ProviderImageProducer,
  genderTokenForEntry,
  saveBufferAsPng,
  sanitizeBackgroundDescription,
  type ProviderImageProducerConfig,
  type ExpressionSetResult,
} from "./provider-image-producer.js";
export {
  removeWhiteBackground,
  hasTransparency,
  getTransparentRatio,
  processCharacterTransparency,
  normalizeSpriteTo960,
  compositeFaceOverAnchor,
  slice2x2ExpressionSheet,
  renderSvgToPngFile,
  type AlphaProcessOptions,
  type TransparencyResult,
  type NormalizedSpriteResult,
  type SlicedExpressionItem,
} from "./alpha-processor.js";
