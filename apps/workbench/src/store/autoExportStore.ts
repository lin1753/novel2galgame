/**
 * Global progress store — persists SSE state across page navigation.
 * Singleton: tracks pipeline progress for both single chapter runs and auto-export.
 */

interface SSEProgressEvent {
  status: string
  stage: string
  projectId?: string
  chapterId?: string
  chapterIndex?: number
  sceneId?: string
  sceneIndex?: number
  sceneCount?: number
  message?: string
  attempt?: number
  data?: {
    taskId?: string
    outputPath?: string
    stagesRun?: number
    stagesCached?: number
    stagesDegraded?: number
    tokens?: { prompt: number; completion: number }
  }
}

export interface ChapterProgress {
  chapterId: string
  chapterIndex: number
  stage: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'retry_scheduled' | 'waiting_review'
  message?: string
  attempt?: number
  sceneId?: string
  sceneIndex?: number
  sceneCount?: number
  stagesRun?: number
  stagesCached?: number
  stagesDegraded?: number
  tokens?: { prompt: number; completion: number }
}

export interface AutoExportState {
  running: boolean
  taskId?: string
  projectId?: string
  chapters: Map<string, ChapterProgress>
  logs: string[]
  exportOutput?: { success: boolean; outputPath?: string }
}

type Listener = (state: AutoExportState) => void

class AutoExportStore {
  private state: AutoExportState = {
    running: false,
    chapters: new Map(),
    logs: [],
  }
  private listeners = new Set<Listener>()
  private eventSource: EventSource | null = null

