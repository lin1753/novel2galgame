import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { projectService } from '@/services/projects'
import { autoExportStore, type AutoExportState } from '@/store/autoExportStore'
import { queryKeys } from '@/lib/queryKeys'

/**
 * Hook that subscribes to the global auto-export store.
 * Persists SSE progress across page navigation and refreshes all related React Query caches on terminal events.
 */
export function useAutoExport(projectId: string) {
  const [state, setState] = useState<AutoExportState>(autoExportStore.getState())
  const qc = useQueryClient()
  const prevActiveRef = useRef(0)
  const prevRunningRef = useRef(false)

  useEffect(() => {
    const unsub = autoExportStore.subscribe((s) => setState(s))
    return unsub
  }, [])

  useEffect(() => {
    const unsub = autoExportStore.subscribe((s) => {
      const list = Array.from(s.chapters.values())
      const active = list.filter(
        (c) => c.status === 'running' || c.status === 'queued' || c.status === 'retry_scheduled',
      ).length
      const terminal = list.filter((c) => ['completed', 'failed', 'cancelled'].includes(c.status)).length

      const chaptersFinished = prevActiveRef.current > 0 && active === 0 && terminal > 0
      const batchFinished = prevRunningRef.current && !s.running

      if (chaptersFinished || batchFinished) {
        const pid = s.projectId || projectId
        qc.invalidateQueries({ queryKey: queryKeys.chapters(pid) })
        qc.invalidateQueries({ queryKey: queryKeys.project(pid) })
        qc.invalidateQueries({ queryKey: queryKeys.assets(pid) })
        qc.invalidateQueries({ queryKey: ['scenes', pid] })
        qc.invalidateQueries({ queryKey: queryKeys.tasks(pid) })
      }
      prevActiveRef.current = active
      prevRunningRef.current = s.running
    })
    return unsub
  }, [qc, projectId])

  useEffect(() => {
    if (projectId) {
      autoExportStore.watchProgress(projectId)
    }
  }, [projectId])

  const startAutoExport = async (opts?: { model?: string; maxChapters?: number | null; generateAssets?: boolean }) => {
    autoExportStore.start(projectId)
    try {
      await projectService.autoExport(projectId, opts ?? {})
    } catch (err) {
      autoExportStore.fail(err instanceof Error ? err.message : String(err))
    }
  }

  const chapterList = Array.from(state.chapters.values()).sort((a, b) => a.chapterIndex - b.chapterIndex)
  const stats = {
    total: chapterList.length,
    completed: chapterList.filter((c) => c.status === 'completed').length,
    failed: chapterList.filter((c) => c.status === 'failed').length,
    running: chapterList.filter((c) => c.status === 'running' || c.status === 'retry_scheduled').length,
    queued: chapterList.filter((c) => c.status === 'queued').length,
    cancelled: chapterList.filter((c) => c.status === 'cancelled').length,
  }

  return {
    ...state,
    chapterList,
    stats,
    startAutoExport,
    cancelChapter: autoExportStore.cancelChapter.bind(autoExportStore),
    cancelAll: autoExportStore.cancelAll.bind(autoExportStore),
  }
}
