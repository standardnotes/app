/**
 * @jest-environment jsdom
 */

import {
  ApplicationEvent,
  ComponentManagerInterface,
  InternalEventBusInterface,
  PreferenceServiceInterface,
} from '@standardnotes/services'
import { NativeFeatureIdentifier } from '@standardnotes/features'
import { WebApplicationInterface } from '../WebApplication/WebApplicationInterface'
import { ThemeManager } from './ThemeManager'

const DarkTheme = NativeFeatureIdentifier.TYPES.DarkTheme
const DarkThemeUrl = 'http://localhost/components/assets/dark/index.css'

describe('ThemeManager', () => {
  let themeManager: ThemeManager

  const themeLinks = () => Array.from(document.head.querySelectorAll('link'))

  const fail = (link: HTMLLinkElement) => link.dispatchEvent(new Event('error'))

  beforeEach(() => {
    jest.useFakeTimers()
    document.head.innerHTML = '<meta name="theme-color" content="#ffffff">'
    document.documentElement.style.removeProperty('--sn-stylekit-background-color')

    const application = {
      items: {},
      componentManager: { urlForFeature: () => DarkThemeUrl },
      getValue: () => [{ identifier: DarkTheme }],
      removeValue: () => Promise.resolve(),
      isNativeMobileWeb: () => false,
      isStarted: () => false,
      addEventObserver: () => () => undefined,
    } as unknown as WebApplicationInterface

    themeManager = new ThemeManager(
      application,
      { getLocalValue: () => false } as unknown as PreferenceServiceInterface,
      {} as ComponentManagerInterface,
      {} as InternalEventBusInterface,
    )
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('requests the stylesheet of a cached theme again after it failed to load', async () => {
    await themeManager.onAppEvent(ApplicationEvent.StorageReady)
    const [failedLink] = themeLinks()

    fail(failedLink)
    jest.advanceTimersByTime(1_000)

    const links = themeLinks()
    expect(links).toHaveLength(1)
    expect(links[0]).not.toBe(failedLink)
    expect(links[0].id).toBe(DarkTheme)
    expect(links[0].rel).toBe('stylesheet')
    expect(links[0].href).toBe(DarkThemeUrl)
  })

  it('doubles the delay after each failure, up to 30 seconds', async () => {
    await themeManager.onAppEvent(ApplicationEvent.StorageReady)

    for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      const [failedLink] = themeLinks()
      fail(failedLink)

      jest.advanceTimersByTime(delay - 1)
      expect(themeLinks()[0]).toBe(failedLink)

      jest.advanceTimersByTime(1)
      expect(themeLinks()[0]).not.toBe(failedLink)
      expect(themeLinks()).toHaveLength(1)
    }
  })

  it('applies the theme once a retry loads', async () => {
    await themeManager.onAppEvent(ApplicationEvent.StorageReady)
    fail(themeLinks()[0])
    jest.advanceTimersByTime(1_000)
    const [link] = themeLinks()

    document.documentElement.style.setProperty('--sn-stylekit-background-color', '#0f1011')
    link.dispatchEvent(new Event('load'))
    jest.advanceTimersByTime(60_000)

    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#0f1011')
    expect(themeLinks()).toHaveLength(1)
    expect(themeLinks()[0]).toBe(link)
  })

  it('does not retry a theme that was deactivated', async () => {
    await themeManager.onAppEvent(ApplicationEvent.StorageReady)
    fail(themeLinks()[0])

    await themeManager.onAppEvent(ApplicationEvent.SignedOut)
    jest.advanceTimersByTime(60_000)

    expect(themeLinks()).toEqual([])
  })

  it('retries a stylesheet that was already on the page', async () => {
    const preloadedLink = document.createElement('link')
    preloadedLink.id = DarkTheme
    preloadedLink.rel = 'stylesheet'
    preloadedLink.href = DarkThemeUrl
    document.head.appendChild(preloadedLink)

    await themeManager.onAppEvent(ApplicationEvent.StorageReady)
    expect(themeLinks()).toHaveLength(1)
    expect(themeLinks()[0]).toBe(preloadedLink)

    fail(preloadedLink)
    jest.advanceTimersByTime(1_000)

    const links = themeLinks()
    expect(links).toHaveLength(1)
    expect(links[0]).not.toBe(preloadedLink)
    expect(links[0].href).toBe(DarkThemeUrl)
  })
})
