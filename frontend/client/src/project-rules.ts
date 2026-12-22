import type { Author, Command, Project, ProjectPatch } from '@morgan/protocol'

import { MorganError } from './client'
import type { Store, Stored } from './store'

type StoredProject = Project & Stored

const NAME_MAX = 80

function personOnly(author: Author): void {
  if (author.kind !== 'person') throw new MorganError('invalid', 'only the person creates, changes or archives projects')
}

function cleanName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '') throw new MorganError('invalid', 'the project needs a name')
  return [...trimmed].slice(0, NAME_MAX).join('')
}

/** Trimmed, without blanks or repeats, in the order given. */
const links = (list: readonly string[]) => [...new Set(list.map((each) => each.trim()).filter((each) => each !== ''))]

const target = (project: Project) => ({ kind: 'project' as const, id: project.id, board: project.id })

function live(store: Store): StoredProject[] {
  return store.all<StoredProject>('project').filter((project) => project.archivedAt == null)
}

function find(store: Store, id: string): StoredProject {
  const found = live(store).find((project) => project.id === id)
  if (found == null) throw new MorganError('not_found', `Project ${id} does not exist`)
  return found
}

function patched(patch: ProjectPatch): Partial<Project> {
  return {
    name: patch.name == null ? undefined : cleanName(patch.name),
    description: patch.description?.trim(),
    repositories: patch.repositories == null ? undefined : links(patch.repositories),
    agents: patch.agents == null ? undefined : links(patch.agents),
    items: patch.items == null ? undefined : links(patch.items),
  }
}

type ProjectCommand = Extract<Command, { cmd: 'listProjects' | 'createProject' | 'updateProject' | 'archiveProject' }>
type Args<C> = C extends { args: infer A } ? A : undefined

/** The in-memory handlers of the project commands, by the Rust core's rules. */
export function projectHandlers(of: () => Store): { [C in ProjectCommand as C['cmd']]: (author: Author, args: Args<C>) => unknown } {
  return {
    listProjects: () => live(of()).toSorted((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    createProject: (author, args) => {
      personOnly(author)
      const store = of()
      const id = crypto.randomUUID()
      const project: StoredProject = {
        id, address: `morgan://project/${id}`, name: cleanName(args.project.name),
        description: args.project.description?.trim() ?? '', repositories: [], agents: [], items: [],
        createdAt: store.now(), archivedAt: null,
      }
      const tx = store.begin(author)
      tx.create(target(project), project)
      return { value: project as Project, change: tx.commit() }
    },
    updateProject: (author, args) => rewrite(of(), author, { id: args.project, patch: patched(args.patch) }),
    archiveProject: (author, args) => rewrite(of(), author, { id: args.project, patch: { archivedAt: of().now() } }),
  }
}

function rewrite(store: Store, author: Author, change: { id: string; patch: Partial<Project> }) {
  personOnly(author)
  const { id, patch } = change
  const old = find(store, id)
  const tx = store.begin(author)
  const value = tx.update<StoredProject>(target(old), patch)
  return { value: value as Project, change: tx.commit() }
}
