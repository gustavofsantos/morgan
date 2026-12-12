import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { staged } from '../stories/Stage'
import { Connect } from './Connect'

const meta = {
  title: 'Painéis/Conectar um agente',
  component: Connect,
  decorators: [staged(640)],
  args: { onCopy: fn(), onClose: fn() },
} satisfies Meta<typeof Connect>

export default meta
type Story = StoryObj<typeof meta>

/** The ready command for Claude Code, Cursor and any other MCP client, each with Copiar. */
export const Comandos: Story = {}
