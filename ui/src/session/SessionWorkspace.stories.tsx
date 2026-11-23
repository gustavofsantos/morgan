import type { Meta, StoryObj } from '@storybook/react-vite'
import { createRef, useState } from 'react'
import { createActor } from 'xstate'
import { activityTabsMachine } from './activityTabs'
import type { TurnChanges, TurnRevert, TurnSummary } from './changesCore'
import { changesMachine } from './changesMachine'
import { composerMachine } from './composer'
import { ComposerModelControls, type ComposerIntegration, type ComposerModelSelection } from './ComposerModelControls'
import type { SessionEvent, SessionSubscribe, TranscriptItem } from './sessionCore'
import { sessionStreamMachine } from './sessionStream'
import { SessionWorkspace } from './SessionWorkspace'
import { toolDisclosureMachine } from './toolDisclosure'

const prompt = (text: string) => ({ text, attachments: [] })
const reply = (text: string, item_id = 'a1') => ({ Assistant: { Text: { text, item_id } } })

/** A stream that plays `events` once, in order, like the core's replay of a stored session. */
const replaying = (events: SessionEvent[]): SessionSubscribe => (_id, onEvent) => {
  queueMicrotask(() => events.forEach(onEvent))
  return () => {}
}

/** The workspace is driven by four machines; a story builds them with a scripted stream. */
function workspace(events: SessionEvent[], changed: { turns: TurnSummary[]; changes: Record<number, TurnChanges>; revert?: TurnRevert } = { turns: [], changes: {} }, terminal = false) {
  const stream = createActor(sessionStreamMachine, { input: { sessionId: 's1', subscribe: replaying(events) } }).start()
  const done = () => Promise.resolve(null)
  const composer = createActor(composerMachine, { input: { sessionId: 's1', send: done, stop: done, retry: done } }).start()
  const activity = createActor(activityTabsMachine, { input: { terminal } }).start()
  const tools = createActor(toolDisclosureMachine, { input: { activity } }).start()
  const changes = createActor(changesMachine, {
    input: {
      sessionId: 's1',
      readTurns: () => Promise.resolve(changed.turns),
      readChanges: (_id, turn) => Promise.resolve(changed.changes[turn] ?? { session_id: 's1', turn, items: [] }),
      revert: (_id, turn) => Promise.resolve(changed.revert ?? { session_id: 's1', turn, reverted: [], skipped: [] }),
    },
  }).start()
  changes.send({ type: 'WATCH' })
  return { stream, composer, activity, tools, changes }
}

const meta = {
  title: 'Session/SessionWorkspace',
  component: SessionWorkspace,
  parameters: { docs: { description: { component: 'The expanded agent session: transcript above a pinned composer, and the activity pane. It draws what the run stream, composer and activity-tab machines hold.' } } },
  args: { title: 'Claude', onCollapse: () => undefined, orbRef: createRef<HTMLElement>() },
  render: (args, { loaded }) => <SessionWorkspace {...args} {...(loaded as ReturnType<typeof workspace>)} />,
} satisfies Meta<typeof SessionWorkspace>

export default meta
type Story = StoryObj<typeof meta>

const unused = {} as ReturnType<typeof workspace>

export const Empty: Story = {
  args: unused,
  loaders: [() => workspace([{ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [] }])],
}

/** A finished run with a tool call. */
export const Conversation: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [
      { User: prompt('Summarise the launch checklist on this board.') },
      { Assistant: { ToolCall: { id: 'call-1', name: 'doc.read', arguments: { doc: 'Launch checklist' } } } },
      { ToolResult: { call_id: 'call-1', outcome: { Success: 'ok' } } },
      reply('Three items are still open: the free shipping banner, stock checks for the 12 sale SKUs and whether the warehouse can pack gift notes.'),
    ],
  }])],
}

const reasoning = {
  id: 'effort',
  label: 'Reasoning effort',
  defaultValue: 'medium',
  options: [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
  ],
}

const composerIntegrations = [
  {
    label: 'ChatGPT',
    models: [
      { id: 'chatgpt:standard', label: 'GPT Standard', settings: [reasoning] },
      { id: 'chatgpt:fast', label: 'GPT Fast', settings: [] },
    ],
  },
  {
    label: 'Local connection',
    models: [
      {
        id: 'local:assistant',
        label: 'Local Assistant',
        settings: [
          { ...reasoning, defaultValue: 'low', options: reasoning.options.slice(0, 2) },
          {
            id: 'response-length',
            label: 'Response length',
            defaultValue: 'standard',
            options: [
              { value: 'short', label: 'Short' },
              { value: 'standard', label: 'Standard' },
            ],
          },
        ],
      },
    ],
  },
] satisfies ComposerIntegration[]

