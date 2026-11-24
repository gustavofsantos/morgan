import { describe, expect, it, vi } from 'vitest'
import { copyDocLink, DOC_LINK_PREFIX, docLink } from './docLink'

describe('document links (#191)', () => {
  it('builds morgan://doc/<id>, the form the core resolves', () => {
    expect(DOC_LINK_PREFIX).toBe('morgan://doc/')
    expect(docLink('launch-checklist')).toBe('morgan://doc/launch-checklist')
  })

  it('writes the link to the clipboard', async () => {
    const writeText = vi.fn(async () => undefined)
    await copyDocLink('returns-policy', { writeText })
    expect(writeText).toHaveBeenCalledWith('morgan://doc/returns-policy')
  })

  it('rejects when there is no clipboard', async () => {
    vi.stubGlobal('navigator', {})
    await expect(copyDocLink('glossary')).rejects.toThrow('clipboard unavailable')
    vi.unstubAllGlobals()
  })
})
