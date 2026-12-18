import type { AppEvent } from './appTypes'
import type { MailActor } from './mail'
import { MailScreen, mailboxOf } from './mail'
import type { ProjectsActor } from './projects'
import { ProjectsScreen } from './projects'

export type { MailActor } from './mail'
export { menuOf } from './mail'

interface Props {
  /** Which screen with a list on the left is on: the mailboxes, or Projects. */
  screen: 'mail' | 'projects'
  mail: MailActor
  /** The projects machine, as the app's children hold it. */
  projects: unknown
  busy: ReadonlySet<string>
  sidebar: boolean
  send: (event: AppEvent) => void
}

/** The screens that are a list on the left and the open one on the right: Inbox and the mailboxes, and Projects. */
export function ListScreen({ screen, mail, projects, busy, sidebar, send }: Props) {
  const onShowSidebar = () => send({ type: 'toggleSidebar' })
  const onFind = () => send({ type: 'find' })
  if (screen === 'mail') return <MailScreen actor={mail} busy={busy} sidebar={sidebar} onShowSidebar={onShowSidebar} onFind={onFind} />
  return (
    <ProjectsScreen actor={projects as ProjectsActor} sidebar={sidebar} onShowSidebar={onShowSidebar} onFind={onFind}
      onOpenBoard={(id) => send({ type: 'open', id })} onOpenAgent={(id) => send({ type: 'mail', event: { type: 'show', view: mailboxOf(id) } })} />
  )
}
