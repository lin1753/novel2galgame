import { Link } from 'react-router'
import { Plus, Trash2, BookOpen, Sparkles, ArrowRight } from 'lucide-react'
import { useProjects, useDeleteProject } from '@/hooks/useProjects'
import { StatusBadge } from '@/components/common/StatusBadge'
import { GlassCard } from '@/components/common/GlassCard'

const PIPELINE_STEPS = ['结构分章', 'Pass 0 选角', '剧本导演', '立绘与背景', '试玩与导出']

export function ProjectListPage() {
  const { data: projects, isLoading } = useProjects()
  const deleteProject = useDeleteProject()

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Luminous Hero Header aligned with promo artwork */}
      <GlassCard hover={false} className="p-6 md:p-7 relative overflow-hidden">
        <div className="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-gradient-to-br from-primary/15 via-sakura-dark/10 to-sakura/20 blur-2xl pointer-events-none" />
        <div className="relative flex flex-wrap items-center justify-between gap-5">
          <div className="space-y-2.5 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-primary border border-indigo-200/80">
              <Sparkles className="w-3 h-3" /> All Novel Can Be Galgame Studio
            </span>
            <h1 className="text-2xl md:text-3xl font-bold text-brand-gradient tracking-tight">
              创作项目工坊
            </h1>
            <p className="text-sm text-muted-foreground">
              将轻小说与长篇 txt 一键转化为可试玩视觉小说与 Ren&apos;Py 商业级工程
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {PIPELINE_STEPS.map((label, idx) => (
                <div key={label} className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#F4F5FC] text-deep-purple border border-indigo-200/60">
                    <span className="text-primary font-bold">0{idx + 1}</span>
                    {label}
                  </span>
                  {idx < PIPELINE_STEPS.length - 1 && (
                    <ArrowRight className="w-3 h-3 text-indigo-300" />
                  )}
                </div>
              ))}
            </div>
          </div>

          <Link
            to="/projects/new"
            className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-primary to-sakura-dark text-white rounded-xl font-semibold shadow-md shadow-indigo-500/25 hover:shadow-lg transition-all duration-200 hover:scale-[1.02]"
          >
            <Plus className="w-4 h-4" />
            新建项目
          </Link>
        </div>
      </GlassCard>

      {isLoading && (
        <div className="text-center py-20">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-muted-foreground mt-3 text-sm">加载项目中...</p>
        </div>
      )}

      {projects && projects.length === 0 && (
        <GlassCard hover={false} className="text-center py-20">
          <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-indigo-50 to-pink-50 border border-indigo-100 flex items-center justify-center mx-auto mb-4">
            <BookOpen className="w-9 h-9 text-primary" />
          </div>
          <p className="text-lg font-semibold text-deep-purple mb-1">还没有项目</p>
          <p className="text-sm text-muted-foreground">点击右上角“新建项目”导入你的第一部小说</p>
        </GlassCard>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {projects?.map((p) => {
          const pct =
            p.totalChapters > 0 ? Math.round((p.readyChapters / p.totalChapters) * 100) : 0
          return (
            <GlassCard key={p.projectId} className="p-5 group flex flex-col justify-between">
              <Link to={`/projects/${p.projectId}/overview`} className="block space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold text-deep-purple truncate text-base group-hover:text-primary transition-colors">
                    {p.title}
                  </h3>
                  <StatusBadge status={p.status} />
                </div>
                <div className="text-xs text-muted-foreground space-y-1.5">
                  <p className="truncate">源文件: {p.sourceFileName || '未导入'}</p>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span>章节完成度</span>
                      <span className="font-medium text-deep-purple">
                        {p.readyChapters}/{p.totalChapters} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-indigo-100/80 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-primary to-sakura transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <p>创建于 {new Date(p.createdAt).toLocaleDateString('zh-CN')}</p>
                </div>
              </Link>
              <div className="mt-4 pt-2.5 border-t border-indigo-100/70 flex items-center justify-between">
                <Link
                  to={`/projects/${p.projectId}/overview`}
                  className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
                >
                  进入创作台 <ArrowRight className="w-3 h-3" />
                </Link>
                <button
                  onClick={(e) => {
                    e.preventDefault()
                    if (confirm('确认删除该项目?')) deleteProject.mutate(p.projectId)
                  }}
                  aria-label={`删除项目 ${p.title}`}
                  title="删除项目"
                  className="p-1.5 text-muted-foreground/60 hover:text-destructive transition-colors rounded-lg hover:bg-destructive/10 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </GlassCard>
          )
        })}
      </div>
    </div>
  )
}
