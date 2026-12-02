import type { ReactNode } from 'react'

interface PageHeaderProps {
  title: string
  subtitle?: string
  eyebrow?: string
  icon?: ReactNode
  actions?: ReactNode
}

export function PageHeader({ title, subtitle, eyebrow, icon, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
      <div className="flex items-start gap-3.5 min-w-0">
        {icon && (
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-primary via-sakura-dark to-sakura text-white flex items-center justify-center shadow-md shadow-indigo-500/20 shrink-0 mt-0.5">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          {eyebrow && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide uppercase bg-indigo-50 text-primary border border-indigo-200/70 mb-1">
              {eyebrow}
            </span>
          )}
          <h1 className="text-xl font-bold text-deep-purple tracking-tight truncate">{title}</h1>
          {subtitle && (
            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  )
}
