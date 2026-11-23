// The only module that talks to the core about terminals (#182, #183). The webview names a folder
// and a grid, never a program, arguments or environment: the core starts the person's own shell.
import { invokeCore } from '../transport'

/** A `terminals` row as the board sees it (#182). `state` is `new` until the view starts it. */
export type TerminalInfo = { id: string; folder: string; title: string; cols: number; rows: number; state: 'new' | 'running' | 'exited' | 'stopped_by_quit' }

/** The grid a new terminal gets: what its node's default size fits. */
export const DEFAULT_GRID = { cols: 80, rows: 24 } as const

/** The folder "New terminal" offers first: the last terminal's, else the home folder. */
export const terminalDefaults = () => invokeCore<{ folder: string }>('terminal_defaults')

/** Creates the row a terminal node points at, not started. Refuses a folder that does not exist. */
export const createTerminal = (folder: string) => invokeCore<TerminalInfo>('create_terminal', { folder, ...DEFAULT_GRID })
