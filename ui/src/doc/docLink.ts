// Document links (#191): `morgan://doc/<id>`, the reference a person copies to hand to an agent.
// The core resolves the same form in every doc tool (morgan-core `doc_link.rs`).

/** What every document link starts with. */
export const DOC_LINK_PREFIX = 'morgan://doc/'

/** The link to a document. */
export const docLink = (docId: string): string => `${DOC_LINK_PREFIX}${docId}`

/** Writes a document's link to the clipboard. Rejects when the clipboard is not available. */
export async function copyDocLink(docId: string, clipboard: Pick<Clipboard, 'writeText'> | undefined = globalThis.navigator?.clipboard): Promise<void> {
  if (!clipboard) throw new Error('clipboard unavailable')
  await clipboard.writeText(docLink(docId))
}
