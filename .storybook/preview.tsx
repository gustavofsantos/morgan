import type { Preview } from '@storybook/react-vite'

// The fonts and styles, as the app loads them.
import '../frontend/app/src/index'
import { loadShop } from '../frontend/app/src/stories/shop'

const preview: Preview = {
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    options: { storySort: { order: ['Introdução', 'Fundamentos', 'Telas', 'Whiteboard', 'Taskboard', 'Painéis', 'Peças'] } },
    a11y: { test: 'todo' },
    backgrounds: { disable: true },
  },
  // Every story gets a fresh sample shop in `loaded.shop` (see stories/shop.ts).
  loaders: [async () => ({ shop: await loadShop() })],
}

export default preview