  getState(): AutoExportState {
    return this.state
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private notify() {
    for (const fn of this.listeners) fn({ ...this.state, chapters: new Map(this.state.chapters) })
  }

  private update(fn: (prev: AutoExportState) => Partial<AutoExportState>) {
    const patch = fn(this.state)
    if (patch.chapters) this.state.chapters = patch.chapters as Map<string, ChapterProgress>
    if (patch.logs) this.state.logs = patch.logs
    Object.assign(this.state, { ...patch, chapters: this.state.chapters, logs: this.state.logs })
    this.notify()
  }

  /** Unified SSE message handler used by both watchProgress and start */
  private handleSSEMessage(e: MessageEvent) {
    try {
      const event = JSON.parse(e.data) as SSEProgressEvent
      if (event.status === 'connected') return
      if (event.projectId && this.state.projectId && event.projectId !== this.state.projectId) return

      const chapterId = event.chapterId as string | undefined
      const msg = chapterId
        ? `[Ch${event.chapterIndex != null ? event.chapterIndex + 1 : ''}:${event.stage}] ${event.status}${event.message ? ' - ' + event.message : ''}`
        : `[${event.stage}] ${event.status}${event.message ? ': ' + event.message : ''}`

      this.update((prev) => {
        const chapters = new Map(prev.chapters)
        if (chapterId) {
          const existing: ChapterProgress = chapters.get(chapterId) ?? {
            chapterId,
            chapterIndex: event.chapterIndex ?? 0,
            stage: event.stage,
            status: 'queued',
          }
          chapters.set(chapterId, {
            ...existing,
            stage: event.stage,
            status: (event.status === 'progress' ? 'running' : event.status) as ChapterProgress['status'],
            message:
              event.stage === 'retry_scheduled' && event.attempt != null
                ? `第 ${event.attempt} 次尝试失败，${event.message ?? '等待重试…'}`
                : event.message,
            attempt: event.attempt ?? existing.attempt,
            sceneId: event.sceneId ?? existing.sceneId,
            sceneIndex: event.sceneIndex ?? existing.sceneIndex,
            sceneCount: event.sceneCount ?? existing.sceneCount,
            stagesRun: event.data?.stagesRun ?? existing.stagesRun,
            stagesCached: event.data?.stagesCached ?? existing.stagesCached,
            stagesDegraded: event.data?.stagesDegraded ?? existing.stagesDegraded,
            tokens: event.data?.tokens ?? existing.tokens,
          })
        }
        const logs = [...prev.logs, msg].slice(-200)
        const isComplete = !chapterId && (event.stage === 'complete' || event.stage === 'cancelled')
        const hasActive = Array.from(chapters.values()).some(
          (c) => c.status === 'running' || c.status === 'queued' || c.status === 'retry_scheduled',
        )
        const isTerminalChapterEvent = Boolean(
          chapterId &&
            (event.status === 'completed' ||
              event.status === 'failed' ||
              event.status === 'cancelled' ||
              event.status === 'waiting_review'),
        )
        const running = isComplete
          ? false
          : event.status === 'progress' || hasActive
            ? true
            : isTerminalChapterEvent && chapters.size > 0 && !hasActive
              ? false
              : prev.running

        return {
          chapters,
          logs,
          running,
          taskId: event.data?.taskId ?? prev.taskId,
          exportOutput:
            isComplete && event.status === 'completed'
              ? { success: true, outputPath: event.data?.outputPath }
              : isComplete && (event.status === 'failed' || event.status === 'cancelled')
                ? { success: false }
                : prev.exportOutput,
        }
      })
    } catch {}
  }

  async syncStatus(projectId: string) {
    try {
      const res = await fetch(`/api/projects/${projectId}/auto-export/status`)
      if (!res.ok) return
      const data = await res.json()
      if (this.state.projectId && this.state.projectId !== projectId) return
      if (data.running) {
        this.update((prev) => {
          if (prev.projectId && prev.projectId !== projectId) return prev
          const chapters = new Map(prev.chapters)
          const logs = prev.logs.length === 0 ? ['Restored active task state'] : prev.logs
          if (data.snapshot) {
            const { results, pending, active, retryWaiting } = data.snapshot
            pending.forEach((cid: string) => {
              if (!chapters.has(cid)) chapters.set(cid, { chapterId: cid, chapterIndex: 0, stage: 'queued', status: 'queued' })
            })
            Object.entries(results).forEach(([cid, status]) => {
              chapters.set(cid, {
                chapterId: cid,
                chapterIndex: 0,
                stage: 'done',
                status:
                  status === 'completed'
                    ? 'completed'
                    : status === 'failed'
                      ? 'failed'
                      : status === 'retry_scheduled'
                        ? 'running'
                        : 'cancelled',
              })
            })
            active.forEach((cid: string) => {
              chapters.set(cid, { chapterId: cid, chapterIndex: 0, stage: 'running', status: 'running' })
            })
            ;(retryWaiting as string[] | undefined)?.forEach((cid: string) => {
              chapters.set(cid, {
                chapterId: cid,
                chapterIndex: 0,
                stage: 'retry_scheduled',
                status: 'running',
                message: '等待自动重试…',
              })
            })
          }
          return { running: true, taskId: data.taskId, logs, chapters }
        })
      } else {
        this.update((prev) => (prev.projectId === projectId && prev.running ? { running: false } : prev))
      }
    } catch {}
  }

  watchProgress(projectId: string) {
    if (this.eventSource) {
      if (this.eventSource.url.includes(projectId) && this.eventSource.readyState !== EventSource.CLOSED) {
        return
      }
      this.eventSource.close()
    }
    this.update((prev) =>
      prev.projectId !== projectId
        ? { projectId, running: false, taskId: undefined, logs: [], chapters: new Map(), exportOutput: undefined }
        : { projectId },
    )

    const es = new EventSource(`/api/projects/${projectId}/progress`)
    this.eventSource = es
    es.onmessage = (e) => this.handleSSEMessage(e)
    es.onopen = () => this.syncStatus(projectId)
    es.onerror = () => {}

    this.syncStatus(projectId)
  }

  start(projectId: string) {
    this.eventSource?.close()
    this.state = { running: true, projectId, chapters: new Map(), logs: ['Starting auto-export...'] }
    this.notify()

    const es = new EventSource(`/api/projects/${projectId}/progress`)
    this.eventSource = es
    es.onmessage = (e) => this.handleSSEMessage(e)
    es.onerror = () => {
      if (!this.state.running) return
      this.update((prev) => ({ logs: [...prev.logs, 'SSE connection lost, reconnecting...'].slice(-200) }))
    }
  }

  disconnect() {
    this.eventSource?.close()
    this.eventSource = null
  }

  reset() {
    this.disconnect()
    this.state = {
      running: false,
      chapters: new Map(),
      logs: [],
    }
    this.notify()
  }

  fail(reason: string) {
    this.update((prev) => ({ running: false, logs: [...prev.logs, `Error: ${reason}`].slice(-200) }))
  }

  async cancelChapter(chapterId: string) {
    const projectId = this.state.projectId
    if (!projectId) return
    try {
      await fetch(`/api/projects/${projectId}/auto-export/cancel/${chapterId}`, { method: 'POST' })
      this.update((prev) => {
        const chapters = new Map(prev.chapters)
        chapters.set(chapterId, {
          ...(chapters.get(chapterId) ?? { chapterId, chapterIndex: 0, stage: 'cancelled', status: 'cancelled' }),
          status: 'cancelled',
          stage: 'cancelled',
        })
        return { chapters, logs: [...prev.logs, `Cancelled chapter ${chapterId}`].slice(-200) }
      })
    } catch {}
  }

  async cancelAll() {
    const projectId = this.state.projectId
    if (!projectId) return
    try {
      await fetch(`/api/projects/${projectId}/auto-export/cancel`, { method: 'POST' })
      this.update((prev) => {
        const chapters = new Map(prev.chapters)
        for (const [id, ch] of chapters) {
          if (ch.status === 'running' || ch.status === 'queued') {
            chapters.set(id, { ...ch, status: 'cancelled', stage: 'cancelled' })
          }
        }
        return {
          chapters,
          running: false,
          logs: [...prev.logs, 'All tasks cancelled by user'].slice(-200),
        }
      })
    } catch (err) {
      this.update((prev) => ({ logs: [...prev.logs, `Cancel request failed: ${err}`].slice(-200) }))
    }
  }
}

export const autoExportStore = new AutoExportStore()
