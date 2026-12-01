import { useQuery } from '@tanstack/react-query'
import { taskService } from '@/services/tasks'
import { queryKeys } from '@/lib/queryKeys'

export function useTasks(projectId: string) {
  return useQuery({
    queryKey: queryKeys.tasks(projectId),
    queryFn: () => taskService.list(projectId),
    enabled: !!projectId,
    refetchInterval: 5000,
  })
}
