/**
 * IPC channel name constants shared between main process and preload.
 * Import these in both main/index.ts (for ipcMain.handle) and
 * main/preload.ts (for ipcRenderer.invoke).
 */

export const IPC = {
  // Auth channels
  AUTH_LOGIN: 'auth:login',
  AUTH_LOGOUT: 'auth:logout',
  AUTH_STATUS: 'auth:status',

  // Window control channels
  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_MAXIMIZE: 'window:maximize',
  WINDOW_CLOSE: 'window:close',
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

export const GMAIL_CHANNELS = {
  LIST_THREADS: 'gmail:listThreads',
  GET_THREAD: 'gmail:getThread',
  ARCHIVE: 'gmail:archive',
  SNOOZE: 'gmail:snooze',
  MODIFY_LABELS: 'gmail:modifyLabels',
  SEND_DRAFT: 'gmail:sendDraft',
  CREATE_DRAFT: 'gmail:createDraft',
  CLASSIFY_THREAD: 'gmail:classifyThread',
} as const

export type GmailChannel = (typeof GMAIL_CHANNELS)[keyof typeof GMAIL_CHANNELS]

export const AGENT_CHANNELS = {
  SEND_MESSAGE: 'agent:sendMessage',
  EVENT_STREAM: 'agent:eventStream', // main→renderer push
  CONFIRM: 'agent:confirm',
} as const
