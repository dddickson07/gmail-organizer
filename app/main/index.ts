import { config } from 'dotenv'
import { join } from 'path'
config({ path: join(__dirname, '../../.env') })

import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { login, logout, getAuthStatus, getValidAccessToken } from './auth'
import { IPC, GMAIL_CHANNELS, AGENT_CHANNELS } from './ipc'
import { GmailClient, buildRawRfc822 } from '../src/gmail/client'
import { ThreadClassifier } from '../src/agent/classifier'
import { createAgentContext } from '../src/agent/context'
import { runAgentTurn } from '../src/agent/agent'
import type { ConfirmationHandle } from '../src/agent/agent'

// ---------------------------------------------------------------------------
// Agent — pending confirmation handles keyed by webContents ID
// ---------------------------------------------------------------------------

const pendingConfirmations = new Map<number, ConfirmationHandle>()

// ---------------------------------------------------------------------------
// Window management
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    frame: false, // custom titlebar
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#111827',
      symbolColor: '#f9fafb',
      height: 38,
    },
    backgroundColor: '#111827',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  win.once('ready-to-show', () => {
    win.show()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

// ---------------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------------

function registerIpcHandlers(win: BrowserWindow): void {
  // Auth
  ipcMain.handle(IPC.AUTH_LOGIN, async () => {
    try {
      const user = await login(win)
      return { success: true, user }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { success: false, error: message }
    }
  })

  ipcMain.handle(IPC.AUTH_LOGOUT, () => {
    logout()
    return { success: true }
  })

  ipcMain.handle(IPC.AUTH_STATUS, () => {
    return getAuthStatus()
  })

  // Window controls
  ipcMain.on(IPC.WINDOW_MINIMIZE, () => {
    win.minimize()
  })

  ipcMain.on(IPC.WINDOW_MAXIMIZE, () => {
    if (win.isMaximized()) {
      win.unmaximize()
    } else {
      win.maximize()
    }
  })

  ipcMain.on(IPC.WINDOW_CLOSE, () => {
    win.close()
  })

  // ---------------------------------------------------------------------------
  // Gmail IPC handlers
  // ---------------------------------------------------------------------------

  ipcMain.handle(GMAIL_CHANNELS.LIST_THREADS, async (_event, { query, maxResults }: { query?: string; maxResults?: number }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    return client.listThreads(query, maxResults)
  })

  ipcMain.handle(GMAIL_CHANNELS.GET_THREAD, async (_event, { threadId }: { threadId: string }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    return client.getThreadFull(threadId)
  })

  ipcMain.handle(GMAIL_CHANNELS.ARCHIVE, async (_event, { threadId }: { threadId: string }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    return client.modifyThreadLabels(threadId, [], ['INBOX'])
  })

  ipcMain.handle(GMAIL_CHANNELS.SNOOZE, async (_event, { threadId, until }: { threadId: string; until: string }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    // Remove from inbox until the snooze time — archive it and schedule re-delivery
    // For now we archive (remove INBOX label) as the snooze manager handles wake-up
    await client.modifyThreadLabels(threadId, ['SNOOZED'], ['INBOX'])
    return { threadId, until }
  })

  ipcMain.handle(GMAIL_CHANNELS.MODIFY_LABELS, async (_event, { threadId, add, remove }: { threadId: string; add: string[]; remove: string[] }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    return client.modifyThreadLabels(threadId, add, remove)
  })

  ipcMain.handle(GMAIL_CHANNELS.CREATE_DRAFT, async (_event, { to, subject, body }: { to: string; subject: string; body: string }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    const raw = buildRawRfc822(to, subject, body)
    return client.createDraft({ message: { raw } })
  })

  ipcMain.handle(GMAIL_CHANNELS.SEND_DRAFT, async (_event, { draftId }: { draftId: string }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    return client.sendDraft(draftId)
  })

  ipcMain.handle(GMAIL_CHANNELS.CLASSIFY_THREAD, async (_event, { threadId }: { threadId: string }) => {
    const token = await getValidAccessToken()
    if (!token) throw new Error('Not authenticated')
    const client = new GmailClient(token)
    const gmailThread = await client.getThreadFull(threadId)

    // Extract basic thread metadata from Gmail messages for the classifier
    const messages = gmailThread.messages ?? []
    const firstMsg = messages[0]
    const lastMsg = messages[messages.length - 1]

    const getHeader = (msg: typeof firstMsg, name: string): string => {
      if (!msg) return ''
      return msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? ''
    }

    const thread = {
      id: gmailThread.id,
      subject: getHeader(firstMsg, 'Subject'),
      from: getHeader(firstMsg, 'From'),
      to: getHeader(firstMsg, 'To'),
      date: lastMsg?.internalDate ? new Date(Number(lastMsg.internalDate)).toISOString() : new Date().toISOString(),
      snippet: lastMsg?.snippet ?? '',
    }

    const classifier = new ThreadClassifier()
    return classifier.classifyThread(thread)
  })

  // ---------------------------------------------------------------------------
  // Agent IPC handlers
  // ---------------------------------------------------------------------------

  ipcMain.handle(
    AGENT_CHANNELS.SEND_MESSAGE,
    async (event, { message, threadId, accessToken }: { message: string; threadId?: string; accessToken: string }) => {
      // Build a minimal account from auth status (email is needed for the context)
      const authStatus = getAuthStatus()
      const account = {
        email: authStatus?.user?.email ?? 'unknown@unknown.com',
        displayName: authStatus?.user?.name,
        scopes: [],
      }

      const context = createAgentContext(account, accessToken, { threadId })

      for await (const agentEvent of runAgentTurn(message, context)) {
        if (agentEvent.type === 'confirmation_required') {
          // Store the handle so agent:confirm can resolve it
          pendingConfirmations.set(event.sender.id, agentEvent.action.handle)
          // Send a serialisable version of the event to the renderer
          // (the handle itself cannot cross the IPC bridge)
          event.sender.send(AGENT_CHANNELS.EVENT_STREAM, {
            type: agentEvent.type,
            action: {
              id: agentEvent.action.id,
              toolName: agentEvent.action.toolName,
              preview: agentEvent.action.preview,
              input: agentEvent.action.input,
            },
          })
        } else {
          event.sender.send(AGENT_CHANNELS.EVENT_STREAM, agentEvent)
        }
      }

      return { done: true }
    }
  )

  ipcMain.handle(
    AGENT_CHANNELS.CONFIRM,
    async (event, { confirmed }: { confirmed: boolean }) => {
      const handle = pendingConfirmations.get(event.sender.id)
      if (handle) {
        pendingConfirmations.delete(event.sender.id)
        handle.confirm(confirmed)
      }
    }
  )
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.sync.app')

  // Best practice: DevTools shortcut in dev, no extra key listeners in prod
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  mainWindow = createWindow()
  registerIpcHandlers(mainWindow)

  app.on('activate', () => {
    // On macOS re-create window when dock icon is clicked and no windows open
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow()
      registerIpcHandlers(mainWindow)
    }
  })
})

app.on('window-all-closed', () => {
  // Quit on all platforms (macOS convention to keep app alive is opt-in)
  app.quit()
})
