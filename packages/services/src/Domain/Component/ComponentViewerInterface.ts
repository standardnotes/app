import {
  ActionObserver,
  ComponentEventObserver,
  ComponentMessage,
  ComponentScrollState,
  UIFeature,
} from '@standardnotes/models'
import { FeatureStatus } from '../Feature/FeatureStatus'
import { ComponentViewerError } from './ComponentViewerError'
import { IframeComponentFeatureDescription, NativeFeatureIdentifier } from '@standardnotes/features'
import { Uuid } from '@standardnotes/domain-core'

export type CaretRestoration = { type: 'focus' } | { type: 'offset'; offset: number }

export interface ComponentViewerInterface {
  readonly identifier: string
  readonly lockReadonly: boolean
  readonly sessionKey?: string

  get url(): string
  get componentUniqueIdentifier(): NativeFeatureIdentifier | Uuid

  getComponentOrFeatureItem(): UIFeature<IframeComponentFeatureDescription>

  destroy(): void
  setReadonly(readonly: boolean): void
  getFeatureStatus(): FeatureStatus
  shouldRender(): boolean
  getError(): ComponentViewerError | undefined
  setWindow(window: Window): void
  addEventObserver(observer: ComponentEventObserver): () => void
  addActionObserver(observer: ActionObserver): () => void
  getCaretOffset(): number | undefined
  setCaretRestoration(restoration: () => CaretRestoration | undefined): void
  addScrollStateObserver(observer: (state: ComponentScrollState) => void): () => void
  /** Tells the component that the host scrolls it to the end on the shortcut, so it can cancel its own handling */
  setHandlesScrollToEndShortcut(handles: () => boolean): void
  requestScrollToEnd(options: { moveCaret: boolean }): void
  postActiveThemes(): void
  postLocale(locale: string): void
  handleMessage(message: ComponentMessage): void
}
