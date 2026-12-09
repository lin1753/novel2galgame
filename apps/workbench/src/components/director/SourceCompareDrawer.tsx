import { BookOpen, X } from 'lucide-react'
import type { NarrativeParsingResult, VNStep } from '@novel2gal/core'

interface SourceCompareDrawerProps {
  units?: NarrativeParsingResult['units']
  activeStep?: VNStep
  onClose: () => void
}

export function SourceCompareDrawer({ units, activeStep, onClose }: SourceCompareDrawerProps) {
  const rawIds: unknown[] = (activeStep as any)?.sourceUnitIds ?? []
  const activeIds = rawIds.map((id) => String(id))

  return (
    <div className="absolute right-0 top-0 bottom-0 w-80 lg:w-96 bg-card border-l border-border shadow-2xl z-30 flex flex-col">
      <div className="px-3 py-2 border-b border-border flex items-center justify-between">
        <span className="text-xs font-semibold text-deep-purple flex items-center gap-1.5">
          <BookOpen className="w-3.5 h-3.5 text-amber-600" />
          原文单元对照 ({units?.length ?? 0})
        </span>
        <button
          onClick={onClose}
          aria-label="关闭原文对照抽屉"
          title="关闭"
          className="p-1 rounded hover:bg-muted cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
        {(!units || units.length === 0) && (
          <p className="text-muted-foreground text-center py-6">暂无原文解析单元</p>
        )}
        {units?.map((u) => {
          const isHit = activeIds.includes(u.unitId) || activeIds.includes(String(u.order))
          return (
            <div
              key={u.unitId}
              className={`p-2 rounded-xl border transition-colors ${
                isHit
                  ? 'bg-amber-50 border-amber-400 text-slate-900 shadow-sm'
                  : 'bg-muted/30 border-border/60 text-muted-foreground'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] mb-1">
                <span className="font-mono">{u.unitId}</span>
                <span className="px-1.5 py-0.5 rounded bg-white/80 text-deep-purple">{u.type}</span>
              </div>
              <p className="leading-relaxed">{u.originalText}</p>
            </div>
          )
        })}
      </div>
    </div>
  )
}
