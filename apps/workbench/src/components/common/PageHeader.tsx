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
      <div className="flex items-start gap-3 min-w-0">
        {/* Two-tone anime bookmark bar */}
        <div className="flex flex-col gap-1 pt-1 shrink-0" aria-hidden="true">
          <span className="w-1.5 h-6 rounded-full bg-[#2575FC]" />
          <span className="w-1.5 h-2 rounded-full bg-[#E84C88]" />
        </div>

        {icon && (
          <div className="w-10 h-10 rounded-xl bg-white border-[1.5px] border-[#1E243B] shadow-[2px_2px_0_#1E243B] text-[#2575FC] flex items-center justify-center shrink-0 mt-0.5">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-[#1E243B] tracking-tight truncate">{title}</h1>
            {eyebrow && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#EBF3FF] text-[#1D4ED8] border border-[#93C5FD]">
                {eyebrow}
              </span>
            )}
          </div>
          {subtitle && (
            <p className="text-xs text-[#5C647D] mt-0.5 leading-relaxed">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  )
}
