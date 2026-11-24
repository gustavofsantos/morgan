import { describe, expect, it } from 'vitest'
import { themeFrom } from './loadSurface'

describe('the terminal theme', () => {
  it('reads its colours from the CSS tokens, so the theme owns them', () => {
    const element = document.createElement('div')
    element.style.setProperty('--terminal-bg', '#18181b')
    element.style.setProperty('--terminal-fg', '#e4e4e7')
    element.style.setProperty('--terminal-bright-red', '#fca5a5')
    document.body.append(element)
    expect(themeFrom(element)).toEqual({ background: '#18181b', foreground: '#e4e4e7', brightRed: '#fca5a5' })
    element.remove()
  })

  it('leaves a colour to xterm.js when the token is missing', () => {
    expect(themeFrom(document.createElement('div'))).toEqual({})
  })
})
