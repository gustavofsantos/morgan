import type { Agent, Board, Project } from '@morgan/protocol'
import type { FormEvent, ReactNode } from 'react'
import { useState } from 'react'

import { valueOf } from '../mail/views'
import { AgentIcon, GitBranchIcon, PlusIcon } from '../ui/icons'
import { Select } from '../ui/Select'
import { BoardIcon } from '../ui/Sidebar'
import type { Job } from './jobs'
import type { Field } from './views'
import { alsoIn, dotted, folderName, kindOf, linked, opened } from './views'

export interface LinksProps {
  project: Project
  projects: readonly Project[]
  agents: readonly Agent[]
  boards: readonly Board[]
  adding: Field | null
  onAdding: (field: Field | null) => void
  onAct: (job: Job) => void
  onOpenBoard: (id: string) => void
  onOpenAgent: (id: string) => void
}

type Section = { title: string; field: Field; add: string; children: ReactNode; props: LinksProps }

/** A section's header, its "Link …" button, and the box that adds one. */
function Section({ title, field, add, children, props }: Section) {
  return (
    <section className="project-section" aria-label={title}>
      <header>
        <span className="project-label">{title}</span>
        <button type="button" className="btn small" onClick={() => props.onAdding(props.adding === field ? null : field)}><PlusIcon />{add}</button>
      </header>
      {props.adding === field ? <Adder field={field} props={props} /> : null}
      {children}
    </section>
  )
}

/** One linked thing: what it is, its lines, and Unlink. */
function Card({ icon, title, line, onOpen, onUnlink }: { icon: ReactNode; title: string; line: string; onOpen?: () => void; onUnlink: () => void }) {
  const body = <>{icon}<span className="grow"><b>{title}</b><small>{line}</small></span></>
  return (
    <div className="project-card">
      {onOpen == null ? <span className="project-card-main">{body}</span>
        : <button type="button" className="project-card-main" onClick={onOpen}>{body}</button>}
      <button type="button" className="btn small" aria-label={`Unlink ${title}`} onClick={onUnlink}>Unlink</button>
    </div>
  )
}

/** What can still be linked: a folder by its path, an agent or a board not linked yet. */
function choices(field: Field, props: LinksProps) {
  const { project, agents, boards } = props
  if (field === 'agents') return agents.filter((agent) => !project.agents.includes(agent.id)).map((agent) => ({ id: agent.id, label: `#${agent.mailbox}` }))
  if (field === 'items') return boards.filter((board) => !project.items.includes(board.address)).map((board) => ({ id: board.address, label: board.title }))
  return []
}

/** The box that links one more: a folder's path, or a pick from what is not linked yet. */
function Adder({ field, props }: { field: Field; props: LinksProps }) {
  const options = choices(field, props)
  const [picked, pick] = useState(options[0]?.id ?? '')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const link = field === 'repositories' ? valueOf(new FormData(event.currentTarget), 'path').trim() : picked
    if (link !== '') props.onAct({ do: 'link', project: props.project.id, field, link })
  }
  if (field !== 'repositories' && options.length === 0) {
    return <p className="project-empty">{field === 'agents' ? 'Every agent is linked already.' : 'Every board is linked already.'}</p>
  }
  return (
    <form className="project-adder" onSubmit={submit}>
      {field === 'repositories'
        ? <input name="path" aria-label="Repository folder" placeholder="/Users/you/code/billing-api" autoFocus />
        : <Select label={field === 'agents' ? 'Agent to link' : 'Item to link'} value={picked} options={options} onChange={pick} />}
      <button type="submit" className="btn dark small">Link</button>
      <button type="button" className="btn small" onClick={() => props.onAdding(null)}>Cancel</button>
    </form>
  )
}

/** The project's repositories, agents and boards, each with Unlink (design V3, 5.1). */
export function Links(props: LinksProps) {
  const { project, projects, agents, boards, onAct } = props
  const unlink = (field: Field, link: string) => () => onAct({ do: 'unlink', project: project.id, field, link })
  const also = (field: Field, link: string) => alsoIn(projects, project.id, { field, link })
  const { agents: linkedAgents, items } = linked(project, agents, boards)
  const repos = (agent: Agent) => `${agent.repositories.length} ${agent.repositories.length === 1 ? 'repository' : 'repositories'}`
  return (
    <>
      <Section title="REPOSITORIES" field="repositories" add="Link repository" props={props}>
        {project.repositories.map((path) => (
          <Card key={path} icon={<GitBranchIcon />} title={folderName(path)} line={dotted(path, also('repositories', path))} onUnlink={unlink('repositories', path)} />
        ))}
      </Section>
      <Section title="AGENTS AND CHANNELS" field="agents" add="Link agent" props={props}>
        {linkedAgents.map((agent) => (
          <Card key={agent.id} icon={<AgentIcon />} title={agent.name} line={dotted(`#${agent.mailbox}`, repos(agent), also('agents', agent.id))}
            onOpen={() => props.onOpenAgent(agent.id)} onUnlink={unlink('agents', agent.id)} />
        ))}
      </Section>
      <Section title={`LINKED ITEMS · ${items.length}`} field="items" add="Link existing item" props={props}>
        {items.map((board) => (
          <Card key={board.id} icon={<BoardIcon board={board} />} title={board.title} line={dotted(kindOf(board), opened(board), also('items', board.address))}
            onOpen={() => props.onOpenBoard(board.id)} onUnlink={unlink('items', board.address)} />
        ))}
      </Section>
    </>
  )
}
