import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { autoExportStore } from '../store/autoExportStore'

class MockEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static instances: MockEventSource[] = []

  readonly url: string
  readyState = MockEventSource.OPEN
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: Event) => void) | null = null
  onopen: ((e: Event) => void) | null = null

  constructor(url: string) {
    this.url = url
    MockEventSource.instances.push(this)
  }

  emit(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent)
  }

  close = vi.fn(() => {
    this.readyState = MockEventSource.CLOSED
  })
}

const originalEventSource = globalThis.EventSource
const originalFetch = globalThis.fetch

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('autoExportStore', () => {
  beforeEach(() => {
    MockEventSource.instances = []
    ;(globalThis as any).EventSource = MockEventSource
    ;(globalThis as any).fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ running: false }),
    }))
    autoExportStore.reset()
  })

  afterEach(() => {
    autoExportStore.reset()
    ;(globalThis as any).EventSource = originalEventSource
    ;(globalThis as any).fetch = originalFetch
  })

  it('ignores SSE messages belonging to another projectId', () => {
    autoExportStore.start('proj_a')
    const es = MockEventSource.instances[0]!

    es.emit({
      projectId: 'proj_b',
      chapterId: 'proj_b_ch1',
      chapterIndex: 0,
      stage: 'vn_mapping',
      status: 'running',
      message: 'should be ignored',
    })

    expect(autoExportStore.getState().chapters.size).toBe(0)
    expect(autoExportStore.getState().logs).toEqual(['Starting auto-export...'])
  })

  it('keeps running true when cancelling a single chapter while another stays running', () => {
    autoExportStore.start('proj_a')
    const es = MockEventSource.instances[0]!

    es.emit({ projectId: 'proj_a', chapterId: 'ch1', chapterIndex: 0, stage: 'vn_mapping', status: 'running' })
    es.emit({ projectId: 'proj_a', chapterId: 'ch2', chapterIndex: 1, stage: 'vn_mapping', status: 'running' })
    es.emit({ projectId: 'proj_a', chapterId: 'ch1', chapterIndex: 0, stage: 'cancelled', status: 'cancelled' })

    const state = autoExportStore.getState()
    expect(state.running).toBe(true)
    expect(state.chapters.get('ch1')?.status).toBe('cancelled')
    expect(state.chapters.get('ch2')?.status).toBe('running')
  })

  it('clears running on waiting_review when no active chapters remain', () => {
    autoExportStore.start('proj_a')
    const es = MockEventSource.instances[0]!

    es.emit({ projectId: 'proj_a', chapterId: 'ch1', chapterIndex: 0, stage: 'attribution', status: 'running' })
    es.emit({
      projectId: 'proj_a',
      chapterId: 'ch1',
      chapterIndex: 0,
      stage: 'waiting_review',
      status: 'waiting_review',
    })

    const state = autoExportStore.getState()
    expect(state.running).toBe(false)
    expect(state.chapters.get('ch1')?.status).toBe('waiting_review')
  })

  it('clears prior logs/taskId and ignores stale syncStatus responses on project switch', async () => {
    let resolveProjA!: (val: unknown) => void
    const projAFetch = new Promise((r) => {
      resolveProjA = r
    })
    ;(globalThis as any).fetch = vi.fn((url: string) => {
      if (url.includes('/proj_a/')) return projAFetch
      return Promise.resolve({ ok: true, json: async () => ({ running: false }) })
    })

    autoExportStore.start('proj_a')
    const esA = MockEventSource.instances[0]!
    esA.emit({
      projectId: 'proj_a',
      stage: 'init',
      status: 'progress',
      data: { taskId: 'task_old' },
    })

    // Trigger watchProgress for proj_a (pending fetch), then switch to proj_b before proj_a resolves
    autoExportStore.syncStatus('proj_a')
    autoExportStore.watchProgress('proj_b')
    await flushMicrotasks()

    expect(autoExportStore.getState().projectId).toBe('proj_b')
    expect(autoExportStore.getState().taskId).toBeUndefined()
    expect(autoExportStore.getState().logs).toEqual([])

    resolveProjA({
      ok: true,
      json: async () => ({
        running: true,
        taskId: 'task_stale_from_a',
        snapshot: { results: {}, pending: [], active: ['proj_a_ch1'] },
      }),
    })
    await flushMicrotasks()

    expect(autoExportStore.getState().projectId).toBe('proj_b')
    expect(autoExportStore.getState().taskId).toBeUndefined()
    expect(autoExportStore.getState().running).toBe(false)
  })

  it('heals stuck running=true when backend syncStatus reports idle', async () => {
    autoExportStore.start('proj_a')
    expect(autoExportStore.getState().running).toBe(true)

    await autoExportStore.syncStatus('proj_a')
    expect(autoExportStore.getState().running).toBe(false)
  })
})
