import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { TagChips } from './TagChips'
import { TagInput } from './TagInput'
import type { TagRef } from './core'

const all: TagRef[] = [
  { id: 't1', path: 'catalog' },
  { id: 't2', path: 'catalog/pricing' },
  { id: 't3', path: 'catalog/inventory' },
  { id: 't4', path: 'design' },
  { id: 't5', path: 'team' },
]

const meta = {
  title: 'Tags/TagChips',
  component: TagChips,
  args: { label: 'Tags of Launch checklist', tags: [all[1], all[2]] },
  decorators: [(Story) => <div style={{ padding: 24 }}><Story /></div>],
} satisfies Meta<typeof TagChips>

export default meta
type Story = StoryObj<typeof meta>

export const ReadOnly: Story = {}
export const Removable: Story = { args: { onRemove: fn() } }

/** The options menu offers "Merge into…" through the tag autocomplete. */
export const Mergeable: Story = { args: { onRemove: fn(), onMerge: fn(() => Promise.resolve()), allTags: all } }

/** The autocomplete: type a path, arrows move, Enter picks, and "Create tag" is the only way to make one. */
export const Input: StoryObj<typeof TagInput> = {
  render: (args) => <div style={{ padding: 24, width: 280 }}><TagInput {...args} /></div>,
  args: { tags: all, applied: [all[0]], label: 'Add tag to Launch checklist', onChoose: fn(), onCancel: fn() },
}
