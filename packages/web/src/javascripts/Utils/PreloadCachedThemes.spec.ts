import { NativeFeatureIdentifier } from '@standardnotes/snjs'
import { preloadCachedThemes } from './PreloadCachedThemes'

const DarkTheme = NativeFeatureIdentifier.TYPES.DarkTheme

describe('preloadCachedThemes', () => {
  const cacheThemes = (workspaceIdentifier: string, cachedThemes: unknown[]) => {
    localStorage.setItem(
      `${workspaceIdentifier}-storage`,
      JSON.stringify({ wrapped: {}, nonwrapped: { cachedThemes } }),
    )
  }

  const preloadedThemes = () => Array.from(document.head.querySelectorAll('link')).map((link) => link.id)

  beforeEach(() => {
    localStorage.clear()
    document.head.innerHTML = ''
    localStorage.setItem(
      'descriptors',
      JSON.stringify({
        first: { identifier: 'first', label: 'First', primary: false },
        second: { identifier: 'second', label: 'Second', primary: true },
      }),
    )
  })

  it('adds the stylesheet of a cached native theme', () => {
    cacheThemes('second', [{ identifier: DarkTheme }])

    preloadCachedThemes()

    const link = document.getElementById(DarkTheme) as HTMLLinkElement
    expect(link.rel).toBe('stylesheet')
    expect(link.href).toBe(`${window.location.origin}/components/assets/${DarkTheme}/index.css`)
  })

  it('removes a stylesheet that fails to load', () => {
    cacheThemes('second', [{ identifier: DarkTheme }])
    preloadCachedThemes()

    document.getElementById(DarkTheme)?.dispatchEvent(new Event('error'))

    expect(preloadedThemes()).toEqual([])
  })

  it('only reads the primary workspace', () => {
    cacheThemes('first', [{ identifier: DarkTheme }])
    cacheThemes('second', [])

    preloadCachedThemes()

    expect(preloadedThemes()).toEqual([])
  })

  it('skips third-party and unknown themes', () => {
    cacheThemes('second', [
      { uuid: '123', content: {} },
      { identifier: 'com.example.unknown' },
      { identifier: DarkTheme },
    ])

    preloadCachedThemes()

    expect(preloadedThemes()).toEqual([DarkTheme])
  })

  it('adds nothing on a first visit', () => {
    localStorage.clear()

    preloadCachedThemes()

    expect(preloadedThemes()).toEqual([])
  })

  it('does not throw when the stored values cannot be parsed', () => {
    const logError = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    localStorage.setItem('descriptors', '{')

    expect(() => preloadCachedThemes()).not.toThrow()
    expect(logError).toHaveBeenCalled()
    expect(preloadedThemes()).toEqual([])
  })
})