function ModelControlsPreview({ modelId, integrations = composerIntegrations }: { modelId: string; integrations?: ComposerIntegration[] }) {
  const [selection, setSelection] = useState<ComposerModelSelection>({ modelId, settings: {} })
  return <ComposerModelControls integrations={integrations} selection={selection} onChange={setSelection} />
}

export const ComposerModelSettings: Story = {
  ...Conversation,
  args: { ...unused, title: 'Launch assistant', composerControls: <ModelControlsPreview modelId="chatgpt:standard" /> },
}

export const ActivityCollapsed: Story = { ...ComposerModelSettings }

export const ActivitySidebar: Story = {
  ...ComposerModelSettings,
  loaders: [() => {
    const parts = workspace([{ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [] }])
    parts.activity.send({ type: 'SELECT', tab: 'context' })
    return parts
  }],
}

export const ComposerMultipleSettings: Story = {
  ...ComposerModelSettings,
  args: { ...ComposerModelSettings.args, composerControls: <ModelControlsPreview modelId="local:assistant" /> },
}

export const ComposerModelOnly: Story = {
  ...ComposerModelSettings,
  args: { ...ComposerModelSettings.args, composerControls: <ModelControlsPreview modelId="chatgpt:fast" /> },
}

export const ComposerNoModels: Story = {
  ...ComposerModelSettings,
  args: { ...ComposerModelSettings.args, composerControls: <ModelControlsPreview modelId="" integrations={[]} /> },
}

/** Mid-run: a partial answer is streaming and a follow-up waits in the queue. */
export const Running: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'running', queued: [prompt('Then draft the returns FAQ.')],
    items: [{ User: prompt('Compare the old and new checkout flows.') }],
    partial: [{ item_id: 'a1', text: 'The new flow drops the account wall, so guests reach the shipping step a screen earlier, while the old' }],
  }])],
}

/** The app closed while the run was active: nothing resumes by itself. */
export const Interrupted: Story = {
  args: unused,
  loaders: [() => workspace([{ type: 'snapshot', state: 'interrupted', items: [{ User: prompt('Rewrite the product descriptions for the sale.') }, reply('Starting with the kitchen category…')], partial: [], queued: [] }])],
}

/** Stop or a dropped stream mid-reply: the text the reader saw stays, captioned. */
export const CutOffReply: Story = {
  args: unused,
  loaders: [() => workspace([{ type: 'snapshot', state: 'stopped', items: [{ User: prompt('Rewrite the product descriptions for the sale.') }, { Assistant: { Text: { text: 'Starting with the kitchen category: the linen napkins', item_id: 'a1', cut_off: true } } }], partial: [], queued: [] }])],
}

/** The plan's usage limit pauses the run: Manage usage comes first, the queued message waits, and Continue is never automatic. */
export const UsageLimit: Story = {
  args: unused,
  loaders: [() => workspace([
    { type: 'snapshot', state: 'paused', items: [{ User: prompt('Go on.') }], partial: [], queued: [prompt('Then draft the returns FAQ.')] },
    { type: 'error', kind: 'usage_limit', message: 'You have reached your usage limit.' },
  ])],
}

const sessionUsage = { input_tokens: 1_284_300, output_tokens: 18_450, cached_input_tokens: 1_020_000, reasoning_tokens: 6_200, requests: 300 }

/** The run reached its request budget: it pauses with every call answered, and Continue goes on. */
export const BudgetPaused: Story = {
  args: unused,
  loaders: [() => workspace([
    {
      type: 'snapshot', state: 'paused', partial: [], queued: [], usage: sessionUsage,
      items: [
        { User: prompt('Check every product card against the spring catalogue.') },
        { Assistant: { ToolCall: { id: 'c1', name: 'board.read', arguments: { board: 'Spring catalogue' } } } },
        { ToolResult: { call_id: 'c1', outcome: { Success: { nodes: 40 } } } },
      ],
    },
    { type: 'error', kind: 'budget', message: 'This run reached its budget of 300 requests to the model. Continue to let it go on.' },
  ])],
}

