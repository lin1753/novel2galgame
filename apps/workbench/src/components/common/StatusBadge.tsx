import type { ProjectStatus, ChapterStatus, SceneStatus } from '@novel2gal/core'

type BadgeStyle = { label: string; badge: string; dot: string }

const TONE = {
  neutral: {
    badge: 'bg-[#F4F6FA] text-[#475569] border-[#CBD5E1]',
    dot: 'bg-[#94A3B8]',
  },
  sky: {
    badge: 'bg-[#EBF3FF] text-[#1D4ED8] border-[#93C5FD]',
    dot: 'bg-[#2575FC]',
  },
  sakura: {
    badge: 'bg-[#FFF0F5] text-[#BE185D] border-[#F9A8D4]',
    dot: 'bg-[#E84C88]',
  },
  amber: {
    badge: 'bg-amber-50 text-amber-800 border-amber-300',
    dot: 'bg-amber-500 animate-pulse',
  },
  emerald: {
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-300',
    dot: 'bg-emerald-500',
  },
  rose: {
    badge: 'bg-rose-50 text-rose-700 border-rose-300',
    dot: 'bg-rose-500',
  },
}

const projectStatusConfig: Record<ProjectStatus, BadgeStyle> = {
  created: { label: '待分章', ...TONE.neutral },
  text_cleaned: { label: '文本已清洗', ...TONE.sky },
  structured: { label: '已结构分章', ...TONE.sky },
  chapter_processing: { label: '制片运行中', ...TONE.amber },
  chapter_partial_ready: { label: '部分完成', ...TONE.sky },
  consistency_reviewing: { label: '连贯性审查', ...TONE.sakura },
  preview_ready: { label: '可试玩', ...TONE.emerald },
  completed: { label: '已完成', ...TONE.emerald },
  failed: { label: '存在异常', ...TONE.rose },
}

const chapterStatusConfig: Record<ChapterStatus, BadgeStyle> = {
  raw: { label: '待转译', ...TONE.neutral },
  running: { label: '运行中', ...TONE.amber },
  narrative_parsed: { label: '已解析', ...TONE.sky },
  attributed: { label: '已归因', ...TONE.sky },
  segmented: { label: '已分镜', ...TONE.sky },
  scene_mapping: { label: '演出映射中', ...TONE.amber },
  fidelity_reviewing: { label: '忠实审查中', ...TONE.sakura },
  chapter_ready: { label: '已就绪', ...TONE.emerald },
  failed: { label: '失败', ...TONE.rose },
  cancelled: { label: '已取消', ...TONE.neutral },
  crashed: { label: '已中断', ...TONE.rose },
}

const sceneStatusConfig: Record<SceneStatus, BadgeStyle> = {
  pending: { label: '待处理', ...TONE.neutral },
  mapped: { label: '已映射', ...TONE.sky },
  visual_prompt_ready: { label: '提示词就绪', ...TONE.sky },
  fidelity_passed: { label: '审查通过', ...TONE.emerald },
  fidelity_failed: { label: '审查未通过', ...TONE.rose },
  finalized: { label: '已完成', ...TONE.emerald },
}

type AnyStatus = ProjectStatus | ChapterStatus | SceneStatus

const allConfig: Record<string, BadgeStyle> = {
  ...projectStatusConfig,
  ...chapterStatusConfig,
  ...sceneStatusConfig,
}

export function StatusBadge({ status }: { status: AnyStatus }) {
  const cfg = allConfig[status] ?? { label: status, ...TONE.neutral }
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${cfg.badge}`}
    >
      <span className={`w-1.5 h-1.5 rounded-xs shrink-0 ${cfg.dot}`} />
      {cfg.label}
    </span>
  )
}
