import { useState } from 'react'
import { useParams, Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Play,
  FileText,
  Eye,
  Download,
  Sparkles,
  Package,
  Zap,
  XCircle,
  StopCircle,
  CheckCircle2,
  Clock,
  AlertCircle,
  Loader2,
  RotateCcw,
  RefreshCw,
  BookOpen,
} from 'lucide-react'
import { useProject, useRunStructure } from '@/hooks/useProjects'
import { useChapters } from '@/hooks/useChapters'
import { useAutoExport } from '@/hooks/useAutoExport'
import type { ChapterProgress } from '@/store/autoExportStore'
import { projectService } from '@/services/projects'
import { configService } from '@/services/config'
import { worldBibleApi } from '@/services/worldBible'
import { StatusBadge } from '@/components/common/StatusBadge'
import { queryKeys } from '@/lib/queryKeys'
import { toast } from '@/store/toastStore'

export function ProjectOverviewPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const qc = useQueryClient()
  const { data: project } = useProject(projectId!)
  const { data: chapters } = useChapters(projectId!)
  const { data: configV2 } = useQuery({
    queryKey: queryKeys.configV2,
    queryFn: configService.getV2,
    staleTime: 30_000,
  })
  const { data: bibleRes } = useQuery({
    queryKey: queryKeys.worldBible(projectId!),
    queryFn: () => worldBibleApi.get(projectId!),
    enabled: !!projectId,
  })
  const runStructure = useRunStructure(projectId!)

  const [includeAssetsOnAuto, setIncludeAssetsOnAuto] = useState(true)
  const [exportOutput, setExportOutput] = useState<{
    success: boolean
    outputPath?: string
    message: string
  } | null>(null)

  const {
    running: autoExportRunning,
    logs: autoExportLog,
    chapterList,
    stats,
    exportOutput: autoExportOutput,
    startAutoExport,
    cancelChapter,
    cancelAll,
  } = useAutoExport(projectId!)

  const exportRenpy = useMutation({
    mutationFn: () => projectService.exportRenpy(projectId!),
    onMutate: () => setExportOutput({ success: true, message: '正在导出 Ren\'Py 工程并同步资产...' }),
    onSuccess: (data) => {
      const msg = `导出成功: ${data.stats?.generatedFiles?.length ?? 0} 个脚本/配置文件`
      setExportOutput({ success: data.success, outputPath: data.outputPath, message: msg })
      toast.success('Ren\'Py 工程导出完成')
    },
    onError: (err: any) =>
      setExportOutput({ success: false, message: `导出失败: ${err.message}` }),
  })

  const generateAssets = useMutation({
    mutationFn: () => projectService.generateAssets(projectId!),
    onMutate: () => setExportOutput({ success: true, message: '正在调用云端生图模型批量生成缺失立绘与背景...' }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
      const msg = `生成完成: ${data.generated?.length ?? 0} 张图像${data.errors?.length ? `（${data.errors.length} 项失败）` : ''}`
      setExportOutput({ success: data.errors?.length === 0, message: msg })
      toast.success(msg)
    },
    onError: (err: any) =>
      setExportOutput({ success: false, message: `生成失败: ${err.message}` }),
  })

  const resetFailedMutation = useMutation({
    mutationFn: () => projectService.resetFailedChapters(projectId!),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: queryKeys.chapters(projectId) })
      qc.invalidateQueries({ queryKey: queryKeys.project(projectId) })
      toast.success(`已重置 ${res.resetCount} 个异常章节为待处理`)
    },
  })

  const reindexMutation = useMutation({
    mutationFn: () => projectService.reindex(projectId!),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: queryKeys.project(projectId) })
      qc.invalidateQueries({ queryKey: queryKeys.chapters(projectId) })
      qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
      toast.success(`磁盘对账完成：恢复 ${res.chaptersIndexed} 章 / ${res.scenesIndexed} 场景`)
    },
  })

  if (!project) return <div className="p-6 text-muted-foreground">加载中...</div>

  const checkSlotPreflight = (needImage: boolean): boolean => {
    if (!configV2) return true
    const dirConn = configV2.connections.find((c) => c.id === configV2.roleSlots.textDirector.connectionId)
    if (!dirConn || !dirConn.enabled) {
      toast.errorWithAction('主脑文本槽位未启用或未绑定连接，请先前往配置中心完成设置', {
        label: '前往模型配置',
        to: '/config',
      })
      return false
    }
    const isLocalText = dirConn.providerKind === 'local-sft' || dirConn.providerKind === 'ollama'
    if (!isLocalText && !dirConn.apiKey?.trim()) {
      toast.errorWithAction(`文本连接「${dirConn.name}」缺少 API Key，请先补充后再启动`, {
        label: '前往模型配置',
        to: '/config',
      })
      return false
    }
    if (needImage) {
      const imgConn = configV2.connections.find((c) => c.id === configV2.roleSlots.imageCloud.connectionId)
      if (!imgConn || !imgConn.enabled || (imgConn.providerKind !== 'agnes-image' && !imgConn.apiKey?.trim())) {
        toast.errorWithAction('云端生图槽位未配置有效 API Key，请先前往配置中心设置或关闭同步生图', {
          label: '前往模型配置',
          to: '/config',
        })
        return false
      }
    }
    return true
  }

  const failedChapters = chapters?.filter((c) => c.status === 'failed' || c.status === 'crashed') ?? []
  const readyChapters = chapters?.filter((c) => c.status === 'chapter_ready') ?? []

  // Wizard progress steps (aligned 1:1 with the 5-step sidebar)
  const step1Done = project.totalChapters > 0
  const bibleExists = Boolean(bibleRes?.exists && bibleRes?.worldBible)
  const step2Done = Boolean(bibleRes?.worldBible?.lockedByUser || readyChapters.length > 0)
  const step3Done = readyChapters.length > 0
  const step4Done = readyChapters.length === project.totalChapters && project.totalChapters > 0
  const step5Done = project.status === 'completed' || Boolean(exportOutput?.outputPath)

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-deep-purple flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" />
            {project.title}
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">源文件: {project.sourceFileName || '未导入'}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => reindexMutation.mutate()}
            disabled={reindexMutation.isPending}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-xl border border-border bg-card hover:bg-muted transition-colors cursor-pointer"
            title="从磁盘产物重建 SQLite 索引与章节完成状态"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reindexMutation.isPending ? 'animate-spin' : ''}`} />
            磁盘对账重建 (Reindex)
          </button>
          <StatusBadge status={project.status} />
        </div>
      </div>

      {/* Five-step Creation Progress Bar matching Sidebar */}
      <div className="border border-indigo-200/65 rounded-2xl p-4 bg-white/85 backdrop-blur-md shadow-card grid grid-cols-2 md:grid-cols-5 gap-2.5">
        {[
          { idx: 1, title: '导入与分章', done: step1Done, detail: `${project.totalChapters} 章`, to: `/projects/${projectId}/overview` },
          {
            idx: 2,
            title: '角色与世界观',
            done: step2Done,
            detail: bibleRes?.worldBible?.lockedByUser ? '已锁定设定' : bibleExists ? '已建档待锁定' : '待 Pass 0 建档',
            to: `/projects/${projectId}/bible`,
          },
          { idx: 3, title: 'AI 剧本导演', done: step3Done, detail: `${readyChapters.length}/${project.totalChapters} 已就绪`, to: `/projects/${projectId}/director` },
          { idx: 4, title: '立绘与背景', done: step4Done, detail: '可在工坊微调/生图', to: `/projects/${projectId}/art` },
          { idx: 5, title: '试玩与导出', done: step5Done, detail: '一键打包可玩工程', to: `/projects/${projectId}/preview` },
        ].map((st) => (
          <Link
            key={st.idx}
            to={st.to}
            className={`px-3 py-2.5 rounded-xl border text-xs transition-all hover:border-primary/50 hover:-translate-y-0.5 ${
              st.done ? 'bg-indigo-50/75 border-indigo-200' : 'bg-[#F6F7FD] border-indigo-100'
            }`}
          >
            <div className="flex items-center gap-1.5 font-semibold text-deep-purple">
              <span
                className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 ${
                  st.done ? 'bg-gradient-to-br from-primary to-sakura-dark text-white' : 'bg-indigo-100 text-primary'
                }`}
              >
                {st.done ? '✓' : st.idx}
              </span>
              <span className="truncate">{st.title}</span>
            </div>
            <p className="text-muted-foreground mt-1 ml-5 truncate">{st.detail}</p>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <InfoCard label="原始文件" value={project.sourceFileName || '未导入'} />
        <InfoCard label="总章节数" value={String(project.totalChapters)} />
        <InfoCard label="已完成章节" value={`${readyChapters.length}`} />
        <InfoCard label="异常章节" value={`${failedChapters.length}`} accent={failedChapters.length > 0} />
      </div>

      {/* Main Production Console */}
      <div className="border border-border rounded-2xl p-5 bg-card shadow-card space-y-4">
        <h3 className="font-semibold text-deep-purple flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-primary" /> 创作控制台
        </h3>

        <div className="flex flex-wrap gap-3">
          {project.status === 'created' && (
            <button
              onClick={() => {
                if (checkSlotPreflight(false)) runStructure.mutate()
              }}
              disabled={runStructure.isPending}
              className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-primary to-sakura-dark text-white rounded-xl font-medium disabled:opacity-50 transition-all hover:shadow-md cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {runStructure.isPending ? '解析中...' : '运行结构分章'}
            </button>
          )}
          <Link
            to={`/projects/${projectId}/bible`}
            className="flex items-center gap-2 px-4 py-2 border border-primary/40 text-deep-purple rounded-xl hover:bg-sakura/15 transition-all text-sm font-medium"
          >
            <BookOpen className="w-4 h-4 text-primary" /> 角色与世界观 (Pass 0)
          </Link>
          <Link
            to={`/projects/${projectId}/director`}
            className="flex items-center gap-2 px-4 py-2 border border-primary/40 text-deep-purple rounded-xl hover:bg-sakura/15 transition-all text-sm font-medium"
          >
            <FileText className="w-4 h-4 text-primary" /> 进入剧本导演台
          </Link>
          <Link
            to={`/projects/${projectId}/art`}
            className="flex items-center gap-2 px-4 py-2 border border-primary/40 text-deep-purple rounded-xl hover:bg-sakura/15 transition-all text-sm font-medium"
          >
            <Package className="w-4 h-4 text-primary" /> 立绘与背景工坊
          </Link>
          <Link
            to={`/projects/${projectId}/preview`}
            className="flex items-center gap-2 px-4 py-2 border border-primary/40 text-deep-purple rounded-xl hover:bg-sakura/15 transition-all text-sm font-medium"
          >
            <Eye className="w-4 h-4 text-primary" /> 剧院试玩
          </Link>
        </div>

        <div className="border-t border-border pt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={() => {
              if (checkSlotPreflight(includeAssetsOnAuto)) {
                startAutoExport({ generateAssets: includeAssetsOnAuto })
              }
            }}
            disabled={autoExportRunning}
            className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-primary to-sakura-dark text-white rounded-xl font-medium disabled:opacity-50 transition-all hover:shadow-lg text-sm cursor-pointer"
          >
            <Zap className="w-4 h-4" />
            {autoExportRunning ? '全流程执行中...' : '一键制作 (全章转译 → 导出)'}
          </button>

          <label className="flex items-center gap-1.5 text-xs text-deep-purple bg-muted/60 px-3 py-2 rounded-xl border border-border cursor-pointer">
            <input
              type="checkbox"
              checked={includeAssetsOnAuto}
              onChange={(e) => setIncludeAssetsOnAuto(e.target.checked)}
            />
            完成后同步调用云端生图
          </label>

          <button
            onClick={() => {
              if (checkSlotPreflight(true)) generateAssets.mutate()
            }}
            disabled={generateAssets.isPending}
            className="flex items-center gap-2 px-4 py-2 bg-white border border-primary/50 text-deep-purple rounded-xl font-medium disabled:opacity-50 transition-all hover:bg-sakura/15 text-sm cursor-pointer"
          >
            <Package className="w-4 h-4 text-primary" />
            {generateAssets.isPending ? '生成中...' : '补全生成缺失图像'}
          </button>

          <button
            onClick={() => exportRenpy.mutate()}
            disabled={exportRenpy.isPending || readyChapters.length === 0}
            title={readyChapters.length === 0 ? '请先完成至少 1 章剧本导演后再导出工程' : '导出可运行的 Ren\'Py 工程'}
            className="flex items-center gap-2 px-4 py-2 bg-deep-purple text-white rounded-xl font-medium transition-all hover:bg-deep-purple/90 hover:shadow-md text-sm cursor-pointer disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:border disabled:border-border"
          >
            <Download className="w-4 h-4" />
            {exportRenpy.isPending ? '导出中...' : '导出 Ren\'Py 工程'}
          </button>
        </div>

        {exportOutput && (
          <div className="p-3 rounded-xl border border-border bg-muted/40">
            <div
              className={`flex items-center gap-2 text-sm font-medium ${
                exportOutput.success ? 'text-emerald-700' : 'text-rose-700'
              }`}
            >
              {exportOutput.success ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
              {exportOutput.message}
            </div>
            {exportOutput.outputPath && (
              <p className="text-xs text-muted-foreground mt-1 ml-6 font-mono break-all">
                {exportOutput.outputPath}
              </p>
            )}
          </div>
        )}

        {/* Chapter-level SSE progress panel */}
        {autoExportRunning && (
          <div className="border border-border rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2 bg-muted/50 border-b border-border">
              <span className="text-sm font-medium text-deep-purple">批量处理实时进度</span>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="w-3 h-3" /> {stats.completed}</span>
                <span className="flex items-center gap-1 text-amber-700"><Loader2 className="w-3 h-3 animate-spin" /> {stats.running}</span>
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> {stats.queued}</span>
                <span className="flex items-center gap-1 text-rose-700"><AlertCircle className="w-3 h-3" /> {stats.failed}</span>
                <span className="flex items-center gap-1"><XCircle className="w-3 h-3" /> {stats.cancelled}</span>
                <button
                  onClick={cancelAll}
                  className="text-rose-700 hover:underline ml-2 flex items-center gap-1 font-medium"
                >
                  <StopCircle className="w-3 h-3" /> 全部取消
                </button>
              </div>
            </div>
            <div className="max-h-60 overflow-y-auto">
              {chapterList.map((ch) => (
                <ChapterProgressRow key={ch.chapterId} progress={ch} onCancel={cancelChapter} />
              ))}
              {chapterList.length === 0 && (
                <p className="text-xs text-muted-foreground p-4">等待队列启动...</p>
              )}
            </div>
          </div>
        )}

        {autoExportOutput && !autoExportRunning && (
          <div
            className={`p-3 rounded-xl border ${
              autoExportOutput.success
                ? 'border-emerald-300 bg-emerald-50/70'
                : 'border-rose-300 bg-rose-50/70'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              {autoExportOutput.success ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span className="text-emerald-800">一键处理完成</span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-4 h-4 text-rose-700" />
                  <span className="text-rose-800">一键处理未完成或已取消</span>
                </>
              )}
            </div>
            {autoExportOutput.outputPath && (
              <p className="text-xs text-deep-purple mt-1 ml-6 font-mono break-all">
                {autoExportOutput.outputPath}
              </p>
            )}
          </div>
        )}

        {autoExportLog.length > 0 && (
          <div className="rounded-xl bg-[#F4F5FC] border border-indigo-200/75 p-3.5 max-h-40 overflow-y-auto font-mono text-xs space-y-1">
            {autoExportLog.slice(-50).map((line, i) => (
              <p key={i} className="text-[#2E2B5F] leading-relaxed">
                {line}
              </p>
            ))}
            {autoExportRunning && <p className="text-primary font-semibold animate-pulse">处理中...</p>}
          </div>
        )}
      </div>

      {failedChapters.length > 0 && (
        <div className="border border-rose-300 rounded-2xl p-4 bg-rose-50/60 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-medium text-rose-800">异常章节 ({failedChapters.length})</h3>
            <button
              onClick={() => resetFailedMutation.mutate()}
              disabled={resetFailedMutation.isPending}
              className="flex items-center gap-1 px-3 py-1 text-xs rounded-lg bg-white border border-rose-300 text-rose-800 hover:bg-rose-100"
            >
              <RotateCcw className="w-3 h-3" /> 重置失败章节以供重跑
            </button>
          </div>
          <ul className="text-sm space-y-2 text-rose-900">
            {failedChapters.map((ch) => {
              const rawErr = ch.lastError || '处理失败'
              const firstLine = rawErr.split('\n')[0] ?? rawErr
              return (
                <li key={ch.chapterId} className="bg-white/70 rounded-xl border border-rose-200 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium shrink-0">第{ch.index + 1}章 {ch.title}</span>
                    <span className="text-xs text-rose-700 truncate flex-1">{firstLine}</span>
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
        </div>
      )}
    </div>
  )
}

function ChapterProgressRow({ progress, onCancel }: { progress: ChapterProgress; onCancel: (id: string) => void }) {
  const statusIcon = () => {
    switch (progress.status) {
      case 'completed':
        return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
      case 'running':
        return <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin" />
      case 'retry_scheduled':
        return <Loader2 className="w-3.5 h-3.5 text-sky-600 animate-spin" />
      case 'failed':
        return <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
      case 'cancelled':
        return <XCircle className="w-3.5 h-3.5 text-slate-400" />
      case 'queued':
        return <Clock className="w-3.5 h-3.5 text-muted-foreground" />
    }
  }

  return (
    <div className="flex items-center gap-2 px-4 py-1.5 text-xs border-b border-border/50 last:border-0 hover:bg-muted/30">
      {statusIcon()}
      <span className="font-medium w-16 shrink-0">Ch{progress.chapterIndex + 1}</span>
      <span className="text-muted-foreground flex-1 truncate">
        {progress.stage}
        {progress.message ? `: ${progress.message}` : ''}
      </span>
      {(progress.status === 'running' || progress.status === 'retry_scheduled') && (
        <button
          onClick={() => onCancel(progress.chapterId)}
          className="text-rose-600 hover:text-rose-800 shrink-0"
          title="取消该章"
        >
          <XCircle className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}

function InfoCard({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="border border-border rounded-2xl p-4 bg-card shadow-card">
      <p className="text-xs text-muted-foreground mb-1">{label}</p>
      <p className={`text-lg font-semibold truncate ${accent ? 'text-destructive' : 'text-deep-purple'}`} title={value}>
        {value}
      </p>
    </div>
  )
}