/** The model is unreachable: the run waits and asks again, a bounded number of times. */
export const Retrying: Story = {
  args: unused,
  loaders: [() => workspace([
    { type: 'snapshot', state: 'running', items: [{ User: prompt('List the orders waiting on stock.') }], partial: [], queued: [] },
    { type: 'retrying', attempt: 2, attempts: 3, delay_ms: 5000 },
  ])],
}

const faq = [
  { User: prompt('Draft the returns FAQ for the shop.') },
  reply('Returns are free within thirty days for unused items. Gift cards cannot be returned, and sale items can be exchanged for store credit.'),
  { User: prompt('Check the spring catalogue cards against the FAQ.') },
  { Assistant: { ToolCall: { id: 'c1', name: 'board.read', arguments: { board: 'Spring catalogue' } } } },
  { ToolResult: { call_id: 'c1', outcome: { Success: { nodes: 40 } } } },
  reply('Forty cards checked; the linen napkins and the aprons still say "final sale".', 'a2'),
] satisfies TranscriptItem[]

/** A long session compacted: the messages above stay; the divider says the model now gets a summary, readable on request. */
export const Compacted: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [
      ...faq,
      { User: prompt('Now fix the napkin and apron cards.') },
      { Compaction: { through: 6, summary: 'Maya asked for a returns FAQ: free returns within thirty days for unused items, no returns on gift cards, store credit for sale items. Forty spring catalogue cards were checked; the linen napkins and aprons still say "final sale" and need fixing.' } },
      reply('Updated both cards to point to the returns FAQ.', 'a3'),
    ],
  }])],
}

/** The first step of compacting: old tool output is left out of requests, with no summary. */
export const CompactedToolOutput: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [...faq, { User: prompt('Now fix the napkin and apron cards.') }, { Compaction: { through: 6, summary: null } }, reply('Updated both cards.', 'a3')],
  }])],
}

/** The run summarizes older messages before its next request. */
export const Compacting: Story = {
  args: unused,
  loaders: [() => workspace([
    { type: 'snapshot', state: 'running', partial: [], queued: [], items: [...faq, { User: prompt('Now fix the napkin and apron cards.') }] },
    { type: 'compacting' },
  ])],
}

/** Summarizing failed: the transcript is as it was, and Retry compacts again. */
export const CompactionFailed: Story = {
  args: unused,
  loaders: [() => workspace([
    { type: 'snapshot', state: 'failed', partial: [], queued: [], items: [...faq, { User: prompt('Now fix the napkin and apron cards.') }] },
    { type: 'error', kind: 'stream_interrupted', message: 'Could not compact the conversation: The Responses stream ended before completion.' },
  ])],
}

/** The tokens the session used, next to the plan link; the tooltip details input, cached input, output and requests. */
export const TokensUsed: Story = {
  args: unused,
  loaders: [() => workspace([{ type: 'snapshot', state: 'completed', partial: [], queued: [], usage: sessionUsage, items: [{ User: prompt('Tidy the launch checklist.') }, reply('Done.')] }])],
}

export const ConnectionLost: Story = {
  args: unused,
  loaders: [() => {
    const stream = createActor(sessionStreamMachine, { input: { sessionId: 's1', subscribe: (_id, _onEvent, onClose) => { queueMicrotask(() => onClose(new Error('lost'))); return () => {} } } }).start()
    return { ...workspace([]), stream }
  }],
}

/** The run waits on the model: nothing streams yet and no tool runs. */
export const WaitingOnModel: Story = {
  args: unused,
  loaders: [() => workspace([{ type: 'snapshot', state: 'running', items: [{ User: prompt('Which products have no photos yet?') }], partial: [], queued: [] }])],
}

/** The request could not reach the model: the message stays, with Retry. */
export const Offline: Story = {
  args: unused,
  loaders: [() => workspace([
    { type: 'snapshot', state: 'failed', items: [{ User: prompt('List the orders waiting on stock.') }], partial: [], queued: [] },
    { type: 'error', kind: 'retryable', message: 'Could not reach OpenAI.' },
  ])],
}

/** The connection is signed out: Sign in, then Retry. */
export const SignedOut: Story = {
  args: unused,
  loaders: [() => workspace([
    { type: 'snapshot', state: 'failed', items: [{ User: prompt('Draft the gift-card terms.') }], partial: [], queued: [] },
    { type: 'error', kind: 'signed_out', message: 'Sign in to ChatGPT again to continue.' },
  ])],
}

