import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { reportFrontendError } from "@/lib/error-report"
import { useDMXStore } from "@/lib/stores/dmx-store"
import { usePlaybackStore } from "@/lib/stores/playback-store"
import { invoke } from "@tauri-apps/api/core"
import { OctagonX, RotateCcw, TriangleAlert, Zap } from "lucide-react"
import { Component, type ErrorInfo, type ReactNode } from "react"

interface ErrorBoundaryProps {
  children: ReactNode
  /**
   * What replaces the children after an error. By default, a message with a
   * retry button and the emergency controls, which only need Rust.
   */
  fallback?: (retry: () => void) => ReactNode
  /** A new value clears the error, e.g. when another view is chosen. */
  resetKey?: unknown
}

interface ErrorBoundaryState {
  error: Error | null
  resetKey: unknown
}

/**
 * Keeps an error in one part of the interface from taking the whole window
 * down: the rest of the app, the keyboard shortcuts and the Rust engines go on.
 * The error is written to a crash report.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null, resetKey: this.props.resetKey }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error }
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    return props.resetKey !== state.resetKey
      ? { error: null, resetKey: props.resetKey }
      : null
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportFrontendError(error, info.componentStack ?? undefined)
  }

  retry = () => this.setState({ error: null })

  render() {
    if (!this.state.error) return this.props.children
    if (this.props.fallback) return this.props.fallback(this.retry)
    return <ErrorFallback error={this.state.error} retry={this.retry} />
  }
}

function ErrorFallback({ error, retry }: { error: Error; retry: () => void }) {
  const isBlackout = useDMXStore((s) => s.isBlackout)

  const emergencyStop = () => {
    void useDMXStore.getState().emergencyStop()
    // The playback store may be what failed: the Rust command already did the work.
    void usePlaybackStore
      .getState()
      .stop()
      .catch(() => {})
  }

  return (
    <div className="h-full overflow-auto p-6">
      <div className="mx-auto flex max-w-2xl flex-col gap-4">
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>This view stopped working</AlertTitle>
          <AlertDescription>
            <p>
              The lights, the sound and the projection are not affected. The
              keyboard shortcuts still work (B: blackout, Esc: emergency stop).
            </p>
            <p className="font-mono text-xs break-all">{error.message}</p>
          </AlertDescription>
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button onClick={retry}>
            <RotateCcw />
            Reload the view
          </Button>
          <Button
            variant={isBlackout ? "destructive" : "outline"}
            onClick={() => void useDMXStore.getState().blackout()}
          >
            <Zap />
            Blackout
          </Button>
          <Button variant="destructive" onClick={emergencyStop}>
            <OctagonX />
            Emergency stop
          </Button>
          <Button
            variant="ghost"
            onClick={() => void invoke("open_logs_folder").catch(() => {})}
          >
            Open logs folder
          </Button>
        </div>
      </div>
    </div>
  )
}
