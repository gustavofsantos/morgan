export type ComposerModel = {
  id: string
  label: string
  settings: readonly {
    id: string
    label: string
    defaultValue: string
    options: readonly { value: string; label: string }[]
  }[]
}

export type ComposerIntegration = {
  label: string
  models: readonly ComposerModel[]
}

export type ComposerModelSelection = {
  modelId: string
  settings: Readonly<Record<string, string>>
}

type Props = {
  integrations: readonly ComposerIntegration[]
  selection: ComposerModelSelection
  onChange: (selection: ComposerModelSelection) => void
}

export function ComposerModelControls({ integrations, selection, onChange }: Props) {
  const available = integrations.filter((integration) => integration.models.length > 0)
  const models = available.flatMap((integration) => integration.models)
  const model = models.find(({ id }) => id === selection.modelId) ?? models[0]

  if (!model) return <output className="agent-model-unavailable">No models available</output>

  const settings = selection.modelId === model.id ? selection.settings : {}

  return (
    <fieldset className="agent-model-controls" aria-label="Model configuration">
      <label>
        <span>Model</span>
        <select
          value={model.id}
          onChange={(event) => onChange({ modelId: event.currentTarget.value, settings: {} })}
        >
          {available.map((integration) => (
            <optgroup key={integration.label} label={integration.label}>
              {integration.models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {model.settings.map((setting) => {
        const value = settings[setting.id]
        return (
          <label key={setting.id}>
            <span>{setting.label}</span>
            <select
              value={setting.options.some((option) => option.value === value) ? value : setting.defaultValue}
              onChange={(event) => onChange({
                modelId: model.id,
                settings: { ...settings, [setting.id]: event.currentTarget.value },
              })}
            >
              {setting.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        )
      })}
    </fieldset>
  )
}
