import { DEFAULT_COMMAND, DEFAULT_OUTPUT } from '@morgan/client'
import type { AgentOutput } from '@morgan/protocol'

/** A starting point for an agent's command: it only fills the fields, which stay editable. */
export interface Preset { id: string; label: string; command: string; output: AgentOutput; note: string }

const IF_MODEL = '{% if model %}--model "$MORGAN_MODEL"{% endif %}'

/** Claude Code is checked against its docs; Cursor CLI and opencode are partly unconfirmed, so their notes say so. */
export const PRESETS: readonly Preset[] = [
  { id: 'claude', label: 'Claude Code', command: DEFAULT_COMMAND, output: DEFAULT_OUTPUT, note: 'Add --settings "$MORGAN_GATE_CLAUDE" to park writes for your approval.' },
  {
    id: 'cursor', label: 'Cursor CLI',
    command: `agent -p "$MORGAN_PROMPT_FULL" --output-format json --force --trust\n${IF_MODEL}\n{% if session %}--resume "$MORGAN_SESSION"{% endif %}`,
    output: { format: 'json', answer: 'result', session: 'session_id', failed: 'is_error' },
    note: 'No system prompt flag: the instructions go at the start of the prompt. Check the output fields with a real run.',
  },
  {
    id: 'opencode', label: 'opencode',
    command: `opencode run "$MORGAN_PROMPT_FULL" --format json\n${IF_MODEL}\n{% if session %}--session "$MORGAN_SESSION"{% endif %}`,
    output: { format: 'lines', answer: 'part.text', session: 'sessionID', failed: 'error' },
    note: 'One JSON object a line; the answer and session fields are not documented, so check them with a real run.',
  },
]

/** The variables a command reads; the shell expands them, so the message never becomes command text. */
export const VARIABLES = [
  '$MORGAN_PROMPT', '$MORGAN_PROMPT_FILE', '$MORGAN_PROMPT_FULL', '$MORGAN_INSTRUCTIONS', '$MORGAN_SESSION',
  '$MORGAN_MODEL', '$MORGAN_THREAD', '$MORGAN_KEY', '$MORGAN_MAILBOX', '$MORGAN_REPOS', '$MORGAN_GATE_CLAUDE',
] as const

/** The preset a command and output are exactly, or null for one the person changed. */
export function presetOf(command: string, output: AgentOutput): Preset | null {
  return PRESETS.find((preset) => preset.command === command
    && preset.output.format === output.format && preset.output.answer === output.answer
    && preset.output.session === output.session && preset.output.failed === output.failed) ?? null
}

/** The output fields as the form has them. */
export function outputOf(read: (name: string) => string): AgentOutput {
  const format = read('format')
  return {
    format: format === 'lines' || format === 'text' ? format : 'json',
    answer: read('answer').trim(), session: read('session').trim(), failed: read('failed').trim(),
  }
}
