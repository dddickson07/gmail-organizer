/**
 * DraftBadge.tsx
 * Small badge rendered on a ThreadRow when a background AI draft exists
 * for that thread. Clicking it opens the ComposeView with the draft loaded.
 */

import React from 'react'

interface DraftBadgeProps {
  /** Called when the user clicks the badge */
  onClick?: (e: React.MouseEvent) => void
}

/**
 * Lightweight inline chip: "✨ Draft ready"
 * Stops click propagation so clicking the badge doesn't also open the thread.
 */
export const DraftBadge: React.FC<DraftBadgeProps> = ({ onClick }) => {
  function handleClick(e: React.MouseEvent) {
    e.stopPropagation()
    onClick?.(e)
  }

  return (
    <button
      onClick={handleClick}
      title="AI draft ready — click to review"
      className="
        inline-flex items-center gap-1
        px-2 py-0.5
        rounded-full
        text-xs font-medium
        bg-violet-100 text-violet-700
        hover:bg-violet-200
        transition-colors
        select-none
        shrink-0
      "
    >
      <span aria-hidden="true">✨</span>
      Draft ready
    </button>
  )
}

export default DraftBadge
