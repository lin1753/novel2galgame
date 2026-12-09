import { describe, expect, it } from 'vitest'
import type { VNStep } from '@novel2gal/core'
import {
  applyStepUpdate,
  applyStepReplace,
  insertStepAfter,
  removeStepAt,
  reorderStep,
  normalizeStepsForSave,
} from '../components/director/step-editor-ops'

const BASE_STEPS: VNStep[] = [
  { stepId: 's0', type: 'bg', order: 0, backgroundId: 'classroom' },
  { stepId: 's1', type: 'narration', order: 1, text: '放学后的走廊。' },
  { stepId: 's2', type: 'say', order: 2, characterId: 'char_a', displayName: '明里', text: '等等我！' },
]

describe('step-editor-ops', () => {
  it('updates a step immutably without mutating input', () => {
    const updated = applyStepUpdate(BASE_STEPS, 1, { text: '夕阳下的走廊。' })
    expect((updated[1] as any).text).toBe('夕阳下的走廊。')
    expect((BASE_STEPS[1] as any).text).toBe('放学后的走廊。')
    expect(applyStepUpdate(BASE_STEPS, 99, { text: 'noop' })).toBe(BASE_STEPS)
  })

  it('replaces a step immutably', () => {
    const nextStep: VNStep = { stepId: 's1', type: 'pause', order: 1, durationMs: 600 }
    const replaced = applyStepReplace(BASE_STEPS, 1, nextStep)
    expect(replaced[1]).toEqual(nextStep)
    expect(BASE_STEPS[1].type).toBe('narration')
  })

  it('inserts after index and reindexes order fields', () => {
    const { steps, nextSelectedIndex } = insertStepAfter(BASE_STEPS, 0, 's_inserted')
    expect(nextSelectedIndex).toBe(1)
    expect(steps.map((s) => `${s.stepId}:${s.order}`)).toEqual([
      's0:0',
      's_inserted:1',
      's1:2',
      's2:3',
    ])
  })

  it('removes a step, reindexes order, and clamps selection', () => {
    const { steps, nextSelectedIndex } = removeStepAt(BASE_STEPS, 2)
    expect(nextSelectedIndex).toBe(1)
    expect(steps.map((s) => `${s.stepId}:${s.order}`)).toEqual(['s0:0', 's1:1'])

    const empty = removeStepAt([BASE_STEPS[0]], 0)
    expect(empty.steps).toEqual([])
    expect(empty.nextSelectedIndex).toBe(0)
  })

  it('reorders steps and guards out-of-bounds moves', () => {
    const moved = reorderStep(BASE_STEPS, 2, 0)
    expect(moved.nextSelectedIndex).toBe(0)
    expect(moved.steps.map((s) => `${s.stepId}:${s.order}`)).toEqual([
      's2:0',
      's0:1',
      's1:2',
    ])

    const invalid = reorderStep(BASE_STEPS, 0, 10)
    expect(invalid.steps).toBe(BASE_STEPS)
    expect(invalid.nextSelectedIndex).toBe(0)
  })

  it('coerces mixed/numeric sourceUnitIds to strings before save', () => {
    const dirty: VNStep[] = [
      { ...BASE_STEPS[1], sourceUnitIds: [12, 'u_0002', 34] as unknown as string[] },
      BASE_STEPS[0],
    ]
    const normalized = normalizeStepsForSave(dirty)
    expect(normalized[0].sourceUnitIds).toEqual(['12', 'u_0002', '34'])
    expect(normalized[1].sourceUnitIds).toBeUndefined()
  })
})
