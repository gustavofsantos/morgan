import type { Arrow, EdgeType, NodeType, Notation, NoteColor } from '@morgan/protocol'

import { MorganError } from '../client'

/** The most node types, and the most connection types, a diagram's notation holds. */
export const MAX_TYPES = 10
const TITLE_MAX = 200
const PURPOSE_MAX = 300
const NAME_MAX = 40

/** The colours node types take in turn; the eighth type repeats the first. */
const PALETTE: NoteColor[] = ['yellow', 'orange', 'pink', 'purple', 'blue', 'green', 'graphite']

/** The colour of the next node type of a notation with `count` types. */
export function nextColor(count: number): NoteColor {
  return PALETTE[count % PALETTE.length] ?? 'yellow'
}

type NodeSpec = [name: string, color: NoteColor, description: string]
type EdgeSpec = [name: string, arrow: Arrow, description: string]

const TEMPLATES = new Map<string, { nodes: NodeSpec[]; edges: EdgeSpec[] }>([
  ['arquitetura', {
    nodes: [
      ['pessoa', 'yellow', 'Quem usa o sistema'],
      ['serviço', 'blue', 'Processo nosso que roda e responde'],
      ['banco', 'purple', 'Onde os dados ficam guardados'],
      ['fila', 'pink', 'Mensagens esperando quem as consuma'],
      ['sistema externo', 'graphite', 'Sistema de outra empresa'],
    ],
    edges: [
      ['usa', 'fim', 'Pessoa usa uma tela'],
      ['chama', 'fim', 'Pede algo e espera resposta'],
      ['escreve', 'fim', 'Grava dados'],
      ['publica', 'fim', 'Põe mensagem numa fila'],
      ['consome', 'fim', 'Lê mensagens de uma fila'],
      ['lê', 'fim', 'Busca dados guardados'],
    ],
  }],
  ['fluxo', {
    nodes: [
      ['etapa', 'blue', 'Passo do processo'],
      ['decisão', 'orange', 'Pergunta com dois caminhos'],
      ['fim', 'green', 'Termina o processo'],
    ],
    edges: [
      ['segue para', 'fim', 'Passa ao próximo passo'],
      ['se sim', 'fim', 'Caminho quando a resposta é sim'],
      ['se não', 'fim', 'Caminho quando a resposta é não'],
    ],
  }],
  ['vazio', { nodes: [], edges: [] }],
])

/** A node type with a new id. */
export function nodeType(name: string, color: NoteColor, description: string): NodeType {
  return { id: crypto.randomUUID(), name, color, description }
}

/** A connection type with a new id. */
export function edgeType(name: string, arrow: Arrow, description: string): EdgeType {
  return { id: crypto.randomUUID(), name, arrow, description }
}

/** A copy of a template's notation, with new ids; it keeps the name of its template. */
export function notationFrom(template: string): Notation {
  const spec = TEMPLATES.get(template)
  if (spec == null) throw new MorganError('invalid', `Não há o modelo ${template}`)
  return {
    template,
    nodeTypes: spec.nodes.map(([name, color, description]) => nodeType(name, color, description)),
    edgeTypes: spec.edges.map(([name, arrow, description]) => edgeType(name, arrow, description)),
  }
}

/** A diagram's title: trimmed; empty becomes "Sem título". */
export function diagramTitle(title: string): string {
  const trimmed = title.trim()
  if ([...trimmed].length > TITLE_MAX) throw new MorganError('invalid', `O título passa de ${TITLE_MAX} caracteres`)
  return trimmed === '' ? 'Sem título' : trimmed
}

/** A diagram's purpose: trimmed, at most 300 characters. */
export function diagramPurpose(purpose: string): string {
  const trimmed = purpose.trim()
  if ([...trimmed].length > PURPOSE_MAX) throw new MorganError('invalid', `O propósito passa de ${PURPOSE_MAX} caracteres`)
  return trimmed
}

/** A type's name: trimmed, from 1 to 40 characters. */
export function typeName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '' || [...trimmed].length > NAME_MAX) {
    throw new MorganError('invalid', `O nome do tipo tem de 1 a ${NAME_MAX} caracteres`)
  }
  return trimmed
}

/** The room a notation has for one more type of its kind. */
export function checkRoom(count: number): void {
  if (count >= MAX_TYPES) {
    throw new MorganError('invalid', `Um diagrama tem no máximo ${MAX_TYPES} tipos de nó e ${MAX_TYPES} de conexão`)
  }
}
