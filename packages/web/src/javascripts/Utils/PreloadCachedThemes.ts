import { DescriptorRecord, FindNativeTheme, namespacedKey, RawStorageKey, ValueModesKeys } from '@standardnotes/snjs'
import { CachedThemesKey } from '@standardnotes/ui-services'

function parseStoredValue<T>(key: string): T | undefined {
  const value = localStorage.getItem(key)
  return value ? JSON.parse(value) : undefined
}

/**
 * ThemeManager can only activate the cached themes once storage is ready, which is after the page was first painted in
 * the default light colors. This adds their stylesheets while the document head is still being parsed. ThemeManager
 * finds each link by its id and takes it over. A link that fails before that is removed, so that ThemeManager adds its
 * own. Third-party themes are left to ThemeManager.
 */
export function preloadCachedThemes(): void {
  try {
    const descriptors = parseStoredValue<DescriptorRecord>(RawStorageKey.DescriptorRecord) ?? {}
    const workspace = Object.values(descriptors).find((descriptor) => descriptor.primary)
    if (!workspace) {
      return
    }

    const storage = parseStoredValue<{
      [ValueModesKeys.Nonwrapped]?: { [CachedThemesKey]?: { identifier?: string }[] }
    }>(namespacedKey(workspace.identifier, RawStorageKey.StorageObject))

    for (const { identifier } of storage?.nonwrapped?.[CachedThemesKey] ?? []) {
      const theme = identifier ? FindNativeTheme(identifier) : undefined
      if (!theme) {
        continue
      }

      const link = document.createElement('link')
      link.id = theme.identifier
      link.rel = 'stylesheet'
      link.media = 'screen,print'
      link.href = `${window.location.origin}/components/assets/${theme.identifier}/${theme.index_path}`
      link.setAttribute('blocking', 'render')
      link.onerror = () => link.remove()
      document.head.appendChild(link)
    }
  } catch (error) {
    console.error('Failed to preload cached themes', error)
  }
}
