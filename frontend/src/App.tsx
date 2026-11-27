import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useAuthStore } from './store/authStore'
import Login from './pages/Login'
import Projects from './pages/Projects'
import ProjectEditor from './pages/ProjectEditor'
import TestToolRunnerPage from './pages/TestToolRunnerPage'
import AssistantConnect from './pages/AssistantConnect'

function RequireAuth({ children }: { children: JSX.Element }) {
  const token = useAuthStore((s) => s.token)
  return token ? children : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/projects"
          element={<RequireAuth><Projects /></RequireAuth>}
        />
        <Route
          path="/projects/:projectId"
          element={<RequireAuth><ProjectEditor /></RequireAuth>}
        />
        <Route
          path="/projects/:projectId/test-tool"
          element={<RequireAuth><TestToolRunnerPage /></RequireAuth>}
        />
        <Route
          path="/assistant"
          element={<RequireAuth><AssistantConnect /></RequireAuth>}
        />
        <Route path="*" element={<Navigate to="/projects" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
