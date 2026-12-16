import { composeStories, setProjectAnnotations } from '@storybook/react-vite'
import { cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import preview from '../../../../.storybook/preview'

setProjectAnnotations(preview)

afterEach(() => {
  // cleanup() unmounts every story, portals included. Wiping document.body here too would remove a portal
  // container that React still holds, and the next story's unmount would throw.
  cleanup()
  globalThis.history.replaceState(null, '', '/')
})

type Stories = Parameters<typeof composeStories>[0]
type Runnable = { run: () => Promise<void> }
const files = import.meta.glob<Stories>('../**/*.stories.tsx', { eager: true })
const storiesOf = (module: Stories): [string, Runnable][] => Object.entries(composeStories(module))

// Every story renders and its play function passes, so the catalogue cannot rot unseen.
describe.each(Object.entries(files))('%s', (_file, module) => {
  it.each(storiesOf(module))('%s', async (_name, story) => {
    await story.run()
    expect(document.body.childElementCount).toBeGreaterThan(0)
  })
})
