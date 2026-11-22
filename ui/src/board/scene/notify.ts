// Change listeners for the scene store: one per record, and one for every change. Listeners run
// synchronously, so the frame that changed a record can paint it.

export type Unsubscribe = () => void

export type Notifier = {
  subscribe(id: string, listener: () => void): Unsubscribe
  subscribeAll(listener: (touched: ReadonlySet<string>) => void): Unsubscribe
  /** Tells the listeners of each touched record, then every listener once with the set. Nothing runs when the set is empty. */
  emit(touched: ReadonlySet<string>): void
}

export function createNotifier(): Notifier {
  const perRecord = new Map<string, Set<() => void>>()
  const everything = new Set<(touched: ReadonlySet<string>) => void>()
  return {
    subscribe(id, listener) {
      const listeners = perRecord.get(id) ?? new Set<() => void>()
      listeners.add(listener)
      perRecord.set(id, listeners)
      return () => {
        listeners.delete(listener)
      }
    },
    subscribeAll(listener) {
      everything.add(listener)
      return () => {
        everything.delete(listener)
      }
    },
    emit(touched) {
      if (touched.size === 0) return
      for (const id of touched) perRecord.get(id)?.forEach((listener) => listener())
      everything.forEach((listener) => listener(touched))
    },
  }
}
