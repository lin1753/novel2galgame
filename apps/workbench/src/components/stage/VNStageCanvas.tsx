import { useState, useEffect } from 'react'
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
  onStageClick,
  className = '',
  availableAssets,
}: VNStageCanvasProps) {
  const [bgLoaded, setBgLoaded] = useState(false)
  const [bgError, setBgError] = useState(false)
  const [charImageError, setCharImageError] = useState<Record<string, boolean>>({})
  const [typedLen, setTypedLen] = useState(0)

  const fullText = textDisplay?.text ?? ''
  const typewriterActive = typewriter && !compact && !fastForward && fullText.length > 0

  useEffect(() => {
    setBgLoaded(false)
    setBgError(false)
  }, [bgId, projectId])

  useEffect(() => {
    if (!typewriterActive) {
      setTypedLen(fullText.length)
      return
    }
    setTypedLen(0)
    let timer: ReturnType<typeof setTimeout> | null = null
    let pos = 0

    const tick = () => {
      pos++
      setTypedLen(pos)
      if (pos >= fullText.length) return
      const tail = fullText.slice(Math.max(0, pos - 2), pos)
      const delay = tail === '……' || tail === '——' ? 250 : 24
      timer = setTimeout(tick, delay)
    }

    timer = setTimeout(tick, 24)
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [fullText, typewriterActive])

  const visibleText = typewriterActive ? fullText.slice(0, typedLen) : fullText

  const handleContainerClick = () => {
    if (typewriterActive && typedLen < fullText.length) {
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

  return (
    <div
      onClick={handleContainerClick}
      className={`relative w-full aspect-video bg-slate-900 overflow-hidden select-none rounded-xl ${cameraClass} ${
        onStageClick ? 'cursor-pointer' : ''
      } ${className}`}
    >
      {/* Stage Viewport with camera transform, time-of-day tint & thought blur */}
      <div
        className={`absolute inset-0 transition-all duration-500 ease-out ${stageZoomScale}`}
        style={atmosphereFilter ? { filter: atmosphereFilter } : undefined}
      >
        {/* Background Layer */}
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-slate-800 to-slate-900">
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
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 px-4 text-center pointer-events-none">
              <span className="text-xs px-3 py-1.5 rounded-full bg-slate-800/80 border border-slate-700/80">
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
                  <div className="w-[78%] h-[78%] rounded-t-3xl bg-slate-700/75 border border-sakura/40 backdrop-blur-sm flex flex-col items-center justify-center p-2 text-center shadow-lg">
                    <User className="w-8 h-8 text-sakura/80 mb-1.5" />
                    <span className="text-xs font-semibold text-white truncate max-w-full">
                      {char.displayName ?? id}
                    </span>
                    <span className="text-[10px] text-sakura-light mt-0.5 px-1.5 py-0.5 rounded bg-black/30">
                      {expr}
                    </span>
                    <span className="text-[9px] text-slate-300 mt-1">待生图</span>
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
              'radial-gradient(circle at center, transparent 45%, rgba(15, 23, 42, 0.55) 100%)',
          }}
        />
      )}

      {/* Dialogue / Narration Text Box (DDLC-proportioned ~22% bottom overlay) */}
      {!hideUI && textDisplay && (
        <div
          className={`absolute bottom-2 left-4 right-4 z-30 rounded-2xl border backdrop-blur-md transition-all ${
            compact ? 'px-4 py-2.5' : 'px-6 py-3.5'
          } ${
            textDisplay.mode === 'thought'
              ? 'bg-slate-900/72 border-rose-300/30'
              : textDisplay.mode === 'action'
                ? 'bg-slate-900/78 border-amber-200/30'
                : 'bg-slate-950/82 border-white/20 shadow-2xl'
          }`}
        >
          {(textDisplay.mode === 'dialogue' ||
            textDisplay.mode === 'thought' ||
            textDisplay.mode === 'action') &&
            textDisplay.displayName && (
              <div className="mb-1 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sakura/25 border border-sakura/40 text-sakura-light font-semibold text-xs">
                <span>{textDisplay.displayName}</span>
                {textDisplay.mode === 'thought' && (
                  <span className="text-[10px] opacity-80">内心</span>
                )}
                {textDisplay.mode === 'action' && (
                  <span className="text-[10px] text-amber-200 opacity-85">动作</span>
                )}
              </div>
            )}
          <p
            className={`${compact ? 'text-xs' : 'text-sm'} leading-relaxed ${
              textDisplay.mode === 'narration' || textDisplay.mode === 'scene_description'
                ? 'text-slate-200 italic'
                : textDisplay.mode === 'thought'
                  ? 'text-rose-200 italic'
                  : textDisplay.mode === 'action'
                    ? 'text-amber-100'
                    : 'text-white'
            }`}
          >
            {visibleText}
          </p>
        </div>
      )}

      {!hideUI && !textDisplay && !compact && status !== 'ended' && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-black/50 text-slate-300 text-xs pointer-events-none">
          点击舞台或按右键/空格继续
        </div>
      )}

      {status === 'ended' && !hideUI && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/45 backdrop-blur-[2px]">
          <div className="px-6 py-3 rounded-2xl bg-slate-900/90 border border-white/20 text-white text-sm font-medium shadow-xl">
            当前场景播放结束
          </div>
        </div>
      )}
    </div>
  )
}
