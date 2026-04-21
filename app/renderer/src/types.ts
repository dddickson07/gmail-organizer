// ---------------------------------------------------------------------------
// Core domain types shared across the renderer
// ---------------------------------------------------------------------------

export type Priority = 'high' | 'medium' | 'low' | 'skip'

export interface Account {
  email: string
  name: string
  picture?: string
}

export interface Message {
  id: string
  threadId: string
  from: string
  fromEmail: string
  to: string[]
  subject: string
  snippet: string
  body: string // HTML or plain text
  date: string // ISO 8601
  isRead: boolean
  labels: string[]
}

export interface Thread {
  id: string
  subject: string
  participants: string[]
  snippet: string
  lastMessageDate: string // ISO 8601
  messageCount: number
  isRead: boolean
  labels: string[]
  messages: Message[]
  /** Assigned by the AI prioritization agent. Undefined = pending. */
  priority?: Priority
  /** True while the AI is still assigning a priority */
  priorityLoading?: boolean
}

// ---------------------------------------------------------------------------
// IPC / API result types (mirrored from preload for renderer use)
// ---------------------------------------------------------------------------

export interface LoginResult {
  success: boolean
  user?: Account
  error?: string
}

export interface AuthStatus {
  isLoggedIn: boolean
  user?: Account
}

// ---------------------------------------------------------------------------
// Agent bridge — extends the global window.sync object
// ---------------------------------------------------------------------------

export type AgentEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_start'; toolName: string; toolCallId: string }
  | { type: 'tool_call_end'; toolCallId: string; result: unknown }
  | { type: 'confirmation_required'; action: { id: string; toolName: string; preview: string; input: unknown } }
  | { type: 'error'; message: string }
  | { type: 'done'; summary: string }

declare global {
  interface Window {
    sync: {
      auth: {
        login: () => Promise<LoginResult>
        logout: () => Promise<{ success: boolean }>
        status: () => Promise<AuthStatus>
      }
      window: {
        minimize: () => void
        maximize: () => void
        close: () => void
      }
      gmail: {
        listThreads: (query?: string, maxResults?: number) => Promise<unknown>
        getThread: (threadId: string) => Promise<unknown>
        archive: (threadId: string) => Promise<unknown>
        snooze: (threadId: string, until: string) => Promise<unknown>
        modifyLabels: (threadId: string, add: string[], remove: string[]) => Promise<unknown>
        classifyThread: (threadId: string) => Promise<unknown>
        createDraft: (to: string, subject: string, body: string) => Promise<unknown>
        sendDraft: (draftId: string) => Promise<unknown>
      }
      agent: {
        sendMessage: (message: string, threadId?: string) => Promise<{ done: boolean }>
        onEvent: (callback: (event: AgentEvent) => void) => void
        removeEventListeners: () => void
        confirm: (confirmed: boolean) => Promise<void>
      }
    }
  }
}
