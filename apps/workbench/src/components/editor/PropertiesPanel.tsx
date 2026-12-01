import type { VNStep } from '@novel2gal/core'

interface PropertiesPanelProps {
  step: VNStep | undefined
  stepIndex: number
  onUpdate: (updates: Partial<VNStep>) => void
  onReplace?: (nextStep: VNStep) => void
}

/** Construct a clean schema-valid step object when changing step type. */
function buildDefaultStepForType(newType: VNStep['type'], prev: VNStep): VNStep {
  const base = {
    stepId: prev.stepId,
    order: (prev as any).order ?? 0,
    ...(prev.sourceUnitIds ? { sourceUnitIds: prev.sourceUnitIds } : {}),
  }
  const prevText = (prev as any).text ?? ''
  const prevCharId = (prev as any).characterId ?? ''
  const prevName = (prev as any).displayName ?? (prev as any).characterName ?? ''

  switch (newType) {
    case 'bg':
      return { ...base, type: 'bg', backgroundId: 'default', backgroundLabel: '' }
    case 'show':
      return {
        ...base,
        type: 'show',
        characterId: prevCharId || 'char_001',
        expression: 'neutral',
        position: 'center',
        shotType: 'waist',
        emphasis: 'normal',
      }
    case 'hide':
      return { ...base, type: 'hide', characterId: prevCharId || 'char_001' }
    case 'narration':
      return { ...base, type: 'narration', text: prevText }
    case 'say':
      return { ...base, type: 'say', characterId: prevCharId || undefined, displayName: prevName || undefined, text: prevText }
    case 'thought':
      return { ...base, type: 'thought', characterId: prevCharId || undefined, displayName: prevName || undefined, text: prevText }
    case 'action':
      return { ...base, type: 'action', characterId: prevCharId || undefined, characterName: prevName || undefined, text: prevText }
    case 'scene_description':
      return { ...base, type: 'scene_description', text: prevText }
    case 'pause':
      return { ...base, type: 'pause', durationMs: 1000 }
    case 'transition':
      return { ...base, type: 'transition', name: 'fade', cameraEffect: 'none' }
    case 'bgm':
      return { ...base, type: 'bgm', trackId: 'daily', fadeMs: 1000 }
  }
}

