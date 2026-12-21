import type { AgentInit } from '@morgan/protocol'

import type { Draft } from './jobs'
import { outputOf } from './presets'
import { valueOf } from './views'

/** The settings form's fields as an agent's: one repository a line, an empty model the command's default. */
export function draftOf(form: HTMLFormElement, id: string | null): Draft {
  const data = new FormData(form)
  const text = (name: string) => valueOf(data, name)
  const model = text('model').trim()
  return {
    id, name: text('name').trim(), mailbox: text('mailbox').trim(),
    repositories: text('repositories').split('\n').map((line) => line.trim()).filter((line) => line !== ''),
    model: model === '' ? null : model, instructions: text('instructions'), template: text('template'), command: text('command').trim(),
    output: outputOf(text),
  }
}

/** A draft as the agent it would create, for the command's Test. */
export function initOf(draft: Draft): AgentInit {
  const { id: _id, model, ...fields } = draft
  return { ...fields, model: model ?? undefined }
}
