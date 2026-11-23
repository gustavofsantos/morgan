import type { Meta, StoryObj } from '@storybook/react-vite'
import { useActorRef } from '@xstate/react'
import { fromPromise } from 'xstate'
import { boardHistoryMachine } from './boardHistory'
import type { HistoryPage } from './core'
import { HistoryPanel } from './HistoryPanel'
import './board.css'

/** The panel alone, open, over a machine whose list never answers or fails. */
function OpenPanel({ list }: { list: () => Promise<HistoryPage> }) {
  const actor = useActorRef(boardHistoryMachine.provide({ actors: { list: fromPromise(list) } }), { input: { boardId: 'b-launch' } })
  if (actor.getSnapshot().matches('closed')) actor.send({ type: 'OPEN' })
  return (
    <main className="board" style={{ height: 420 }}>
      <div className="board__crumbs"><HistoryPanel actor={actor} /></div>
    </main>
  )
}

const meta = {
  title: 'Board/History panel',
  component: OpenPanel,
  parameters: { docs: { description: { component: 'The History panel while its list loads and when the core cannot read it. The list itself is in Board/History.' } } },
} satisfies Meta<typeof OpenPanel>

export default meta
type Story = StoryObj<typeof meta>

/** Opened; the list has not come back yet. */
export const Loading: Story = { args: { list: () => new Promise<HistoryPage>(() => undefined) } }

/** The core could not read the history; the error shows under the list. */
export const Failed: Story = { args: { list: () => Promise.reject(new Error('The store is locked by another Morgan.')) } }