/** A long answer with paragraphs and an unbroken string wraps inside the panel. */
export const LongMessage: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [
      { User: prompt('Paste the tracking links for last week.') },
      reply(`${'The carrier picked up every parcel on time except the two oversized lamps. '.repeat(8)}\n\nhttps://tracking.example/${'a1b2c3d4'.repeat(40)}\n\n${'Both lamps ship on Monday. '.repeat(4)}`),
    ],
  }])],
}

const call = (id: string, name: string, args: unknown) => ({ Assistant: { ToolCall: { id, name, arguments: args } } })
const done = (call_id: string, result: unknown) => ({ ToolResult: { call_id, outcome: { Success: result } } })
const failed = (call_id: string, message: string) => ({ ToolResult: { call_id, outcome: { Error: message } } })

const checklist = {
  doc_id: 'doc-checklist',
  title: 'Launch checklist',
  heads: ['9c14559de47a8294dffb6fd8b84c602e3d0f816073e982c606feeff15489b02f'],
  blocks: [
    { id: 'b1', type: 'paragraph', attrs: {}, text: 'Free shipping banner live on the home page' },
    { id: 'b2', type: 'paragraph', attrs: {}, text: 'Stock check for the 12 sale SKUs' },
  ],
  threads: [],
}

/** Finished calls, one line each: a read, a search, an edit that lost a block to a newer edit, a post-it and a link. */
export const ToolCalls: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [
      { User: prompt('Tick off what is done on the launch checklist and add a stock-count note.') },
      call('c1', 'knowledge.search', { query: 'launch checklist' }),
      done('c1', { items: [{ content_id: 'doc-checklist', kind: 'doc', title: 'Launch checklist' }] }),
      call('c2', 'doc.read', { doc_id: 'doc-checklist' }),
      done('c2', checklist),
      call('c3', 'doc.patch', { doc_id: 'doc-checklist', base_heads: checklist.heads, ops: [{ op: 'replace_text', block_id: 'b1', start: 0, end: 4, text: 'Done:' }, { op: 'archive', block_id: 'b2' }] }),
      done('c3', { ...checklist, conflicts: [{ block_id: 'b2', reason: 'block b2 is no longer in the document' }] }),
      call('c4', 'postit.create', { x: 640, y: 80, text: 'Check stock counts for the 12 sale SKUs' }),
      done('c4', { board_id: 'board-1', node_id: 'n-9', content_id: 'p-9' }),
      call('c5', 'connection.create', { from_node: 'n-1', to_node: 'n-9' }),
      done('c5', { board_id: 'board-1', connection_id: 'k-1' }),
      reply('Ticked the banner item and added a stock-count note next to the checklist. The stock-check block was archived while I worked, so my edit to it did not land.'),
    ],
  }])],
}

const SKUS = ['Linen napkins', 'Stoneware mugs', 'Oak serving board', 'Cotton apron', 'Beeswax candle', 'Wool throw', 'Glass carafe', 'Copper kettle', 'Rattan basket', 'Jute rug', 'Ceramic vase', 'Bamboo tray']

/**
 * Many calls in one turn (21): reads fold into "N tool calls" between the edits, which stay
 * visible; a failed call and an edit that lost a block to a newer edit stay visible too.
 */
