import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import {
  Play,
  Pause,
  SkipForward,
  SkipBack,
  FastForward,
  Bug,
  ChevronRight,
  History,
  EyeOff,
  Eye,
  Maximize2,
  X,
  Volume2,
  VolumeX,
  Sun,
  Moon,
} from 'lucide-react'
import { sceneService } from '@/services/scenes'
import { chapterService } from '@/services/chapters'
import { assetService } from '@/services/assets'
import { sanitizeAssetId } from '@novel2gal/core'
import { PlayerController } from '@novel2gal/runtime'
import type { RenderAction } from '@novel2gal/runtime'
import {
  VNStageCanvas,
  type StageCharacterState,
  type StageTextDisplay,
} from '@/components/stage/VNStageCanvas'
import { queryKeys } from '@/lib/queryKeys'
import { StatusBadge } from '@/components/common/StatusBadge'

function actionToDisplay(action: RenderAction | null): StageTextDisplay | null {
  if (!action) return null
  switch (action.type) {
    case 'showNarration':
      return { mode: 'narration', text: action.text }
    case 'showDialogue':
      return {
        mode: 'dialogue',
        text: action.text,
        characterId: action.characterId,
        displayName: action.displayName,
      }
    case 'showThought':
      return {
        mode: 'thought',
        text: action.text,
        characterId: action.characterId,
        displayName: action.displayName,
      }
    default:
      return null
  }
}

