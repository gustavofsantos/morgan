import type { Morgan } from '@morgan/client'
import type { Project } from '@morgan/protocol'

import type { Field } from './views'

/** What the person asks of the projects screen. */
export type Job =
  | { do: 'create'; name: string; description: string }
  | { do: 'rename'; project: string; name: string; description: string }
  | { do: 'archive'; project: string }
  | { do: 'link'; project: string; field: Field; link: string }
  | { do: 'unlink'; project: string; field: Field; link: string }

/** Where the screen goes after a job: the project to show, and the changes Undo takes back. */
export interface Landed { project?: string | null; changes?: string[] }

function relinked(project: Project, job: Extract<Job, { do: 'link' | 'unlink' }>): string[] {
  const list = project[job.field]
  return job.do === 'link' ? [...list, job.link] : list.filter((each) => each !== job.link)
}

/** Does the job against the projects it was asked on. */
export async function perform(morgan: Morgan, projects: readonly Project[], job: Job): Promise<Landed> {
  const { projects: api } = morgan
  if (job.do === 'create') return { project: (await api.create({ name: job.name, description: job.description })).value.id }
  if (job.do === 'rename') {
    await api.update(job.project, { name: job.name, description: job.description })
    return {}
  }
  if (job.do === 'archive') return { project: null, changes: [(await api.archive(job.project)).change.id] }
  const project = projects.find((each) => each.id === job.project)
  if (project == null) return {}
  const { change } = await api.update(project.id, { [job.field]: relinked(project, job) })
  return { changes: job.do === 'unlink' ? [change.id] : [] }
}

/** What a job says when it is done, if anything. */
export function doneText(job: Job): string | null {
  if (job.do === 'archive') return 'Project archived'
  if (job.do === 'unlink') return 'Unlinked'
  return null
}
