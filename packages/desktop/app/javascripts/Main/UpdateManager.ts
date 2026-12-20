import { compareVersions } from 'compare-versions'
import { autoUpdater as nativeAutoUpdater, BrowserWindow, dialog, shell } from 'electron'
import electronLog from 'electron-log'
import { autoUpdater } from 'electron-updater'
import { action, computed, makeObservable, observable } from 'mobx'
import { MessageType } from '../../../test/TestIpcMessage'
import { AppState } from '../../AppState'
import { MessageToWebApp } from '../Shared/IpcMessages'
import { StoreKeys } from './Store/StoreKeys'
import { updates as str } from './Strings'
import { autoUpdatingAvailable } from './Types/Constants'
import { isMac } from './Types/Platforms'
import { handleTestMessage } from './Utils/Testing'
import { isTesting } from './Utils/Utils'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function logError(...message: any) {
  console.error('updateManager:', ...message)
}

if (isTesting()) {
  // eslint-disable-next-line no-var
  var notifiedStateUpdate = false
}

export class UpdateState {
  latestVersion: string | null = null
  enableAutoUpdate: boolean
  checkingForUpdate = false
  downloadingUpdate = false
  /** True once the update can be installed right away, not merely once its file has been downloaded. */
  autoUpdateDownloaded = false
  lastCheck: Date | null = null

  constructor(private appState: AppState) {
    this.enableAutoUpdate = autoUpdatingAvailable && appState.store.get(StoreKeys.EnableAutoUpdate)
    makeObservable(this, {
      latestVersion: observable,
      enableAutoUpdate: observable,
      checkingForUpdate: observable,
      downloadingUpdate: observable,
      autoUpdateDownloaded: observable,
      lastCheck: observable,

      updateNeeded: computed,

      toggleAutoUpdate: action,
      setCheckingForUpdate: action,
      setDownloadingUpdate: action,
      autoUpdateHasBeenDownloaded: action,
      autoUpdateFailed: action,
      checkedForUpdate: action,
    })

    if (isTesting()) {
      handleTestMessage(MessageType.UpdateState, () => ({
        lastCheck: this.lastCheck,
      }))
    }
  }

  get updateNeeded(): boolean {
    if (this.latestVersion) {
      return compareVersions(this.latestVersion, this.appState.version) === 1
    } else {
      return false
    }
  }

  toggleAutoUpdate(): void {
    this.enableAutoUpdate = !this.enableAutoUpdate
    this.appState.store.set(StoreKeys.EnableAutoUpdate, this.enableAutoUpdate)
  }

  setCheckingForUpdate(checking: boolean): void {
    this.checkingForUpdate = checking
  }

  setDownloadingUpdate(downloading: boolean): void {
    this.downloadingUpdate = downloading
  }

  autoUpdateHasBeenDownloaded(version: string | null): void {
    this.downloadingUpdate = false
    this.autoUpdateDownloaded = true
    this.latestVersion = version
  }

  /** Allows the update to be checked for and downloaded again. */
  autoUpdateFailed(): void {
    this.downloadingUpdate = false
    this.autoUpdateDownloaded = false
  }

  checkedForUpdate(latestVersion: string | null): void {
    this.lastCheck = new Date()
    this.latestVersion = latestVersion
  }
}

let updatesSetup = false

