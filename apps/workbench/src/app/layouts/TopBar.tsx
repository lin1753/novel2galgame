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
    <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sakura to-[#D4A89C] flex items-center justify-center shadow-sm shrink-0">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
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
    <header className="h-14 border-b border-border/60 flex items-center px-3 md:px-5 gap-2 md:gap-4 glass-subtle shrink-0 overflow-hidden">
      <div className="flex items-center gap-2.5 min-w-0">
        <Link to="/" className="flex items-center gap-2 hover:opacity-85 transition-opacity min-w-0">
          <LogoIcon />
          <span className="font-bold text-sm md:text-base text-deep-purple truncate">
            All Novel Can Be Galgame
          </span>
        </Link>

        {projectId && project && (
          <div className="hidden md:flex items-center gap-2 pl-3 ml-1 border-l border-border/70 min-w-0">
            <BookOpen className="w-3.5 h-3.5 text-primary shrink-0" />
            <span className="text-sm font-medium text-deep-purple truncate max-w-[160px]" title={project.title}>
              《{project.title}》
            </span>
          </div>
        )}
      </div>

      {/* Center Status Pills: Active Slots & Running Background Progress */}
      <div className={`${projectId ? 'hidden lg:flex' : 'hidden md:flex'} items-center gap-2 ml-2 min-w-0`}>
        {cfgV2 && (
          <Link
            to="/config"
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-card/85 border border-border/80 text-[11px] text-muted-foreground hover:border-primary/50 hover:text-deep-purple transition-colors min-w-0"
            title="点击配置或预检模型槽位"
          >
            <Cpu className="w-3 h-3 text-primary shrink-0" />
            <span className="truncate max-w-[130px]">主脑: {findConnName(cfgV2.roleSlots.textDirector.connectionId)}</span>
            <span className="opacity-40">|</span>
            <span className="truncate max-w-[130px]">解析: {findConnName(cfgV2.roleSlots.textFast.connectionId)}</span>
            <span className="opacity-40">|</span>
            <span className="truncate max-w-[130px]">生图: {findConnName(cfgV2.roleSlots.imageCloud.connectionId)}</span>
          </Link>
        )}

        {projectId && running && (
          <Link
            to={`/projects/${projectId}/overview`}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-medium shrink-0"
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
              `flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-sm transition-all duration-200 ${
                isActive
                  ? 'bg-sakura/20 text-deep-purple font-medium shadow-sm'
                  : 'text-muted-foreground hover:text-deep-purple hover:bg-sakura/10'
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
