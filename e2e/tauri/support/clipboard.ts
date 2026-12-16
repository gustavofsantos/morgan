import { execFileSync } from 'node:child_process'

/** What the system clipboard holds now, read from outside the app (X11 with xclip, or Windows). */
export function clipboard(): string {
  if (process.platform === 'win32') {
    return execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { encoding: 'utf8' }).trim()
  }
  return execFileSync('xclip', ['-o', '-selection', 'clipboard'], { encoding: 'utf8', timeout: 5_000 })
}
