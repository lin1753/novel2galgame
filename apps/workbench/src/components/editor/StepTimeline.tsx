import { useState } from 'react'
import {
  Plus,
  Trash2,
  GripVertical,
  Image,
  User,
  EyeOff,
  MessageCircle,
  Brain,
  Clock,
  Zap,
  Activity,
  Sparkles,
  Music,
} from 'lucide-react'
import type { VNStep } from '@novel2gal/core'

const stepIcons: Record<string, typeof Image> = {
  bg: Image,
  show: User,
  hide: EyeOff,
  narration: MessageCircle,
  say: MessageCircle,
  thought: Brain,
  action: Activity,
  scene_description: Sparkles,
  pause: Clock,
  transition: Zap,
  bgm: Music,
}

const stepColors: Record<string, string> = {
  bg: 'bg-amber-100 text-amber-800',
  show: 'bg-emerald-100 text-emerald-800',
  hide: 'bg-slate-100 text-slate-600',
  narration: 'bg-slate-100 text-slate-700',
  say: 'bg-rose-100 text-rose-700',
  thought: 'bg-purple-100 text-purple-700',
  action: 'bg-sky-100 text-sky-700',
  scene_description: 'bg-teal-100 text-teal-700',
  pause: 'bg-orange-100 text-orange-700',
  transition: 'bg-stone-200 text-stone-700',
  bgm: 'bg-indigo-100 text-indigo-700',
}

function getStepPreview(step: VNStep): string {
  const s = step as any
  switch (step.type) {
    case 'bg':
      return `${s.backgroundLabel ?? s.backgroundId ?? ''}${s.timeOfDay ? ` [${s.timeOfDay}]` : ''}`
    case 'show':
      return `${s.characterId ?? ''} ${s.expression ?? ''} (${s.position ?? 'center'})`.trim()
    case 'hide':
      return s.characterId ?? ''
    case 'action': {
      const prefix = s.characterName ?? s.characterId ?? ''
      const txt = s.text ?? ''
      return `${prefix ? `[${prefix}] ` : ''}${txt.length > 36 ? txt.slice(0, 36) + '...' : txt}`
    }
    case 'scene_description':
    case 'narration':
    case 'say':
    case 'thought': {
      const text = s.text ?? ''
      return text.length > 42 ? text.slice(0, 42) + '...' : text
    }
    case 'pause':
      return `${s.durationMs ?? 1000}ms`
    case 'transition':
      return `${s.name ?? 'fade'}${s.cameraEffect && s.cameraEffect !== 'none' ? ` + ${s.cameraEffect}` : ''}`
    case 'bgm':
      return `BGM: ${s.trackId ?? 'none'}`
    default:
      return ''
  }
}

interface StepTimelineProps {
  steps: VNStep[]
  selectedIndex: number
  onSelect: (index: number) => void
  onAdd: (afterIndex: number) => void
  onDelete: (index: number) => void
  onMove: (from: number, to: number) => void
}

export function StepTimeline({
  steps,
  selectedIndex,
  onSelect,
  onAdd,
  onDelete,
  onMove,
}: StepTimelineProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDragIndex(index)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault()
    setDragOverIndex(index)
  }

  const handleDrop = (e: React.DragEvent, index: number) => {
    e.preventDefault()
    if (dragIndex !== null && dragIndex !== index) {
      onMove(dragIndex, index)
    }
    setDragIndex(null)
    setDragOverIndex(null)
  }

  return (
    <div className="h-full flex flex-col">
      <div className="px-3 py-2 border-b border-border bg-card flex items-center justify-between">
        <span className="text-xs font-medium text-deep-purple">演出时间线 ({steps.length})</span>
        <button
          onClick={() => onAdd(selectedIndex)}
          className="flex items-center gap-1 px-2.5 py-1 text-xs bg-indigo-50 text-primary font-medium rounded-lg border border-indigo-200/70 hover:bg-indigo-100 transition-colors cursor-pointer"
        >
          <Plus className="w-3 h-3" /> 插入步骤
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {steps.map((step, index) => {
          const Icon = stepIcons[step.type] ?? MessageCircle
          const colorClass = stepColors[step.type] ?? 'bg-gray-100 text-gray-600'
          const isSelected = index === selectedIndex
          const isDragOver = index === dragOverIndex

          return (
            <div
              key={step.stepId}
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={(e) => handleDragOver(e, index)}
              onDrop={(e) => handleDrop(e, index)}
              onDragEnd={() => {
                setDragIndex(null)
                setDragOverIndex(null)
              }}
              onClick={() => onSelect(index)}
              className={`flex items-center gap-2 px-2.5 py-2 rounded-xl cursor-pointer transition-all duration-150 group ${
                isSelected
                  ? 'bg-indigo-50/90 border border-indigo-300/80 shadow-xs'
                  : isDragOver
                    ? 'bg-indigo-50/50 border border-dashed border-indigo-300'
                    : 'hover:bg-muted border border-transparent'
              }`}
            >
              <GripVertical className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-60 cursor-grab shrink-0" />
              <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${colorClass}`}>
                <Icon className="w-3.5 h-3.5" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold text-muted-foreground uppercase">{step.type}</span>
                  {(step.type === 'say' || step.type === 'thought') && (step as any).displayName && (
                    <span className="text-[10px] text-deep-purple font-medium truncate">
                      {(step as any).displayName}
                    </span>
                  )}
                </div>
                <p className="text-xs text-foreground truncate">{getStepPreview(step)}</p>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(index)
                }}
                className="p-1 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all"
                title="删除此步骤"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
