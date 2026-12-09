import { useState, useEffect, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Save,
  Undo2,
  Redo2,
  Clapperboard,
  Play,
  Loader2,
  ChevronDown,
  ChevronRight,
  Stethoscope,
  BookOpen,
  X,
} from 'lucide-react'
import type { VNScript, VNStep } from '@novel2gal/core'
import { sceneService } from '@/services/scenes'
import { chapterService } from '@/services/chapters'
import { configService } from '@/services/config'
import { useRunChapter } from '@/hooks/useChapters'
import { useAutoExport } from '@/hooks/useAutoExport'
import { ScenePreview } from '@/components/editor/ScenePreview'
import { StepTimeline } from '@/components/editor/StepTimeline'
import { PropertiesPanel } from '@/components/editor/PropertiesPanel'
import { StatusBadge } from '@/components/common/StatusBadge'
import { queryKeys } from '@/lib/queryKeys'
import { toast } from '@/store/toastStore'

export function DirectorStudioPage() {
  const { projectId, sceneId: paramSceneId } = useParams<{
    projectId: string
    sceneId?: string
  }>()
  const navigate = useNavigate()
  const qc = useQueryClient()

  const { data: chapters } = useQuery({
    queryKey: queryKeys.chapters(projectId),
    queryFn: () => chapterService.list(projectId!),
    enabled: !!projectId,
  })

  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null)
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(paramSceneId ?? null)
  const [diagnosticOpen, setDiagnosticOpen] = useState(false)
  const [showSourcePanel, setShowSourcePanel] = useState(false)
  const [diagTab, setDiagTab] = useState<'fidelity' | 'narrative' | 'attribution'>('fidelity')
  const { data: configV2 } = useQuery({
    queryKey: queryKeys.configV2,
    queryFn: configService.getV2,
    staleTime: 30_000,
  })

  useEffect(() => {
    if (paramSceneId) {
      setSelectedSceneId(paramSceneId)
    }
  }, [paramSceneId])

  useEffect(() => {
    if (!selectedChapterId && chapters && chapters.length > 0) {
      const preferred =
        chapters.find((c) => paramSceneId && c.sceneIds?.includes(paramSceneId)) ??
        chapters.find((c) => c.sceneIds && c.sceneIds.length > 0) ??
        chapters[0]
      if (preferred) setSelectedChapterId(preferred.chapterId)
    }
  }, [chapters, selectedChapterId, paramSceneId])

  const { data: scenes } = useQuery({
    queryKey: queryKeys.scenes(projectId, selectedChapterId),
    queryFn: () => sceneService.listByChapter(projectId!, selectedChapterId!),
    enabled: !!projectId && !!selectedChapterId,
  })

  useEffect(() => {
    if (!selectedSceneId && scenes && scenes.length > 0) {
      setSelectedSceneId(scenes[0].sceneId)
    }
  }, [scenes, selectedSceneId])

  const { data: script, isLoading: scriptLoading } = useQuery({
    queryKey: queryKeys.script(projectId, selectedSceneId),
    queryFn: () => sceneService.getScript(projectId!, selectedSceneId!),
    enabled: !!projectId && !!selectedSceneId,
  })

  // Diagnostic queries (lazy loaded when drawer is open)
  const { data: fidelityReport } = useQuery({
    queryKey: queryKeys.fidelity(projectId, selectedSceneId),
    queryFn: () => sceneService.getFidelity(projectId!, selectedSceneId!),
    enabled: diagnosticOpen && diagTab === 'fidelity' && !!projectId && !!selectedSceneId,
  })
  const { data: narrativeResult } = useQuery({
    queryKey: queryKeys.narrative(projectId, selectedChapterId),
    queryFn: () => sceneService.getNarrativeResult(projectId!, selectedChapterId!),
    enabled: (showSourcePanel || (diagnosticOpen && diagTab === 'narrative')) && !!projectId && !!selectedChapterId,
  })
  const { data: attributionResult } = useQuery({
    queryKey: queryKeys.attribution(projectId, selectedChapterId),
    queryFn: () => sceneService.getAttributionResult(projectId!, selectedChapterId!),
    enabled: diagnosticOpen && diagTab === 'attribution' && !!projectId && !!selectedChapterId,
  })

  const runChapter = useRunChapter(projectId!)
  const { chapters: progressChapters } = useAutoExport(projectId!)

  const [steps, setSteps] = useState<VNStep[]>([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [history, setHistory] = useState<VNStep[][]>([])
  const [historyIndex, setHistoryIndex] = useState(-1)
  const [isDirty, setIsDirty] = useState(false)

  useEffect(() => {
    if (script?.steps) {
      setSteps(script.steps)
      setHistory([script.steps])
      setHistoryIndex(0)
      setSelectedIndex(0)
      setIsDirty(false)
    } else {
      setSteps([])
    }
  }, [script])

  const pushHistory = useCallback(
    (newSteps: VNStep[]) => {
      setHistory((prev) => [...prev.slice(0, historyIndex + 1), newSteps])
      setHistoryIndex((prev) => prev + 1)
      setIsDirty(true)
    },
    [historyIndex],
  )

  const undo = useCallback(() => {
    if (historyIndex > 0) {
      setHistoryIndex((prev) => prev - 1)
      setSteps(history[historyIndex - 1])
      setIsDirty(true)
    }
  }, [historyIndex, history])

  const redo = useCallback(() => {
    if (historyIndex < history.length - 1) {
      setHistoryIndex((prev) => prev + 1)
      setSteps(history[historyIndex + 1])
      setIsDirty(true)
    }
  }, [historyIndex, history])

  const updateStep = useCallback(
    (index: number, updates: Partial<VNStep>) => {
      const newSteps = [...steps]
      newSteps[index] = { ...newSteps[index], ...updates } as VNStep
      setSteps(newSteps)
      pushHistory(newSteps)
    },
    [steps, pushHistory],
  )

  const replaceStep = useCallback(
    (index: number, nextStep: VNStep) => {
      const newSteps = [...steps]
      newSteps[index] = nextStep
      setSteps(newSteps)
      pushHistory(newSteps)
    },
    [steps, pushHistory],
  )

  const addStep = useCallback(
    (afterIndex: number) => {
      const newStep: VNStep = {
        stepId: `step_editor_${Date.now()}`,
        type: 'narration',
        order: afterIndex + 1,
        text: '',
      } as VNStep
      const newSteps = [...steps]
      newSteps.splice(afterIndex + 1, 0, newStep)
      for (let i = 0; i < newSteps.length; i++) {
        newSteps[i] = { ...newSteps[i]!, order: i } as VNStep
      }
      setSteps(newSteps)
      setSelectedIndex(afterIndex + 1)
      pushHistory(newSteps)
    },
    [steps, pushHistory],
  )

  const deleteStep = useCallback(
    (index: number) => {
      const newSteps = steps.filter((_, i) => i !== index)
      for (let i = 0; i < newSteps.length; i++) {
        newSteps[i] = { ...newSteps[i]!, order: i } as VNStep
      }
      setSteps(newSteps)
      setSelectedIndex(Math.max(0, Math.min(index, newSteps.length - 1)))
      pushHistory(newSteps)
    },
    [steps, pushHistory],
  )

  const moveStep = useCallback(
    (fromIndex: number, toIndex: number) => {
      const newSteps = [...steps]
      const [moved] = newSteps.splice(fromIndex, 1)
      newSteps.splice(toIndex, 0, moved)
      for (let i = 0; i < newSteps.length; i++) {
        newSteps[i] = { ...newSteps[i]!, order: i } as VNStep
      }
      setSteps(newSteps)
      setSelectedIndex(toIndex)
      pushHistory(newSteps)
    },
    [steps, pushHistory],
  )

  const saveMutation = useMutation({
    mutationFn: () => {
      const normalizedSteps = steps.map((s: any) =>
        Array.isArray(s?.sourceUnitIds)
          ? { ...s, sourceUnitIds: s.sourceUnitIds.map((id: unknown) => String(id)) }
          : s,
      )
      return sceneService.updateScript(projectId!, selectedSceneId!, {
        ...script,
        sceneId: selectedSceneId!,
        steps: normalizedSteps,
      } as VNScript)
    },
    onSuccess: () => {
      setIsDirty(false)
      qc.invalidateQueries({ queryKey: queryKeys.script(projectId, selectedSceneId) })
      toast.success('剧本已通过 IR 校验并保存')
    },
  })

  return (
    <div className="h-full -m-6 flex flex-col">
      {/* Toolbar */}
      <div className="min-h-12 border-b border-border bg-card flex flex-wrap items-center px-4 py-1.5 gap-2 md:gap-3 shrink-0">
        <div className="flex items-center gap-2">
          <Clapperboard className="w-4 h-4 text-sakura" />
          <span className="font-semibold text-deep-purple text-sm">剧本导演台</span>
          {selectedSceneId && (
            <span className="text-xs font-mono text-muted-foreground hidden sm:inline">
              {selectedSceneId}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 ml-2">
          <button
            onClick={undo}
            disabled={historyIndex <= 0}
            className="p-1.5 rounded-lg hover:bg-sakura/10 disabled:opacity-30 transition-colors"
            title="撤销"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={redo}
            disabled={historyIndex >= history.length - 1}
            className="p-1.5 rounded-lg hover:bg-sakura/10 disabled:opacity-30 transition-colors"
            title="重做"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>

        <div className="ml-auto flex items-center gap-2 shrink-0">
          <button
            onClick={() => {
              const next = !showSourcePanel
              setShowSourcePanel(next)
              if (next) setDiagnosticOpen(false)
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors ${
              showSourcePanel
                ? 'bg-amber-500/15 border-amber-400/50 text-deep-purple font-medium'
                : 'border-border hover:bg-muted text-muted-foreground'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            原文对照
          </button>

          <button
            onClick={() => {
              const next = !diagnosticOpen
              setDiagnosticOpen(next)
              if (next) setShowSourcePanel(false)
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors ${
              diagnosticOpen
                ? 'bg-sakura/20 border-sakura/40 text-deep-purple font-medium'
                : 'border-border hover:bg-muted text-muted-foreground'
            }`}
          >
            <Stethoscope className="w-3.5 h-3.5" />
            算法诊断抽屉
          </button>

          {selectedChapterId && (
            <button
              onClick={() => {
                if (configV2) {
                  const dirConn = configV2.connections.find((c) => c.id === configV2.roleSlots.textDirector.connectionId)
                  const isLocal = dirConn?.providerKind === 'local-sft' || dirConn?.providerKind === 'ollama'
                  if (!dirConn || !dirConn.enabled || (!isLocal && !dirConn.apiKey?.trim())) {
                    toast.errorWithAction('主脑文本槽位未启用或缺少 API Key，无法启动重跑', {
                      label: '前往模型配置',
                      to: '/config',
                    })
                    return
                  }
                }
                runChapter.mutate(selectedChapterId)
              }}
              disabled={runChapter.isPending}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs hover:bg-muted disabled:opacity-50"
            >
              {runChapter.isPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 text-primary" />
              )}
              重跑本章
            </button>
          )}

          <button
            onClick={() => saveMutation.mutate()}
            disabled={!isDirty || !selectedSceneId || saveMutation.isPending}
            className="btn-manga-primary px-4 py-1.5 text-xs"
          >
            <Save className="w-3.5 h-3.5" />
            {saveMutation.isPending ? '保存中...' : isDirty ? '保存*' : '已保存'}
          </button>
        </div>
      </div>

      {Boolean((script as any)?.degraded) && (
        <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-2 shrink-0">
          <span>
            ⚠ 当前场景因云端模型限流降级为纯文本直通 ({String((script as any).degraded)})
            {(script as any).degradedReason ? `：${String((script as any).degradedReason)}` : ''}，缺少完整立绘与镜头演出，建议点击右上角「重跑本章」。
          </span>
        </div>
      )}

      {/* Main 3-column Director Workspace */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Left: Chapter & Scene Tree */}
        <aside className="w-48 xl:w-56 border-r border-border bg-sidebar/50 overflow-y-auto shrink-0 p-2.5 space-y-1.5">
          <p className="text-[11px] font-semibold text-muted-foreground px-2 mb-2">
            章节与场景 ({chapters?.length ?? 0})
          </p>
          {chapters?.map((ch) => {
            const isExpanded = selectedChapterId === ch.chapterId
            const prog = progressChapters.get(ch.chapterId)
            return (
              <div key={ch.chapterId} className="space-y-0.5">
                <button
                  onClick={() => {
                    setSelectedChapterId(ch.chapterId)
                    setSelectedSceneId(null)
                  }}
                  className={`w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${
                    isExpanded
                      ? 'bg-[#EBF3FF] text-[#1D4ED8] font-semibold border border-[#93C5FD]'
                      : 'text-[#5C647D] hover:bg-[#F1F3F8] hover:text-[#1E243B]'
                  }`}
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate flex-1 text-left">
                    第{ch.index + 1}章 {ch.title}
                  </span>
                  {prog?.status === 'running' ? (
                    <Loader2 className="w-3 h-3 animate-spin text-amber-600 shrink-0" />
                  ) : (
                    <StatusBadge status={ch.status} />
                  )}
                </button>

                {isExpanded && scenes && (
                  <div className="ml-4 pl-2 border-l border-border/70 space-y-0.5 py-0.5">
                    {scenes.length === 0 && (
                      <p className="text-[11px] text-muted-foreground px-2 py-1">本章尚无场景</p>
                    )}
                    {scenes.map((sc, i) => (
                      <button
                        key={sc.sceneId}
                        onClick={() => {
                          setSelectedSceneId(sc.sceneId)
                          navigate(`/projects/${projectId}/director/${sc.sceneId}`, { replace: true })
                        }}
                        className={`w-full text-left px-2.5 py-1 rounded-lg text-xs flex items-center justify-between transition-colors ${
                          selectedSceneId === sc.sceneId
                            ? 'bg-primary/15 text-deep-purple font-medium'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                        }`}
                      >
                        <span>场景 {i + 1}</span>
                        <span className="text-[10px] opacity-70">{sc.status}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </aside>

        {/* Center: Live Stage Preview (Top) + Step Timeline (Bottom) */}
        <div className="flex-1 flex flex-col min-w-[300px] min-h-0">
          {!selectedSceneId ? (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
              请选择一个场景进入导演编辑
            </div>
          ) : scriptLoading ? (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
              <Loader2 className="w-5 h-5 animate-spin mr-2" /> 加载剧本中...
            </div>
          ) : (
            <>
              <div className="border-b border-border shrink-0">
                <ScenePreview
                  projectId={projectId!}
                  steps={steps}
                  currentIndex={selectedIndex}
                />
              </div>
              <div className="flex-1 min-h-0">
                <StepTimeline
                  steps={steps}
                  selectedIndex={selectedIndex}
                  onSelect={setSelectedIndex}
                  onAdd={addStep}
                  onDelete={deleteStep}
                  onMove={moveStep}
                />
              </div>
            </>
          )}
        </div>

        {/* Right: Complete IR v1.2 Properties Panel */}
        <div className="w-64 xl:w-72 border-l border-border shrink-0 bg-card/50">
          <PropertiesPanel
            step={steps[selectedIndex]}
            stepIndex={selectedIndex}
            onUpdate={(updates) => updateStep(selectedIndex, updates)}
            onReplace={(nextStep) => replaceStep(selectedIndex, nextStep)}
          />
        </div>

        {/* Source Text Comparison Overlay Drawer */}
        {showSourcePanel && (
          <div className="absolute right-0 top-0 bottom-0 w-80 lg:w-96 bg-card border-l border-border shadow-2xl z-30 flex flex-col">
            <div className="px-3 py-2 border-b border-border flex items-center justify-between">
              <span className="text-xs font-semibold text-deep-purple flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-amber-600" />
                原文单元对照 ({narrativeResult?.units.length ?? 0})
              </span>
              <button
                onClick={() => setShowSourcePanel(false)}
                aria-label="关闭原文对照抽屉"
                title="关闭"
                className="p-1 rounded hover:bg-muted cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
              {(!narrativeResult || narrativeResult.units.length === 0) && (
                <p className="text-muted-foreground text-center py-6">暂无原文解析单元</p>
              )}
              {narrativeResult?.units.map((u) => {
                const rawIds: unknown[] = (steps[selectedIndex] as any)?.sourceUnitIds ?? []
                const activeIds = rawIds.map((id) => String(id))
                const isHit = activeIds.includes(u.unitId) || activeIds.includes(String(u.order))
                return (
                  <div
                    key={u.unitId}
                    className={`p-2 rounded-xl border transition-colors ${
                      isHit
                        ? 'bg-amber-50 border-amber-400 text-slate-900 shadow-sm'
                        : 'bg-muted/30 border-border/60 text-muted-foreground'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] mb-1">
                      <span className="font-mono">{u.unitId}</span>
                      <span className="px-1.5 py-0.5 rounded bg-white/80 text-deep-purple">{u.type}</span>
                    </div>
                    <p className="leading-relaxed">{u.originalText}</p>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Collapsible Diagnostic Drawer */}
        {diagnosticOpen && (
          <div className="absolute right-0 top-0 bottom-0 w-80 lg:w-96 bg-card border-l border-border shadow-2xl z-40 flex flex-col">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <span className="text-sm font-semibold text-deep-purple">高级算法诊断</span>
              <button
                onClick={() => setDiagnosticOpen(false)}
                aria-label="关闭算法诊断抽屉"
                title="关闭"
                className="p-1 rounded-lg hover:bg-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex border-b border-border px-2">
              {(['fidelity', 'narrative', 'attribution'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setDiagTab(t)}
                  className={`px-3 py-2 text-xs border-b-2 transition-colors ${
                    diagTab === t
                      ? 'border-primary text-deep-purple font-semibold'
                      : 'border-transparent text-muted-foreground'
                  }`}
                >
                  {t === 'fidelity' ? '忠实度审查' : t === 'narrative' ? '叙事解析' : '角色归因'}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-auto p-3 space-y-3 text-xs">
              {diagTab === 'fidelity' && (
                <div className="space-y-2">
                  {fidelityReport ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2.5 rounded-xl bg-muted/60 border border-border">
                          <div className="text-[10px] text-muted-foreground">忠实度审核状态</div>
                          <div className={`text-sm font-semibold ${fidelityReport.passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {fidelityReport.passed ? '通过' : '未通过'}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-muted/60 border border-border">
                          <div className="text-[10px] text-muted-foreground">最高严重度 / 问题数</div>
                          <div className="text-sm font-semibold text-deep-purple">
                            {fidelityReport.severity} / {fidelityReport.issues?.length ?? 0} 项
                          </div>
                        </div>
                      </div>
                      {fidelityReport.issues && fidelityReport.issues.length > 0 && (
                        <ul className="space-y-1 text-[11px]">
                          {fidelityReport.issues.slice(0, 6).map((iss, idx) => (
                            <li key={idx} className="p-2 rounded-lg bg-rose-50/70 border border-rose-200 text-rose-900">
                              <span className="font-semibold">[{iss.severity}]</span> {iss.message}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : (
                    <p className="text-muted-foreground">当前场景暂无忠实度报告</p>
                  )}
                  <details className="rounded-xl border border-border bg-muted/30 p-2">
                    <summary className="cursor-pointer font-medium text-deep-purple">展开原始 JSON 详情</summary>
                    <pre className="mt-2 font-mono whitespace-pre-wrap break-words text-[11px]">
                      {JSON.stringify(fidelityReport ?? { hint: '暂无忠实度报告' }, null, 2)}
                    </pre>
                  </details>
                </div>
              )}

              {diagTab === 'narrative' && (
                <div className="space-y-2">
                  <div className="p-2.5 rounded-xl bg-muted/60 border border-border flex items-center justify-between">
                    <span className="text-muted-foreground">本章叙事单元总数</span>
                    <span className="font-semibold text-deep-purple">{narrativeResult?.units.length ?? 0}</span>
                  </div>
                  <details className="rounded-xl border border-border bg-muted/30 p-2">
                    <summary className="cursor-pointer font-medium text-deep-purple">展开原始 JSON 详情</summary>
                    <pre className="mt-2 font-mono whitespace-pre-wrap break-words text-[11px]">
                      {JSON.stringify(narrativeResult ?? { hint: '暂无叙事解析数据' }, null, 2)}
                    </pre>
                  </details>
                </div>
              )}

              {diagTab === 'attribution' && (
                <div className="space-y-2">
                  <div className="p-2.5 rounded-xl bg-muted/60 border border-border flex items-center justify-between">
                    <span className="text-muted-foreground">本章角色数 / 归因单元</span>
                    <span className="font-semibold text-deep-purple">
                      {(attributionResult as any)?.characters?.length ?? 0} 角色 / {attributionResult?.units.length ?? 0} 单元
                    </span>
                  </div>
                  <details className="rounded-xl border border-border bg-muted/30 p-2">
                    <summary className="cursor-pointer font-medium text-deep-purple">展开原始 JSON 详情</summary>
                    <pre className="mt-2 font-mono whitespace-pre-wrap break-words text-[11px]">
                      {JSON.stringify(attributionResult ?? { hint: '暂无归因数据' }, null, 2)}
                    </pre>
                  </details>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
