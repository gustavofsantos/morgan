/** "Process exited with code 3", "Process ended by Hangup", or "Process exited". */
export function exitText(exit: { code: number; signal: string | null }): string {
  if (exit.signal) return `Process ended by ${exit.signal}`
  return exit.code === 0 ? 'Process exited' : `Process exited with code ${exit.code}`
}

/** The strip under an ended terminal: how it ended, or that the app's quit stopped it. */
export function endedText(exit: { code: number; signal: string | null } | null, stoppedByQuit: boolean): string {
  if (exit) return exitText(exit)
  return stoppedByQuit ? 'Stopped when Morgan quit' : 'Process exited'
}
