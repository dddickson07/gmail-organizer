import { contextBridge, ipcRenderer } from 'electron'
import { IPC, GMAIL_CHANNELS, AGENT_CHANNELS } from './ipc'

// ---------------------------------------------------------------------------
// Types that mirror what main process returns
// ---------------------------------------------------------------------------

export interface UserInfo {
  email: string
  name: string
  picture?: string
}

export interface AuthStatus {
  isLoggedIn: boolean
  user?: UserInfo
}

export interface LoginResult {
  success: boolean
  user?: UserInfo
  error?: string
}

// ---------------------------------------------------------------------------
// Gmail API types
// ---------------------------------------------------------------------------

export interface GmailAPI {
  listThreads: (query?: string, maxResults?: number) => Promise<unknown>
  getThread: (threadId: string) => Promise<unknown>
  archive: (threadId: string) => Promise<unknown>
  snooze: (threadId: string, until: string) => Promise<unknown>
  modifyLabels: (threadId: string, add: string[], remove: string[]) => Promise<unknown>
  classifyThread: (threadId: string) => Promise<unknown>
  createDraft: (to: string, subject: string, body: string) => Promise<unknown>
  sendDraft: (draftId: string) => Promise<unknown>
}

// ---------------------------------------------------------------------------
// Agent API types
// ---------------------------------------------------------------------------

export interface AgentAPI {
  sendMessage: (message: string, threadId?: string) => Promise<{ done: boolean }>
  onEvent: (callback: (event: AgentEvent) => void) => void
  removeEventListeners: () => void
  confirm: (confirmed: boolean) => Promise<void>
}

export type AgentEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_start'; toolName: string; toolCallId: string }
  | { type: 'tool_call_end'; toolCallId: string; result: unknown }
  | { type: 'confirmation_required'; action: { id: string; toolName: string; preview: string; input: unknown } }
  | { type: 'error'; message: string }
  | { type: 'done'; summary: string }

// ---------------------------------------------------------------------------
// Exposed API shape
// ---------------------------------------------------------------------------

export interface SyncAPI {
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
  gmail: GmailAPI
  agent: AgentAPI
}

// ---------------------------------------------------------------------------
// Expose to renderer via contextBridge
// ---------------------------------------------------------------------------

const syncAPI: SyncAPI = {
  auth: {
    login: () => ipcRenderer.invoke(IPC.AUTH_LOGIN),
    logout: () => ipcRenderer.invoke(IPC.AUTH_LOGOUT),
    status: () => ipcRenderer.invoke(IPC.AUTH_STATUS),
  },
  window: {
    minimize: () => ipcRenderer.send(IPC.WINDOW_MINIMIZE),
    maximize: () => ipcRenderer.send(IPC.WINDOW_MAXIMIZE),
    close: () => ipcRenderer.send(IPC.WINDOW_CLOSE),
  },
  gmail: {
    listThreads: (query?: string, maxResults?: number) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.LIST_THREADS, { query, maxResults }),
    getThread: (threadId: string) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.GET_THREAD, { threadId }),
    archive: (threadId: string) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.ARCHIVE, { threadId }),
    snooze: (threadId: string, until: string) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.SNOOZE, { threadId, until }),
    modifyLabels: (threadId: string, add: string[], remove: string[]) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.MODIFY_LABELS, { threadId, add, remove }),
    classifyThread: (threadId: string) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.CLASSIFY_THREAD, { threadId }),
    createDraft: (to: string, subject: string, body: string) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.CREATE_DRAFT, { to, subject, body }),
    sendDraft: (draftId: string) =>
      ipcRenderer.invoke(GMAIL_CHANNELS.SEND_DRAFT, { draftId }),
  },
  agent: {
    sendMessage: (message: string, threadId?: string) =>
      ipcRenderer.invoke(AGENT_CHANNELS.SEND_MESSAGE, { message, threadId }),
    onEvent: (callback: (event: AgentEvent) => void) => {
      ipcRenderer.on(AGENT_CHANNELS.EVENT_STREAM, (_e, event) => callback(event))
    },
    removeEventListeners: () => ipcRenderer.removeAllListeners(AGENT_CHANNELS.EVENT_STREAM),
    confirm: (confirmed: boolean) => ipcRenderer.invoke(AGENT_CHANNELS.CONFIRM, { confirmed }),
  },
}

contextBridge.exposeInMainWorld('sync', syncAPI)

// Augment the global Window type for TypeScript in the renderer
declare global {
  interface Window {
    sync: SyncAPI
  }
}
