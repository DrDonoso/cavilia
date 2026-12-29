import { createContext, useContext } from 'react'
import type { Account, Backlog, Capture, Note, Status } from './api/client'

export interface EditorTarget {
  note?: Note
  backlog?: Backlog
  capture?: Capture
  column?: string
}

export interface WorkspaceState {
  user: Account
  status: Status
  backlogs: Backlog[]
  notes: Note[]
  captures: Capture[]
  refresh: () => Promise<void>
  notify: (message: string) => void
  openNote: (target: EditorTarget) => void
  openBacklog: (backlog?: Backlog, tab?: 'details' | 'columns' | 'members') => void
}

export const WorkspaceContext = createContext<WorkspaceState | null>(null)
export function useWorkspace() {
  const state = useContext(WorkspaceContext)
  if (!state) throw new Error('Workspace context required')
  return state
}
