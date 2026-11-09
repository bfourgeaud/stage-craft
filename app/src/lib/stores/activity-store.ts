import { create } from "zustand"

export interface BackgroundTask {
  id: string
  label: string
  startedAt: number
}

interface ActivityState {
  tasks: BackgroundTask[]
  startTask: (label: string) => string
  endTask: (id: string) => void
}

let nextId = 0

export const useActivityStore = create<ActivityState>()((set) => ({
  tasks: [],

  startTask: (label) => {
    const id = String(nextId++)
    set((state) => ({
      tasks: [...state.tasks, { id, label, startedAt: Date.now() }],
    }))
    return id
  },

  endTask: (id) =>
    set((state) => ({ tasks: state.tasks.filter((t) => t.id !== id) })),
}))

/** Shows `label` in the status bar for as long as `task` is running. */
export async function runTask<T>(
  label: string,
  task: () => Promise<T>,
): Promise<T> {
  const { startTask, endTask } = useActivityStore.getState()
  const id = startTask(label)
  try {
    return await task()
  } finally {
    endTask(id)
  }
}
