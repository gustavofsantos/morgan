import type { Meta, StoryObj } from '@storybook/react-vite'
import * as icons from './icons'

const entries = Object.entries(icons).filter(([name]) => name.endsWith('Icon'))

const meta = {
  title: 'Foundations/Icons',
  parameters: { docs: { description: { component: 'One Phosphor component per icon, `fill="currentColor"`. Add one only when a screen uses it (docs/design.md, "Icons").' } } },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

export const All: Story = {
  render: () => (
    <ul style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 12, padding: 24, margin: 0, listStyle: 'none', font: '12px var(--font-mono, monospace)' }}>
      {entries.map(([name, Icon]) => (
        <li key={name} style={{ display: 'grid', justifyItems: 'center', gap: 8, padding: 16, border: '1px solid #e4e4e0', borderRadius: 8, background: '#fff' }}>
          <Icon size={24} />
          {name}
        </li>
      ))}
    </ul>
  ),
}
