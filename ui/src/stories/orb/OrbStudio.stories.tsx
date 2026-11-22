import { useId, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { OrbPreview } from './OrbPreview'
import { finishes, forms, patterns, presets, type OrbDesign } from '../../board/orb/orbDesign'
import './orbStudio.css'

function OrbStudio({ initiallyRunning = false, initialForm }: {
  initiallyRunning?: boolean
  initialForm?: OrbDesign['form']
}) {
  const seedInputId = useId()
  const [preset, setPreset] = useState(() => presets.find((item) => item.design.form === initialForm) ?? presets[0])
  const [design, setDesign] = useState(preset.design)
  const [running, setRunning] = useState(initiallyRunning)
  const [boardSize, setBoardSize] = useState(false)
  const custom = Object.keys(design).some((key) => design[key as keyof OrbDesign] !== preset.design[key as keyof OrbDesign])

  function update<Key extends keyof OrbDesign>(key: Key, value: OrbDesign[Key]) {
    setDesign((current) => ({ ...current, [key]: value }))
  }

  return (
    <main className="orb-studio">
      <header className="orb-studio__header">
        <p>Lumen &amp; Co. / Agent Identity</p>
        <h1>Orb studio</h1>
        <p>Give each agent a recognizable shape. The same seed and settings reproduce the same orb.</p>
      </header>

      <section className="orb-studio__editor" aria-label="Orb editor">
        <div className="orb-studio__stage">
          <div className="orb-studio__stage-bar">
            <div><h2>{preset.name}</h2><p>{custom ? 'Custom variation' : preset.agent}</p></div>
            <label className="orb-studio__switch">
              <input type="checkbox" checked={boardSize} onChange={(event) => setBoardSize(event.target.checked)} />
              Board size · 82 px
            </label>
          </div>
          <div className="orb-studio__object" data-board-size={boardSize}>
            <OrbPreview design={design} size={boardSize ? 82 : 268} running={running} interactive />
          </div>
          <div className="orb-studio__stage-bar">
            <span className="orb-studio__status"><i data-running={running} />{running ? 'Running' : 'Idle'}</span>
            <button type="button" onClick={() => setRunning(!running)}>{running ? 'Set idle' : 'Preview running'}</button>
          </div>
        </div>
        <div className="orb-studio__controls">
          <div className="orb-studio__controls-head">
            <h2>Customize</h2>
            <button type="button" disabled={!custom} onClick={() => setDesign(preset.design)}>Reset</button>
          </div>
          <div className="orb-studio__field">
            <label htmlFor={seedInputId}>Seed</label>
            <span className="orb-studio__seed">
              <input id={seedInputId} value={design.seed} onChange={(event) => update('seed', event.target.value)} />
              <button type="button" onClick={() => update('seed', crypto.randomUUID().slice(0, 8))}>New seed</button>
            </span>
          </div>
          <div className="orb-studio__grid">
            <label className="orb-studio__field">Form
              <select value={design.form} onChange={(event) => update('form', event.target.value as OrbDesign['form'])}>
                {forms.map((form) => <option key={form}>{form}</option>)}
              </select>
            </label>
            <label className="orb-studio__field">Finish
              <select value={design.finish} onChange={(event) => update('finish', event.target.value as OrbDesign['finish'])}>
                {finishes.map((finish) => <option key={finish}>{finish}</option>)}
              </select>
            </label>
            <label className="orb-studio__field">Pattern
              <select value={design.pattern} onChange={(event) => update('pattern', event.target.value as OrbDesign['pattern'])}>
                {patterns.map((pattern) => <option key={pattern}>{pattern}</option>)}
              </select>
            </label>
            <label className="orb-studio__field">Color
              <input type="color" value={design.color} onChange={(event) => update('color', event.target.value)} />
            </label>
          </div>
          <label className="orb-studio__range">
            <span>Detail <output>{design.detail}</output></span>
            <input type="range" min={2} max={9} value={design.detail} disabled={design.form === 'Globe' && design.pattern === 'Solid'} onChange={(event) => update('detail', event.target.valueAsNumber)} />
          </label>
          <label className="orb-studio__range">
            <span>Reflections <output aria-hidden="true">{design.reflections}%</output></span>
            <input type="range" aria-label="Reflections" min={0} max={100} value={design.reflections} onChange={(event) => update('reflections', event.target.valueAsNumber)} />
          </label>
          <label className="orb-studio__range">
            <span>Motion speed <output>{design.pace.toFixed(2)}</output></span>
            <input type="range" min={0.15} max={1} step={0.01} value={design.pace} onChange={(event) => update('pace', event.target.valueAsNumber)} />
          </label>
        </div>
      </section>

      <section className="orb-studio__gallery" aria-labelledby="orb-gallery-label">
        <h2 id="orb-gallery-label">Orb library</h2>
        <div className="orb-studio__cards">
          {presets.map((item) => (
            <button type="button" key={item.name} aria-pressed={preset === item} onClick={() => {
              setPreset(item)
              setDesign(item.design)
            }}>
              <OrbPreview design={item.design} size={104} />
              <strong>{item.name}</strong>
              <span>{item.agent}</span>
            </button>
          ))}
        </div>
      </section>
    </main>
  )
}

const meta = { title: 'Session/Orb studio', component: OrbStudio } satisfies Meta<typeof OrbStudio>
export default meta
type Story = StoryObj<typeof meta>

export const Idle: Story = {}
export const Running: Story = { args: { initiallyRunning: true } }

export const Fold: Story = { args: { initialForm: 'Pleated', initiallyRunning: true } }
