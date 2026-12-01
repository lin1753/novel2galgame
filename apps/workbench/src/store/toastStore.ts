import { create } from 'zustand'

export type ToastKind = 'success' | 'error' | 'info'

export interface ToastAction {
  label: string
  to: string
}

export interface ToastItem {
  id: string
  kind: ToastKind
  message: string
  action?: ToastAction
}

interface ToastState {
  toasts: ToastItem[]
  push: (kind: ToastKind, message: string, durationMs?: number, action?: ToastAction) => void
  dismiss: (id: string) => void
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  push: (kind, message, durationMs = 4500, action) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    set((prev) => ({
      toasts: [...prev.toasts.slice(-4), { id, kind, message, ...(action ? { action } : {}) }],
    }))
    if (durationMs > 0) {
      setTimeout(() => {
        set((prev) => ({ toasts: prev.toasts.filter((t) => t.id !== id) }))
      }, durationMs)
    }
  },
  dismiss: (id) => set((prev) => ({ toasts: prev.toasts.filter((t) => t.id !== id) })),
}))

export const toast = {
  success: (msg: string) => useToastStore.getState().push('success', msg, 3000),
  error: (msg: string) => useToastStore.getState().push('error', msg, 5500),
  errorWithAction: (msg: string, action: ToastAction) =>
    useToastStore.getState().push('error', msg, 7500, action),
  info: (msg: string) => useToastStore.getState().push('info', msg, 3500),
}
