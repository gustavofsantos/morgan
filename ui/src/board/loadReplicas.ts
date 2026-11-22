// Opening a board's content docs: waits for the Automerge WASM, then loads each doc from the base64
// save the core sends (`open_board_records`, `contents`).
import { A, automergeReady } from './automerge'
import { fromBase64 } from './base64'
import type { ContentDoc } from './content'
import { BoardReplicas } from './replicas'

export async function loadReplicas(boardId: string, saved: Readonly<Record<string, string>>): Promise<BoardReplicas> {
  await automergeReady
  const contents = new Map<string, A.Doc<ContentDoc>>()
  for (const [id, bytes] of Object.entries(saved)) contents.set(id, A.load<ContentDoc>(fromBase64(bytes)))
  return new BoardReplicas({ id: boardId, contents })
}
