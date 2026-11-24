// The item that should take the caret when a todo list first shows (#167): a post-it that just
// became a list asks for its first item, and the list's view takes the request once, when it starts.
const pending = new Map<string, string>()

/** Asks for the caret in `itemId` the next time the list `contentId` is shown. */
export const requestItemFocus = (contentId: string, itemId: string): void => {
  pending.set(contentId, itemId)
}

/** The item waiting for the caret, if any; asking clears it. */
export function takeItemFocus(contentId: string): string | null {
  const itemId = pending.get(contentId) ?? null
  pending.delete(contentId)
  return itemId
}
