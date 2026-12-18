import { useSelector } from '@xstate/react'

import type { ProjectsActor } from './machine'
import { projectsOf } from './views'

/** A blue tag for each project that links the item at `address`. */
export function ProjectTags({ actor, address }: { actor: ProjectsActor; address: string }) {
  const names = useSelector(actor, (state) => projectsOf(state.context.projects, address), (a, b) => a.join('\n') === b.join('\n'))
  return names.map((name) => <span key={name} className="tg project-tag">{name}</span>)
}
