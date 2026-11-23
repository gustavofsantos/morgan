import { describe, expect, it } from 'vitest'
import type { HistoryEntry } from './core'
import { dayLabel, entryText, historyGroups, timeOfDay, versionLabel } from './historyRows'

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const NOW = at(2026, 11, 23, 15, 0)

const entry = (ts: number, name: string, summary: string): HistoryEntry => ({
  batchId: `${ts}-${summary}`, seqFirst: 1, seqLast: 1, ts,
  writer: { kind: name === 'You' ? 'person' : 'agent', name, sessionId: null, turn: null }, summary, ops: 1,
})

describe('history rows', () => {
  it('labels days relative to now', () => {
    expect(dayLabel(at(2026, 11, 23, 0, 5), NOW)).toBe('Today')
    expect(dayLabel(at(2026, 11, 22, 23, 50), NOW)).toBe('Yesterday')
    expect(dayLabel(at(2026, 11, 21), NOW)).toBe('Sat, Nov 21')
    expect(dayLabel(at(2025, 3, 4), NOW)).toBe('Tue, Mar 4, 2025')
  })

  it('reads the writer, then what the batch did', () => {
    expect(entryText(entry(NOW, 'Librarian', 'added 4 shapes'))).toBe('Librarian added 4 shapes')
    expect(timeOfDay(at(2026, 11, 23, 9, 5))).toBe('09:05')
    expect(versionLabel(entry(at(2026, 11, 22, 18, 30), 'You', 'moved 12 items'), NOW)).toBe('Yesterday 18:30')
  })

  it('groups entries by day, newest first', () => {
    const groups = historyGroups(
      [
        entry(at(2026, 11, 23, 14, 32), 'You', 'moved 12 items'),
        entry(at(2026, 11, 23, 9, 0), 'Librarian', 'added 4 shapes'),
        entry(at(2026, 11, 21, 18, 0), 'Morgan', 'imported the board'),
      ],
      NOW,
    )
    expect(groups.map((group) => [group.label, group.rows.map((row) => `${row.time} ${row.text}`)])).toEqual([
      ['Today', ['14:32 You moved 12 items', '09:00 Librarian added 4 shapes']],
      ['Sat, Nov 21', ['18:00 Morgan imported the board']],
    ])
    expect(historyGroups([], NOW)).toEqual([])
  })
})
