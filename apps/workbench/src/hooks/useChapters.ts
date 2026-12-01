import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { chapterService } from '@/services/chapters'
import { queryKeys } from '@/lib/queryKeys'
import { toast } from '@/store/toastStore'

export function useChapters(projectId: string) {
  return useQuery({
    queryKey: queryKeys.chapters(projectId),
    queryFn: () => chapterService.list(projectId),
    enabled: !!projectId,
  })
}

export function useRunChapter(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (chapterId: string) => chapterService.run(projectId, chapterId),
    onSuccess: (data: any) => {
      qc.invalidateQueries({ queryKey: queryKeys.chapters(projectId) })
      if (data?.status === 'started') {
        toast.info('章节管线已启动，正在后台运行...')
        return
      }
      qc.invalidateQueries({ queryKey: queryKeys.project(projectId) })
      qc.invalidateQueries({ queryKey: queryKeys.tasks(projectId) })
    },
    onError: (err: any) => {
      if (err?.message && err.message !== 'started') {
        toast.error(`管线启动失败: ${err.message}`)
      }
    },
  })
}
