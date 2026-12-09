import { useState, useEffect, useRef } from 'react'
import { User } from 'lucide-react'

export interface StageCharacterState {
  expression?: string
  position?: string
  shotType?: string
  scale?: number
  emphasis?: string
  enterEffect?: string
  displayName?: string
}

export interface StageTextDisplay {
  mode: 'narration' | 'dialogue' | 'thought' | 'action' | 'scene_description'
  text: string
  characterId?: string
  displayName?: string
}

export interface VNStageCanvasProps {
  projectId: string
  bgId: string
  bgLabel?: string
  timeOfDay?: string | null
  atmosphere?: string | null
  characters: Map<string, StageCharacterState>
  textDisplay: StageTextDisplay | null
  cameraEffect?: string | null
  status?: string
  hideUI?: boolean
  compact?: boolean
  typewriter?: boolean
  fastForward?: boolean
  dialogueTheme?: 'light' | 'dark'
  onStageClick?: () => void
  className?: string
  availableAssets?: {
    backgrounds: Set<string>
    characters: Map<string, Set<string>>
  }
}

export const sanitizeAssetId = (id: string): string =>
  id
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fff]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()

function assetImageUrl(projectId: string, type: 'bg' | 'char', filePath: string): string {
  return `/api/projects/${projectId}/assets/image/${type}/${filePath}`
}

function posToClass(pos?: string): string {
  switch (pos) {
    case 'left_far':
      return 'left-[14%]'
    case 'left':
      return 'left-[30%]'
    case 'center':
      return 'left-[50%]'
    case 'right':
      return 'left-[70%]'
    case 'right_far':
      return 'left-[86%]'
    default:
      return 'left-[50%]'
  }
}

const SHOT_SCALE_MAP: Record<string, number> = {
  full_body: 0.84,
  thigh: 0.92,
  waist: 1.0,
  bust: 1.2,
  closeup: 1.48,
}

