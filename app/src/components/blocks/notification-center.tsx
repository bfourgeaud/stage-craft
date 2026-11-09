import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  AppNotification,
  useNotificationStore,
} from "@/lib/stores/notification-store"
import { cn } from "@/lib/utils"
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  ChevronRight,
  X,
} from "lucide-react"
import { useState } from "react"

const ERROR_BUTTON_CLASS =
  "bg-destructive text-destructive-foreground hover:bg-destructive/85 hover:text-destructive-foreground aria-expanded:bg-destructive aria-expanded:text-destructive-foreground"
const WARNING_BUTTON_CLASS =
  "bg-node-light text-background hover:bg-node-light/85 hover:text-background aria-expanded:bg-node-light aria-expanded:text-background"

const plural = (count: number, word: string) =>
  count > 0 ? `${count} ${word}${count > 1 ? "s" : ""}` : null

export function NotificationCenter({ className }: { className?: string }) {
  const notifications = useNotificationStore((s) => s.notifications)
  const clear = useNotificationStore((s) => s.clear)

  const errors = notifications.filter((n) => n.severity === "error").length
  const warnings = notifications.length - errors
  const label = [plural(errors, "error"), plural(warnings, "warning")]
    .filter(Boolean)
    .join(", ")

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          aria-label={label ? `Problems: ${label}` : "No problems"}
          title={label ? undefined : "No active errors or warnings"}
          className={cn(
            className,
            errors > 0 && ERROR_BUTTON_CLASS,
            errors === 0 && warnings > 0 && WARNING_BUTTON_CLASS,
          )}
        >
          {errors > 0 ? (
            <AlertCircle />
          ) : warnings > 0 ? (
            <AlertTriangle />
          ) : (
            <Bell />
          )}
          {label && <span aria-live="polite">{label}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-96 gap-0 p-0">
        <div className="flex items-center justify-between border-b py-1 pr-1 pl-3">
          <span className="text-xs font-medium">Problems</span>
          <Button
            variant="ghost"
            size="xs"
            onClick={clear}
            disabled={notifications.length === 0}
          >
            Clear all
          </Button>
        </div>
        {notifications.length === 0 ? (
          <p className="p-4 text-center text-xs text-muted-foreground">
            No active errors or warnings
          </p>
        ) : (
          <ul className="custom-scrollbar max-h-80 overflow-y-auto py-1">
            {notifications.map((notification) => (
              <NotificationRow
                key={notification.id}
                notification={notification}
              />
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

function NotificationRow({ notification }: { notification: AppNotification }) {
  const dismiss = useNotificationStore((s) => s.dismiss)
  const [expanded, setExpanded] = useState(false)
  const { id, severity, source, title, detail, timestamp, count } = notification

  return (
    <li className="px-1 text-xs">
      <div className="flex items-start gap-1">
        <Button
          variant="ghost"
          size="xs"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="h-auto min-h-6 min-w-0 flex-1 justify-start px-1 py-1 text-left font-medium whitespace-normal"
        >
          <ChevronRight className={cn(expanded && "rotate-90")} />
          {severity === "error" ? (
            <AlertCircle className="size-3.5 text-destructive" />
          ) : (
            <AlertTriangle className="size-3.5 text-node-light" />
          )}
          <span
            className={cn("min-w-0", expanded ? "wrap-anywhere" : "truncate")}
          >
            {title}
          </span>
          {count > 1 && (
            <span className="font-normal text-muted-foreground">×{count}</span>
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Dismiss ${title}`}
          onClick={() => dismiss(id)}
        >
          <X />
        </Button>
      </div>
      {expanded && (
        <div className="grid gap-0.5 pt-0.5 pr-7 pb-2 pl-11 select-text">
          {detail && (
            <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
              {detail}
            </p>
          )}
          <p className="text-[10px] text-muted-foreground uppercase">
            {source} · {new Date(timestamp).toLocaleTimeString()}
          </p>
        </div>
      )}
    </li>
  )
}
