import type { Comment, Task } from '@morgan/protocol'
import { describe, expect, it } from 'vitest'

import { Morgan, MorganError, createMemoryClient } from './index'
import { between } from './order'
import { splitText } from './tasks'

const titles = (tasks: Task[], status: string) => tasks.filter((task) => task.status === status).map((task) => task.title)

async function boards() {
  const client = createMemoryClient()
  const morgan = new Morgan(client)
  const ideas = (await morgan.createBoard('Ideias', 'whiteboard')).value
  const tasks = (await morgan.createBoard('Summer sale', 'taskboard')).value
  return { client, morgan, ideas, tasks }
}

describe('taskboards in the in-memory Morgan', () => {
  it('keys sort between their bounds, like the core', () => {
    expect(between(null, null)).toBe('i')
    expect(between(null, '01')).toBe('00i')
    expect(between('a', 'b')).toBe('ai')
    expect(between('zz', null) > 'zz').toBe(true)
    let top = between(null, null)
    for (let i = 0; i < 100; i += 1) {
      const next = between(null, top)
      expect(next < top && !next.endsWith('0')).toBe(true)
      top = next
    }
  })

  it('gives tasks keys, puts new ones on top and moves them between statuses', async () => {
    const { morgan, tasks, ideas } = await boards()
    const first = (await morgan.createTask(tasks.id, { title: 'Newsletter' })).value
    await morgan.createTask(tasks.id, { title: ' Gift page ', priority: 'high' })
    expect(first.key).toBe('SUM-1')
    let content = await morgan.openBoard(tasks.id)
    expect(titles(content.tasks, 'backlog')).toEqual(['Gift page', 'Newsletter'])
    const moved = (await morgan.moveTask(first.id, 'done')).value
    expect(moved.closedAt).not.toBeNull()
    expect((await morgan.moveTask(first.id, 'todo')).value.closedAt).toBeNull()
    await morgan.moveTask(first.id, 'todo', 3)
    await expect(morgan.moveTask(first.id, 'nope')).rejects.toBeInstanceOf(MorganError)
    await expect(morgan.createTask(tasks.id, { title: '  ' })).rejects.toThrow('título')
    await expect(morgan.createTask(ideas.id, { title: 'x' })).rejects.toThrow('taskboard')
    await expect(morgan.createNote(tasks.id, { text: 'x', x: 0, y: 0 })).rejects.toThrow('create_task')
    await morgan.archive(first.address)
    const next = (await morgan.createTask(tasks.id, { title: 'Again' })).value
    expect(next.key).toBe('SUM-3')
    content = await morgan.openBoard(tasks.id)
    expect(content.tasks).toHaveLength(2)
    expect((await morgan.search('sum-3')).tasks.map((hit) => hit.task.title)).toEqual(['Again'])
    expect((await morgan.read(next.address) as Task).key).toBe('SUM-3')
  })

  it('changes a task and sends it to an agent, whose answer the task reads', async () => {
    const { client, morgan, tasks } = await boards()
    const { value: agent } = await morgan.mail.createAgent({ name: 'Textos', mailbox: 'textos-loja' })
    const task = (await morgan.createTask(tasks.id, { title: 'Product copy', description: 'Short' })).value
    const given = (await morgan.updateTask(task.id, { priority: 'urgent', assignee: { kind: 'agent', id: agent.id } })).value
    expect(given.run).toBe('queued')
    expect(client.woken).toEqual([{ agent: agent.id, thread: given.threadId }])
    const work = client.startWork('Textos', agent.id)
    expect((await morgan.read(task.address) as Task).run).toBe('working')
    client.endWork(work.id)
    await client.asAgent('Textos', { cmd: 'postMessage', args: { agent: agent.id, thread: given.threadId, subject: null, body: 'Which sizes?' } })
    expect((await morgan.read(task.address) as Task).run).toBe('needsYou')
    await morgan.addStatus(tasks.id, { name: 'In Review', category: 'started' })
    await morgan.moveTask(task.id, 'in-review')
    expect((await morgan.read(task.address) as Task).run).toBe('review')
    const again = (await morgan.updateTask(task.id, { title: 'Product pages' })).value
    expect(again.threadId).toBe(given.threadId)
    expect(client.woken).toHaveLength(1)
    const mine = (await morgan.updateTask(task.id, { assignee: { kind: 'person' } })).value
    expect(mine.run).toBeNull()
    await expect(morgan.updateTask(task.id, { assignee: { kind: 'agent', id: 'nope' } })).rejects.toBeInstanceOf(MorganError)
  })

  it('makes a task from a whiteboard note, which stays', async () => {
    const { morgan, ideas, tasks } = await boards()
    const note = (await morgan.createNote(ideas.id, { text: '## Política\nTroca em 30 dias', x: 0, y: 0 })).value
    const made = (await morgan.taskFromNote(note.id, tasks.id)).value
    expect([made.title, made.description, made.fromNote]).toEqual(['Política', 'Troca em 30 dias', note.id])
    expect((await morgan.openBoard(ideas.id)).notes).toHaveLength(1)
    await expect(morgan.taskFromNote(note.id, ideas.id)).rejects.toBeInstanceOf(MorganError)
    expect(splitText('')).toEqual({ title: 'Untitled', description: '' })
  })

  it('keeps comments under a task, edited only by their author and removed by the person', async () => {
    const { client, morgan, tasks } = await boards()
    const task = (await morgan.createTask(tasks.id, { title: 'Checkout' })).value
    const mine = (await morgan.comments.add(task.id, '  Look at **this**  ')).value
    const theirs = (await client.asAgent('Gemini', { cmd: 'addComment', args: { task: task.id, body: 'Found it' } })) as { value: Comment }
    expect(((await morgan.read(task.address)) as Task).comments.map((comment) => comment.body)).toEqual(['Look at **this**', 'Found it'])
    expect((await morgan.openBoard(tasks.id)).tasks[0].comments).toHaveLength(2)
    expect((await morgan.comments.update(mine.id, 'Look again')).value.editedAt).not.toBeNull()
    await expect(morgan.comments.update(theirs.value.id, 'x')).rejects.toThrow('not_author')
    await expect(client.asAgent('Claude', { cmd: 'removeComment', args: { comment: mine.id } })).rejects.toThrow('not_author')
    await expect(morgan.archive(mine.address)).rejects.toThrow('task_comment_remove')
    await expect(morgan.comments.add(task.id, ' ')).rejects.toBeInstanceOf(MorganError)
    const removed = await morgan.comments.remove(theirs.value.id)
    expect((await morgan.read(theirs.value.address) as Comment).archivedAt).not.toBeNull()
    await morgan.undo(removed.change.id)
    expect(((await morgan.read(task.address)) as Task).comments).toHaveLength(2)
  })
})
