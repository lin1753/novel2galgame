import { NavLink, useParams } from 'react-router'
import {
  LayoutDashboard,
  Users,
  Clapperboard,
  Palette,
  Play,
  ListTodo,
} from 'lucide-react'

const primaryWorkflowLinks = [
  { to: 'overview', step: '01', label: '总览与制片台', icon: LayoutDashboard },
  { to: 'bible', step: '02', label: '角色与世界观', icon: Users },
  { to: 'director', step: '03', label: '剧本导演台', icon: Clapperboard },
  { to: 'art', step: '04', label: '立绘与背景工坊', icon: Palette },
  { to: 'preview', step: '05', label: '剧院试玩', icon: Play },
]

export function ProjectSidebar() {
  const { projectId } = useParams<{ projectId: string }>()
  const base = `/projects/${projectId}`

  return (
    <aside className="w-52 lg:w-56 border-r-[1.5px] border-[#D9DFEC] bg-white flex flex-col py-4 shrink-0">
      <div className="px-4 mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-xs bg-[#E84C88]" />
          <span className="text-xs font-bold text-[#1E243B] tracking-tight">
            制作书签
          </span>
        </div>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FAF9F5] text-[#5C647D] font-mono font-semibold border border-[#D9DFEC]">
          5 幕流程
        </span>
      </div>

      <nav className="relative flex flex-col gap-1.5 px-2.5 flex-1">
        {primaryWorkflowLinks.map(({ to, step, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={`${base}/${to}`}
            className={({ isActive }) =>
              `flex items-center gap-2.5 px-2.5 py-2.5 rounded-xl text-sm transition-all group border-[1.5px] ${
                isActive
                  ? 'bg-[#2575FC] text-white font-semibold border-[#1E243B] shadow-[2px_2px_0_#1E243B]'
                  : 'border-transparent text-[#5C647D] hover:text-[#1E243B] hover:bg-[#F4F6FB]'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <span
                  className={`w-5 h-5 rounded-md text-[10px] font-mono font-bold flex items-center justify-center shrink-0 border ${
                    isActive
                      ? 'bg-white text-[#1E243B] border-[#1E243B]'
                      : 'bg-[#FAF9F5] text-[#5C647D] border-[#D9DFEC] group-hover:border-[#1E243B]/40 group-hover:text-[#1E243B]'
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

        <div className="mt-auto pt-3 space-y-2.5">
          <div className="mx-1 px-2.5 py-2 rounded-xl bg-[#FAF9F5] border border-[#D9DFEC] flex items-center gap-2">
            <img
              src="/mascots/mascot-cat.png"
              alt="制片助手小白猫"
              className="w-9 h-8 object-contain shrink-0 select-none"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[#1E243B] truncate">轻小说制片助教</p>
              <p className="text-[10px] text-[#5C647D] truncate">分镜 · 演出 · 导出</p>
            </div>
          </div>

          <div className="pt-2 border-t border-[#E6EAF2]">
            <NavLink
              to={`${base}/tasks`}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-all border-[1.5px] ${
                  isActive
                    ? 'bg-[#EBF3FF] text-[#1D4ED8] font-semibold border-[#1E243B] shadow-[2px_2px_0_#1E243B]'
                    : 'border-transparent text-[#5C647D] hover:text-[#1E243B] hover:bg-[#F4F6FB]'
                }`
              }
            >
              <ListTodo className="w-3.5 h-3.5 shrink-0" />
              <span>任务与耗时日志</span>
            </NavLink>
          </div>
        </div>
      </nav>
    </aside>
  )
}
