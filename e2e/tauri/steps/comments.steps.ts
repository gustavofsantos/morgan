import { Then, When } from '@wdio/cucumber-framework'
import { $, $$, expect } from '@wdio/globals'

import { call, read, taskOf, withToken } from '../support/morgan.ts'
import type { Task } from '../support/morgan.ts'
import { boardAddress } from '../support/scenario.ts'
import { settles } from '../support/settles.ts'

/** Steps of a task's comments: the person writes on the task's page, an agent through the MCP. */

const list = (bodies: string) => bodies.split(',').map((body) => body.trim()).filter((body) => body !== '')

/** The comments the page shows, oldest first, by what they say. */
async function shown(): Promise<string[]> {
  const bodies: string[] = []
  for (const each of await $$('.task-page .comment-body').getElements()) bodies.push((await each.getText()).trim())
  return bodies
}

async function found(title: string): Promise<Task> {
  const task = await taskOf(boardAddress(), title)
  if (task == null) throw new Error(`o quadro não tem a tarefa "${title}"`)
  return task
}

When('eu escrevo o comentário {string}', async (text: string) => {
  const box = $('.task-page textarea[aria-label="New comment"]')
  await box.click()
  await box.addValue(text)
})

When('um agente comenta {string} na tarefa {string}', async (body: string, title: string) => {
  const task = await found(title)
  await withToken(boardAddress(), (token) => call('task_comment', { token, task: task.address, body }))
})

Then('a página da tarefa mostra os comentários {string}', async (bodies: string) => {
  await settles(shown, list(bodies))
})

Then('a página da tarefa não mostra comentários', async () => {
  await settles(shown, [])
})

Then('o comentário de {string} mostra {string}', async (name: string, text: string) => {
  await expect($(`.task-page li[aria-label=${JSON.stringify(`${name}'s comment`)}]`)).toHaveText(expect.stringContaining(text))
})

Then('o Morgan guarda na tarefa {string} os comentários {string}', async (title: string, bodies: string) => {
  const task = await found(title)
  const stored = async () => ((await read(task.address)) as unknown as Task).comments?.map((comment) => comment.body) ?? []
  await settles(stored, list(bodies))
})
