export type { AssetManifest, AssetEntry, CharacterAsset, AssetType, AssetStatus, AssetResolver, AssetProducer } from "./types.js";
export { readManifest, writeManifest, createEmptyManifest, setAssetEntry, setCharacterExpression } from "./manifest.js";
export { extractAssets, defaultAssetPath } from "./extractor.js";
export { DefaultResolver } from "./resolver.js";
export { isAssetCached, getMissingAssets, markAssetGenerated } from "./cache.js";
export { ProviderImageProducer, genderTokenForEntry, saveBufferAsPng } from "./provider-image-producer.js";
export type { ProviderImageProducerConfig } from "./provider-image-producer.js";
export { removeWhiteBackground, hasTransparency } from "./alpha-processor.js";
