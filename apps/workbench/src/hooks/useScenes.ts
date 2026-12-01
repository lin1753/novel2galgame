import { useQuery } from '@tanstack/react-query'
import { sceneService } from '@/services/scenes'
import { queryKeys } from '@/lib/queryKeys'

export function useScenes(projectId: string, chapterId: string) {
  return useQuery({
    queryKey: queryKeys.scenes(projectId, chapterId),
    queryFn: () => sceneService.listByChapter(projectId, chapterId),
    enabled: !!projectId && !!chapterId,
  })
}

export function useSceneScript(projectId: string, sceneId: string) {
  return useQuery({
    queryKey: queryKeys.script(projectId, sceneId),
    queryFn: () => sceneService.getScript(projectId, sceneId),
    enabled: !!projectId && !!sceneId,
  })
}

export function useFidelityReport(projectId: string, sceneId: string) {
  return useQuery({
    queryKey: queryKeys.fidelity(projectId, sceneId),
    queryFn: () => sceneService.getFidelity(projectId, sceneId),
    enabled: !!projectId && !!sceneId,
  })
}
