import { NavLink, useParams } from 'react-router'
import {
  LayoutDashboard,
  Users,
  Clapperboard,
  Palette,
  Play,
  ListTodo,
  Sparkles,
} from 'lucide-react'

const primaryWorkflowLinks = [
  { to: 'overview', label: '1. 总览与导出', icon: LayoutDashboard },
  { to: 'bible', label: '2. 角色与世界观', icon: Users },
  { to: 'director', label: '3. 剧本导演台', icon: Clapperboard },
  { to: 'art', label: '4. 立绘与背景工坊', icon: Palette },
  { to: 'preview', label: '5. 剧院试玩', icon: Play },
]

export function ProjectSidebar() {
  const { projectId } = useParams<{ projectId: string }>()
  const base = `/projects/${projectId}`

  return (
    <aside className="w-48 lg:w-52 border-r border-border/60 glass-subtle flex flex-col py-3 shrink-0">
      <div className="px-4 mb-3 flex items-center gap-2">
        <Sparkles className="w-4 h-4 text-sakura animate-sparkle" />
        <span className="text-xs font-medium text-deep-purple/70 uppercase tracking-wider">创作工作台</span>
      </div>

      <nav className="flex flex-col gap-1 px-2 flex-1">
        {primaryWorkflowLinks.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={`${base}/${to}`}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm transition-all duration-200 ${
                isActive
                  ? 'bg-gradient-to-r from-sakura/25 to-sakura/10 text-deep-purple font-semibold shadow-sm border border-sakura/30'
                  : 'text-muted-foreground hover:text-deep-purple hover:bg-sakura/10'
              }`
            }
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span className="truncate">{label}</span>
          </NavLink>
        ))}

        <div className="mt-auto pt-3 border-t border-border/50">
          <NavLink
            to={`${base}/tasks`}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-all duration-200 ${
                isActive
                  ? 'bg-sakura/20 text-deep-purple font-medium border border-sakura/25'
                  : 'text-muted-foreground hover:text-deep-purple hover:bg-sakura/10'
              }`
            }
          >
            <ListTodo className="w-3.5 h-3.5 shrink-0" />
            <span>任务与耗时日志</span>
          </NavLink>
        </div>
      </nav>
    </aside>
  )
}