export function VNStageCanvas({
  projectId,
  bgId,
  bgLabel,
  timeOfDay,
  atmosphere,
  characters,
  textDisplay,
  cameraEffect,
  status,
  hideUI = false,
  compact = false,
  typewriter = false,
  fastForward = false,
  dialogueTheme = 'light',
  onStageClick,
  className = '',
  availableAssets,
}: VNStageCanvasProps) {
  const [bgLoaded, setBgLoaded] = useState(false)
  const [bgError, setBgError] = useState(false)
  const [charImageError, setCharImageError] = useState<Record<string, boolean>>({})
  const [typedLen, setTypedLen] = useState(0)
  const typewriterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const fullText = textDisplay?.text ?? ''
  const typewriterActive = typewriter && !compact && !fastForward && fullText.length > 0

  useEffect(() => {
    setBgLoaded(false)
    setBgError(false)
  }, [bgId, projectId])

  useEffect(() => {
    setCharImageError({})
  }, [projectId, availableAssets])

  useEffect(() => {
    if (typewriterTimerRef.current) {
      clearTimeout(typewriterTimerRef.current)
      typewriterTimerRef.current = null
    }
    if (!typewriterActive) {
      setTypedLen(fullText.length)
      return
    }
    setTypedLen(0)
    let pos = 0

    const tick = () => {
      pos++
      setTypedLen(pos)
      if (pos >= fullText.length) {
        typewriterTimerRef.current = null
        return
      }
      const tail = fullText.slice(Math.max(0, pos - 2), pos)
      const delay = tail === '……' || tail === '——' ? 250 : 24
      typewriterTimerRef.current = setTimeout(tick, delay)
    }

    typewriterTimerRef.current = setTimeout(tick, 24)
    return () => {
      if (typewriterTimerRef.current) {
        clearTimeout(typewriterTimerRef.current)
        typewriterTimerRef.current = null
      }
    }
  }, [fullText, typewriterActive])

  const visibleText = typewriterActive ? fullText.slice(0, typedLen) : fullText

  const handleContainerClick = () => {
    if (typewriterActive && typedLen < fullText.length) {
      if (typewriterTimerRef.current) {
        clearTimeout(typewriterTimerRef.current)
        typewriterTimerRef.current = null
      }
      setTypedLen(fullText.length)
      return
    }
    onStageClick?.()
  }

  const cameraClass =
    cameraEffect === 'shake_heavy'
      ? 'animate-shake-heavy'
      : cameraEffect === 'shake_light'
        ? 'animate-shake-light'
        : cameraEffect === 'flash_white'
          ? 'animate-flash'
          : ''

  const stageZoomScale =
    cameraEffect === 'zoom_punch'
      ? 'scale-[1.18]'
      : cameraEffect === 'zoom_in_slow'
        ? 'scale-[1.10]'
        : 'scale-100'

  const isThought = textDisplay?.mode === 'thought'

  const atmosphereFilter = [
    atmosphere === 'flashback'
      ? 'sepia(0.35) contrast(0.95) brightness(0.96)'
      : timeOfDay === 'sunset'
        ? 'sepia(0.18) saturate(1.18) hue-rotate(-8deg)'
        : timeOfDay === 'night'
          ? 'brightness(0.76) saturate(0.85) hue-rotate(10deg)'
          : '',
    isThought ? 'blur(2px) brightness(0.9)' : '',
  ]
    .filter(Boolean)
    .join(' ') || undefined

  const isLightBox = dialogueTheme !== 'dark'
  const textComplete = visibleText.length >= fullText.length && fullText.length > 0

  return (
    <div
      onClick={handleContainerClick}
      className={`relative w-full aspect-video bg-[#EEF3FA] overflow-hidden select-none rounded-2xl ${cameraClass} ${
        onStageClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {/* Stage Viewport with camera transform, time-of-day tint & thought blur */}
      <div
        className={`absolute inset-0 transition-all duration-500 ease-out ${stageZoomScale}`}
        style={atmosphereFilter ? { filter: atmosphereFilter } : undefined}
      >
        {/* Background Layer */}
        <div className="absolute inset-0 flex items-center justify-center bg-[#EEF3FA]">
          {bgId &&
            bgId !== 'default' &&
            !bgError &&
            (!availableAssets || availableAssets.backgrounds.has(sanitizeAssetId(bgId))) && (
            <img
              key={`${projectId}_bg_${bgId}`}
              src={assetImageUrl(projectId, 'bg', `${sanitizeAssetId(bgId)}.png`)}
              alt={bgLabel ?? bgId}
              className={`w-full h-full object-cover transition-opacity duration-300 ${
                bgLoaded ? 'opacity-100' : 'opacity-0'
              }`}
              onLoad={() => setBgLoaded(true)}
              onError={() => {
                setBgLoaded(false)
                setBgError(true)
              }}
            />
          )}
          {(!bgId ||
            bgId === 'default' ||
            bgError ||
            !bgLoaded ||
            (availableAssets && !availableAssets.backgrounds.has(sanitizeAssetId(bgId)))) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-[#3B3870] px-4 text-center pointer-events-none">
              <span className="text-xs px-3.5 py-1.5 rounded-full bg-white/85 backdrop-blur-sm border border-indigo-200/80 shadow-sm">
                {!bgId || bgId === 'default'
                  ? '暂无背景指令'
                  : `背景占位: ${bgLabel || bgId}`}
              </span>
            </div>
          )}
        </div>

        {/* Character Sprites Layer */}
        {Array.from(characters.entries()).map(([id, char]) => {
          const expr = char.expression ?? 'default'
          const errKey = `${id}__${expr}`
          const isFailed = !!charImageError[errKey]
          const shotType = char.shotType ?? 'waist'
          const shotScale = char.scale ?? SHOT_SCALE_MAP[shotType] ?? 1.0
          const isFocus = char.emphasis === 'focus'
          const isDim = char.emphasis === 'dim'

          // Bust & closeup anchor near upper chest / face (~25% from top) so heads stay centered
          const isUpperFraming = shotType === 'bust' || shotType === 'closeup'
          const transformOrigin = isUpperFraming ? 'center 25%' : 'bottom center'
          const focusMultiplier = isFocus ? 1.02 : isDim ? 0.98 : 1.0

          const filter = isDim
            ? 'brightness(0.75) saturate(0.85)'
            : 'brightness(1.0)'
          const zIndex = isFocus ? 25 : isDim ? 10 : 20

          const safeId = sanitizeAssetId(id)
          const safeExpr = sanitizeAssetId(expr)
          const hasReadyCharAsset =
            !availableAssets || Boolean(availableAssets.characters.get(safeId)?.has(safeExpr))

          const charImgSrc = assetImageUrl(
            projectId,
            'char',
            `${safeId}/${safeExpr}.png`,
          )

          return (
            <div
              key={id}
              className={`absolute bottom-0 ${posToClass(char.position)} transition-all duration-300 ease-out`}
              style={{
                width: compact ? '30%' : '28%',
                height: '86%',
                transform: `translateX(-50%) scale(${(shotScale * focusMultiplier).toFixed(3)})`,
                transformOrigin,
                filter,
                zIndex,
              }}
            >
              {hasReadyCharAsset && !isFailed ? (
                <img
                  key={charImgSrc}
                  src={charImgSrc}
                  alt={char.displayName ?? id}
                  className={`w-full h-full object-contain object-bottom ${
                    isFocus ? 'animate-speaker-bounce' : ''
                  }`}
                  onError={() => setCharImageError((prev) => ({ ...prev, [errKey]: true }))}
                />
              ) : (
                <div className="w-full h-full flex items-end justify-center pb-14 pointer-events-none">
                  <div className="w-[78%] h-[78%] rounded-t-3xl bg-white/82 border border-indigo-200/80 backdrop-blur-md flex flex-col items-center justify-center p-2 text-center shadow-lg">
                    <User className="w-8 h-8 text-primary/75 mb-1.5" />
                    <span className="text-xs font-semibold text-[#232145] truncate max-w-full">
                      {char.displayName ?? id}
                    </span>
                    <span className="text-[10px] text-primary mt-0.5 px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200/70">
                      {expr}
                    </span>
                    <span className="text-[9px] text-muted-foreground mt-1">待生图</span>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Atmosphere Overlay (rain / sunset_glow) */}
      {atmosphere === 'rain' && (
        <div
          className="absolute inset-0 pointer-events-none opacity-25"
          style={{
            backgroundImage:
              'repeating-linear-gradient(105deg, transparent, transparent 14px, rgba(180,210,255,0.45) 14px, rgba(180,210,255,0.45) 15px)',
          }}
        />
      )}
      {atmosphere === 'sunset_glow' && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'linear-gradient(180deg, rgba(255,148,77,0.22) 0%, transparent 55%, rgba(255,112,67,0.14) 100%)',
          }}
        />
      )}

      {/* Thought Vignette Overlay */}
      {isThought && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(circle at center, transparent 48%, rgba(91, 92, 230, 0.16) 100%)',
          }}
        />
      )}

      {/* Dialogue / Narration Text Box — Luminous Frosted Light Box or Twilight Dark Box */}
      {!hideUI && textDisplay && (
        <div
          className={`absolute bottom-2.5 left-4 right-4 z-30 rounded-2xl border backdrop-blur-xl transition-all overflow-hidden ${
            compact ? 'px-4 py-2.5' : 'px-6 py-3.5'
          } ${
            isLightBox
              ? textDisplay.mode === 'thought'
                ? 'bg-[#F3F8FF]/92 border-[#93C5FD] shadow-[0_12px_32px_rgba(37,117,252,0.14)]'
                : textDisplay.mode === 'action'
                  ? 'bg-[#FFFBEB]/92 border-amber-300 shadow-[0_12px_32px_rgba(245,158,11,0.12)]'
                  : textDisplay.mode === 'narration' || textDisplay.mode === 'scene_description'
                    ? 'bg-white/92 border-[#D9DFEC] shadow-[0_12px_32px_rgba(30,36,59,0.12)]'
                    : 'bg-white/94 border-[#93C5FD] shadow-[0_12px_32px_rgba(30,36,59,0.15)]'
              : textDisplay.mode === 'thought'
                ? 'bg-[#1A243D]/84 border-[#60A5FA]/40 shadow-2xl'
                : textDisplay.mode === 'action'
                  ? 'bg-[#251E2E]/84 border-amber-300/35 shadow-2xl'
                  : 'bg-[#171D30]/82 border-white/25 shadow-2xl'
          }`}
        >
          {/* Crisp Anime Top Accent Line */}
          <div
            className={`absolute top-0 left-0 right-0 h-[3px] ${
              textDisplay.mode === 'thought'
                ? 'bg-[#2575FC]'
                : textDisplay.mode === 'action'
                  ? 'bg-amber-500'
                  : textDisplay.mode === 'dialogue'
                    ? 'bg-[#E84C88]'
                    : 'bg-[#2575FC]/80'
            }`}
          />

          {(textDisplay.mode === 'dialogue' ||
            textDisplay.mode === 'thought' ||
            textDisplay.mode === 'action') &&
            textDisplay.displayName && (
              <div
                className={`mb-1.5 inline-flex items-center gap-1.5 px-3 py-0.5 rounded-lg font-semibold text-xs shadow-xs ${
                  isLightBox
                    ? textDisplay.mode === 'thought'
                      ? 'bg-[#2575FC] text-white'
                      : textDisplay.mode === 'action'
                        ? 'bg-amber-500 text-white'
                        : 'bg-[#E84C88] text-white'
                    : 'bg-[#E84C88]/30 border border-[#E84C88]/55 text-pink-100'
                }`}
              >
                <span>{textDisplay.displayName}</span>
                {textDisplay.mode === 'thought' && (
                  <span className="text-[10px] opacity-85">内心</span>
                )}
                {textDisplay.mode === 'action' && (
                  <span className="text-[10px] opacity-90">动作</span>
                )}
              </div>
            )}
          <div className="flex items-end justify-between gap-2">
            <p
              className={`${compact ? 'text-xs' : 'text-[15px]'} leading-relaxed flex-1 ${
                isLightBox
                  ? textDisplay.mode === 'narration' || textDisplay.mode === 'scene_description'
                    ? 'text-[#334155]'
                    : textDisplay.mode === 'thought'
                      ? 'text-[#1E3A8A] italic'
                      : textDisplay.mode === 'action'
                        ? 'text-[#78350F]'
                        : 'text-[#1E243B] font-medium'
                  : textDisplay.mode === 'narration' || textDisplay.mode === 'scene_description'
                    ? 'text-slate-100/90 italic'
                    : textDisplay.mode === 'thought'
                      ? 'text-sky-200 italic'
                      : textDisplay.mode === 'action'
                        ? 'text-amber-100'
                        : 'text-white'
              }`}
            >
              {visibleText}
            </p>
            {!compact && textComplete && (
              <span
                className={`w-2 h-2 rotate-45 shrink-0 mb-1 animate-bounce ${
                  isLightBox ? 'bg-[#E84C88]' : 'bg-pink-300'
                }`}
              />
            )}
          </div>
        </div>
      )}

      {!hideUI && !textDisplay && !compact && status !== 'ended' && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full bg-white/88 backdrop-blur-md border border-indigo-200/80 text-[#3B3870] text-xs font-medium shadow-sm pointer-events-none">
          点击舞台或按右键/空格继续
        </div>
      )}

      {status === 'ended' && !hideUI && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#F6F7FD]/45 backdrop-blur-[2px]">
          <div className="px-6 py-3 rounded-2xl bg-white/95 border border-indigo-200/90 text-[#232145] text-sm font-semibold shadow-xl">
            当前场景播放结束
          </div>
        </div>
      )}
    </div>
  )
}
