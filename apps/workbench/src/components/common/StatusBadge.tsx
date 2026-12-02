import type { ProjectStatus, ChapterStatus, SceneStatus } from '@novel2gal/core'

type BadgeStyle = { label: string; badge: string; dot: string }

const TONE = {
  neutral: {
    badge: 'bg-slate-100/90 text-slate-600 border-slate-200',
    dot: 'bg-slate-400',
  },
  indigo: {
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
    dot: 'bg-indigo-500',
  },
  sakura: {
    badge: 'bg-pink-50 text-pink-700 border-pink-200/80',
    dot: 'bg-pink-500',
  },
  amber: {
    badge: 'bg-amber-50 text-amber-800 border-amber-200/80',
    dot: 'bg-amber-500 animate-pulse',
  },
  emerald: {
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    dot: 'bg-emerald-500',
  },
  rose: {
    badge: 'bg-rose-50 text-rose-700 border-rose-200/80',
    dot: 'bg-rose-500',
  },
}

const projectStatusConfig: Record<ProjectStatus, BadgeStyle> = {
  created: { label: '已创建', ...TONE.neutral },
  text_cleaned: { label: '文本已清洗', ...TONE.indigo },
  structured: { label: '结构已解析', ...TONE.indigo },
  chapter_processing: { label: '章节处理中', ...TONE.amber },
  chapter_partial_ready: { label: '部分就绪', ...TONE.indigo },
  consistency_reviewing: { label: '一致性审查中', ...TONE.sakura },
  preview_ready: { label: '可预览', ...TONE.emerald },
  completed: { label: '已完成', ...TONE.emerald },
  failed: { label: '失败', ...TONE.rose },
}

const chapterStatusConfig: Record<ChapterStatus, BadgeStyle> = {
  raw: { label: '待处理', ...TONE.neutral },
  running: { label: '运行中', ...TONE.amber },
  narrative_parsed: { label: '已解析', ...TONE.indigo },
  attributed: { label: '已归因', ...TONE.indigo },
  segmented: { label: '已分镜', ...TONE.indigo },
  scene_mapping: { label: '映射中', ...TONE.amber },
  fidelity_reviewing: { label: '审查中', ...TONE.sakura },
  chapter_ready: { label: '就绪', ...TONE.emerald },
  failed: { label: '失败', ...TONE.rose },
  cancelled: { label: '已取消', ...TONE.neutral },
  crashed: { label: '已中断', ...TONE.rose },
}

const sceneStatusConfig: Record<SceneStatus, BadgeStyle> = {
  pending: { label: '待处理', ...TONE.neutral },
  mapped: { label: '已映射', ...TONE.indigo },
  visual_prompt_ready: { label: '提示词就绪', ...TONE.indigo },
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
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border whitespace-nowrap ${cfg.badge}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${cfg.dot}`} />
      {cfg.label}
    </span>
  )
}
