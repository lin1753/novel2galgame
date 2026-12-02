import { NavLink, Link, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { FolderOpen, Plus, Settings, Cpu, Loader2, BookOpen } from 'lucide-react'
import { configService } from '@/services/config'
import { useProject } from '@/hooks/useProjects'
import { useAutoExport } from '@/hooks/useAutoExport'
import { queryKeys } from '@/lib/queryKeys'

const links = [
  { to: '/', label: '项目列表', icon: FolderOpen },
  { to: '/projects/new', label: '新建项目', icon: Plus },
  { to: '/config', label: '模型配置', icon: Settings },
]

function LogoIcon() {
  return (
    <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#5B5CE6] via-[#7C5CFF] to-[#EC5FA0] flex items-center justify-center shadow-sm shadow-indigo-500/25 shrink-0">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        <path d="M8 7h6" />
        <path d="M8 11h4" />
      </svg>
    </div>
  )
}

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
    <header className="h-14 border-b border-indigo-200/65 bg-white/82 backdrop-blur-md flex items-center px-3 md:px-5 gap-2 md:gap-4 shrink-0 overflow-hidden shadow-[0_1px_12px_rgba(79,70,229,0.04)]">
      <div className="flex items-center gap-2.5 min-w-0">
        <Link to="/" className="flex items-center gap-2.5 hover:opacity-85 transition-opacity min-w-0">
          <LogoIcon />
          <span className="font-bold text-sm md:text-base text-brand-gradient truncate">
            All Novel Can Be Galgame
          </span>
        </Link>

        {projectId && project && (
          <div className="hidden md:flex items-center gap-1.5 pl-3 ml-1 border-l border-indigo-200/70 min-w-0">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50/90 border border-indigo-200/70 text-xs font-semibold text-deep-purple truncate max-w-[180px]" title={project.title}>
              <BookOpen className="w-3 h-3 text-primary shrink-0" />
              <span className="truncate">《{project.title}》</span>
            </span>
          </div>
        )}
      </div>

      {/* Center Status Pills: Active Slots & Running Background Progress */}
      <div className={`${projectId ? 'hidden lg:flex' : 'hidden md:flex'} items-center gap-2 ml-2 min-w-0`}>
        {cfgV2 && (
          <Link
            to="/config"
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F6F7FD] border border-indigo-200/75 text-[11px] text-muted-foreground hover:border-primary/50 hover:text-deep-purple transition-colors min-w-0"
            title="点击配置或预检模型槽位"
          >
            <Cpu className="w-3 h-3 text-primary shrink-0" />
            <span className="truncate max-w-[130px]">主脑: {findConnName(cfgV2.roleSlots.textDirector.connectionId)}</span>
            <span className="opacity-35">|</span>
            <span className="truncate max-w-[130px]">解析: {findConnName(cfgV2.roleSlots.textFast.connectionId)}</span>
            <span className="opacity-35">|</span>
            <span className="truncate max-w-[130px]">生图: {findConnName(cfgV2.roleSlots.imageCloud.connectionId)}</span>
          </Link>
        )}

        {projectId && running && (
          <Link
            to={`/projects/${projectId}/overview`}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-primary text-[11px] font-medium shrink-0"
          >
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>后台运行中 ({stats.completed}/{stats.total || '?'})</span>
          </Link>
        )}
      </div>

      <nav className="flex items-center gap-1 ml-auto shrink-0">
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            title={label}
            aria-label={label}
            className={({ isActive }) =>
              `flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-sm transition-all duration-200 ${
                isActive
                  ? 'bg-gradient-to-r from-primary/15 to-sakura/15 text-primary font-semibold border border-indigo-200/80 shadow-xs'
                  : 'text-muted-foreground hover:text-deep-purple hover:bg-indigo-50/70'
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
