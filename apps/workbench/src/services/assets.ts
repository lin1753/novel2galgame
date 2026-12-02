import { request } from './api'

export interface AssetBgEntry {
  id: string
  label: string
  file: string
  status: string
  prompt: string | null
}

export interface AssetExprEntry {
  expression: string
  file: string
  status: string
  prompt: string | null
}

export interface AssetCharEntry {
  id: string
  name: string
  expressions: AssetExprEntry[]
}

export interface AssetListResult {
  backgrounds: AssetBgEntry[]
  characters: AssetCharEntry[]
  sceneUsage?: {
    backgrounds: Record<string, string[]>
    characters: Record<string, string[]>
  }
  manifest: any | null
}

export const assetService = {
  list: (projectId: string) =>
    request<AssetListResult>(`/projects/${projectId}/assets`),

  generate: (projectId: string, body: { type: string; assetId: string; expression?: string; label?: string; prompt?: string | null }) =>
    request<{ success: boolean; file: string; provider?: string }>(`/projects/${projectId}/assets/generate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  generateCharacterSet: (projectId: string, body: { characterId: string; regenerateAll?: boolean }) =>
    request<{
      success: boolean
      characterId: string
      track: string
      generated: Array<{ expression: string; file: string }>
      errors: string[]
      provider?: string
    }>(`/projects/${projectId}/assets/generate-character-set`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  upload: (projectId: string, body: { type: 'bg' | 'character'; assetId: string; expression?: string; file: File }) => {
    const form = new FormData()
    form.append('type', body.type)
    form.append('assetId', body.assetId)
    if (body.expression) form.append('expression', body.expression)
    form.append('file', body.file)
    return request<{ success: boolean; file: string; status: string }>(`/projects/${projectId}/assets/upload`, {
      method: 'POST',
      body: form,
    })
  },

  updatePrompt: (projectId: string, body: { type: string; assetId: string; expression?: string; prompt: string | null }) =>
    request<{ success: boolean }>(`/projects/${projectId}/assets/prompt`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  imageUrl: (projectId: string, type: string, filePath: string) =>
    `/api/projects/${projectId}/assets/image/${type}/${filePath}`,
}