export const ManyToolCalls: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [
      { User: prompt('Rewrite the product descriptions for every sale SKU, then tick them off on the launch checklist.') },
      call('m-search', 'knowledge.search', { query: 'product page' }),
      done('m-search', { items: SKUS.map((title, index) => ({ content_id: `doc-sku-${index}`, kind: 'doc', title: `Product page: ${title}` })) }),
      ...SKUS.slice(0, 8).flatMap((title, index) => [
        call(`m-read-${index}`, 'doc.read', { doc_id: `doc-sku-${index}` }),
        done(`m-read-${index}`, { ...checklist, doc_id: `doc-sku-${index}`, title: `Product page: ${title}` }),
      ]),
      ...SKUS.slice(0, 6).flatMap((title, index) => [
        call(`m-edit-${index}`, 'doc.patch', { doc_id: `doc-sku-${index}`, base_heads: checklist.heads, ops: [{ op: 'replace_text', block_id: 'b1', start: 0, end: 40, text: `${title}, made in small batches for the summer sale.` }] }),
        done(`m-edit-${index}`, { ...checklist, doc_id: `doc-sku-${index}` }),
      ]),
      call('m-read-missing', 'doc.read', { doc_id: 'doc-sku-6' }),
      failed('m-read-missing', 'document doc-sku-6 is missing: it was archived'),
      ...SKUS.slice(7, 11).flatMap((title, index) => [
        call(`m-read-late-${index}`, 'doc.read', { doc_id: `doc-sku-${index + 7}` }),
        done(`m-read-late-${index}`, { ...checklist, doc_id: `doc-sku-${index + 7}`, title: `Product page: ${title}` }),
      ]),
      call('m-tick', 'doc.patch', { doc_id: 'doc-checklist', base_heads: checklist.heads, ops: [{ op: 'replace_text', block_id: 'b1', start: 0, end: 0, text: 'Done: ' }, { op: 'replace_text', block_id: 'b2', start: 0, end: 0, text: 'Done: ' }] }),
      done('m-tick', { ...checklist, conflicts: [{ block_id: 'b2', reason: 'block b2 is no longer in the document' }] }),
      reply('Rewrote six descriptions and ticked the banner on the checklist. The glass carafe page is archived, so I left it, and the stock-check item was removed while I worked.'),
    ],
  }])],
}

/** A call that is still running: the line keeps its height, and the status slot its width. */
export const ToolCallRunning: Story = {
  args: unused,
  loaders: [() => {
    const parts = workspace([{
      type: 'snapshot', state: 'running', partial: [], queued: [],
      items: [{ User: prompt('Read the returns policy and summarise the exchange window.') }, call('c1', 'doc.read', { doc_id: 'doc-returns' })],
    }, { type: 'tool_started', call_id: 'c1' }])
    return parts
  }],
}

/** A call that failed shows its error without opening the line. */
export const ToolCallFailed: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'completed', partial: [], queued: [],
    items: [
      { User: prompt('Move the free shipping post-it next to the banner doc.') },
      call('c1', 'node.move', { node_id: 'n-404', x: 120, y: 80 }),
      failed('c1', 'post-it node is missing: n-404'),
      reply('I could not find that post-it on this board, so nothing moved. Which one did you mean?'),
    ],
  }])],
}

/** A run that ended before a call answered: the line says so, and Resume or a new message continues. */
export const ToolCallInterrupted: Story = {
  args: unused,
  loaders: [() => workspace([{
    type: 'snapshot', state: 'stopped', partial: [], queued: [],
    items: [{ User: prompt('Rename the Summer sale launch board.') }, call('c1', 'boards.rename', { board_id: 'board-1', title: 'Summer sale launch (final)' })],
  }])],
}

/** Long arguments and results are clipped with an expand control; the error clips the same way. */
export const ToolCallLong: Story = {
  args: unused,
  loaders: [() => {
    const parts = workspace([{
      type: 'snapshot', state: 'completed', partial: [], queued: [],
      items: [
        { User: prompt('Rewrite every product description for the sale.') },
        call('c1', 'doc.patch', { doc_id: 'doc-descriptions', base_heads: checklist.heads, ops: Array.from({ length: 12 }, (_, index) => ({ op: 'replace_text', block_id: `b${index}`, start: 0, end: 80, text: 'Hand-poured soy candle in a reusable amber jar, 40 hours of burn time.' })) }),
        done('c1', { ...checklist, blocks: Array.from({ length: 12 }, (_, index) => ({ id: `b${index}`, type: 'paragraph', attrs: {}, text: `Product ${index + 1}: hand-poured soy candle in a reusable amber jar.` })) }),
        call('c2', 'doc.read', { doc_id: 'doc-missing' }),
        failed('c2', `document doc-missing is missing: ${'the library has no document with this id; '.repeat(14)}`),
      ],
    }])
    parts.tools.send({ type: 'ACTIVATE', call: 'c1', view: 'changes' })
    return parts
  }],
}

