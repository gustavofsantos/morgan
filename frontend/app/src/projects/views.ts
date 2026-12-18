import type { Agent, Board, Project } from '@morgan/protocol'

import { ago } from '../ui/time'

/** The three kinds of link a project holds. */
export type Field = 'repositories' | 'agents' | 'items'

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** "3 repos · 2 agents · 5 linked items", under a project's name in the list. */
export function summary(project: Project): string {
  return [
    plural(project.repositories.length, 'repo', 'repos'),
    plural(project.agents.length, 'agent', 'agents'),
    plural(project.items.length, 'linked item', 'linked items'),
  ].join(' · ')
}

/** "also in Platform": the other projects the same link is in. */
export function alsoIn(projects: readonly Project[], except: string, link: { field: Field; link: string }): string | null {
  const names = projects.filter((each) => each.id !== except && each[link.field].includes(link.link)).map((each) => each.name)
  return names.length === 0 ? null : `also in ${names.join(', ')}`
}

/** A folder's last part: what the person calls the repository. */
export const folderName = (path: string) => path.replace(/[/\\]+$/, '').split(/[/\\]/).at(-1) || path

/** The live agents and boards a project links, in its order; links to removed ones drop out. */
export function linked(project: Project, agents: readonly Agent[], boards: readonly Board[]) {
  return {
    agents: project.agents.flatMap((id) => agents.find((agent) => agent.id === id) ?? []),
    items: project.items.flatMap((address) => boards.find((board) => board.address === address) ?? []),
  }
}

/** "Opened 3 days ago", or "Not opened yet". */
export const opened = (board: Board, now: number = Date.now()) => (board.openedAt == null ? 'Not opened yet' : `Opened ${ago(board.openedAt, now)}`)

export const kindOf = (board: Board) => (board.layout === 'taskboard' ? 'Kanban' : 'Whiteboard')

/** Lines joined with " · ", leaving out the empty ones. */
export const dotted = (...parts: (string | null)[]) => parts.filter((part) => part != null && part !== '').join(' · ')

/** The names of the live projects that link an item, for its tags. */
export const projectsOf = (projects: readonly Project[], address: string) =>
  projects.filter((project) => project.archivedAt == null && project.items.includes(address)).map((project) => project.name)
