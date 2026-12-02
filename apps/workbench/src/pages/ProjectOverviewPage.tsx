import { useState } from 'react'
import { useParams, Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Play,
  Download,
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
  ArrowRight,
  Image as ImageIcon,
  Users,
  Clapperboard,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { useProject, useRunStructure } from '@/hooks/useProjects'
import { useChapters } from '@/hooks/useChapters'
import { useAutoExport } from '@/hooks/useAutoExport'
import type { ChapterProgress } from '@/store/autoExportStore'
import { projectService } from '@/services/projects'
import { configService } from '@/services/config'
import { worldBibleApi } from '@/services/worldBible'
import { assetService } from '@/services/assets'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ClapperStrip, MangaStamp } from '@/components/common/AcgMotifs'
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
  const { data: assets } = useQuery({
    queryKey: queryKeys.assets(projectId),
    queryFn: () => assetService.list(projectId!),
    enabled: !!projectId,
    staleTime: 20_000,
  })
  const runStructure = useRunStructure(projectId!)

  const [includeAssetsOnAuto, setIncludeAssetsOnAuto] = useState(true)
  const [coverBgFailed, setCoverBgFailed] = useState(false)
  const [castImgFailed, setCastImgFailed] = useState<Record<string, boolean>>({})
  const [showAllChapters, setShowAllChapters] = useState(false)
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
    onMutate: () => setExportOutput({ success: true, message: "正在打包 Ren'Py 工程并同步立绘与背景..." }),
    onSuccess: (data) => {
      const msg = `导出成功：共生成 ${data.stats?.generatedFiles?.length ?? 0} 个脚本与配置文件`
      setExportOutput({ success: data.success, outputPath: data.outputPath, message: msg })
      toast.success("Ren'Py 工程导出完成")
    },
    onError: (err: any) =>
      setExportOutput({ success: false, message: `导出失败：${err.message}` }),
  })

  const generateAssets = useMutation({
    mutationFn: () => projectService.generateAssets(projectId!),
    onMutate: () => setExportOutput({ success: true, message: '正在调用云端生图模型补全缺失立绘与背景...' }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: queryKeys.assets(projectId) })
      const msg = `生图完成：新生成 ${data.generated?.length ?? 0} 张图像${data.errors?.length ? `（${data.errors.length} 项失败）` : ''}`
      setExportOutput({ success: (data.errors?.length ?? 0) === 0, message: msg })
      toast.success(msg)
    },
    onError: (err: any) =>
      setExportOutput({ success: false, message: `生成失败：${err.message}` }),
  })

  const resetFailedMutation = useMutation({
    mutationFn: () => projectService.resetFailedChapters(projectId!),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: queryKeys.chapters(projectId) })
      qc.invalidateQueries({ queryKey: queryKeys.project(projectId) })
      toast.success(`已重置 ${res.resetCount} 个异常章节为待转译`)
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

  if (!project) return <div className="p-6 text-[#5C647D]">加载企划档案中...</div>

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

  // Live project visual stats
  const allBgs = assets?.backgrounds ?? []
  const readyBgs = allBgs.filter((b) => b.status === 'generated' || b.status === 'manual')
  const allCharExprs = assets?.characters.flatMap((c) => c.expressions) ?? []
  const readyCharExprs = allCharExprs.filter((e) => e.status === 'generated' || e.status === 'manual')
  const totalAssetCount = allBgs.length + allCharExprs.length
  const readyAssetCount = readyBgs.length + readyCharExprs.length
  const missingAssetCount = Math.max(0, totalAssetCount - readyAssetCount)

  const coverBg = readyBgs[0] ?? null
  const castAvatars = (assets?.characters ?? [])
    .map((char) => {
      const readyExpr =
        char.expressions.find((e) => e.expression === 'neutral' && (e.status === 'generated' || e.status === 'manual')) ??
        char.expressions.find((e) => e.status === 'generated' || e.status === 'manual')
      return readyExpr ? { id: char.id, name: char.name || char.id, file: readyExpr.file } : null
    })
    .filter((item): item is { id: string; name: string; file: string } => item !== null)

  // 5-stage storyboard progress aligned with ProjectSidebar
  const step1Done = project.totalChapters > 0
  const bibleExists = Boolean(bibleRes?.exists && bibleRes?.worldBible)
  const step2Done = Boolean(bibleRes?.worldBible?.lockedByUser || readyChapters.length > 0)
  const step3Done = readyChapters.length > 0
  const step4Done = readyAssetCount > 0 && missingAssetCount === 0
  const step5Done = project.status === 'completed' || Boolean(exportOutput?.outputPath || autoExportOutput?.outputPath)

  const storyboardSteps = [
    {
      idx: '01',
      title: '导入分章',
      done: step1Done,
      active: !step1Done,
      detail: `${project.totalChapters} 章`,
      to: `/projects/${projectId}/overview`,
    },
    {
      idx: '02',
      title: '角色定妆',
      done: step2Done,
      active: step1Done && !step2Done,
      detail: bibleRes?.worldBible?.lockedByUser ? '已锁定设定' : bibleExists ? '待锁定' : '待 Pass 0',
      to: `/projects/${projectId}/bible`,
    },
    {
      idx: '03',
      title: '剧本导演',
      done: step3Done,
      active: step2Done && !step3Done,
      detail: `${readyChapters.length}/${project.totalChapters} 章就绪`,
      to: `/projects/${projectId}/director`,
    },
    {
      idx: '04',
      title: '立绘背景',
      done: step4Done,
      active: step3Done && !step4Done,
      detail: totalAssetCount > 0 ? `${readyAssetCount}/${totalAssetCount} 已出图` : '工坊管理',
      to: `/projects/${projectId}/art`,
    },
    {
      idx: '05',
      title: '试玩导出',
      done: step5Done,
      active: step3Done && !step5Done,
      detail: readyChapters.length > 0 ? '可试玩 / 打包' : '待出稿',
      to: `/projects/${projectId}/preview`,
    },
  ]

  const displayedChapters = showAllChapters ? (chapters ?? []) : (chapters ?? []).slice(0, 10)

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-8">
      {/* Layer 1: Light-Novel Production Cover & Cast Card */}
      <section className="card-manga-ink overflow-hidden">
        <div className="h-1.5 w-full flex" aria-hidden="true">
          <div className="flex-1 bg-[#2575FC]" />
          <div className="w-28 bg-[#E84C88]" />
        </div>

        <div className="p-4 md:p-5 flex flex-col md:flex-row gap-5 items-stretch">
          {/* Project Cover Artwork Frame */}
          <Link
            to={`/projects/${projectId}/art`}
            className="w-full md:w-56 aspect-video rounded-xl border-[1.5px] border-[#1E243B] bg-[#EEF3FA] overflow-hidden relative shrink-0 group"
            title="前往立绘与背景工坊查看或重绘封面剧照"
          >
            {coverBg && !coverBgFailed ? (
              <img
                src={assetService.imageUrl(projectId!, 'bg', coverBg.file)}
                alt={coverBg.label || project.title}
                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                onError={() => setCoverBgFailed(true)}
              />
            ) : (
              <div className="w-full h-full halftone-dots flex flex-col items-center justify-center p-3 text-center">
                <ImageIcon className="w-6 h-6 text-[#2575FC] mb-1" />
                <span className="text-[11px] font-semibold text-[#1E243B]">暂无生成场景剧照</span>
                <span className="text-[10px] text-[#5C647D] mt-0.5">出图后将自动展示封面</span>
              </div>
            )}
            <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-[#1E243B]/90 text-white text-[10px] font-semibold">
              {coverBg && !coverBgFailed ? `剧照 · ${coverBg.label || coverBg.id}` : '企划封面'}
            </span>
          </Link>

          {/* Center Title, Metrics & Cast Bar */}
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl md:text-2xl font-bold text-[#1E243B] tracking-tight truncate">
                    《{project.title}》
                  </h1>
                  <StatusBadge status={project.status} />
                </div>
                <p className="text-xs text-[#5C647D] truncate">
                  原稿文件：{project.sourceFileName || '未导入'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {project.status === 'created' && (
                  <button
                    onClick={() => {
                      if (checkSlotPreflight(false)) runStructure.mutate()
                    }}
                    disabled={runStructure.isPending}
                    className="btn-manga-primary px-3.5 py-1.5 text-xs"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {runStructure.isPending ? '解析中...' : '运行结构分章'}
                  </button>
                )}
                <button
                  onClick={() => reindexMutation.mutate()}
                  disabled={reindexMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-[#D9DFEC] bg-[#FAF9F5] text-[#5C647D] hover:border-[#1E243B] hover:text-[#1E243B] transition-colors cursor-pointer"
                  title="从磁盘产物重建 SQLite 索引与章节完成状态"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${reindexMutation.isPending ? 'animate-spin' : ''}`} />
                  磁盘对账
                </button>
              </div>
            </div>

            {/* Compact Metrics + Live Cast Avatars */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E6EAF2]">
              <div className="flex flex-wrap items-center gap-2">
                <MangaStamp tone="ink">共 {project.totalChapters} 章</MangaStamp>
                <MangaStamp tone={readyChapters.length > 0 ? 'emerald' : 'sky'}>
                  已就绪 {readyChapters.length} 章
                </MangaStamp>
                <MangaStamp tone="sky">
                  背景 {readyBgs.length}/{allBgs.length} · 立绘 {readyCharExprs.length}/{allCharExprs.length}
                </MangaStamp>
                {failedChapters.length > 0 && (
                  <MangaStamp tone="sakura">异常 {failedChapters.length} 章</MangaStamp>
                )}
              </div>

              {/* Cast Avatars Strip */}
              <div className="flex items-center gap-2">
                {castAvatars.length > 0 ? (
                  <Link
                    to={`/projects/${projectId}/art`}
                    className="flex items-center gap-1.5 group"
                    title="已生成立绘主角卡司（点击进入美术工坊）"
                  >
                    <span className="text-[11px] font-semibold text-[#5C647D] mr-0.5">主角卡司:</span>
                    {castAvatars.slice(0, 4).map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center gap-1 pr-2 rounded-lg bg-[#FAF9F5] border border-[#D9DFEC] group-hover:border-[#2575FC] transition-colors overflow-hidden"
                      >
                        <div className="w-7 h-7 bg-checkerboard shrink-0 overflow-hidden border-r border-[#D9DFEC]">
                          {!castImgFailed[c.id] ? (
                            <img
                              src={assetService.imageUrl(projectId!, 'char', c.file)}
                              alt={c.name}
                              className="w-full h-full object-cover object-top"
                              onError={() => setCastImgFailed((p) => ({ ...p, [c.id]: true }))}
                            />
                          ) : (
                            <Users className="w-4 h-4 m-1.5 text-[#5C647D]" />
                          )}
                        </div>
                        <span className="text-[11px] font-semibold text-[#1E243B] max-w-[60px] truncate">
                          {c.name}
                        </span>
                      </div>
                    ))}
                    {castAvatars.length > 4 && (
                      <span className="text-[11px] font-mono text-[#5C647D]">+{castAvatars.length - 4}</span>
                    )}
                  </Link>
                ) : (
                  <Link
                    to={`/projects/${projectId}/bible`}
                    className="inline-flex items-center gap-1 text-xs text-[#2575FC] font-medium hover:underline"
                  >
                    <Users className="w-3.5 h-3.5" />
                    前往角色与世界观定妆 →
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Layer 2: Single-Track 5-Stage Storyboard Progress Strip (No Redundant Nav Buttons) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {storyboardSteps.map((st) => (
          <Link
            key={st.idx}
            to={st.to}
            className={`rounded-xl px-3 py-2.5 border-[1.5px] transition-all flex flex-col justify-between gap-1 group ${
              st.done
                ? 'bg-white border-emerald-400 shadow-[2px_2px_0_#A7F3D0] hover:-translate-y-0.5'
                : st.active
                  ? 'bg-[#EBF3FF] border-[#1E243B] shadow-[2px_2px_0_#1E243B] hover:-translate-y-0.5'
                  : 'bg-white border-[#D9DFEC] hover:border-[#1E243B]/60'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                    st.done
                      ? 'bg-emerald-600 text-white'
                      : st.active
                        ? 'bg-[#2575FC] text-white'
                        : 'bg-[#F1F3F8] text-[#5C647D]'
                  }`}
                >
                  {st.done ? '✓' : st.idx}
                </span>
                <span className="text-xs font-bold text-[#1E243B] truncate group-hover:text-[#2575FC]">
                  {st.title}
                </span>
              </div>
              <ArrowRight className="w-3 h-3 text-[#94A3B8] group-hover:text-[#2575FC] shrink-0" />
            </div>
            <p className="text-[11px] text-[#5C647D] truncate pl-0.5">{st.detail}</p>
          </Link>
        ))}
      </section>

      {/* Layer 3: Two-Column Production Desk (Auto Pipeline vs Manual Delivery) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Column: Full-Auto One-Click Pipeline */}
        <div className="lg:col-span-7 card-manga-ink overflow-hidden flex flex-col">
          <ClapperStrip variant="ink" />

          <div className="p-5 flex-1 flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Clapperboard className="w-4 h-4 text-[#2575FC]" />
                  <h2 className="text-base font-bold text-[#1E243B]">全自动一键制片</h2>
                  <MangaStamp tone="sky">TAKE · AUTO</MangaStamp>
                </div>
                <p className="text-xs text-[#5C647D] leading-relaxed">
                  按顺序推进全书结构分章、剧本导演转译，并自动整合产出物生成可运行 Ren&apos;Py 工程。
                </p>
              </div>
              <img
                src="/mascots/chibi-clapper.png"
                alt="导演场记看板娘"
                className="w-14 h-14 object-contain shrink-0 hidden sm:block select-none"
              />
            </div>

            {/* Clean Switch Row */}
            <div className="rounded-xl bg-[#FAF9F5] border border-[#D9DFEC] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#1E243B]">转译完成后自动补全立绘与背景</p>
                <p className="text-[11px] text-[#5C647D] truncate">
                  {includeAssetsOnAuto
                    ? '已开启：将自动调用云端生图槽位补齐缺失图像'
                    : '已关闭：仅完成剧本转译与工程导出，图像稍后在工坊补全'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={includeAssetsOnAuto}
                aria-label="转译完成后自动补全立绘与背景"
                onClick={() => setIncludeAssetsOnAuto((v) => !v)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-[1.5px] border-[#1E243B] transition-colors ${
                  includeAssetsOnAuto ? 'bg-[#2575FC]' : 'bg-[#CBD5E1]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white border border-[#1E243B] transition-transform mt-0.5 ${
                    includeAssetsOnAuto ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {/* Single Focused Primary CTA */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => {
                  if (checkSlotPreflight(includeAssetsOnAuto)) {
                    startAutoExport({ generateAssets: includeAssetsOnAuto })
                  }
                }}
                disabled={autoExportRunning}
                className="btn-manga-primary flex-1 justify-center px-5 py-3 text-sm"
              >
                {autoExportRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    全流程制片运行中 ({stats.completed}/{stats.total || project.totalChapters || '?'})...
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4" />
                    一键制片（全章转译 → 导出）
                  </>
                )}
              </button>

              {autoExportRunning && (
                <button
                  onClick={cancelAll}
                  className="btn-manga-outline px-4 py-3 text-xs text-rose-700 border-rose-500 hover:bg-rose-50"
                >
                  <StopCircle className="w-4 h-4" />
                  全部取消
                </button>
              )}
            </div>

            {/* Real-time SSE Queue & Log Drawer */}
            {autoExportRunning && (
              <div className="border-[1.5px] border-[#1E243B] rounded-xl overflow-hidden bg-white">
                <div className="flex items-center justify-between px-3.5 py-2 bg-[#F1F3F8] border-b border-[#D9DFEC]">
                  <span className="text-xs font-bold text-[#1E243B]">实时制片队列</span>
                  <div className="flex items-center gap-3 text-[11px] font-mono">
                    <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="w-3 h-3" /> {stats.completed}</span>
                    <span className="flex items-center gap-1 text-amber-700"><Loader2 className="w-3 h-3 animate-spin" /> {stats.running}</span>
                    <span className="flex items-center gap-1 text-[#5C647D]"><Clock className="w-3 h-3" /> {stats.queued}</span>
                    <span className="flex items-center gap-1 text-rose-700"><AlertCircle className="w-3 h-3" /> {stats.failed}</span>
                    <span className="flex items-center gap-1 text-[#94A3B8]"><XCircle className="w-3 h-3" /> {stats.cancelled}</span>
                  </div>
                </div>
                <div className="max-h-52 overflow-y-auto">
                  {chapterList.map((ch) => (
                    <ChapterProgressRow key={ch.chapterId} progress={ch} onCancel={cancelChapter} />
                  ))}
                  {chapterList.length === 0 && (
                    <p className="text-xs text-[#5C647D] p-3.5">等待任务队列启动...</p>
                  )}
                </div>
              </div>
            )}

            {autoExportOutput && !autoExportRunning && (
              <div
                className={`p-3 rounded-xl border-[1.5px] ${
                  autoExportOutput.success
                    ? 'border-emerald-400 bg-emerald-50/75'
                    : 'border-rose-400 bg-rose-50/75'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  {autoExportOutput.success ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                      <span className="text-emerald-800">一键制片完成</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-rose-700" />
                      <span className="text-rose-800">一键制片未完成或已取消</span>
                    </>
                  )}
                </div>
                {autoExportOutput.outputPath && (
                  <p className="text-[11px] text-[#1E243B] mt-1 ml-6 font-mono break-all">
                    {autoExportOutput.outputPath}
                  </p>
                )}
              </div>
            )}

            {autoExportLog.length > 0 && (
              <details open={autoExportRunning} className="rounded-xl bg-[#FAF9F5] border border-[#D9DFEC]">
                <summary className="px-3.5 py-2 text-xs font-semibold text-[#1E243B] cursor-pointer select-none">
                  管线执行流水日志 ({autoExportLog.length} 条)
                </summary>
                <div className="px-3.5 pb-3 max-h-40 overflow-y-auto font-mono text-[11px] space-y-1 border-t border-[#E6EAF2] pt-2">
                  {autoExportLog.slice(-50).map((line, i) => (
                    <p key={i} className="text-[#334155] leading-relaxed">
                      {line}
                    </p>
                  ))}
                </div>
              </details>
            )}
          </div>
        </div>

        {/* Right Column: Asset Completion & Ren'Py Delivery Desk */}
        <div className="lg:col-span-5 card-manga p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#1E243B]">单项补全与交付</h2>
                <p className="text-xs text-[#5C647D] mt-0.5">剧本微调或手动补图后，可随时单独重打包</p>
              </div>
              <MangaStamp tone="sakura">交付台</MangaStamp>
            </div>

            {/* Card A: Art Asset Completion */}
            <div className="rounded-xl border border-[#D9DFEC] bg-[#FAF9F5] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1E243B] flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-[#2575FC]" />
                  美术资产补全
                </span>
                <Link
                  to={`/projects/${projectId}/art`}
                  className="text-[11px] font-semibold text-[#2575FC] hover:underline"
                >
                  进入工坊 →
                </Link>
              </div>
              <p className="text-[11px] text-[#5C647D]">
                {totalAssetCount > 0
                  ? `已就绪 ${readyAssetCount} / ${totalAssetCount} 项，待补全 ${missingAssetCount} 项立绘或背景`
                  : '完成章节导演或 Pass 0 建档后，可在此一键补全所有缺失图像'}
              </p>
              <button
                onClick={() => {
                  if (checkSlotPreflight(true)) generateAssets.mutate()
                }}
                disabled={generateAssets.isPending}
                className="btn-manga-outline w-full justify-center px-4 py-2 text-xs"
              >
                {generateAssets.isPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    云端生图补全中...
                  </>
                ) : (
                  <>
                    <Package className="w-3.5 h-3.5 text-[#2575FC]" />
                    补全生成缺失图像
                  </>
                )}
              </button>
            </div>

            {/* Card B: Ren'Py Project Export */}
            <div className="rounded-xl border border-[#D9DFEC] bg-[#FAF9F5] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1E243B] flex items-center gap-1.5">
                  <Download className="w-3.5 h-3.5 text-[#E84C88]" />
                  Ren&apos;Py 工程导出
                </span>
                <Link
                  to={`/projects/${projectId}/preview`}
                  className="text-[11px] font-semibold text-[#2575FC] hover:underline"
                >
                  剧院试玩 →
                </Link>
              </div>
              <p className="text-[11px] text-[#5C647D]">
                {readyChapters.length > 0
                  ? `当前有 ${readyChapters.length} / ${project.totalChapters} 章脚本已就绪，可直接打包可玩工程`
                  : '至少完成 1 章剧本导演转译后即可打包导出'}
              </p>
              <button
                onClick={() => exportRenpy.mutate()}
                disabled={exportRenpy.isPending || readyChapters.length === 0}
                title={readyChapters.length === 0 ? '请先完成至少 1 章剧本导演后再导出工程' : "导出可运行的 Ren'Py 工程"}
                className="btn-manga-ink w-full justify-center px-4 py-2 text-xs"
              >
                {exportRenpy.isPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    正在打包工程...
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    导出 Ren&apos;Py 工程
                  </>
                )}
              </button>
            </div>
          </div>

          {exportOutput && (
            <div
              className={`p-3 rounded-xl border text-xs ${
                exportOutput.success
                  ? 'border-emerald-300 bg-emerald-50/75 text-emerald-900'
                  : 'border-rose-300 bg-rose-50/75 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {exportOutput.success ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" /> : <AlertCircle className="w-3.5 h-3.5 text-rose-700" />}
                <span>{exportOutput.message}</span>
              </div>
              {exportOutput.outputPath && (
                <p className="text-[11px] text-[#5C647D] mt-1 font-mono break-all">
                  {exportOutput.outputPath}
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Failed Chapters Alert */}
      {failedChapters.length > 0 && (
        <section className="rounded-2xl border-[1.5px] border-rose-400 p-4 bg-rose-50/70 space-y-2.5 shadow-[3px_3px_0_#FECDD3]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-rose-900">异常章节 ({failedChapters.length})</h3>
            <button
              onClick={() => resetFailedMutation.mutate()}
              disabled={resetFailedMutation.isPending}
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
                    <span className="font-semibold shrink-0">第{ch.index + 1}章 {ch.title}</span>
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

      {/* Layer 4: Storyboard Chapter Sheet */}
      {chapters && chapters.length > 0 && (
        <section className="card-manga overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E6EAF2] bg-[#FAF9F5] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-1.5 h-4 rounded-full bg-[#2575FC]" />
              <h2 className="text-sm font-bold text-[#1E243B]">章节制片台账</h2>
              <span className="text-xs text-[#5C647D] font-mono">
                ({readyChapters.length}/{chapters.length} 已就绪)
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
              onClick={() => setShowAllChapters((v) => !v)}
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
