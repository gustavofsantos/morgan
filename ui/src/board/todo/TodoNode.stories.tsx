import type { Meta, StoryObj } from '@storybook/react-vite'
import { createActor } from 'xstate'
import { A, automergeReady } from '../automerge'
import type { ComponentViewProps } from '../components/viewProps'
import { scalar, type ContentDoc } from '../content'
import type { BoardNode, NodeMode } from '../model'
import { BoardReplicas } from '../replicas'
import { selectionMachine } from '../selection'
import { NODE_SIZES } from '../model'
import { TodoNode } from './TodoNode'
import '../board.css'

type Item = [text: string, checked?: boolean, extra?: { due?: string; assignee?: string }]

/** The sample shop's launch checklist, as its people would keep it. */
const LAUNCH: Item[] = [
  ['Photograph the linen range', true],
  ['Maya writes the product copy', true],
  ['Priya confirms stock for the 12 sale SKUs', false, { assignee: 'Priya', due: '2026-12-02' }],
  ['Free shipping banner live by Friday 9:00'],
  ['Check the copy on mobile'],
  ['Email the newsletter list'],
]

function todoDoc(title: string, items: Item[]): A.Doc<ContentDoc> {
  const entries = items.map(([text, checked = false, extra], index) => [
    `item-${index}`,
    { order: scalar(`a${index}`), checked, text, ...(checked ? { checked_at: Date.now() } : {}), ...(extra?.due ? { due: scalar(extra.due) } : {}), ...(extra?.assignee ? { assignee: scalar(extra.assignee) } : {}) },
  ])
  return A.from<ContentDoc>({ kind: scalar('todo'), created_at: Date.now(), title, items: Object.fromEntries(entries), tag_ids: [] })
}

type Args = { title: string; items: Item[]; mode: NodeMode; editing: boolean; selected: boolean; writer?: string }

/** The todo list on its own, over an in-memory replica: edits show at once and nothing is saved. */
function Harness({ replicas, mode, editing, selected, writer }: Args & { replicas?: BoardReplicas }) {
  if (!replicas) return null
  const { w, h } = NODE_SIZES.todo[mode]
  const node = { id: 'node-todo', kind: 'todo', contentId: 'c-todo', x: 0, y: 0, w, h, mode, z: 'a0', contentLoaded: true } as BoardNode
  const props: ComponentViewProps = {
    node, selected, editing, replicas, selection: createActor(selectionMachine).start(), tags: [], boards: 1, allTags: [], writer,
    style: { position: 'relative', width: w, height: h },
  }
  return (
    <div className="board" data-grid="off" style={{ padding: 24, minHeight: h + 48 }}>
      <TodoNode {...props} />
    </div>
  )
}

const meta = {
  title: 'Board/Todo list',
  component: Harness,
  args: { title: 'Launch checklist', items: LAUNCH, mode: 'expanded', editing: false, selected: false },
  parameters: { docs: { description: { component: 'A todo list on the board (#167): a title, its progress and items, ticked with a click or Space. Expanded it is edited in place: Enter adds an item, Backspace on an empty one removes it, Alt+Shift+↑/↓ or the grip moves it, ⌘Z undoes your own list edits. Minimized it shows the first open items. Uses the node tokens, so it follows them when the app gets a dark set.' } } },
  loaders: [async ({ args }) => {
    await automergeReady
    return { replicas: new BoardReplicas({ id: 'b-launch', contents: new Map([['c-todo', todoDoc(args.title, args.items)]]) }) }
  }],
  render: (args, { loaded }) => <Harness {...args} replicas={loaded.replicas as BoardReplicas} />,
} satisfies Meta<typeof Harness>

export default meta
type Story = StoryObj<typeof meta>

/** A list with nothing in it: the title, and Add item. */
export const Empty: Story = { args: { items: [] } }

/** The launch checklist, expanded: two ticked, one with an assignee and a due date. */
export const WithItems: Story = {}

/** Every item ticked: the progress bar is full. */
export const AllDone: Story = { args: { items: LAUNCH.map(([text, , extra]) => [text, true, extra] as Item) } }

/** Selected on the board: the accent border. */
export const Selected: Story = { args: { selected: true } }

/** Just made, or Enter on the selected list: the title is a field, focused. */
export const EditingTitle: Story = { args: { editing: true, selected: true, title: '' } }

/** Minimized: the title, 2 of 6, the first four open items (tick one from here), and how many more. */
export const Minimized: Story = { args: { mode: 'minimized' } }

/** Minimized with nothing in it. */
export const MinimizedEmpty: Story = { args: { mode: 'minimized', items: [] } }

/** Minimized and all done. */
export const MinimizedAllDone: Story = { args: { mode: 'minimized', items: LAUNCH.map(([text]) => [text, true] as Item) } }

/** An agent is adding items: the node shows who is editing. */
export const AgentEditing: Story = { args: { writer: 'Ledger retry', selected: true } }
