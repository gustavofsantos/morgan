import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AssistantMarkdown } from './AssistantMarkdown'

afterEach(cleanup)

describe('assistant Markdown', () => {
  it('renders an unfinished code fence during streaming and a table once the reply completes', () => {
    const partial = '## Checkout steps\n\n```tsx\n<GuestOption />'
    const { rerender } = render(<AssistantMarkdown text={partial} streaming />)
    expect(screen.getByRole('heading', { name: 'Checkout steps' })).toBeTruthy()
    expect(screen.getByText('<GuestOption />').closest('pre')).toBeTruthy()

    const completed = partial + '\n```\n\n| Stage | Status |\n| --- | --- |\n| Guest checkout | Ready |'
    rerender(<AssistantMarkdown text={completed} />)
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByRole('cell', { name: 'Ready' })).toBeTruthy()
  })

  it('renders web links and displays image descriptions without creating image elements', () => {
    render(<AssistantMarkdown text={'[Checkout guide](https://example.com/checkout)\n\n![Guest checkout form](https://example.com/checkout.png)\n\n<div>Raw HTML</div>'} />)
    expect(screen.getByRole('link', { name: 'Checkout guide' }).getAttribute('href')).toBe('https://example.com/checkout')
    expect(screen.getByText('Guest checkout form')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('Raw HTML')).toBeNull()
  })
})
