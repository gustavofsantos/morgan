import { afterEach, describe, expect, it, vi } from 'vitest'
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { blobUrl, readBlob } from './blobs'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  isTauri: vi.fn(() => true),
  convertFileSrc: vi.fn((path: string, protocol: string) => `${protocol}://localhost/${path}`),
}))

const HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

afterEach(() => vi.clearAllMocks())

describe('blobs', () => {
  it('loads a blob from the morgan-blob protocol inside the app', async () => {
    expect(await blobUrl(HASH)).toBe(`morgan-blob://localhost/${HASH}`)
    expect(convertFileSrc).toHaveBeenCalledWith(HASH, 'morgan-blob')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('refuses anything that is not a blob hash', async () => {
    await expect(blobUrl('../morgan.sqlite3')).rejects.toThrow('is not a blob hash')
    await expect(blobUrl(HASH.toUpperCase())).rejects.toThrow('is not a blob hash')
  })

  it('reads the bytes through the core outside the app', async () => {
    vi.mocked(isTauri).mockReturnValue(false)
    vi.mocked(invoke).mockResolvedValue({ hash: HASH, size: 3, mime: 'text/csv', name: 'price-sheet.csv', createdAt: 1, data: 'YSxi' })
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:price-sheet')
    expect(await blobUrl(HASH)).toBe('blob:price-sheet')
    const blob = created.mock.calls[0][0] as Blob
    expect(blob.type).toBe('text/csv')
    expect(await blob.text()).toBe('a,b')
    expect((await readBlob(HASH)).name).toBe('price-sheet.csv')
    expect(invoke).toHaveBeenCalledWith('read_blob', { hash: HASH })
  })
})