export function PropertiesPanel({ step, stepIndex, onUpdate, onReplace }: PropertiesPanelProps) {
  if (!step) {
    return (
      <div className="h-full flex flex-col">
        <div className="px-3 py-2 border-b border-border bg-card">
          <span className="text-xs font-medium text-deep-purple">步骤属性 (IR v1.2)</span>
        </div>
        <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
          在左侧选择一个步骤
        </div>
      </div>
    )
  }

  const s = step as any

  const handleTypeChange = (nextType: VNStep['type']) => {
    const clean = buildDefaultStepForType(nextType, step)
    if (onReplace) {
      onReplace(clean)
    } else {
      onUpdate(clean)
    }
  }

  return (
    <div className="h-full flex flex-col">
      <div className="px-3 py-2 border-b border-border bg-card flex items-center justify-between">
        <span className="text-xs font-medium text-deep-purple">步骤属性 (IR v1.2)</span>
        <span className="text-xs text-muted-foreground">#{stepIndex + 1} {step.type}</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <Field label="步骤类型">
          <select
            value={step.type}
            onChange={(e) => handleTypeChange(e.target.value as VNStep['type'])}
            className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
          >
            <option value="bg">背景切换 (bg)</option>
            <option value="show">显示立绘 (show)</option>
            <option value="hide">隐藏立绘 (hide)</option>
            <option value="say">角色对话 (say)</option>
            <option value="thought">内心独白 (thought)</option>
            <option value="action">动作描写 (action)</option>
            <option value="narration">旁白叙述 (narration)</option>
            <option value="scene_description">场景氛围 (scene_description)</option>
            <option value="pause">停顿等待 (pause)</option>
            <option value="transition">转场与运镜 (transition)</option>
            <option value="bgm">背景音乐 (bgm)</option>
          </select>
        </Field>

        {step.type === 'bg' && (
          <>
            <Field label="背景 ID">
              <input
                value={s.backgroundId ?? ''}
                onChange={(e) => onUpdate({ backgroundId: e.target.value } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
            <Field label="背景中文名">
              <input
                value={s.backgroundLabel ?? ''}
                onChange={(e) => onUpdate({ backgroundLabel: e.target.value } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="昼夜时段 (timeOfDay)">
                <select
                  value={s.timeOfDay ?? 'day'}
                  onChange={(e) => onUpdate({ timeOfDay: e.target.value } as any)}
                  className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
                >
                  <option value="day">白天 (day)</option>
                  <option value="sunset">黄昏 (sunset)</option>
                  <option value="night">夜晚 (night)</option>
                </select>
              </Field>
              <Field label="氛围滤镜 (atmosphere)">
                <select
                  value={s.atmosphere ?? 'clear'}
                  onChange={(e) => onUpdate({ atmosphere: e.target.value } as any)}
                  className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
                >
                  <option value="clear">正常 (clear)</option>
                  <option value="rain">细雨 (rain)</option>
                  <option value="sunset_glow">夕照暖光 (sunset_glow)</option>
                  <option value="flashback">回忆褪色 (flashback)</option>
                  <option value="dream">梦境柔光 (dream)</option>
                </select>
              </Field>
            </div>
          </>
        )}

        {step.type === 'show' && (
          <>
            <Field label="角色 ID">
              <input
                value={s.characterId ?? ''}
                onChange={(e) => onUpdate({ characterId: e.target.value } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
            <Field label="表情差分 (expression)">
              <input
                value={s.expression ?? 'neutral'}
                onChange={(e) => onUpdate({ expression: e.target.value } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
                placeholder="neutral / happy / sad / angry / shy / surprised"
              />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="站位 (position)">
                <select
                  value={s.position ?? 'center'}
                  onChange={(e) => onUpdate({ position: e.target.value } as any)}
                  className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
                >
                  <option value="left_far">极左 (15%)</option>
                  <option value="left">左侧 (30%)</option>
                  <option value="center">居中 (50%)</option>
                  <option value="right">右侧 (70%)</option>
                  <option value="right_far">极右 (85%)</option>
                </select>
              </Field>
              <Field label="景别 (shotType)">
                <select
                  value={s.shotType ?? 'waist'}
                  onChange={(e) => onUpdate({ shotType: e.target.value } as any)}
                  className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
                >
                  <option value="full_body">全身 (full_body)</option>
                  <option value="thigh">七分身 (thigh)</option>
                  <option value="waist">半身 (waist)</option>
                  <option value="bust">胸像 (bust)</option>
                  <option value="closeup">面部特写 (closeup)</option>
                </select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="入场动画">
                <select
                  value={s.enterEffect ?? 'none'}
                  onChange={(e) => onUpdate({ enterEffect: e.target.value } as any)}
                  className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
                >
                  <option value="none">默认</option>
                  <option value="fade_in">渐显 (fade_in)</option>
                  <option value="slide_in_left">左滑入</option>
                  <option value="slide_in_right">右滑入</option>
                  <option value="bounce">弹跳 (bounce)</option>
                </select>
              </Field>
              <Field label="舞台聚焦">
                <select
                  value={s.emphasis ?? 'normal'}
                  onChange={(e) => onUpdate({ emphasis: e.target.value } as any)}
                  className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
                >
                  <option value="normal">常规</option>
                  <option value="focus">高亮聚焦</option>
                  <option value="dim">倾听变暗</option>
                </select>
              </Field>
            </div>
          </>
        )}

        {step.type === 'hide' && (
          <Field label="隐藏角色 ID">
            <input
              value={s.characterId ?? ''}
              onChange={(e) => onUpdate({ characterId: e.target.value } as any)}
              className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
            />
          </Field>
        )}

        {(step.type === 'say' || step.type === 'thought') && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="角色 ID">
              <input
                value={s.characterId ?? ''}
                onChange={(e) => onUpdate({ characterId: e.target.value } as any)}
                className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
            <Field label="显示名称">
              <input
                value={s.displayName ?? ''}
                onChange={(e) => onUpdate({ displayName: e.target.value } as any)}
                className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
          </div>
        )}

        {step.type === 'action' && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="动作角色 ID">
              <input
                value={s.characterId ?? ''}
                onChange={(e) => onUpdate({ characterId: e.target.value } as any)}
                className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
            <Field label="角色中文名">
              <input
                value={s.characterName ?? ''}
                onChange={(e) => onUpdate({ characterName: e.target.value } as any)}
                className="w-full px-2 py-1.5 text-xs border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
          </div>
        )}

        {(step.type === 'say' ||
          step.type === 'thought' ||
          step.type === 'narration' ||
          step.type === 'action' ||
          step.type === 'scene_description') && (
          <Field label="文本内容">
            <textarea
              value={s.text ?? ''}
              onChange={(e) => onUpdate({ text: e.target.value } as any)}
              rows={5}
              className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none resize-y"
            />
          </Field>
        )}

        {step.type === 'pause' && (
          <Field label="停顿时长 (ms)">
            <input
              type="number"
              min={100}
              step={100}
              value={s.durationMs ?? 1000}
              onChange={(e) => onUpdate({ durationMs: Number(e.target.value) } as any)}
              className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
            />
          </Field>
        )}

        {step.type === 'transition' && (
          <>
            <Field label="转场名称 (name)">
              <select
                value={s.name ?? 'fade'}
                onChange={(e) => onUpdate({ name: e.target.value } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              >
                <option value="fade">淡入淡出 (fade)</option>
                <option value="cut">硬切 (cut)</option>
                <option value="dissolve">溶解 (dissolve)</option>
              </select>
            </Field>
            <Field label="镜头动效 (cameraEffect)">
              <select
                value={s.cameraEffect ?? 'none'}
                onChange={(e) => onUpdate({ cameraEffect: e.target.value } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              >
                <option value="none">无动效 (none)</option>
                <option value="shake_light">轻度晃动 (shake_light)</option>
                <option value="shake_heavy">重度震屏 (shake_heavy)</option>
                <option value="zoom_in_slow">慢速推镜 (zoom_in_slow)</option>
                <option value="zoom_punch">冲击特写 (zoom_punch)</option>
                <option value="flash_white">闪白转折 (flash_white)</option>
                <option value="reset">镜头复位 (reset)</option>
              </select>
            </Field>
          </>
        )}

        {step.type === 'bgm' && (
          <>
            <Field label="情绪曲目 (trackId)">
              <select
                value={s.trackId ?? 'daily'}
                onChange={(e) => onUpdate({ trackId: e.target.value } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              >
                <option value="daily">日常轻松 (daily)</option>
                <option value="warm">温馨甜蜜 (warm)</option>
                <option value="romantic">心动浪漫 (romantic)</option>
                <option value="tense">紧张对峙 (tense)</option>
                <option value="sad">伤感落寞 (sad)</option>
                <option value="mysterious">悬疑神秘 (mysterious)</option>
                <option value="none">停止音乐 (none)</option>
              </select>
            </Field>
            <Field label="淡入淡出时长 (fadeMs)">
              <input
                type="number"
                min={0}
                step={200}
                value={s.fadeMs ?? 1000}
                onChange={(e) => onUpdate({ fadeMs: Number(e.target.value) } as any)}
                className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-input focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </Field>
          </>
        )}

        <div className="pt-2 border-t border-border space-y-1">
          <p className="text-[10px] text-muted-foreground font-mono">ID: {step.stepId}</p>
          <p className="text-[10px] text-muted-foreground">Order: {s.order ?? stepIndex}</p>
        </div>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-muted-foreground mb-1">{label}</label>
      {children}
    </div>
  )
}
