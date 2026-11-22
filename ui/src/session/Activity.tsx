// The activity pane: tabs for this session (Changes, Context, Terminal) and their panels. The
// selection lives in the activity-tabs machine, so collapsing the workspace keeps it.
import { useSelector } from '@xstate/react'
import { useId, type KeyboardEvent, type ReactNode } from 'react'
import type { ActorRefFrom } from 'xstate'
import { tabAfterKey, type activityTabsMachine, type ActivityTab } from './activityTabs'
import { ChangesPanel } from './ChangesPanel'
import type { changesMachine } from './changesMachine'

const TAB_LABEL: Record<ActivityTab, string> = { changes: 'Changes', context: 'Context', terminal: 'Terminal' }

export type ActivityContent = Readonly<Partial<Record<ActivityTab, ReactNode>>>

/** Activity uses the tabs available to this session and defaults to the Morgan Changes panel. */
export function Activity({ activity, changes, id, content }: { activity: ActorRefFrom<typeof activityTabsMachine>; changes: ActorRefFrom<typeof changesMachine>; id: string; content: ActivityContent | undefined }) {
  const tab = useSelector(activity, (snapshot) => snapshot.context.tab)
  const open = useSelector(activity, (snapshot) => snapshot.context.open)
  const tabs = useSelector(activity, (snapshot) => snapshot.context.tabs)
  const prefix = useId()
  const tabId = (name: ActivityTab) => `${prefix}-tab-${name}`
  const panelId = (name: ActivityTab) => `${prefix}-panel-${name}`
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabAfterKey(tab, event.key, tabs)
    if (!next) return
    event.preventDefault()
    activity.send({ type: 'KEY', key: event.key })
    document.getElementById(tabId(next))?.focus()
  }
  return (
    <aside id={id} className="agent-inspector" aria-label="Activity" hidden={!open}>
      <div className="agent-tabs" role="tablist" aria-label="Activity views">
        {tabs.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={tabId(name)}
            aria-controls={panelId(name)}
            aria-selected={tab === name}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => activity.send({ type: 'SELECT', tab: name })}
            onKeyDown={onKeyDown}
          >
            {TAB_LABEL[name]}
          </button>
        ))}
      </div>
      {tabs.map((name) => (
        <section key={name} id={panelId(name)} className="agent-inspector-panel" role="tabpanel" aria-labelledby={tabId(name)} hidden={tab !== name} tabIndex={0}>
          {content?.[name] ?? (name === 'changes' ? (
            <ChangesPanel changes={changes} />
          ) : (
            <div className="agent-empty">
              <strong>{name === 'terminal' ? 'No commands run yet' : 'No context attached'}</strong>
              {name === 'context' && <p>Nodes you attach to a message show here.</p>}
            </div>
          ))}
        </section>
      ))}
    </aside>
  )
}
