import { useMachine } from '@xstate/react'
import { ConnectionUsageIndicator } from './ConnectionUsageIndicator'
import { connectionMachine } from './connectionMachine'
import type { ConnectionAction, ConnectionView } from './connectionMachine'

const statusHints: Partial<Record<ConnectionView['status'], string>> = {
  signed_out: 'Use your ChatGPT plan for eligible AI requests in Morgan.',
  plan_disabled: 'Plan usage is disabled for this account.',
  revoked: 'Sign in again to reconnect your ChatGPT account.',
  usage_limit: 'Usage limit reached.',
  ineligible: 'This account can’t use its ChatGPT plan in Morgan.',
}

const pendingMessage: Partial<Record<ConnectionAction, string>> = {
  read: 'Checking connection…',
  sign_in: 'Finish sign-in in your browser…',
  enable_plan: 'Review plan access in your browser…',
  sign_out: 'Signing out…',
}

function showWelcome(dialog: HTMLDialogElement | null) {
  if (dialog && !dialog.open) dialog.showModal()
}

export function ConnectionsSection({ disabled }: { disabled: boolean }) {
  const [snapshot, send] = useMachine(connectionMachine)
  const { view, action, error } = snapshot.context
  const busy = snapshot.matches('working')
  const locked = disabled || busy
  const request = (next: ConnectionAction) => send({ type: 'REQUEST', action: next })
  const manage = () => request('manage_usage')
  const status = view?.status
  const needsSignIn = status === 'signed_out' || status === 'revoked'
  const canSignOut = view?.connected === true
  const accountLabel = view?.email ?? (canSignOut ? 'Signed in' : null)
  const message = (busy ? pendingMessage[action] : null) ?? view?.message ?? (status ? statusHints[status] : null)

  return (
    <section className="settings__section" aria-labelledby="settings-connections">
      <h2 id="settings-connections">Connections</h2>
      <div className="settings__row connection-row">
        <div className="settings__text connection-account">
          <strong>ChatGPT</strong>
          {accountLabel && <span>{accountLabel}</span>}
          {message && <output>{message}</output>}
        </div>
        <div className="connection-actions">
          {needsSignIn && (
            <button type="button" className="settings__button connection-primary" data-oai-siwc-button="" disabled={locked} onClick={() => request('sign_in')}>
              Continue with ChatGPT
            </button>
          )}
          {status === 'plan_disabled' && (
            <button type="button" className="settings__button connection-primary" disabled={locked} onClick={() => request('enable_plan')}>
              Enable plan usage
            </button>
          )}
          {status === 'usage_limit' && view?.usage && (
            <button type="button" className="settings__button connection-primary" disabled={locked} onClick={manage}>
              Manage usage
            </button>
          )}
          {canSignOut && (
            <button type="button" className="settings__button" disabled={locked} onClick={() => request('sign_out')}>Sign out</button>
          )}
          {((status === 'unavailable' && canSignOut) || (!view && error)) && (
            <button type="button" className="settings__button" disabled={locked} onClick={() => request('read')}>Retry</button>
          )}
        </div>
      </div>
      {error && !view?.show_notice && <p className="settings__problem" role="alert">{error}</p>}
      {status === 'ready' && view?.usage && <ConnectionUsageIndicator usage={view.usage} onManage={manage} />}
      {status === 'ready' && (
        view?.models.length ? (
          <details className="connection-models">
            <summary>Available models</summary>
            <ul>{view.models.map((model) => <li key={model.id}>{model.display_name}</li>)}</ul>
          </details>
        ) : <p className="connection-usage">This account has no models available.</p>
      )}
      {view?.show_notice && view.usage && (
        <dialog
          ref={showWelcome}
          className="connection-welcome"
          aria-labelledby="connection-welcome-title"
          onKeyDown={(event) => event.stopPropagation()}
          onCancel={(event) => { event.preventDefault(); request('acknowledge') }}
        >
          <h3 id="connection-welcome-title">You’re using your ChatGPT plan</h3>
          <p>Eligible AI requests in Morgan use your ChatGPT plan. You can review usage and limits in ChatGPT settings.</p>
          <div className="connection-welcome__actions">
            <button type="button" className="settings__button connection-primary" disabled={busy} onClick={() => request('acknowledge')}>Got it</button>
            <a href={view.usage.url} onClick={(event) => { event.preventDefault(); manage() }}>Manage usage</a>
          </div>
          {error && <p className="settings__problem" role="alert">{error}</p>}
        </dialog>
      )}
    </section>
  )
}
