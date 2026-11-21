import { ArrowClockwiseIcon, CloseIcon, WarningCircleIcon } from '../icons'
import { ConnectionsSection } from './ConnectionsSection'
import type { Settings } from './useSettings'
import './settings.css'

const isMac = () => /Mac/i.test(navigator.platform)

export function SettingsDialog({ settings }: { settings: Settings }) {
  const { context, send } = settings
  const { view, draft, message, saved } = context
  if (!context.open || !view) return null
  const invalid = view.error !== null
  const env = view.data_dir.source === 'env'
  const fieldLocked = invalid || env
  const { data_dir: storage } = view
  return (
    <div
      className="settings-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) send({ type: 'CLOSE' })
      }}
      onKeyDown={(event) => {
        // Nothing typed here may reach the board's own shortcuts.
        event.stopPropagation()
        if (event.key === 'Escape') send({ type: 'CLOSE' })
      }}
    >
      <dialog open className="settings" aria-modal="true" aria-labelledby="settings-title">
        <header className="settings__header">
          <div className="settings__heading">
            <h1 id="settings-title">Settings</h1>
            <p>
              Saved to <code>{view.path}</code>. Edits to the file apply here at once.
            </p>
          </div>
          <span className="settings__saved" aria-live="polite">{saved ? 'saved' : ''}</span>
          <button type="button" className="settings__close" aria-label="Close settings" autoFocus onClick={() => send({ type: 'CLOSE' })}>
            <CloseIcon size={16} />
          </button>
        </header>

        {invalid && (
          <div className="settings-notice settings-notice--error settings__error" role="alert">
            <WarningCircleIcon size={16} />
            <div>
              <strong>The config file has an error.</strong> Morgan is using defaults and won&apos;t save until you fix the file by hand.
              <pre>{view.error}</pre>
            </div>
          </div>
        )}

        <section className="settings__section" aria-labelledby="settings-canvas">
          <h2 id="settings-canvas">Canvas</h2>
          <div className="settings__row">
            <div className="settings__text">
              <label htmlFor="settings-grid">Dot grid</label>
              <span>Show the 24 px dot grid behind boards.</span>
            </div>
            <input
              id="settings-grid"
              type="checkbox"
              role="switch"
              aria-checked={view.settings.canvas.grid}
              className="settings__switch"
              checked={view.settings.canvas.grid}
              disabled={invalid}
              onChange={(event) => send({ type: 'SET_GRID', value: event.target.checked })}
            />
          </div>
        </section>

        <section className="settings__section settings__section--last" aria-labelledby="settings-storage">
          <h2 id="settings-storage">Storage</h2>
          <div className="settings__text">
            <label htmlFor="settings-data-dir">Data folder</label>
            <span>
              {env
                ? 'Set by MORGAN_DATA_DIR for this launch. The environment wins over this file.'
                : 'Where your boards and documents are stored. Takes effect after a restart; nothing is moved.'}
            </span>
          </div>
          <form
            className="settings__field"
            onSubmit={(event) => {
              event.preventDefault()
              send({ type: 'APPLY_DATA_DIR' })
            }}
          >
            <input
              id="settings-data-dir"
              type="text"
              spellCheck={false}
              autoComplete="off"
              placeholder="~/.local/share/morgan"
              value={env ? storage.next : draft}
              disabled={fieldLocked}
              aria-invalid={message !== null || undefined}
              aria-describedby={message ? 'settings-data-dir-error' : undefined}
              onChange={(event) => send({ type: 'DRAFT', text: event.target.value })}
            />
            <button type="submit" className="settings__button" disabled={fieldLocked}>Apply</button>
            <button
              type="button"
              className="settings__button"
              disabled={fieldLocked || view.settings.data_dir === null}
              onClick={() => send({ type: 'USE_DEFAULT_DATA_DIR' })}
            >
              Use default
            </button>
          </form>
          {message && <p id="settings-data-dir-error" className="settings__problem" role="alert">{message}</p>}
          {storage.restart_required && !env && !invalid && (
            <output className="settings-notice settings-notice--restart">
              <ArrowClockwiseIcon size={16} />
              <span>
                Restart Morgan to open <code>{storage.next}</code>.{' '}
                {storage.store_exists_at_next
                  ? 'A store already exists there; Morgan will open it.'
                  : 'No store there yet, so Morgan will start empty.'}{' '}
                Your current data stays in <code>{storage.active}</code>.
              </span>
            </output>
          )}
        </section>

        <ConnectionsSection disabled={invalid} />

        <footer className="settings__footer">
          <span><kbd>{isMac() ? '⌘,' : 'Ctrl+,'}</kbd> open settings</span>
          <span className="settings__footer-end"><kbd>Esc</kbd> close</span>
        </footer>
      </dialog>
    </div>
  )
}
