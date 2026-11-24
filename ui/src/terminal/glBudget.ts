// WebGL contexts are scarce (#187): a webview keeps a handful at once (Chromium 16; WebKitGTK and
// WKWebView their own limits) and drops the oldest past that, which would leave a terminal blank. So
// only the first few terminals on screen draw with WebGL; the rest, and any whose context is lost,
// draw with xterm.js's DOM renderer, which has no such limit.

/** Terminals that may hold a WebGL context at once, well under every webview's limit. */
export const MAX_GL_TERMINALS = 8

export type GlBudget = {
  /** Takes a slot; false when none is left (draw with the DOM renderer). */
  take: () => boolean
  /** Gives a slot back (the context was lost, or the terminal went away). */
  give: () => void
  inUse: () => number
}

export function createGlBudget(max = MAX_GL_TERMINALS): GlBudget {
  let used = 0
  return {
    take: () => {
      if (used >= max) return false
      used++
      return true
    },
    give: () => { used = Math.max(0, used - 1) },
    inUse: () => used,
  }
}

/** The app's one budget, shared by every terminal view. */
export const glBudget = createGlBudget()
