import { NavLink, Link, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { FolderOpen, Plus, Settings, Cpu, Loader2, BookOpen } from 'lucide-react'
import { configService } from '@/services/config'
import { useProject } from '@/hooks/useProjects'
import { useAutoExport } from '@/hooks/useAutoExport'
import { queryKeys } from '@/lib/queryKeys'
import { StudioEmblem } from '@/components/common/AcgMotifs'

const links = [
  { to: '/', label: '项目书架', icon: FolderOpen },
  { to: '/projects/new', label: '导入新作', icon: Plus },
  { to: '/config', label: '模型配置', icon: Settings },
]

export function TopBar() {
  const { projectId } = useParams<{ projectId?: string }>()
  const { data: project } = useProject(projectId ?? '')
  const { data: cfgV2 } = useQuery({
    queryKey: queryKeys.configV2,
    queryFn: configService.getV2,
    staleTime: 30_000,
  })
  const { running, stats } = useAutoExport(projectId ?? '')

  const findConnName = (id?: string) =>
    cfgV2?.connections.find((c) => c.id === id)?.name ?? '未绑定'

  return (
    <header className="h-14 border-b-[1.5px] border-[#D9DFEC] bg-white flex items-center px-3 md:px-5 gap-2 md:gap-4 shrink-0 overflow-hidden">
      <div className="flex items-center gap-2.5 min-w-0">
        <Link to="/" className="flex items-center gap-2.5 hover:opacity-90 transition-opacity min-w-0">
          <StudioEmblem />
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-bold text-sm md:text-base text-[#1E243B] tracking-tight truncate">
              All Novel Can Be Galgame
            </span>
            <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#FFF0F5] text-[#BE185D] border border-[#F472B6] shrink-0">
              栞 制片室
            </span>
          </div>
        </Link>

        {projectId && project && (
          <div className="hidden md:flex items-center gap-1.5 pl-3 ml-1 border-l-[1.5px] border-[#D9DFEC] min-w-0">
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EBF3FF] border border-[#93C5FD] text-xs font-semibold text-[#1E243B] truncate max-w-[190px]"
              title={project.title}
            >
              <BookOpen className="w-3.5 h-3.5 text-[#2575FC] shrink-0" />
              <span className="truncate">《{project.title}》</span>
            </span>
          </div>
        )}
      </div>

      {/* Active Slot Telemetry */}
      <div className={`${projectId ? 'hidden lg:flex' : 'hidden md:flex'} items-center gap-2 ml-2 min-w-0`}>
        {cfgV2 && (
          <Link
            to="/config"
            className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#FAF9F5] border border-[#D9DFEC] text-[11px] text-[#5C647D] hover:border-[#1E243B] hover:text-[#1E243B] transition-colors min-w-0"
            title="点击配置或预检模型槽位"
          >
            <Cpu className="w-3 h-3 text-[#2575FC] shrink-0" />
            <span className="truncate max-w-[130px]">主脑: {findConnName(cfgV2.roleSlots.textDirector.connectionId)}</span>
            <span className="opacity-35">/</span>
            <span className="truncate max-w-[130px]">解析: {findConnName(cfgV2.roleSlots.textFast.connectionId)}</span>
            <span className="opacity-35">/</span>
            <span className="truncate max-w-[130px]">生图: {findConnName(cfgV2.roleSlots.imageCloud.connectionId)}</span>
          </Link>
        )}

        {projectId && running && (
          <Link
            to={`/projects/${projectId}/overview`}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EBF3FF] border-[1.5px] border-[#2575FC] text-[#1D4ED8] text-[11px] font-semibold shrink-0"
          >
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>制片队列 ({stats.completed}/{stats.total || '?'})</span>
          </Link>
        )}
      </div>

      <nav className="flex items-center gap-1.5 ml-auto shrink-0">
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            title={label}
            aria-label={label}
            className={({ isActive }) =>
              `flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all ${
                isActive
                  ? 'bg-[#EBF3FF] text-[#1D4ED8] font-semibold border-[1.5px] border-[#1E243B] shadow-[2px_2px_0_#1E243B]'
                  : 'text-[#5C647D] border-[1.5px] border-transparent hover:text-[#1E243B] hover:bg-[#F1F3F8]'
              }`
            }
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">{label}</span>
          </NavLink>
        ))}
      </nav>
    </header>
  )
}
