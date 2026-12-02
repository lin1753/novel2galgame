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
  { to: 'overview', step: '01', label: '总览与导出', icon: LayoutDashboard },
  { to: 'bible', step: '02', label: '角色与世界观', icon: Users },
  { to: 'director', step: '03', label: '剧本导演台', icon: Clapperboard },
  { to: 'art', step: '04', label: '立绘与背景工坊', icon: Palette },
  { to: 'preview', step: '05', label: '剧院试玩', icon: Play },
]

export function ProjectSidebar() {
  const { projectId } = useParams<{ projectId: string }>()
  const base = `/projects/${projectId}`

  return (
    <aside className="w-52 lg:w-56 border-r border-indigo-200/65 bg-white/75 backdrop-blur-md flex flex-col py-4 shrink-0">
      <div className="px-4 mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-primary animate-sparkle" />
          <span className="text-[11px] font-semibold text-deep-purple/75 uppercase tracking-wider">
            创作管线
          </span>
        </div>
        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-primary font-semibold border border-indigo-200/70">
          5 Steps
        </span>
      </div>

      <nav className="relative flex flex-col gap-1.5 px-2.5 flex-1">
        {primaryWorkflowLinks.map(({ to, step, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={`${base}/${to}`}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm transition-all duration-200 group ${
                isActive
                  ? 'bg-gradient-to-r from-[#5B5CE6] to-[#7C5CFF] text-white font-semibold shadow-md shadow-indigo-500/20'
                  : 'text-muted-foreground hover:text-deep-purple hover:bg-indigo-50/75'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={`w-5 h-5 rounded-lg text-[10px] font-bold flex items-center justify-center shrink-0 transition-colors ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-indigo-50 text-primary group-hover:bg-indigo-100'
                  }`}
                >
                  {step}
                </span>
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </>
            )}
          </NavLink>
        ))}

        <div className="mt-auto pt-3 border-t border-indigo-100">
          <NavLink
            to={`${base}/tasks`}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-all duration-200 ${
                isActive
                  ? 'bg-indigo-50 text-primary font-semibold border border-indigo-200/80'
                  : 'text-muted-foreground hover:text-deep-purple hover:bg-indigo-50/65'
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
