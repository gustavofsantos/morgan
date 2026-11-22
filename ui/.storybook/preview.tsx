import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import type { Preview } from '@storybook/react-vite'
import '../src/index.css'
import { LazyMotion, MotionConfig, domAnimation } from '../src/motion'
import { resetFakeCore } from '../src/stories/fakeTransport'

const preview: Preview = {
  parameters: {
    layout: 'fullscreen',
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
    options: { storySort: { order: ['Foundations', 'Screens', 'Board', 'Session', 'Tags', 'Settings'] } },
    a11y: { test: 'todo' },
  },
  // A story starts from a fresh fake core; `parameters.core` seeds it (see fakeTransport.ts).
  loaders: [({ parameters }) => { resetFakeCore(parameters.core) }],
  decorators: [
    (Story) => (
      <MotionConfig reducedMotion="user">
        <LazyMotion features={domAnimation} strict>
          <Story />
        </LazyMotion>
      </MotionConfig>
    ),
  ],
}

export default preview
