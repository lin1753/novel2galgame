import { useState, useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PlayerController } from '@novel2gal/runtime'
import type { VNScript, VNStep } from '@novel2gal/core'
import {
  VNStageCanvas,
  sanitizeAssetId,
  type StageCharacterState,
  type StageTextDisplay,
} from '@/components/stage/VNStageCanvas'
import { assetService } from '@/services/assets'
import { queryKeys } from '@/lib/queryKeys'

interface ScenePreviewProps {
  projectId: string
  steps: VNStep[]
  currentIndex: number
}

export function ScenePreview({ projectId, steps, currentIndex }: ScenePreviewProps) {
  const [bgId, setBgId] = useState<string>('default')
  const [bgLabel, setBgLabel] = useState<string>('')
  const [timeOfDay, setTimeOfDay] = useState<string | null>(null)
  const [atmosphere, setAtmosphere] = useState<string | null>(null)
  const [characters, setCharacters] = useState<Map<string, StageCharacterState>>(new Map())
  const [textDisplay, setTextDisplay] = useState<StageTextDisplay | null>(null)
  const [cameraEffect, setCameraEffect] = useState<string | null>(null)

  const { data: assets } = useQuery({
    queryKey: queryKeys.assets(projectId),
    queryFn: () => assetService.list(projectId),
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

  useEffect(() => {
    if (steps.length === 0) {
      setBgId('default')
      setBgLabel('')
      setTimeOfDay(null)
      setAtmosphere(null)
      setCharacters(new Map())
      setTextDisplay(null)
      setCameraEffect(null)
      return
    }

    const script: VNScript = {
      sceneId: 'editor_preview',
      chapterId: 'editor',
      steps,
      mappingMode: 'standard',
    }
    const ctrl = new PlayerController(script)
    const clampedIdx = Math.max(0, Math.min(currentIndex, steps.length - 1))
    ctrl.goToStep(clampedIdx)
    const state = ctrl.getState()

    if (state.currentBackground) {
      setBgId(state.currentBackground.id)
      setBgLabel(state.currentBackground.label ?? state.currentBackground.id)
      setTimeOfDay(state.currentBackground.timeOfDay ?? null)
      setAtmosphere(state.currentBackground.atmosphere ?? null)
    } else {
      setBgId('default')
      setBgLabel('')
      setTimeOfDay(null)
      setAtmosphere(null)
    }

    const activeStep = steps[clampedIdx] as any
    if (activeStep?.type === 'bg') {
      setTimeOfDay(activeStep.timeOfDay ?? null)
      setAtmosphere(activeStep.atmosphere ?? null)
    }

    const speakerId =
      activeStep?.type === 'say' || activeStep?.type === 'thought' || activeStep?.type === 'action'
        ? activeStep.characterId
        : undefined

    const nextChars = new Map<string, StageCharacterState>()
    for (const [cid, c] of state.charactersOnScreen.entries()) {
      const autoEmphasis =
        state.charactersOnScreen.size >= 2 && speakerId
          ? cid === speakerId
            ? 'focus'
            : 'dim'
          : (c as StageCharacterState).emphasis
      nextChars.set(cid, { ...(c as StageCharacterState), emphasis: autoEmphasis })
    }
    setCharacters(nextChars)

    if (activeStep?.type === 'action') {
      setTextDisplay({
        mode: 'action',
        text: activeStep.text ?? '',
        characterId: activeStep.characterId,
        displayName: activeStep.characterName ?? activeStep.characterId,
      })
    } else if (activeStep?.type === 'scene_description') {
      setTextDisplay({
        mode: 'scene_description',
        text: activeStep.text ?? '',
      })
    } else {
      setTextDisplay(state.currentText)
    }

    setCameraEffect(
      activeStep?.type === 'transition'
        ? activeStep.cameraEffect === 'reset'
          ? null
          : activeStep.cameraEffect ?? state.currentCameraEffect ?? null
        : state.currentCameraEffect ?? null,
    )
  }, [steps, currentIndex])

  return (
    <div className="h-full flex flex-col">
      <div className="px-3 py-2 border-b border-border bg-card flex items-center justify-between">
        <span className="text-xs font-medium text-deep-purple">实时舞台预览</span>
        <span className="text-xs text-muted-foreground">
          步骤 {steps.length > 0 ? currentIndex + 1 : 0}/{steps.length}
        </span>
      </div>
      <div className="p-3 bg-muted/30 flex justify-center">
        <div className="w-full max-w-lg">
          <VNStageCanvas
            projectId={projectId}
            bgId={bgId}
            bgLabel={bgLabel}
            timeOfDay={timeOfDay}
            atmosphere={atmosphere}
            characters={characters}
            textDisplay={textDisplay}
            cameraEffect={cameraEffect}
            availableAssets={availableAssets}
            compact
          />
        </div>
      </div>
    </div>
  )
}
