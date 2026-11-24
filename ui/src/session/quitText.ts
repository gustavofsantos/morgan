// What the quit question says (#186): the sessions a quit interrupts and the terminal programs it
// stops. Pure, so every combination is tested without the dialog.
import type { QuitHold } from './quitGuard'

export type QuitText = { title: string; body: string; action: string }

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

function sessionsText(runs: number): string {
  const subject = plural(runs, 'A session is', `${runs} sessions are`)
  const them = plural(runs, 'it', 'them')
  return `${subject} still working. Quitting stops ${them} and marks ${them} Interrupted; you can resume a session when you open Morgan again.`
}

function terminalsText(count: number, also: boolean): string {
  const stops = also ? `It also stops ${plural(count, 'the terminal program', 'the terminal programs')} below.` : `Quitting stops ${plural(count, 'it', 'them')}.`
  return `${stops} ${plural(count, 'The terminal keeps its', 'Each terminal keeps its')} last screen, and Restart starts a new shell.`
}

export function quitText({ runs, terminals }: QuitHold): QuitText {
  const programs = terminals.length
  if (programs === 0) return { title: 'A session is running', body: `${sessionsText(runs)} Nothing resumes by itself.`, action: 'Quit and interrupt' }
  const title = plural(programs, 'A program is running in a terminal', `${programs} programs are running in terminals`)
  if (runs === 0) return { title, body: terminalsText(programs, false), action: 'Quit and stop' }
  return { title: 'Morgan is still working', body: `${sessionsText(runs)} ${terminalsText(programs, true)}`, action: 'Quit and stop all' }
}