/** Activating a read opens its line and selects Context while the sidebar stays closed. */
export const ToolCallOpen: Story = {
  args: unused,
  loaders: [() => {
    const parts = workspace([{
      type: 'snapshot', state: 'completed', partial: [], queued: [],
      items: [
        { User: prompt('What is left on the launch checklist?') },
        call('c1', 'doc.read', { doc_id: 'doc-checklist' }),
        done('c1', checklist),
        reply('Two items: the free shipping banner and the stock check for the 12 sale SKUs.'),
      ],
    }])
    parts.tools.send({ type: 'ACTIVATE', call: 'c1', view: 'context' })
    return parts
  }],
}

const edited = (turn: number, items: TurnChanges['items']): TurnChanges => ({ session_id: 's1', turn, items })

const launchChecklist: TurnChanges['items'][number] = {
  doc_id: 'doc-launch',
  kind: 'doc',
  title: 'Launch checklist',
  placements: [{ board_id: 'board-1', node_id: 'node-launch' }],
  edits: [
    { type: 'block', block_id: 'b1', change: 'edited', block_type: 'paragraph', before: 'Order stock for the 12 sale SKUs', after: 'Order stock for the 12 sale SKUs today' },
    { type: 'block', block_id: 'b2', change: 'added', block_type: 'list item', before: null, after: 'Check the warehouse can pack gift notes' },
    { type: 'block', block_id: 'b3', change: 'removed', block_type: 'paragraph', before: 'Print labels', after: null },
    { type: 'block', block_id: 'b4', change: 'moved', block_type: 'paragraph', before: 'Email partners', after: 'Email partners' },
  ],
}

const boardEdits: TurnChanges['items'][number] = {
  doc_id: 'board-1',
  kind: 'board',
  title: 'Sale week',
  placements: [],
  edits: [
    { type: 'node', node_id: 'node-note', change: 'added', node_kind: 'postit', content_id: 'note-1', title: 'Check stock', from: null, to: [320, 40] },
    { type: 'connection', connection_id: 'c1', change: 'added', from_node: 'node-launch', to_node: 'node-note', label: 'depends on' },
  ],
}

export const GroupedToolsAndEditDiff: Story = {
  args: {
    ...unused,
    title: 'Launch assistant',
    editPreviews: { 'edit-checklist': { title: 'Launch checklist', turn: 1, added: 1, removed: 1 } },
  },
  loaders: [() => {
    const parts = workspace([{
      type: 'snapshot', state: 'completed', partial: [], queued: [],
      items: [
        { User: prompt('Update the stock deadline on the launch checklist.') },
        call('search-checklist', 'knowledge.search', { query: 'launch checklist' }),
        done('search-checklist', { items: [{ title: 'Launch checklist' }] }),
        call('read-checklist', 'doc.read', { doc_id: 'doc-launch' }),
        done('read-checklist', { title: 'Launch checklist' }),
        reply('I’ll make the stock deadline explicit.', 'plan'),
        call('edit-checklist', 'doc.patch', { doc_id: 'doc-launch', ops: [{ op: 'replace_text' }] }),
        done('edit-checklist', { conflicts: [] }),
        reply('The launch checklist now calls for ordering stock today.', 'finished'),
      ],
    }], { turns: [{ turn: 1, docs: 1 }], changes: { 1: edited(1, [{ ...launchChecklist, edits: launchChecklist.edits.slice(0, 1) }]) } })
    return parts
  }],
}

/** The Changes tab for the newest turn: block-level diffs with markers, then board edits. */
export const ChangesTab: Story = {
  args: unused,
  loaders: [() => {
    const parts = workspace(
      [{ type: 'snapshot', state: 'completed', partial: [], queued: [], items: [{ User: prompt('Tidy the launch checklist.') }, reply('Done.')] }],
      { turns: [{ turn: 2, docs: 2 }, { turn: 1, docs: 1 }], changes: { 2: edited(2, [launchChecklist, boardEdits]), 1: edited(1, [{ ...launchChecklist, edits: launchChecklist.edits.slice(0, 1) }]) } },
    )
    parts.activity.send({ type: 'SELECT', tab: 'changes' })
    return parts
  }],
}

/** A turn reverted while a person had edited one block since: the notice lists what was left alone. */
export const ChangesReverted: Story = {
  args: unused,
  loaders: [() => {
    const parts = workspace(
      [{ type: 'snapshot', state: 'completed', partial: [], queued: [], items: [{ User: prompt('Tidy the launch checklist.') }, reply('Done.')] }],
      {
        turns: [{ turn: 1, docs: 1 }],
        changes: { 1: edited(1, [launchChecklist]) },
        revert: {
          session_id: 's1',
          turn: 1,
          reverted: [{ doc_id: 'launch', target: 'block', target_id: '0198c1a2-aaaa' }],
          skipped: [{ doc_id: 'launch', target: 'block', target_id: '0198c1a2-bbbb', reason: 'edited after the agent changed it' }],
        },
      },
    )
    parts.activity.send({ type: 'SELECT', tab: 'changes' })
    parts.changes.send({ type: 'REVERT' })
    return parts
  }],
}

