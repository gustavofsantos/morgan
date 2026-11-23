// Blobs (#145): images and files stored by the core under their SHA-256. Inside the app the webview
// loads them from the `morgan-blob:` protocol, which serves only blob hashes; in the dev browser,
// where that protocol does not exist, they come through the `read_blob` command as an object URL.
import { convertFileSrc, isTauri } from '@tauri-apps/api/core'
import { fromBase64 } from './board/base64'
import { invokeCore } from './transport'

/** A blob's record and bytes, as `read_blob` returns them (`blob.read` in MCP). */
export type BlobData = { hash: string; size: number; mime: string; name: string; createdAt: number; data: string }

const BLOB_SCHEME = 'morgan-blob'
const HASH = /^[0-9a-f]{64}$/

export const readBlob = (hash: string) => invokeCore<BlobData>('read_blob', { hash })

/** A URL an `<img>` or `<video>` can load the blob from. Refuses anything that is not a blob hash. */
export async function blobUrl(hash: string): Promise<string> {
  if (!HASH.test(hash)) throw new Error(`"${hash}" is not a blob hash`)
  if (isTauri()) return convertFileSrc(hash, BLOB_SCHEME)
  const blob = await readBlob(hash)
  const bytes = new Uint8Array(fromBase64(blob.data))
  return URL.createObjectURL(new Blob([bytes], { type: blob.mime }))
}
