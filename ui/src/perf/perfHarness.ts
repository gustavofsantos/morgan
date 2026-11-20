// Dev-only perf harness: `window.morganPerf` (load a generated board, clear it) and a frame-time
// overlay. Loaded only under `import.meta.env.DEV` (main.tsx, board/useBoard.ts), so production
// bundles do not contain it. Wiring only: the logic is in frameStats.ts and generateBoard.ts.
import { readConnections, readNodes } from '../board/model'
import type { BoardReplicas } from '../board/replicas'
import { reportEvent } from '../telemetry'
import { startFrameMetrics } from '../telemetryDev'
import { formatFrameSummary } from './frameStats'
import { generateBoard, loadGeneratedBoard } from './generateBoard'

export type PerfHarness = {
  /** Adds a generated board to the open board. Resolves with ms from the call to the first painted frame. */
  load: (nodes?: number, connections?: number) => Promise<number>
  /** Archives everything `load` added (soft archive, like the app's delete). Returns the node count. */
  clear: () => number
}

declare global {
  interface Window {
    morganPerf?: PerfHarness
  }
}

type Ids = { nodes: string[]; connections: string[] }

let board: BoardReplicas | null = null
let generated: Ids = { nodes: [], connections: [] }

/** Called by useBoard when the default board is in memory. `openedAt` starts the open timer. */
export function attachBoard(replicas: BoardReplicas, openedAt?: number): void {
  board = replicas
  if (openedAt !== undefined) void reportFirstFrame(replicas, openedAt, 'open')
}

/** Two rAF callbacks: the first runs before React's commit is painted, the second after the paint. */
function reportFirstFrame(replicas: BoardReplicas, startedAt: number, source: 'open' | 'generate'): Promise<number> {
  return new Promise((resolve) => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const duration = performance.now() - startedAt
        const nodes = readNodes(replicas.snapshot().doc)
        reportEvent('ui.board_first_frame', {
          duration_ms: Math.round(duration),
          source,
          nodes: nodes.length,
          connections: readConnections(replicas.snapshot().doc, nodes).length,
        })
        resolve(duration)
      }),
    )
  })
}

async function load(nodes = 500, connections = 300): Promise<number> {
  if (!board) throw new Error('perf: no board is open yet')
  const replicas = board
  const started = performance.now()
  const added = loadGeneratedBoard(replicas, generateBoard(nodes, connections))
  generated = { nodes: [...generated.nodes, ...added.nodes], connections: [...generated.connections, ...added.connections] }
  return reportFirstFrame(replicas, started, 'generate')
}

function clear(): number {
  if (!board) return 0
  const count = generated.nodes.length
  board.archive(generated.nodes, generated.connections)
  generated = { nodes: [], connections: [] }
  return count
}

function mountOverlay(): HTMLElement {
  const existing = document.querySelector<HTMLElement>('[data-perf-overlay]')
  if (existing) return existing
  const element = document.createElement('div')
  element.dataset.perfOverlay = ''
  element.textContent = 'Perf: pan or zoom to measure frames'
  Object.assign(element.style, {
    position: 'fixed',
    right: '12px',
    bottom: '12px',
    zIndex: '9999',
    pointerEvents: 'none',
    padding: '6px 8px',
    borderRadius: '6px',
    background: 'rgba(20, 20, 20, 0.85)',
    color: '#fff',
    font: '12px ui-monospace, monospace',
  })
  document.body.append(element)
  return element
}

/** Mounts the overlay, starts the frame sampler and sets `window.morganPerf`. Safe to call once per page. */
export function installPerfHarness(): void {
  const overlay = mountOverlay()
  // A window counts as a gesture when it had wheel or drag input; idle windows are not shown.
  let sawInput = false
  const onInput = (event: Event) => {
    if (event.type === 'pointermove' && !(event as PointerEvent).buttons) return
    sawInput = true
  }
  for (const type of ['wheel', 'pointerdown', 'pointermove']) {
    window.addEventListener(type, onInput, { capture: true, passive: true })
  }
  startFrameMetrics({
    windowMs: 1000,
    report: false,
    onWindow: (frames) => {
      if (!sawInput) return
      overlay.textContent = `Perf: ${formatFrameSummary(frames)}`
      sawInput = false
    },
  })
  window.morganPerf = { load, clear }
}