/** Nothing changed yet: the empty state says what will show here. */
export const ChangesEmpty: Story = {
  args: unused,
  loaders: [() => {
    const parts = workspace([{ type: 'snapshot', state: 'idle', items: [], partial: [], queued: [] }])
    parts.activity.send({ type: 'SELECT', tab: 'changes' })
    return parts
  }],
}

const checkoutSources = [
  { id: 'c-checkout', title: 'Checkout steps', location: 'Document · Guest checkout', excerpt: 'Show validation errors by the email field and keep guest checkout available.' },
  { id: 'b-checkout', title: 'Checkout redesign', location: 'Whiteboard · Decision note', excerpt: 'Jun confirmed that an invalid email should never force sign-in.' },
]

function CheckoutContext() {
  return (
    <div className="agent-role-panel">
      <strong>Morgan knowledge</strong>
      {checkoutSources.map(({ id, title, location, excerpt }) => (
        <details key={id}>
          <summary>{title}</summary>
          <small>{location}</small>
          <p>{excerpt}</p>
        </details>
      ))}
    </div>
  )
}

const checkoutSnapshot = (items: TranscriptItem[], state: 'completed' | 'running' = 'completed'): SessionEvent =>
  ({ type: 'snapshot', state, partial: [], queued: [], items })

const checkoutNoteText = 'Keep guest checkout available after validation errors'
const checkoutNote: TurnChanges['items'][number] = {
  doc_id: 'b-checkout',
  kind: 'board',
  title: 'Checkout redesign',
  placements: [],
  edits: [{ type: 'node', node_id: 'guest-checkout-note', change: 'added', node_kind: 'postit', content_id: 'guest-checkout-summary', title: checkoutNoteText, from: null, to: [320, 40] }],
}

export const Librarian: Story = {
  args: {
    ...unused,
    title: 'Librarian',
    scope: 'Morgan tools only',
    composerControls: <ModelControlsPreview modelId="chatgpt:standard" />,
    activityContent: { context: <CheckoutContext /> },
  },
  loaders: [() => workspace([checkoutSnapshot([
    { User: prompt('Summarise the guest checkout decision and add it to the Checkout redesign board.') },
    call('read-checkout', 'doc.read', { doc_id: 'c-checkout' }),
    done('read-checkout', checkoutSources[0]),
    call('checkout-note', 'postit.create', { text: checkoutNoteText, board_id: 'b-checkout' }),
    done('checkout-note', { node_id: 'guest-checkout-note' }),
    reply('I added a note to Checkout redesign. Keep guest checkout available after an invalid email and show the error next to the field.'),
  ])], { turns: [{ turn: 1, docs: 1 }], changes: { 1: edited(1, [checkoutNote]) } })],
}

const checkoutRequest = { User: prompt('Keep guest checkout visible after an invalid email.') }
const consult = call('checkout-context', 'librarian.consult', {
  question: 'What did we decide about guest checkout after an email validation error?',
  board_id: 'b-checkout',
})
const fileName = 'src/checkout/GuestCheckout.tsx'
const command = 'pnpm test checkout'
function CheckoutRepositoryChanges() {
  return (
    <div className="agent-role-panel">
      <strong>Repository changes</strong>
      <details open>
        <summary>{fileName}</summary>
        <pre className="agent-tool-text">{'- {!emailError && <GuestOption />}\n+ <GuestOption />'}</pre>
      </details>
    </div>
  )
}

const engineerArgs = {
  ...unused,
  title: 'Engineer',
  scope: '~/code/storefront · Default permissions',
  composerControls: <ModelControlsPreview modelId="chatgpt:standard" />,
  activityContent: { context: <CheckoutContext /> },
}

