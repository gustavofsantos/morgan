import { mailboxHandlers } from './mailbox'
import type { Wake } from './mail'
import { projectHandlers } from './project-rules'
import type { Store } from './store'

/** The handlers of the records that live outside boards: mailboxes and projects. */
export function ownHandlers(of: () => Store, wake: Wake) {
  return { ...mailboxHandlers(of, wake), ...projectHandlers(of) }
}
