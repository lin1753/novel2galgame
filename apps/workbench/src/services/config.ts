import { request } from './api'

export type TextProviderKind = 'openai-compatible' | 'local-sft' | 'ollama'
export type ImageProviderKind =
  | 'openai-image'
  | 'siliconflow-image'
  | 'zhipu-image'
  | 'agnes-image'
  | 'custom-image'
export type ProviderKind = TextProviderKind | ImageProviderKind

export interface ProviderConnection {
  id: string
  name: string
  category: 'text' | 'image'
  providerKind: ProviderKind
  baseUrl: string
  apiKey: string
  defaultModel: string
  enabled: boolean
}

export interface RoleSlotAssignment {
  connectionId: string
  model: string
}

export interface RoleSlotAssignments {
  textDirector: RoleSlotAssignment
  textFast: RoleSlotAssignment
  imageCloud: RoleSlotAssignment
}

export interface ImageProviderCatalogItem {
  providerKind: ImageProviderKind
  displayName: string
  defaultBaseUrl: string
  defaultModel: string
  recommendedModels: string[]
  capabilities: {
    aspectRatios: Record<'landscape_16_9' | 'portrait_3_4' | 'square_1_1', string>
    supportsTransparentBg: boolean
    supportsImageEditRef: boolean
    supportsSeed: boolean
    responseFormat: 'b64_json' | 'url' | 'auto'
  }
}

export interface ConfigV2Response {
  version: 2
  connections: ProviderConnection[]
  roleSlots: RoleSlotAssignments
  catalog: {
    imageProviders: ImageProviderCatalogItem[]
    textProviders: Array<{ providerKind: TextProviderKind; displayName: string }>
  }
}

export interface PreflightCheckItem {
  ok: boolean
  latencyMs: number
  message: string
  details?: Record<string, unknown>
}

export interface PreflightResponse {
  ok: boolean
  checks: Record<string, PreflightCheckItem>
}

export const configService = {
  getV2: () => request<ConfigV2Response>('/config/v2'),

  saveConnection: (connection: ProviderConnection) =>
    request<{ version: 2; connections: ProviderConnection[]; roleSlots: RoleSlotAssignments }>('/config/connections', {
      method: 'POST',
      body: JSON.stringify(connection),
    }),

  deleteConnection: (id: string) =>
    request<{ version: 2; connections: ProviderConnection[]; roleSlots: RoleSlotAssignments }>(`/config/connections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  saveSlots: (slots: RoleSlotAssignments) =>
    request<{ version: 2; connections: ProviderConnection[]; roleSlots: RoleSlotAssignments }>('/config/slots', {
      method: 'PUT',
      body: JSON.stringify(slots),
    }),

  runPreflight: (body: {
    scope?: 'all' | 'textDirector' | 'textFast' | 'imageCloud'
    connectionId?: string
    testImageLive?: boolean
  }) =>
    request<PreflightResponse>('/config/preflight', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
}
