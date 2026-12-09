import type { VNStep } from '@novel2gal/core'

export function applyStepUpdate(steps: VNStep[], index: number, updates: Partial<VNStep>): VNStep[] {
  if (index < 0 || index >= steps.length) return steps
  const next = [...steps]
  next[index] = { ...next[index], ...updates } as VNStep
  return next
}

export function applyStepReplace(steps: VNStep[], index: number, nextStep: VNStep): VNStep[] {
  if (index < 0 || index >= steps.length) return steps
  const next = [...steps]
  next[index] = nextStep
  return next
}

export function insertStepAfter(
  steps: VNStep[],
  afterIndex: number,
  stepId = `step_editor_${Date.now()}`,
): { steps: VNStep[]; nextSelectedIndex: number } {
  const boundedAfter = Math.max(-1, Math.min(afterIndex, steps.length - 1))
  const newStep: VNStep = {
    stepId,
    type: 'narration',
    order: boundedAfter + 1,
    text: '',
  } as VNStep
  const next = [...steps]
  next.splice(boundedAfter + 1, 0, newStep)
  for (let i = 0; i < next.length; i++) {
    next[i] = { ...next[i]!, order: i } as VNStep
  }
  return { steps: next, nextSelectedIndex: boundedAfter + 1 }
}

export function removeStepAt(
  steps: VNStep[],
  index: number,
): { steps: VNStep[]; nextSelectedIndex: number } {
  if (index < 0 || index >= steps.length) {
    return { steps, nextSelectedIndex: Math.max(0, Math.min(index, steps.length - 1)) }
  }
  const next = steps.filter((_, i) => i !== index)
  for (let i = 0; i < next.length; i++) {
    next[i] = { ...next[i]!, order: i } as VNStep
  }
  return {
    steps: next,
    nextSelectedIndex: Math.max(0, Math.min(index, next.length - 1)),
  }
}

export function reorderStep(
  steps: VNStep[],
  fromIndex: number,
  toIndex: number,
): { steps: VNStep[]; nextSelectedIndex: number } {
  if (
    fromIndex < 0 ||
    fromIndex >= steps.length ||
    toIndex < 0 ||
    toIndex >= steps.length ||
    fromIndex === toIndex
  ) {
    return { steps, nextSelectedIndex: fromIndex }
  }
  const next = [...steps]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved!)
  for (let i = 0; i < next.length; i++) {
    next[i] = { ...next[i]!, order: i } as VNStep
  }
  return { steps: next, nextSelectedIndex: toIndex }
}

export function normalizeStepsForSave(steps: VNStep[]): VNStep[] {
  return steps.map((s) => {
    if (Array.isArray((s as any)?.sourceUnitIds)) {
      return {
        ...s,
        sourceUnitIds: (s as any).sourceUnitIds.map((id: unknown) => String(id)),
      } as VNStep
    }
    return s
  })
}
