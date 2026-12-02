import { Link } from 'react-router'
import { Plus, Trash2, ArrowRight, BookOpen } from 'lucide-react'
import { useProjects, useDeleteProject } from '@/hooks/useProjects'
import { StatusBadge } from '@/components/common/StatusBadge'
import { ClapperStrip, MangaStamp } from '@/components/common/AcgMotifs'

const PIPELINE_STEPS = ['结构分章', 'Pass 0 选角', '剧本导演', '立绘与背景', '试玩与导出']

export function ProjectListPage() {
  const { data: projects, isLoading } = useProjects()
  const deleteProject = useDeleteProject()

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Light-Novel Production Studio Hero */}
      <section className="card-manga-ink overflow-hidden">
        <ClapperStrip variant="sky" />
        <div className="p-5 md:p-6 flex flex-wrap items-center justify-between gap-5">
          <div className="space-y-3 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <MangaStamp tone="sakura">栞 轻小说视觉化制片室</MangaStamp>
              <MangaStamp tone="ink">LOCAL STUDIO</MangaStamp>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold text-[#1E243B] tracking-tight">
              创作项目书架
            </h1>
            <p className="text-sm text-[#5C647D]">
              导入轻小说与长篇 txt 原稿，自动完成剧本导演演出、立绘与背景生成及 Ren&apos;Py 工程打包
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {PIPELINE_STEPS.map((label, idx) => (
                <div key={label} className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#FAF9F5] text-[#1E243B] border border-[#D9DFEC]">
                    <span className="font-mono text-[#2575FC] font-bold">0{idx + 1}</span>
                    {label}
                  </span>
                  {idx < PIPELINE_STEPS.length - 1 && (
                    <ArrowRight className="w-3 h-3 text-[#94A3B8]" />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-end gap-4 shrink-0 ml-auto">
            <img
              src="/mascots/chibi-novel.png"
              alt="手捧小说的制片室看板娘"
              className="hidden sm:block w-24 h-28 object-contain select-none"
            />
            <Link
              to="/projects/new"
              className="btn-manga-primary px-5 py-2.5 text-sm"
            >
              <Plus className="w-4 h-4" />
              新建项目
            </Link>
          </div>
        </div>
      </section>

      {isLoading && (
        <div className="text-center py-20">
          <div className="w-8 h-8 border-2 border-[#2575FC] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-[#5C647D] mt-3 text-sm">正在整理书架企划...</p>
        </div>
      )}

      {projects && projects.length === 0 && (
        <div className="card-manga text-center py-16 px-6">
          <img
            src="/mascots/chibi-novel.png"
            alt="空书架看板娘"
            className="w-24 h-24 object-contain mx-auto mb-3 select-none"
          />
          <p className="text-lg font-bold text-[#1E243B] mb-1">书架上还没有企划</p>
          <p className="text-sm text-[#5C647D] mb-4">点击右上方「新建项目」导入你的第一部小说原稿</p>
          <Link to="/projects/new" className="btn-manga-primary px-4 py-2 text-xs">
            <BookOpen className="w-3.5 h-3.5" />
            导入小说原稿
          </Link>
        </div>
      )}

      {/* Light-Novel Spine Book Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {projects?.map((p) => {
          const pct =
            p.totalChapters > 0 ? Math.round((p.readyChapters / p.totalChapters) * 100) : 0
          const spineColor =
            p.status === 'completed' || p.status === 'preview_ready'
              ? 'bg-emerald-500'
              : p.totalChapters > 0
                ? 'bg-[#2575FC]'
                : 'bg-[#94A3B8]'

          return (
            <div
              key={p.projectId}
              className="card-manga-interactive overflow-hidden group flex"
            >
              {/* Book Spine Color Strip */}
              <div className={`w-2 shrink-0 border-r border-[#1E243B]/15 ${spineColor}`} aria-hidden="true" />

              <div className="p-5 flex-1 min-w-0 flex flex-col justify-between">
                <Link to={`/projects/${p.projectId}/overview`} className="block space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-bold text-[#1E243B] truncate text-base group-hover:text-[#2575FC] transition-colors">
                      《{p.title}》
                    </h3>
                    <StatusBadge status={p.status} />
                  </div>
                  <div className="text-xs text-[#5C647D] space-y-2">
                    <p className="truncate">原稿：{p.sourceFileName || '未导入'}</p>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span>剧本转译进度</span>
                        <span className="font-mono font-semibold text-[#1E243B]">
                          {p.readyChapters}/{p.totalChapters} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-[#EDF0F7] border border-[#D9DFEC] overflow-hidden">
                        <div
                          className="h-full bg-[#2575FC] transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <p className="text-[11px] font-mono">创建于 {new Date(p.createdAt).toLocaleDateString('zh-CN')}</p>
                  </div>
                </Link>

                <div className="mt-4 pt-2.5 border-t border-[#EDF0F7] flex items-center justify-between">
                  <Link
                    to={`/projects/${p.projectId}/overview`}
                    className="text-xs font-semibold text-[#2575FC] hover:underline inline-flex items-center gap-1"
                  >
                    进入制片台 <ArrowRight className="w-3 h-3" />
                  </Link>
                  <button
                    onClick={(e) => {
                      e.preventDefault()
                      if (confirm('确认删除该项目?')) deleteProject.mutate(p.projectId)
                    }}
                    aria-label={`删除项目 ${p.title}`}
                    title="删除项目"
                    className="p-1.5 text-[#94A3B8] hover:text-rose-600 transition-colors rounded-lg hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
