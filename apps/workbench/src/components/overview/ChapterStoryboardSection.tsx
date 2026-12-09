import { Link } from 'react-router'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  RotateCcw,
  XCircle,
} from 'lucide-react'
import type { ChapterState } from '@novel2gal/core'
import type { ChapterProgress } from '@/store/autoExportStore'
import { StatusBadge } from '@/components/common/StatusBadge'

interface ChapterStoryboardSectionProps {
  projectId: string
  chapters?: ChapterState[]
  displayedChapters: ChapterState[]
  readyChapterCount: number
  failedChapters: ChapterState[]
  showAllChapters: boolean
  onToggleShowAll: () => void
  resettingFailed: boolean
  onResetFailed: () => void
}

export function ChapterStoryboardSection({
  projectId,
  chapters,
  displayedChapters,
  readyChapterCount,
  failedChapters,
  showAllChapters,
  onToggleShowAll,
  resettingFailed,
  onResetFailed,
}: ChapterStoryboardSectionProps) {
  return (
    <>
      {failedChapters.length > 0 && (
        <section className="rounded-2xl border-[1.5px] border-rose-400 p-4 bg-rose-50/70 space-y-2.5 shadow-[3px_3px_0_#FECDD3]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-rose-900">异常章节 ({failedChapters.length})</h3>
            <button
              onClick={onResetFailed}
              disabled={resettingFailed}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-lg bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置失败章节以供重跑
            </button>
          </div>
          <ul className="text-xs space-y-2 text-rose-900">
            {failedChapters.map((ch) => {
              const rawErr = ch.lastError || '处理失败'
              const firstLine = rawErr.split('\n')[0] ?? rawErr
              return (
                <li key={ch.chapterId} className="bg-white rounded-xl border border-rose-200 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold shrink-0">
                      第{ch.index + 1}章 {ch.title}
                    </span>
                    <span className="text-rose-700 truncate flex-1">{firstLine}</span>
                  </div>
                  {rawErr.length > firstLine.length && (
                    <details className="mt-1">
                      <summary className="text-[11px] text-rose-600 cursor-pointer hover:underline">查看完整错误详情</summary>
                      <pre className="mt-1 text-[11px] font-mono whitespace-pre-wrap break-all text-rose-800 max-h-40 overflow-auto">
                        {rawErr}
                      </pre>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {chapters && chapters.length > 0 && (
        <section className="card-manga overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E6EAF2] bg-[#FAF9F5] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-1.5 h-4 rounded-full bg-[#2575FC]" />
              <h2 className="text-sm font-bold text-[#1E243B]">章节制片台账</h2>
              <span className="text-xs text-[#5C647D] font-mono">
                ({readyChapterCount}/{chapters.length} 已就绪)
              </span>
            </div>
            <Link
              to={`/projects/${projectId}/director`}
              className="text-xs font-semibold text-[#2575FC] hover:underline"
            >
              进入剧本导演台 →
            </Link>
          </div>

          <div className="divide-y divide-[#EDF0F7]">
            {displayedChapters.map((ch) => (
              <div
                key={ch.chapterId}
                className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#FAF9F5] transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="px-2 py-0.5 rounded bg-[#F1F3F8] border border-[#D9DFEC] text-[11px] font-mono font-bold text-[#1E243B] shrink-0">
                    CH.{String(ch.index + 1).padStart(2, '0')}
                  </span>
                  <span className="text-sm font-medium text-[#1E243B] truncate">{ch.title}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <StatusBadge status={ch.status} />
                  <Link
                    to={`/projects/${projectId}/director`}
                    className="text-xs font-semibold text-[#5C647D] hover:text-[#2575FC] transition-colors"
                  >
                    导演 →
                  </Link>
                </div>
              </div>
            ))}
          </div>

          {chapters.length > 10 && (
            <button
              onClick={onToggleShowAll}
              className="w-full py-2.5 text-xs font-semibold text-[#2575FC] bg-[#FAF9F5] hover:bg-[#EBF3FF] border-t border-[#E6EAF2] flex items-center justify-center gap-1 cursor-pointer transition-colors"
            >
              {showAllChapters ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" /> 收起其余章节
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" /> 展开全部 {chapters.length} 章
                </>
              )}
            </button>
          )}
        </section>
      )}
    </>
  )
}

export function ChapterProgressRow({ progress, onCancel }: { progress: ChapterProgress; onCancel: (id: string) => void }) {
  const statusIcon = () => {
    switch (progress.status) {
      case 'completed':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
      case 'running':
        return <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin" />
      case 'retry_scheduled':
        return <Loader2 className="w-3.5 h-3.5 text-sky-600 animate-spin" />
      case 'waiting_review':
        return <Clock className="w-3.5 h-3.5 text-amber-600" />
      case 'failed':
        return <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
      case 'cancelled':
        return <XCircle className="w-3.5 h-3.5 text-slate-400" />
      case 'queued':
        return <Clock className="w-3.5 h-3.5 text-[#5C647D]" />
    }
  }

  return (
    <div className="flex items-center gap-2 px-3.5 py-1.5 text-xs border-b border-[#EDF0F7] last:border-0 hover:bg-[#FAF9F5]">
      {statusIcon()}
      <span className="font-mono font-bold w-12 shrink-0 text-[#1E243B]">Ch{progress.chapterIndex + 1}</span>
      <span className="text-[#5C647D] flex-1 truncate">
        {progress.stage}
        {progress.message ? `: ${progress.message}` : ''}
      </span>
      {(progress.status === 'running' || progress.status === 'retry_scheduled') && (
        <button
          onClick={() => onCancel(progress.chapterId)}
          className="text-rose-600 hover:text-rose-800 shrink-0 cursor-pointer"
          title="取消该章"
        >
          <XCircle className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}
