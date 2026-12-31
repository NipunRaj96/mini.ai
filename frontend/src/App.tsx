import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { OutageNotice } from './components/OutageNotice'
import { AuthProvider } from './lib/auth'
import { Login } from './pages/Login'
import { Signup } from './pages/Signup'
import { RequireAuth, RequireGuest } from './routes/AuthGuard'

// Signed-in pages load on demand so the login screen doesn't download the
// markdown renderer and every page of the app up front.
const Home = lazy(() => import('./pages/Home').then((m) => ({ default: m.Home })))
const AgentConsole = lazy(() => import('./pages/AgentConsole').then((m) => ({ default: m.AgentConsole })))
const Routines = lazy(() => import('./pages/Routines').then((m) => ({ default: m.Routines })))
const Overview = lazy(() => import('./pages/Overview').then((m) => ({ default: m.Overview })))
const Inbox = lazy(() => import('./pages/Inbox').then((m) => ({ default: m.Inbox })))
const Activity = lazy(() => import('./pages/Activity').then((m) => ({ default: m.Activity })))
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <OutageNotice />
        <Suspense fallback={<div className="h-screen bg-canvas" />}>
        <Routes>
          <Route
            path="/login"
            element={
              <RequireGuest>
                <Login />
              </RequireGuest>
            }
          />
          <Route
            path="/signup"
            element={
              <RequireGuest>
                <Signup />
              </RequireGuest>
            }
          />
          <Route
            path="/"
            element={
              <RequireAuth>
                <Home />
              </RequireAuth>
            }
          />
          <Route
            path="/c/:conversationId"
            element={
              <RequireAuth>
                <Home />
              </RequireAuth>
            }
          />
          <Route
            path="/agents"
            element={
              <RequireAuth>
                <AgentConsole />
              </RequireAuth>
            }
          />
          <Route
            path="/routines"
            element={
              <RequireAuth>
                <Routines />
              </RequireAuth>
            }
          />
          <Route
            path="/inbox"
            element={
              <RequireAuth>
                <Inbox />
              </RequireAuth>
            }
          />
          <Route
            path="/activity"
            element={
              <RequireAuth>
                <Activity />
              </RequireAuth>
            }
          />
          {/* Open to everyone: the header adapts to signed-in and signed-out visitors. */}
          <Route path="/overview" element={<Overview />} />
          <Route
            path="/settings"
            element={
              <RequireAuth>
                <Settings />
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  )
}

export default App
