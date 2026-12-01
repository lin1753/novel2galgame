import { Link } from 'react-router'
import { useToastStore } from '@/store/toastStore'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'

export function ToastContainer() {
  const { toasts, dismiss } = useToastStore()

  if (toasts.length === 0) return null

  return (
    <div className="fixed bottom-5 right-5 z-[100] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => {
        const style =
          t.kind === 'error'
            ? 'bg-rose-50 border-rose-300 text-rose-900'
            : t.kind === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-white border-border text-deep-purple'
        const Icon =
          t.kind === 'error' ? AlertCircle : t.kind === 'success' ? CheckCircle2 : Info
        const iconColor =
          t.kind === 'error' ? 'text-rose-600' : t.kind === 'success' ? 'text-emerald-600' : 'text-primary'

        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-sm ${style}`}
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <p className="leading-snug break-words">{t.message}</p>
              {t.action && (
                <Link
                  to={t.action.to}
                  onClick={() => dismiss(t.id)}
                  className="inline-block mt-1.5 text-xs font-semibold underline underline-offset-2 text-rose-800 hover:text-rose-950"
                >
                  {t.action.label} →
                </Link>
              )}
            </div>
            <button
              onClick={() => dismiss(t.id)}
              className="opacity-60 hover:opacity-100 shrink-0 p-0.5"
              aria-label="关闭通知"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
