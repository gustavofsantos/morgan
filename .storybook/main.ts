import react from '@vitejs/plugin-react'
import type { StorybookConfig } from '@storybook/react-vite'

// Stories live next to the components they show (`Foo.stories.tsx`) and run against the in-memory
// client with the sample shop (frontend/client/src/sample.ts), the same data as `pnpm web`.
const config: StorybookConfig = {
  stories: ['../frontend/app/src/**/*.mdx', '../frontend/app/src/**/*.stories.tsx'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  framework: '@storybook/react-vite',
  core: { disableTelemetry: true },
  viteFinal: (vite) => ({ ...vite, plugins: [...(vite.plugins ?? []), react()] }),
}

export default config
