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

/** "+ Diagrama": a name, an optional purpose and the template the notation is copied from. Enter creates, Esc cancels. */
export function CreateDiagram({ form, onChange, onSubmit, onCancel }: Props) {
  return (
    <>
      <button type="button" className="scrim" aria-label="Fechar" onClick={onCancel} />
      <form className="float diagram-create" role="dialog" aria-label="Novo diagrama"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
        }}>
        <h2>Novo diagrama</h2>
        <label>
          Nome
          <input aria-label="Nome do diagrama" autoFocus value={form.title} maxLength={TITLE_MAX} placeholder="Sem título"
            onChange={(event) => onChange({ title: event.currentTarget.value })} />
        </label>
        <label>
          Propósito (opcional)
          <input aria-label="Propósito do diagrama" value={form.purpose} placeholder="Para que serve este diagrama"
            onChange={(event) => onChange({ purpose: event.currentTarget.value })} />
        </label>
        <fieldset className="templates">
          <legend>Modelo</legend>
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
          <span>Enter cria · Esc cancela</span>
          <div className="create-buttons">
            <button type="button" className="choice-cancel" onClick={onCancel}>Cancelar</button>
            <button type="submit" className="primary">Criar diagrama</button>
          </div>
        </div>
      </form>
    </>
  )
}
