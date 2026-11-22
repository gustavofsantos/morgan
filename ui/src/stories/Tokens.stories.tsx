import type { Meta, StoryObj } from '@storybook/react-vite'
import '../board/board.css'

// Swatches read the live custom properties from board.css, so they cannot drift from the app.
// The full token table, with usage rules, is docs/design.md, "Tokens".
const COLOURS = [
  '--board-bg', '--board-dot', '--node-bg', '--node-border', '--node-border-strong', '--node-connector', '--node-line',
  '--node-fg', '--node-muted', '--board-accent', '--board-accent-ring', '--board-accent-wash', '--board-warn', '--board-warn-dot',
  '--postit-bg', '--postit-border', '--postit-fg',
]

const meta = {
  title: 'Foundations/Colour',
  parameters: { docs: { description: { component: 'Live from `ui/src/board/board.css`. Rules: blue is selected or focused, orange is contention or in progress, teal is verified.' } } },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

export const Tokens: Story = {
  render: () => (
    <ul style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, padding: 24, margin: 0, listStyle: 'none', font: '12px "JetBrains Mono Variable", monospace' }}>
      {COLOURS.map((name) => (
        <li key={name} style={{ border: '1px solid #e4e4e0', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
          <div style={{ height: 56, background: `var(${name})`, borderBottom: '1px solid #e4e4e0' }} />
          <code style={{ display: 'block', padding: 8 }}>{name}</code>
        </li>
      ))}
    </ul>
  ),
}
