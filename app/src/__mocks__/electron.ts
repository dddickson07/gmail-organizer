// Mock for electron module — used by Vitest
export const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: (str: string) => Buffer.from(str),
  decryptString: (buf: Buffer) => buf.toString(),
}

export const app = {
  getPath: (name: string) => `/tmp/mock-electron/${name}`,
  getVersion: () => '0.0.0',
  getName: () => 'sync-app',
  quit: () => undefined,
  on: () => undefined,
  whenReady: () => Promise.resolve(),
}

export const shell = {
  openExternal: (url: string) => Promise.resolve(url),
  openPath: (path: string) => Promise.resolve(path),
}

export const Notification = class {
  constructor(_options?: Record<string, unknown>) {}
  show() {}
  on() {}
}

export default {
  safeStorage,
  app,
  shell,
  Notification,
}