export function setupUpdates(window: BrowserWindow, appState: AppState): void {
  if (!autoUpdatingAvailable) {
    return
  }
  if (updatesSetup) {
    throw Error('Already set up updates.')
  }
  const { store } = appState

  autoUpdater.logger = electronLog

  const updateState = appState.updates

  const updateIsReadyToInstall = (version: string | null) => {
    updateState.autoUpdateHasBeenDownloaded(version)
    if (!window.isDestroyed()) {
      window.webContents.send(MessageToWebApp.UpdateAvailable, null)
    }
  }

  if (isMac()) {
    /**
     * On macOS, electron-updater emits 'update-downloaded' before handing the
     * file over to Squirrel.Mac, which still has to unpack and verify it.
     * Nothing can be installed until Squirrel.Mac emits its own event.
     */
    nativeAutoUpdater.on('update-downloaded', () => updateIsReadyToInstall(updateState.latestVersion))
  } else {
    autoUpdater.on('update-downloaded', (info: { version?: string }) => updateIsReadyToInstall(info.version || null))
  }

  /**
   * Emitted on all platforms when quitting to install an update. On macOS,
   * windows are closed before the app's 'before-quit' event, so the main window
   * has to be told to actually close instead of hiding.
   */
  nativeAutoUpdater.on('before-quit-for-update', () => {
    appState.willQuitApp = true
  })

  autoUpdater.on('error', (...error) => {
    logError(...error)
    updateState.autoUpdateFailed()
  })
  autoUpdater.on(MessageToWebApp.UpdateAvailable, (info: { version?: string }) => {
    updateState.checkedForUpdate(info.version || null)
    if (updateState.enableAutoUpdate) {
      const canUpdate = updateState.enableAutoUpdate
      autoUpdater.autoInstallOnAppQuit = canUpdate
      autoUpdater.autoDownload = canUpdate
    }
    updateState.setDownloadingUpdate(autoUpdater.autoDownload)
  })
  autoUpdater.on('update-not-available', (info: { version?: string }) => {
    updateState.checkedForUpdate(info.version || null)
  })

  updatesSetup = true

  if (isTesting()) {
    handleTestMessage(MessageType.AutoUpdateEnabled, () => store.get(StoreKeys.EnableAutoUpdate))
    handleTestMessage(MessageType.CheckForUpdate, () => checkForUpdate(appState, updateState))
    // eslint-disable-next-line block-scoped-var
    handleTestMessage(MessageType.UpdateManagerNotifiedStateChange, () => notifiedStateUpdate)
  } else {
    void checkForUpdate(appState, updateState)
  }
}

export function openChangelog(state: UpdateState): void {
  const url = 'https://github.com/standardnotes/app/releases'
  const latestVersion = state.latestVersion
  if (latestVersion) {
    const tagPath = `tag/%40standardnotes%2Fdesktop%40${latestVersion}`
    void shell.openExternal(`${url}/${tagPath}`)
  } else {
    void shell.openExternal(url)
  }
}

export async function showUpdateInstallationDialog(parentWindow: BrowserWindow, appState: AppState): Promise<void> {
  if (!appState.updates.latestVersion) {
    return
  }

  const result = await dialog.showMessageBox(parentWindow, {
    type: 'info',
    title: str().updateReady.title,
    message: str().updateReady.message(appState.updates.latestVersion),
    buttons: [str().updateReady.installLater, str().updateReady.quitAndInstall],
    cancelId: 0,
  })

  const buttonIndex = result.response
  if (buttonIndex === 1) {
    autoUpdater.quitAndInstall(false)
  }
}

function showUpdateProgressDialog(appState: AppState, state: UpdateState): void {
  const window = appState.windowState?.window
  if (state.autoUpdateDownloaded && window) {
    void showUpdateInstallationDialog(window, appState)
  } else if (state.latestVersion) {
    void dialog.showMessageBox({
      title: str().finishedChecking.title,
      message: str().finishedChecking.updateAvailable(state.latestVersion),
    })
  }
}

export async function checkForUpdate(appState: AppState, state: UpdateState, userTriggered = false): Promise<void> {
  if (!autoUpdatingAvailable) {
    return
  }

  /**
   * Checking again would download or prepare the same update a second time,
   * which breaks the one that is in progress or waiting to be installed.
   */
  if (state.downloadingUpdate || state.autoUpdateDownloaded) {
    if (userTriggered) {
      showUpdateProgressDialog(appState, state)
    }
    return
  }

  if (state.enableAutoUpdate || userTriggered) {
    state.setCheckingForUpdate(true)

    try {
      /**
       * Not using checkForUpdatesAndNotify(), since on macOS it announces that
       * the update is ready before it can be installed.
       */
      const result = await autoUpdater.checkForUpdates()

      if (!result) {
        return
      }

      state.checkedForUpdate(result.updateInfo.version)

      if (userTriggered) {
        let message
        if (state.updateNeeded && state.latestVersion) {
          message = str().finishedChecking.updateAvailable(state.latestVersion)
        } else {
          message = str().finishedChecking.noUpdateAvailable(appState.version)
        }

        void dialog.showMessageBox({
          title: str().finishedChecking.title,
          message,
        })
      }
    } catch (error) {
      if (userTriggered) {
        void dialog.showMessageBox({
          title: str().finishedChecking.title,
          message: str().finishedChecking.error(JSON.stringify(error)),
        })
      }
    } finally {
      state.setCheckingForUpdate(false)
    }
  }
}
