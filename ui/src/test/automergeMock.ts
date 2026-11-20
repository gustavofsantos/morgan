// Replaces ../board/automerge in tests: initializes the embedded wasm instead of fetching a URL.
import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'

export const automergeReady: Promise<void> = A.initializeBase64Wasm(automergeWasmBase64)
export { A }