export const Engineer: Story = {
  args: {
    ...engineerArgs,
    activityContent: { ...engineerArgs.activityContent, changes: <CheckoutRepositoryChanges /> },
    editPreviews: { 'edit-checkout': { title: fileName, turn: 1, added: 1, removed: 1 } },
  },
  loaders: [() => workspace([checkoutSnapshot([
    checkoutRequest,
    consult,
    done('checkout-context', {
      answer: 'Keep guest checkout visible and show the error beside the email field.',
      sources: checkoutSources.map(({ id, title }) => ({ id, title })),
    }),
    call('edit-checkout', 'fs.edit', { path: fileName }),
    done('edit-checkout', { path: fileName }),
    reply('Guest checkout now stays visible after an invalid email.'),
  ])], undefined, true)],
}

export const EngineerConsultingLibrarian: Story = {
  args: engineerArgs,
  loaders: [() => workspace([
    checkoutSnapshot([checkoutRequest, consult], 'running'),
    { type: 'tool_started', call_id: 'checkout-context' },
  ], undefined, true)],
}

export const EngineerLibrarianUnavailable: Story = {
  args: engineerArgs,
  loaders: [() => workspace([checkoutSnapshot([
    checkoutRequest,
    consult,
    failed('checkout-context', 'Librarian is unavailable.'),
    call('read-checkout', 'doc.read', { doc_id: 'c-checkout' }),
    done('read-checkout', checkoutSources[0]),
    reply('I read Checkout steps directly. It confirms that guest checkout should remain visible while the customer corrects the email.'),
  ])], undefined, true)],
}

function EngineerApprovalPreview(args: Parameters<typeof SessionWorkspace>[0]) {
  const [decision, setDecision] = useState<'allowed' | 'denied'>()
  const decide = (next: 'allowed' | 'denied') => {
    setDecision(next)
    if (next === 'allowed') args.activity.send({ type: 'SELECT', tab: 'terminal' })
  }
  return (
    <SessionWorkspace
      {...args}
      statusLabel={decision === undefined ? 'Needs approval' : 'Ready'}
      activityContent={{
        ...args.activityContent,
        terminal: (
          <div className="agent-role-panel">
            <strong>~/code/storefront</strong>
            <pre className="agent-tool-text">{`$ ${command}\n${decision === 'allowed' ? '4 tests passed' : decision === 'denied' ? 'Command denied' : 'Awaiting approval'}`}</pre>
          </div>
        ),
      }}
      transcriptNotice={
        decision === undefined ? (
          <div className="agent-alert agent-approval">
            <div className="agent-alert-text">
              <strong>Allow this command?</strong>
              <pre className="agent-tool-text">{command}{'\n'}~/code/storefront</pre>
            </div>
            <div className="agent-alert-actions">
              <button type="button" className="agent-secondary agent-resume" onClick={() => decide('allowed')}>Allow once</button>
              <button type="button" className="agent-secondary" onClick={() => decide('denied')}>Deny</button>
            </div>
          </div>
        ) : <output className="agent-notice">{decision === 'allowed' ? 'Checkout tests passed.' : 'Command denied. The file edit is still available in Changes.'}</output>
      }
    />
  )
}

export const EngineerCommandApproval: Story = {
  ...Engineer,
  render: (args, { loaded }) => <EngineerApprovalPreview {...args} {...(loaded as ReturnType<typeof workspace>)} />,
}

const markdownReply = [
  '## Guest checkout',
  '',
  'Keep the **guest option** visible. Show errors beside the `email` field.',
  '',
  '- [x] Keep the guest option in the form',
  '- [ ] Verify keyboard focus after validation',
  '',
  '| Case | Expected result |',
  '| --- | --- |',
  '| Invalid email | Inline error |',
  '| Valid email | Continue to delivery |',
  '',
  '```tsx',
  '<GuestOption />',
  '```',
].join('\n')

export const MarkdownReply: Story = {
  args: { ...unused, title: 'Engineer' },
  loaders: [() => workspace([checkoutSnapshot([
    { User: prompt('Summarise the guest checkout behavior and what’s left to check.') },
    reply(markdownReply),
  ])])],
}

export const StreamingMarkdownReply: Story = {
  args: MarkdownReply.args,
  loaders: [() => workspace([
    checkoutSnapshot([{ User: prompt('Summarise the guest checkout behavior and what’s left to check.') }], 'running'),
    { type: 'text_delta', item_id: 'checkout-reply', text: markdownReply.slice(0, markdownReply.lastIndexOf('```')) },
  ])],
}
