import type { Project } from '@morgan/protocol'
import { useSelector } from '@xstate/react'
import type { FormEvent } from 'react'

import { valueOf } from '../mail/views'
import { ArchiveIcon, PencilIcon, PlusIcon } from '../ui/icons'
import { TopBar } from '../ui/TopBar'
import { Links } from './Links'
import type { ProjectsActor, ProjectsContext } from './machine'
import { summary } from './views'

interface Props {
  actor: ProjectsActor
  sidebar: boolean
  onShowSidebar: () => void
  onFind: () => void
  onOpenBoard: (id: string) => void
  onOpenAgent: (id: string) => void
}

/** A new project's name and description, or the open one's to change. */
function ProjectForm({ project, actor }: { project: Project | null; actor: ProjectsActor }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = valueOf(form, 'name').trim()
    const description = valueOf(form, 'description').trim()
    if (name === '') return
    actor.send({ type: 'act', job: project == null ? { do: 'create', name, description } : { do: 'rename', project: project.id, name, description } })
  }
  return (
    <form className="project-form" onSubmit={submit} aria-label={project == null ? 'New project' : 'Rename project'}>
      <input name="name" aria-label="Project name" placeholder="Billing" defaultValue={project?.name ?? ''} autoFocus />
      <textarea name="description" aria-label="Project description" rows={2} placeholder="What the project is for" defaultValue={project?.description ?? ''} />
      <div className="project-form-buttons">
        <button type="submit" className="btn dark">{project == null ? 'Create project' : 'Save'}</button>
        <button type="button" className="btn" onClick={() => actor.send({ type: 'form', form: null })}>Cancel</button>
      </div>
    </form>
  )
}

/** The project list on the left, under New project. */
function List({ context, actor }: { context: ProjectsContext; actor: ProjectsActor }) {
  const { projects, open, loaded } = context
  return (
    <section className="project-list" aria-label="Projects">
      {projects.map((project) => (
        <button key={project.id} type="button" className={project.id === open ? 'project-row on' : 'project-row'}
          onClick={() => actor.send({ type: 'pick', project: project.id })}>
          <b>{project.name}</b><span>{summary(project)}</span>
        </button>
      ))}
      {loaded && projects.length === 0 ? <p className="mail-empty">No projects yet.</p> : null}
    </section>
  )
}

type PaneProps = Omit<Props, 'sidebar' | 'onShowSidebar' | 'onFind'> & { context: ProjectsContext }

/** The open project: its name and description, Rename and Archive, and what it links. */
function Pane({ context, actor, onOpenBoard, onOpenAgent }: PaneProps) {
  const project = context.projects.find((each) => each.id === context.open) ?? null
  if (context.form === 'new') return <main className="project-pane"><ProjectForm project={null} actor={actor} /></main>
  if (project == null) return <main className="project-pane"><p className="mail-hint">A project links the repositories, agents and boards of one piece of work.</p></main>
  return (
    <main className="project-pane">
      {context.form === 'rename' ? <ProjectForm key={project.id} project={project} actor={actor} /> : (
        <header className="project-head">
          <div className="grow"><h1>{project.name}</h1>{project.description === '' ? null : <p>{project.description}</p>}</div>
          <div className="project-actions">
            <button type="button" className="btn" onClick={() => actor.send({ type: 'form', form: 'rename' })}><PencilIcon />Rename</button>
            <button type="button" className="btn" onClick={() => actor.send({ type: 'act', job: { do: 'archive', project: project.id } })}><ArchiveIcon />Archive project</button>
          </div>
        </header>
      )}
      <Links project={project} projects={context.projects} agents={context.agents} boards={context.boards} adding={context.adding}
        onAdding={(field) => actor.send({ type: 'adding', field })} onAct={(job) => actor.send({ type: 'act', job })}
        onOpenBoard={onOpenBoard} onOpenAgent={onOpenAgent} />
      <p className="project-note">Nothing lives inside a project. Repositories, agents and items are linked to it, and each can be linked to several projects.</p>
    </main>
  )
}

/** Projects (design V3, 5.1): the list on the left, the open project and its links on the right. */
export function ProjectsScreen({ actor, sidebar, onShowSidebar, onFind, onOpenBoard, onOpenAgent }: Props) {
  const context = useSelector(actor, (snapshot) => snapshot.context)
  const right = <button type="button" className="btn dark" onClick={() => actor.send({ type: 'form', form: 'new' })}><PlusIcon />New project</button>
  return (
    <>
      <TopBar sidebar={sidebar} onShowSidebar={onShowSidebar} onFind={onFind} right={right}>
        <span className="top-title">Projects</span>
      </TopBar>
      <div className={sidebar ? 'mail' : 'mail wide'}>
        <List context={context} actor={actor} />
        <Pane context={context} actor={actor} onOpenBoard={onOpenBoard} onOpenAgent={onOpenAgent} />
      </div>
    </>
  )
}
