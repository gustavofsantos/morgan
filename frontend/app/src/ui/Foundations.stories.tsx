import type { Meta, StoryObj } from '@storybook/react-vite'

import { NOTE_COLORS } from '../board/colors'
import * as icons from './icons'

const ICONS = Object.entries(icons).filter(([name]) => name.endsWith('Icon')) as [string, () => React.ReactNode][]

function Colors() {
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', padding: 24 }}>
      {NOTE_COLORS.map((color) => (
        <figure key={color.id} style={{ margin: 0, width: 120 }}>
          <div style={{ background: color.fill, height: 80, borderRadius: 4, boxShadow: '0 1px 2px rgba(0,0,0,.12)' }} />
          <figcaption style={{ marginTop: 6 }}><b>{color.name}</b><br /><code>{color.id}</code> · <code>{color.fill}</code></figcaption>
        </figure>
      ))}
    </div>
  )
}

function Icons() {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, 140px)', gap: 16, padding: 24 }}>
      {ICONS.map(([name, Icon]) => (
        <figure key={name} style={{ margin: 0, display: 'flex', gap: 8, alignItems: 'center' }}>
          <Icon /><figcaption><code>{name}</code></figcaption>
        </figure>
      ))}
    </div>
  )
}

const meta = {
  title: 'Fundamentos/Cores e ícones',
  parameters: { layout: 'padded', docs: { description: { component: 'The seven note colours, in the colour bar\'s order (docs/design.md), and the icons in ui/icons.tsx.' } } },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

/** The note colours: the fill and the name each one shows in the colour bar. */
export const Cores: Story = { render: () => <Colors /> }

/** Every icon the app draws. */
export const Icones: Story = { name: 'Ícones', render: () => <Icons /> }
