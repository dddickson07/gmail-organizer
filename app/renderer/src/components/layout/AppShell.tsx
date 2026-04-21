import React from 'react'
import { Outlet } from 'react-router-dom'
import Sidebar from './Sidebar'

/**
 * AppShell — two-pane layout.
 *
 * Left: fixed-width Sidebar
 * Right: main content area rendered by <Outlet /> (react-router child routes)
 *
 * The top-left corner provides a custom drag region for the frameless window.
 * The window control buttons (minimize / maximize / close) are handled natively
 * via titleBarOverlay in main/index.ts on macOS/Windows. On Linux we render
 * a minimal custom control strip.
 */
export default function AppShell(): React.ReactElement {
  return (
    <div className="flex h-screen overflow-hidden bg-gray-900 text-gray-100">
      {/* Sidebar */}
      <Sidebar />

      {/* Main content */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Outlet />
      </main>
    </div>
  )
}