export function PreviewPage() {
  const { projectId } = useParams<{ projectId: string }>()
  const { data: chapters } = useQuery({
    queryKey: queryKeys.chapters(projectId),
    queryFn: () => chapterService.list(projectId!),
    enabled: !!projectId,
  })

  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null)
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null)
  const [debugMode, setDebugMode] = useState(false)
  const [hideUI, setHideUI] = useState(false)
  const [backlogOpen, setBacklogOpen] = useState(false)
  const [backlog, setBacklog] = useState<StageTextDisplay[]>([])

  const [currentAction, setCurrentAction] = useState<RenderAction | null>(null)
  const [textDisplay, setTextDisplay] = useState<StageTextDisplay | null>(null)
  const [bgId, setBgId] = useState<string>('default')
  const [bgLabel, setBgLabel] = useState<string>('')
  const [bgTimeOfDay, setBgTimeOfDay] = useState<string | null>(null)
  const [bgAtmosphere, setBgAtmosphere] = useState<string | null>(null)
  const [bgmTrack, setBgmTrack] = useState<string | null>(null)
  const [isMuted, setIsMuted] = useState(false)
  const [characters, setCharacters] = useState<Map<string, StageCharacterState>>(new Map())
  const [cameraEffect, setCameraEffect] = useState<string | null>(null)
  const [stepIndex, setStepIndex] = useState(0)
  const [totalSteps, setTotalSteps] = useState(0)
  const [status, setStatus] = useState<string>('idle')
  const [isAutoPlay, setIsAutoPlay] = useState(false)
  const [isSkipping, setIsSkipping] = useState(false)
  const [dialogueTheme, setDialogueTheme] = useState<'light' | 'dark'>('light')

  const controllerRef = useRef<PlayerController | null>(null)
  const autoPlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cameraTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const theaterContainerRef = useRef<HTMLDivElement | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const { data: scenes } = useQuery({
    queryKey: queryKeys.scenes(projectId, selectedChapterId),
    queryFn: () => sceneService.listByChapter(projectId!, selectedChapterId!),
    enabled: !!projectId && !!selectedChapterId,
  })

  const { data: scriptData } = useQuery({
    queryKey: queryKeys.script(projectId, selectedSceneId),
    queryFn: () => sceneService.getScript(projectId!, selectedSceneId!),
    enabled: !!projectId && !!selectedSceneId,
  })

  const { data: assets } = useQuery({
    queryKey: queryKeys.assets(projectId),
    queryFn: () => assetService.list(projectId!),
    enabled: !!projectId,
    staleTime: 15_000,
  })

  const availableAssets = useMemo(() => {
    const backgrounds = new Set<string>()
    const characters = new Map<string, Set<string>>()
    if (!assets) return { backgrounds, characters }
    for (const bg of assets.backgrounds) {
      if (bg.status === 'generated' || bg.status === 'manual') {
        backgrounds.add(sanitizeAssetId(bg.id))
      }
    }
    for (const ch of assets.characters) {
      const exprs = new Set<string>()
      for (const ex of ch.expressions) {
        if (ex.status === 'generated' || ex.status === 'manual') {
          exprs.add(sanitizeAssetId(ex.expression))
        }
      }
      if (exprs.size > 0) characters.set(sanitizeAssetId(ch.id), exprs)
    }
    return { backgrounds, characters }
  }, [assets])

  const syncFromState = (ctrl: PlayerController, activeSpeakerId?: string) => {
    const st = ctrl.getState()
    setStepIndex(st.currentStepIndex)
    setTotalSteps(st.totalSteps)
    setStatus(st.status)
    setIsAutoPlay(st.autoPlay)
    if (st.currentBackground) {
      setBgId(st.currentBackground.id)
      setBgLabel(st.currentBackground.label ?? '')
      setBgTimeOfDay(st.currentBackground.timeOfDay ?? null)
      setBgAtmosphere(st.currentBackground.atmosphere ?? null)
    } else {
      setBgId('default')
      setBgLabel('')
      setBgTimeOfDay(null)
      setBgAtmosphere(null)
    }
    setBgmTrack(st.currentBgm ?? null)
    setCameraEffect(st.currentCameraEffect ?? null)

    const nextChars = new Map<string, StageCharacterState>()
    for (const [cid, c] of st.charactersOnScreen.entries()) {
      const autoEmphasis =
        st.charactersOnScreen.size >= 2 && activeSpeakerId
          ? cid === activeSpeakerId
            ? 'focus'
            : 'dim'
          : (c as StageCharacterState).emphasis
      nextChars.set(cid, { ...(c as StageCharacterState), emphasis: autoEmphasis })
    }
    setCharacters(nextChars)
    setTextDisplay(st.currentText)
  }

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    if (!bgmTrack || isMuted || !projectId) {
      el.pause()
      return
    }
    const targetSrc = `/api/projects/${projectId}/assets/audio/${bgmTrack}.wav`
    if (!el.src.endsWith(targetSrc)) {
      el.src = targetSrc
    }
    el.volume = 0.35
    el.play().catch(() => {})
  }, [bgmTrack, isMuted, projectId])

  const clearAutoPlay = useCallback(() => {
    if (autoPlayTimerRef.current) {
      clearTimeout(autoPlayTimerRef.current)
      autoPlayTimerRef.current = null
    }
  }, [])

  const clearCameraTimer = useCallback(() => {
    if (cameraTimerRef.current) {
      clearTimeout(cameraTimerRef.current)
      cameraTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (scriptData) {
      clearAutoPlay()
      clearCameraTimer()
      setIsSkipping(false)
      setIsAutoPlay(false)
      const ctrl = new PlayerController(scriptData)
      controllerRef.current = ctrl
      setBacklog([])
      setCameraEffect(null)
      setBgmTrack(null)
      setCurrentAction(null)
      syncFromState(ctrl)
    }
  }, [scriptData, clearAutoPlay, clearCameraTimer])

  const doAdvance = useCallback(() => {
    const ctrl = controllerRef.current
    if (!ctrl) return
    const { action, autoWait } = ctrl.advance()
    const st = ctrl.getState()

    setCurrentAction(action)
    const display = actionToDisplay(action)
    if (display) {
      setBacklog((prev) => [...prev.slice(-99), display])
    }

    const speakerId =
      action?.type === 'showDialogue' || action?.type === 'showThought'
        ? action.characterId
        : undefined
    syncFromState(ctrl, speakerId)

    if (action?.type === 'transition' && action.cameraEffect) {
      clearCameraTimer()
      if (action.cameraEffect === 'reset' || action.cameraEffect === 'none') {
        setCameraEffect(null)
      } else {
        setCameraEffect(action.cameraEffect)
        if (
          action.cameraEffect === 'shake_light' ||
          action.cameraEffect === 'shake_heavy' ||
          action.cameraEffect === 'flash_white'
        ) {
          cameraTimerRef.current = setTimeout(() => {
            cameraTimerRef.current = null
            setCameraEffect(null)
          }, 700)
        }
      }
    }

    if (st.autoPlay && st.status === 'playing' && action) {
      const delay = autoWait ? (action.type === 'wait' ? action.durationMs : 800) : st.autoPlayDelay
      autoPlayTimerRef.current = setTimeout(() => doAdvance(), delay)
    }
  }, [clearCameraTimer])

  const handleNext = useCallback(() => {
    clearAutoPlay()
    setIsSkipping(false)
    doAdvance()
  }, [clearAutoPlay, doAdvance])

  const handleBack = useCallback(() => {
    clearAutoPlay()
    setIsSkipping(false)
    const ctrl = controllerRef.current
    if (!ctrl) return
    const prevDisplay = actionToDisplay(ctrl.getState().lastAction)
    const action = ctrl.goBack()
    setCurrentAction(action)
    const speakerId =
      action?.type === 'showDialogue' || action?.type === 'showThought'
        ? action.characterId
        : undefined
    syncFromState(ctrl, speakerId)
    if (prevDisplay) {
      setBacklog((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev))
    }
  }, [clearAutoPlay])

  const handleToggleAutoPlay = useCallback(() => {
    setIsSkipping(false)
    const ctrl = controllerRef.current
    if (!ctrl) return
    const next = !ctrl.getState().autoPlay
    ctrl.setAutoPlay(next)
    setIsAutoPlay(next)
    if (next) {
      doAdvance()
    } else {
      clearAutoPlay()
    }
  }, [clearAutoPlay, doAdvance])

  useEffect(() => {
    if (!isSkipping) return
    if (status === 'ended') {
      setIsSkipping(false)
      return
    }
    const timer = setInterval(() => {
      const ctrl = controllerRef.current
      if (!ctrl || ctrl.getState().status === 'ended') {
        setIsSkipping(false)
        return
      }
      doAdvance()
    }, 120)
    return () => clearInterval(timer)
  }, [isSkipping, status, doAdvance])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
      if (backlogOpen) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setBacklogOpen(false)
        }
        return
      }
      if (e.key === 'h' || e.key === 'H') {
        setHideUI((v) => !v)
      } else if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        handleNext()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        handleBack()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleNext, handleBack, backlogOpen])

  useEffect(() => () => {
    clearAutoPlay()
    clearCameraTimer()
  }, [clearAutoPlay, clearCameraTimer])

  const toggleFullscreen = () => {
    const el = theaterContainerRef.current
    if (!el) return
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {})
    } else {
      el.requestFullscreen?.().catch(() => {})
    }
  }

  return (
    <div className="flex gap-0 h-full -m-6">
      {/* Left: Chapter/Scene navigation */}
      <aside className="w-56 border-r border-border overflow-auto shrink-0 p-3 bg-sidebar/50">
        <h3 className="font-semibold mb-3 text-xs text-deep-purple px-1">剧院试玩目录</h3>
        <div className="space-y-1">
          {chapters?.map((ch) => (
            <div key={ch.chapterId}>
              <button
                onClick={() => {
                  setSelectedChapterId(ch.chapterId)
                  setSelectedSceneId(null)
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors flex items-center justify-between gap-1.5 ${
                  selectedChapterId === ch.chapterId
                    ? 'bg-sakura/20 text-deep-purple font-semibold'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <span className="truncate flex-1">第{ch.index + 1}章 {ch.title}</span>
                <StatusBadge status={ch.status} />
              </button>
              {selectedChapterId === ch.chapterId && scenes && (
                <div className="ml-3 space-y-0.5 mt-1 pl-2 border-l border-border">
                  {scenes.map((sc, i) => (
                    <button
                      key={sc.sceneId}
                      onClick={() => setSelectedSceneId(sc.sceneId)}
                      className={`w-full text-left px-2 py-1 rounded-lg text-xs transition-colors flex items-center gap-1 ${
                        selectedSceneId === sc.sceneId
                          ? 'bg-primary/15 text-deep-purple font-medium'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <ChevronRight className="w-3 h-3" />
                      场景 {i + 1}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </aside>

      {/* Center: Galgame Theater Player */}
      <div
        ref={theaterContainerRef}
        className={`flex-1 flex flex-col min-w-0 overflow-hidden relative transition-colors duration-300 ${
          dialogueTheme === 'dark'
            ? 'bg-[#171D30]'
            : 'bg-[#F0F4FA]'
        }`}
      >
        <audio ref={audioRef} loop className="hidden" />
        <div className="flex-1 flex items-center justify-center p-4 overflow-hidden relative">
          <div className="w-full max-w-4xl">
            <VNStageCanvas
              projectId={projectId!}
              bgId={bgId}
              bgLabel={bgLabel}
              timeOfDay={bgTimeOfDay}
              atmosphere={bgAtmosphere}
              characters={characters}
              textDisplay={textDisplay}
              cameraEffect={cameraEffect}
              status={status}
              hideUI={hideUI}
              availableAssets={availableAssets}
              typewriter
              fastForward={isSkipping}
              dialogueTheme={dialogueTheme}
              onStageClick={() => {
                if (isSkipping) {
                  setIsSkipping(false)
                  return
                }
                if (hideUI) setHideUI(false)
                else if (status === 'playing' || status === 'idle') handleNext()
              }}
              className="border-[1.5px] border-[#1E243B] shadow-[4px_4px_0_#CBD5E1]"
            />
          </div>

          {/* Backlog Modal constrained strictly to stage viewport above controls bar */}
          {backlogOpen && (
            <div className="absolute inset-0 z-40 bg-[#1E243B]/35 backdrop-blur-xs flex justify-center p-4">
              <div className="bg-white border-[1.5px] border-[#1E243B] rounded-2xl max-w-2xl w-full flex flex-col overflow-hidden text-[#1E243B] shadow-[4px_4px_0_#1E243B]">
                <div className="px-4 py-3 border-b border-[#D9DFEC] flex items-center justify-between bg-[#FAF9F5]">
                  <span className="text-sm font-bold">历史对白记录 ({backlog.length})</span>
                  <button
                    onClick={() => setBacklogOpen(false)}
                    aria-label="关闭历史对白记录"
                    title="关闭"
                    className="p-1 rounded-lg hover:bg-[#EBF3FF] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3 text-sm">
                  {backlog.length === 0 && (
                    <p className="text-center text-[#5C647D] py-8">尚未播放任何对白或旁白</p>
                  )}
                  {backlog.map((item, idx) => (
                    <div key={idx} className="border-b border-[#EDF0F7] pb-2.5">
                      {item.displayName && (
                        <div className="inline-flex px-2 py-0.5 rounded text-[11px] font-semibold bg-[#FFF0F5] text-[#BE185D] border border-[#F9A8D4] mb-1">
                          {item.displayName}
                        </div>
                      )}
                      <p className="text-foreground leading-relaxed">{item.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Theater Controls Bar */}
        <div className="flex items-center justify-center gap-1.5 py-2.5 px-3 border-t-[1.5px] border-[#D9DFEC] bg-white text-[#1E243B] flex-nowrap overflow-x-auto shrink-0">
          <button onClick={handleBack} className="p-1.5 rounded-lg hover:bg-[#EBF3FF] shrink-0 cursor-pointer" title="后退 (←)" aria-label="后退">
            <SkipBack className="w-4 h-4" />
          </button>
          <button onClick={handleNext} className="p-1.5 rounded-lg hover:bg-[#EBF3FF] shrink-0 cursor-pointer" title="下一步 (Space / →)" aria-label="下一步">
            <SkipForward className="w-4 h-4" />
          </button>
          <button
            onClick={handleToggleAutoPlay}
            className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${isAutoPlay ? 'bg-[#2575FC] text-white' : 'hover:bg-[#EBF3FF]'}`}
            title="自动播放"
            aria-label="自动播放"
          >
            {isAutoPlay ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
          <button
            onClick={() => {
              clearAutoPlay()
              controllerRef.current?.setAutoPlay(false)
              setIsAutoPlay(false)
              setIsSkipping((s) => !s)
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer ${
              isSkipping ? 'bg-amber-500 text-white font-semibold' : 'hover:bg-[#EBF3FF]'
            }`}
            title="快进跳过 (Skip)"
          >
            <FastForward className="w-3.5 h-3.5" />
            快进
          </button>
          <span className="text-xs text-[#5C647D] mx-1.5 font-mono whitespace-nowrap shrink-0">
            {stepIndex} / {totalSteps}
          </span>
          <button
            onClick={() => setBacklogOpen(true)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs hover:bg-[#EBF3FF] whitespace-nowrap shrink-0 cursor-pointer"
            title="历史对白记录"
          >
            <History className="w-3.5 h-3.5" /> 对白历史
          </button>
          <button
            onClick={() => setHideUI((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer ${
              hideUI ? 'bg-[#2575FC] text-white' : 'hover:bg-[#EBF3FF]'
            }`}
            title="隐藏对话框看立绘 (快捷键 H)"
          >
            {hideUI ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            隐藏界面
          </button>
          <button
            onClick={() => setDialogueTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer border ${
              dialogueTheme === 'dark' ? 'bg-[#1E243B] text-white border-[#1E243B]' : 'bg-[#EBF3FF] text-[#1D4ED8] border-[#93C5FD] hover:bg-[#DBEAFE]'
            }`}
            title="切换对话框与舞台皮肤（柔雾白框 / 暮色暗框）"
          >
            {dialogueTheme === 'light' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {dialogueTheme === 'light' ? '柔雾白框' : '暮色暗框'}
          </button>
          <button
            onClick={() => setIsMuted((m) => !m)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer ${
              isMuted ? 'bg-[#F1F3F8] text-[#5C647D]' : bgmTrack ? 'bg-[#EBF3FF] text-[#1D4ED8] border border-[#93C5FD]' : 'hover:bg-[#EBF3FF]'
            }`}
            title={bgmTrack ? `当前 BGM: ${bgmTrack}（点击切换静音）` : '静音切换'}
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {isMuted ? '已静音' : bgmTrack ? `BGM: ${bgmTrack}` : '静音'}
          </button>
          <button onClick={toggleFullscreen} className="p-1.5 rounded-lg hover:bg-[#EBF3FF] shrink-0 cursor-pointer" title="全屏切换" aria-label="全屏切换">
            <Maximize2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => setDebugMode(!debugMode)}
            className={`p-1.5 rounded-lg ml-1 shrink-0 cursor-pointer ${debugMode ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'hover:bg-[#EBF3FF]'}`}
            title="导演调试面板"
            aria-label="导演调试面板"
          >
            <Bug className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Right: Optional Debug Info Panel */}
      {debugMode && (
        <aside className="w-64 border-l border-border p-4 shrink-0 overflow-auto bg-card">
          <h3 className="font-medium mb-3 text-sm text-deep-purple">舞台调试状态</h3>
          <div className="space-y-3 text-xs">
            <div>状态: <strong>{status}</strong></div>
            <div>步骤: <strong>{stepIndex} / {totalSteps}</strong></div>
            {selectedSceneId && <div className="break-all text-muted-foreground">{selectedSceneId}</div>}
            {currentAction && (
              <div className="p-2 bg-muted rounded">
                <p className="font-medium mb-1">当前 Action</p>
                <pre className="whitespace-pre-wrap break-all text-[11px]">{JSON.stringify(currentAction, null, 2)}</pre>
              </div>
            )}
            <div className="p-2 bg-muted rounded">
              <p className="font-medium mb-1">台上角色</p>
              {Array.from(characters.entries()).map(([id, c]) => (
                <div key={id} className="text-[11px]">
                  {id}: {c.expression ?? '-'} @ {c.position ?? 'center'} ({c.shotType ?? 'waist'} / {c.emphasis ?? 'normal'})
                </div>
              ))}
              {characters.size === 0 && <p className="text-muted-foreground">无角色</p>}
            </div>
          </div>
        </aside>
      )}
    </div>
  )
}
