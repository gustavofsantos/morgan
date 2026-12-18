import type { Creating } from './types'
import { TEMPLATES } from './diagram-create'

interface Props {
  form: Creating
  onChange: (patch: Partial<Creating>) => void
  onSubmit: () => void
  onCancel: () => void
}

/** The client's limit on a diagram's name; a longer one is refused by the daemon. */
const TITLE_MAX = 200

/** "+ Diagram": a name, an optional purpose and the template the notation is copied from. Enter creates, Esc cancels. */
export function CreateDiagram({ form, onChange, onSubmit, onCancel }: Props) {
  return (
    <>
      <button type="button" className="scrim" aria-label="Close" onClick={onCancel} />
      <form className="float diagram-create" role="dialog" aria-label="New diagram"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
        }}>
        <h2>New diagram</h2>
        <label>
          Name
          <input aria-label="Diagram name" autoFocus value={form.title} maxLength={TITLE_MAX} placeholder="Untitled"
            onChange={(event) => onChange({ title: event.currentTarget.value })} />
        </label>
        <label>
          Purpose (optional)
          <input aria-label="Diagram purpose" value={form.purpose} placeholder="What this diagram is for"
            onChange={(event) => onChange({ purpose: event.currentTarget.value })} />
        </label>
        <fieldset className="templates">
          <legend>Template</legend>
          {TEMPLATES.map((template) => {
            const on = template.id === form.template
            return (
              <button key={template.id} type="button" className={on ? 'template on' : 'template'} aria-pressed={on}
                onClick={() => onChange({ template: template.id })}>
                <b>{template.name}</b>
                <span>{template.text}</span>
              </button>
            )
          })}
        </fieldset>
        <div className="create-foot">
          <span>Enter creates · Esc cancels</span>
          <div className="create-buttons">
            <button type="button" className="choice-cancel" onClick={onCancel}>Cancel</button>
            <button type="submit" className="primary">Create diagram</button>
          </div>
        </div>
      </form>
    </>
  )
}
