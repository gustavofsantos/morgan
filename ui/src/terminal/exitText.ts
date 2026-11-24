/** "Exited (code 3)", or "Ended by Hangup" when a signal ended it. */
export function exitText(exit: { code: number; signal: string | null }): string {
  if (exit.signal) return `Ended by ${exit.signal}`
  return `Exited (code ${exit.code})`
}

/** The strip under an ended terminal (#186): how it ended, or that the app's quit (or a crash) stopped it. */
export function endedText(exit: { code: number; signal: string | null } | null, stoppedByQuit: boolean): string {
  if (exit) return exitText(exit)
  return stoppedByQuit ? 'Stopped when Morgan quit' : 'Exited'
}
