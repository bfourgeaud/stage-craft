import React, { useEffect } from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter, Route, Routes } from "react-router"
import App from "./App"
import { ErrorBoundary } from "./components/blocks/error-boundary"
import { Projection } from "./components/views/projection"
import "./globals.css"
import { reportFrontendError } from "./lib/error-report"
import { errorMessage } from "./lib/stores/notification-store"
import { error as logError } from "@tauri-apps/plugin-log"

// Errors outside React rendering (event handlers, timers), in both windows.
window.addEventListener("error", (event) =>
  reportFrontendError(event.error ?? event.message),
)
window.addEventListener("unhandledrejection", (event) =>
  logError(`[Unhandled rejection] ${errorMessage(event.reason)}`).catch(
    () => {},
  ),
)

const PROJECTION_RETRY_MS = 2000

/** The audience sees black, never an error, and the view comes back by itself. */
function ProjectionFallback({ retry }: { retry: () => void }) {
  useEffect(() => {
    const timer = setTimeout(retry, PROJECTION_RETRY_MS)
    return () => clearTimeout(timer)
  }, [retry])
  return <div className="fixed inset-0 bg-black" />
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Route par défaut : L'application */}
        <Route
          index
          element={
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          }
        />

        {/* Route de projection : Ce que le public voit */}
        <Route
          path="/projection"
          element={
            <ErrorBoundary
              fallback={(retry) => <ProjectionFallback retry={retry} />}
            >
              <Projection />
            </ErrorBoundary>
          }
        />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
)
