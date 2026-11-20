// The UI's Automerge replica. The slim build plus an explicit WASM URL keeps the
// 3.5 MB module out of the JS bundle and needs no bundler plugin.
import * as A from '@automerge/automerge/slim'
import wasmUrl from '@automerge/automerge/automerge.wasm?url'
import { reportEvent } from '../telemetry'

const wasmStart = performance.now()
export const automergeReady: Promise<void> = A.initializeWasm(wasmUrl).then(() =>
  reportEvent('ui.automerge_wasm_init', { duration_ms: Math.round(performance.now() - wasmStart) }),
)
export { A }
