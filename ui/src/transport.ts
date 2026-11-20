import { invoke, isTauri } from '@tauri-apps/api/core'

export const coreAvailable = () => isTauri() || (import.meta.env.DEV && import.meta.env.VITE_MORGAN_BROWSER === '1')

export async function invokeCore<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  if (import.meta.env.DEV && !isTauri() && import.meta.env.VITE_MORGAN_BROWSER === '1') {
    const response = await fetch(`/__morgan_dev/commands/${command}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
    })
    const result: unknown = await response.json()
    if (!response.ok) throw new Error(JSON.stringify(result))
    return result as T
  }
  return invoke<T>(command, args)
}
