import { BrowserRouter, Routes, Route, Navigate, useParams } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { GlobalLayout, ProjectLayout } from './layouts/Layouts'
import { ToastContainer } from '@/components/common/ToastContainer'
import { ProjectListPage } from '@/pages/ProjectListPage'
import { NewProjectPage } from '@/pages/NewProjectPage'
import { ProjectOverviewPage } from '@/pages/ProjectOverviewPage'
import { ConfigPage } from '@/pages/ConfigPage'
import { TasksPage } from '@/pages/TasksPage'
import { PreviewPage } from '@/pages/PreviewPage'
import { DirectorStudioPage } from '@/pages/DirectorStudioPage'
import { AssetsPage } from '@/pages/AssetsPage'
import { WorldBiblePage } from '@/pages/WorldBiblePage'

function RedirectToDirectorScene() {
  const { sceneId } = useParams<{ sceneId: string }>()
  return <Navigate to={sceneId ? `../director/${sceneId}` : '../director'} replace />
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, retry: 1 },
  },
})

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <div className="min-h-screen bg-background text-foreground">
          <ToastContainer />
          <Routes>
            <Route element={<GlobalLayout />}>
              <Route path="/" element={<ProjectListPage />} />
              <Route path="/projects/new" element={<NewProjectPage />} />
              <Route path="/config" element={<ConfigPage />} />
            </Route>
            <Route path="/projects/:projectId" element={<ProjectLayout />}>
              {/* Primary 5-Step Creator Workbench Routes */}
              <Route path="overview" element={<ProjectOverviewPage />} />
              <Route path="bible" element={<WorldBiblePage />} />
              <Route path="director" element={<DirectorStudioPage />} />
              <Route path="director/:sceneId" element={<DirectorStudioPage />} />
              <Route path="art" element={<AssetsPage />} />
              <Route path="preview" element={<PreviewPage />} />
              <Route path="tasks" element={<TasksPage />} />

              {/* Legacy compatibility redirects */}
              <Route path="chapters" element={<Navigate to="../overview" replace />} />
              <Route path="scenes" element={<Navigate to="../director" replace />} />
              <Route path="scenes/:chapterId" element={<Navigate to="../director" replace />} />
              <Route path="script" element={<Navigate to="../director" replace />} />
              <Route path="script/:sceneId" element={<RedirectToDirectorScene />} />
              <Route path="prompts" element={<Navigate to="../director" replace />} />
              <Route path="rag" element={<Navigate to="../bible" replace />} />
              <Route path="editor" element={<Navigate to="../director" replace />} />
              <Route path="editor/:sceneId" element={<RedirectToDirectorScene />} />
              <Route path="assets" element={<Navigate to="../art" replace />} />
              <Route index element={<ProjectOverviewPage />} />
            </Route>
          </Routes>
        </div>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
