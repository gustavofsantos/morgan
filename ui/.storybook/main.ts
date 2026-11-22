import { fileURLToPath } from 'node:url'
import type { StorybookConfig } from '@storybook/react-vite'

const fakeTransport = fileURLToPath(new URL('../src/stories/fakeTransport.ts', import.meta.url))
const realTransport = fileURLToPath(new URL('../src/transport.ts', import.meta.url))

// Stories live next to the components they show (`Foo.stories.tsx`), so a prototype built here is
// already the production source. The only difference from the app is the core: the Tauri transport
// is swapped for an in-memory one (src/stories/fakeTransport.ts).
const config: StorybookConfig = {
  stories: ['../src/**/*.mdx', '../src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  framework: '@storybook/react-vite',
  core: { disableTelemetry: true },
  viteFinal: (viteConfig) => ({
    ...viteConfig,
    plugins: [
      ...(viteConfig.plugins ?? []),
      {
        name: 'morgan-fake-transport',
        enforce: 'pre',
        async resolveId(source, importer, options) {
          if (!/(^|\/)transport(\.ts)?$/.test(source) || source.startsWith('@')) return null
          const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
          return resolved?.id === realTransport ? fakeTransport : null
        },
      },
    ],
  }),
}

export default config
