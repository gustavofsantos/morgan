// The UI's Automerge replica. The slim build plus an explicit WASM URL keeps the
// 3.5 MB module out of the JS bundle and needs no bundler plugin.
import * as A from '@automerge/automerge/slim'
import wasmUrl from '@automerge/automerge/automerge.wasm?url'

export const automergeReady: Promise<void> = A.initializeWasm(wasmUrl)
export { A }
