import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { projectService } from '@/services/projects'
import type { CreateProjectBody } from '@/services/projects'
import { queryKeys } from '@/lib/queryKeys'

export function useProjects() {
  return useQuery({ queryKey: queryKeys.projects, queryFn: projectService.list })
}

export function useProject(id: string) {
  return useQuery({
    queryKey: queryKeys.project(id),
    queryFn: () => projectService.get(id),
    enabled: !!id,
  })
}

export function useCreateProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateProjectBody) => projectService.create(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.projects }),
  })
}

export function useDeleteProject() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => projectService.delete(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.projects }),
  })
}

export function useImportFile(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (file: File) => projectService.import(projectId, file),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.project(projectId) }),
  })
}

export function useRunStructure(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => projectService.runStructure(projectId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.project(projectId) })
      qc.invalidateQueries({ queryKey: queryKeys.chapters(projectId) })
    },
  })
}
