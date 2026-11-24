// Recorded terminal output for stories and tests: what the core streams after attach. Escape
// sequences are written out so a recording reads as the screen it draws.
import { output, snapshot, type FakeTerminalOptions } from './fakeCore'

const ESC = '\x1b'
const CSI = `${ESC}[`
const sgr = (code: string, text: string) => `${CSI}${code}m${text}${CSI}0m`
const dim = (text: string) => sgr('2', text)
const accent = (text: string) => sgr('38;5;173', text)
const rule = (width: number) => dim('─'.repeat(width))
const crlf = (...lines: string[]) => lines.join('\r\n')
/** A row of the welcome box: `text` (its visible length is `width`) padded to the box. */
const boxed = (text: string, width: number) => `${accent('│')} ${text}${' '.repeat(Math.max(0, 49 - width))} ${accent('│')}`

/** Claude Code in `~/code/storefront`, as it draws at the start of a task (Jun asks for a fix). */
export const CLAUDE_CODE = crlf(
  '',
  accent('╭───────────────────────────────────────────────────╮'),
  boxed(`${accent('✻')} Welcome to ${sgr('1', 'Claude Code')}!`, 24),
  boxed('', 0),
  boxed(`  ${dim('cwd: /home/jun/code/storefront')}`, 33),
  accent('╰───────────────────────────────────────────────────╯'),
  '',
  `${sgr('1', '>')} Fix the double charge on the checkout redesign`,
  '',
  `${sgr('32', '●')} I'll look at how the payment step submits the order.`,
  '',
  `  ${sgr('36', 'Read')}(src/checkout/PaymentStep.tsx)`,
  `  ${dim('⎿  Read 142 lines')}`,
  '',
  `${sgr('32', '●')} The submit handler runs on click and on form submit, so a`,
  `  tap on mobile sends the order twice. ${sgr('1', 'Update')}(PaymentStep.tsx)`,
  '',
  rule(53),
  `${sgr('1', '>')} ${CSI}7m ${CSI}0m`,
  rule(53),
  `  ${dim('? for shortcuts')}                       ${dim('Esc to interrupt')}`,
)

/** vim on a file: the alternate screen, tildes down the left and a status line. */
export const VIM = [
  `${CSI}?1049h${CSI}2J${CSI}H`,
  crlf(
    "export function total(lines) {",
    "  return lines.reduce((sum, line) => sum + line.price * line.qty, 0)",
    "}",
    ...Array.from({ length: 17 }, () => sgr('34', '~')),
  ),
  `${CSI}24;1H${CSI}7m"cart.ts" 3L, 98B${' '.repeat(40)}1,1   All${CSI}0m${CSI}1;1H`,
].join('')

/** A shell prompt in the storefront folder, as a login shell draws it. */
export const SHELL = crlf('', `${sgr('1;32', 'jun@laptop')}:${sgr('1;34', '~/code/storefront')}$ `)

const info = { state: 'running' as const, folder: '/home/jun/code/storefront', title: 'storefront' }

export const running = (): FakeTerminalOptions => ({ info, frames: [snapshot(SHELL), output(CLAUDE_CODE)], reply: () => [] })
export const fullScreen = (): FakeTerminalOptions => ({ info: { ...info, title: 'vim cart.ts' }, frames: [output(VIM)] })
/** `pnpm test` failed and the shell exited with its code; Restart gives a fresh prompt. */
const FAILED_TEST = crlf(SHELL + 'pnpm test', ` ${sgr('31', '✗')} checkout > charges the card once`, ` ${dim('Tests')}  ${sgr('31', '1 failed')} | 141 passed`, `${SHELL}exit 1`, '')
export const exited = (): FakeTerminalOptions => ({ info, frames: [output(FAILED_TEST), { kind: 'exited', code: 1, signal: null }], afterRestart: [output(SHELL)] })
/** The app quit (or crashed) while Claude Code ran: the screen the row saved last. */
export const stoppedByQuit = (): FakeTerminalOptions => ({ info: { ...info, state: 'stopped_by_quit' }, screen: CLAUDE_CODE, afterRestart: [output(SHELL)] })
