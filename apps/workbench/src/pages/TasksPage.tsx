import { useParams } from 'react-router'
import { RefreshCw, ListTodo } from 'lucide-react'
import { useTasks } from '@/hooks/useTasks'
import { PageHeader } from '@/components/common/PageHeader'
import type { TaskStatus } from '@novel2gal/core'

const statusLabels: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '运行中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const statusColors: Record<TaskStatus, string> = {
  queued: 'text-muted-foreground',
  running: 'text-amber-700 font-medium',
  succeeded: 'text-emerald-700 font-medium',
  failed: 'text-rose-700 font-medium',
  cancelled: 'text-slate-500',
}

const typeLabels: Record<string, string> = {
  structure: '结构分章',
  book_casting: '全书选角建档',
  narrative_parsing: '叙事单元解析',
  attribution: '说话人归因',
  scene_segmentation: '场景切分',
  vn_mapping: 'VN 脚本映射',
  visual_prompt: '视觉提示词生成',
  fidelity_review: '忠实度审查',
  consistency_review: '跨章一致性审查',
  chapter_pipeline: '单章完整管线',
  export: 'Ren\'Py 工程导出',
}

export function TasksPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const { data: tasks, isLoading, isFetching, refetch } = useTasks(projectId!)

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      <PageHeader
        eyebrow="Pipeline Telemetry"
        title="任务与耗时日志"
        subtitle="追踪结构解析、全书选角与单章管线的执行状态及耗时明细"
        icon={<ListTodo className="w-5 h-5" />}
        actions={
          <button
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-200/80 bg-white/85 hover:bg-indigo-50/70 text-xs font-medium text-deep-purple cursor-pointer disabled:opacity-50 shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            刷新日志
          </button>
        }
      />
      {isLoading && <p className="text-muted-foreground text-sm">加载中...</p>}
      <div className="border border-indigo-200/70 rounded-2xl overflow-x-auto bg-white/88 backdrop-blur-md shadow-card">
        <table className="w-full text-sm table-fixed min-w-[680px]">
          <colgroup>
            <col className="w-32" />
            <col className="w-24" />
            <col />
            <col className="w-44" />
            <col className="w-20" />
          </colgroup>
          <thead className="bg-indigo-50/70">
            <tr>
              <th className="text-left px-3 py-2.5 font-medium text-deep-purple">任务类型</th>
              <th className="text-left px-3 py-2.5 font-medium text-deep-purple">状态</th>
              <th className="text-left px-3 py-2.5 font-medium text-deep-purple">章节 / 详情</th>
              <th className="text-left px-3 py-2.5 font-medium text-deep-purple">开始时间</th>
              <th className="text-left px-3 py-2.5 font-medium text-deep-purple">耗时</th>
            </tr>
          </thead>
          <tbody>
            {tasks?.map((t) => {
              const firstError = t.errorMessage?.split('\n')[0]
              return (
                <tr key={t.taskId} className="border-t border-border hover:bg-muted/30 align-top">
                  <td className="px-3 py-2 font-medium text-deep-purple whitespace-nowrap">
                    {typeLabels[t.type] ?? t.type}
                  </td>
                  <td className={`px-3 py-2 whitespace-nowrap ${statusColors[t.status]}`}>
                    {statusLabels[t.status] ?? t.status}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground max-w-md">
                    <div className="font-mono text-xs truncate" title={t.chapterId}>
                      {t.chapterId ?? '-'}
                    </div>
                    {t.errorMessage && (
                      <details className="mt-1 text-xs text-rose-700">
                        <summary className="cursor-pointer truncate max-w-md hover:underline">
                          {firstError}
                        </summary>
                        <pre className="mt-1 p-2 rounded bg-rose-50 border border-rose-200 whitespace-pre-wrap break-all text-[11px] max-h-40 overflow-auto">
                          {t.errorMessage}
                        </pre>
                      </details>
                    )}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                    {t.startedAt ? new Date(t.startedAt).toLocaleString('zh-CN') : '-'}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                    {t.startedAt && t.finishedAt
                      ? `${((new Date(t.finishedAt).getTime() - new Date(t.startedAt).getTime()) / 1000).toFixed(1)}s`
                      : '-'}
                  </td>
                </tr>
              )
            })}
            {tasks?.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">
                  暂无任务记录
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
