import { toast } from '@/store/toastStore'

const API_BASE = '/api'

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface ApiRequestOptions extends RequestInit {
  silent?: boolean
}

async function request<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  const { silent, ...fetchOpts } = options ?? {}
  const isFormData = typeof FormData !== 'undefined' && fetchOpts.body instanceof FormData

  const headers: Record<string, string> = isFormData
    ? { ...(fetchOpts.headers as Record<string, string> | undefined) }
    : { 'Content-Type': 'application/json', ...(fetchOpts.headers as Record<string, string> | undefined) }

  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...fetchOpts,
      headers,
    })
  } catch (networkErr) {
    const msg = networkErr instanceof Error ? networkErr.message : '网络请求失败，请确认后端服务已启动'
    if (!silent) toast.error(msg)
    throw new ApiError(0, msg, 'NETWORK_ERROR')
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }))
    const msg = body.error ?? res.statusText ?? `HTTP ${res.status}`
    if (!silent) toast.error(msg)
    throw new ApiError(res.status, msg, body.code, body.details)
  }

  if (res.status === 204) return undefined as T
  return res.json()
}

export { request, ApiError }
