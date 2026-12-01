import { describe, it, expect } from "vitest";
import { createImageProvider, IMAGE_PROVIDER_CATALOG } from "../factory.js";
import type { ImageProviderKind } from "../interfaces.js";

describe("createImageProvider factory & capabilities", () => {
  const kinds: ImageProviderKind[] = [
    "openai-image",
    "siliconflow-image",
    "zhipu-image",
    "agnes-image",
    "custom-image",
  ];

  it("instantiates every declared providerKind with capabilities metadata", () => {
    for (const kind of kinds) {
      const provider = createImageProvider({
        providerKind: kind,
        apiKey: "test-key",
        baseUrl: kind === "zhipu-image" ? "https://open.bigmodel.cn/api/paas/v4" : "https://example.com/v1",
        defaultModel: "custom-model-1",
      });
      expect(provider.name).toBe(kind);
      expect(provider.capabilities.aspectRatios.landscape_16_9).toMatch(/^\d+x\d+$/);
      expect(provider.capabilities.aspectRatios.portrait_3_4).toMatch(/^\d+x\d+$/);
      expect(provider.capabilities.aspectRatios.square_1_1).toMatch(/^\d+x\d+$/);
    }
  });

  it("preserves custom baseUrl without forcibly appending /v1", () => {
    const zhipu = createImageProvider({
      providerKind: "zhipu-image",
      apiKey: "test-key",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    }) as any;
    expect(zhipu.client.baseURL).toBe("https://open.bigmodel.cn/api/paas/v4");

    const custom = createImageProvider({
      providerKind: "custom-image",
      apiKey: "test-key",
      baseUrl: "https://my-gateway.internal/images-api",
      defaultModel: "my-flux",
    }) as any;
    expect(custom.client.baseURL).toBe("https://my-gateway.internal/images-api");
    expect(custom.getSupportedModels()).toEqual(["my-flux"]);
  });

  it("exposes a complete IMAGE_PROVIDER_CATALOG matching all 5 kinds", () => {
    const catalogKinds = IMAGE_PROVIDER_CATALOG.map((c) => c.providerKind);
    expect(catalogKinds).toEqual(kinds);
    for (const item of IMAGE_PROVIDER_CATALOG) {
      expect(item.defaultBaseUrl).toMatch(/^https?:\/\//);
      expect(item.defaultModel.length).toBeGreaterThan(0);
      expect(item.recommendedModels.length).toBeGreaterThan(0);
    }
  });
});
