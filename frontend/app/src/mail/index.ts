import type { MailContext } from './machine'
import { needing, needsCount } from './views'

export { mailboxOf } from './views'

export { MailScreen } from './MailScreen'
export type { MailActor } from './machine'

/** What the side menu shows of the mailboxes. */
export const menuOf = (context: MailContext) => ({ agents: context.agents, needs: needsCount(context.threads), needing: needing(context.threads) })
