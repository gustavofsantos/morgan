import type { Author, Work } from '@morgan/protocol'

/**
 * Agents' works, as the daemon keeps them with write tokens. Here an agent starts and ends a work by
 * hand; while one is open, its writes carry the work's id.
 */
export class Works {
  private open = new Map<string, Work>()

  constructor(private readonly now: () => number, private readonly announce: (work: Work) => void) {}

  start(name: string, board: string): Work {
    const work: Work = {
      id: crypto.randomUUID(), board, author: { kind: 'agent', name }, startedAt: this.now(), endedAt: null,
    }
    this.open.set(work.id, work)
    this.announce(work)
    return work
  }

  end(id: string): void {
    const work = this.open.get(id)
    if (work == null) return
    this.open.delete(id)
    this.announce({ ...work, endedAt: this.now() })
  }

  active(): Work[] {
    return [...this.open.values()]
  }

  /** The open work of an agent, which its next write belongs to. */
  of(author: Author): string | null {
    if (author.kind !== 'agent') return null
    return this.active().find((work) => work.author.kind === 'agent' && work.author.name === author.name)?.id ?? null
  }
}
