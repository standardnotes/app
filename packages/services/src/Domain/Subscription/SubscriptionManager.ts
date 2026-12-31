import { SessionEvent } from './../Session/SessionEvent'
import { StorageKey } from './../Storage/StorageKeys'
import { ApplicationStage } from './../Application/ApplicationStage'
import { StorageServiceInterface } from './../Storage/StorageServiceInterface'
import { InternalEventInterface } from './../Internal/InternalEventInterface'
import { SessionsClientInterface } from './../Session/SessionsClientInterface'
import { SubscriptionName } from '@standardnotes/common'
import { convertTimestampToMilliseconds } from '@standardnotes/utils'
import { ApplicationEvent } from './../Event/ApplicationEvent'
import { InternalEventHandlerInterface } from './../Internal/InternalEventHandlerInterface'
import { Invitation } from '@standardnotes/models'
import { SubscriptionApiServiceInterface } from '@standardnotes/api'
import { InternalEventBusInterface } from '../Internal/InternalEventBusInterface'
import { AbstractService } from '../Service/AbstractService'
import { SubscriptionManagerInterface } from './SubscriptionManagerInterface'
import { AppleIAPReceipt } from './AppleIAPReceipt'
import {
  AvailableSubscriptions,
  getErrorFromErrorResponse,
  isErrorResponse,
  Subscription,
} from '@standardnotes/responses'
import { SubscriptionManagerEvent } from './SubscriptionManagerEvent'
import { ApplicationStageChangedEventPayload } from '../Event/ApplicationStageChangedEventPayload'
import { IsApplicationUsingThirdPartyHost } from '../UseCase/IsApplicationUsingThirdPartyHost'
import { c } from 'ttag'

const ExpiredSubscriptionCheckInterval = 60_000
const MaxExpiredSubscriptionRefreshDelay = 60 * 60_000

export class SubscriptionManager
  extends AbstractService<SubscriptionManagerEvent>
  implements SubscriptionManagerInterface, InternalEventHandlerInterface
{
  private onlineSubscription?: Subscription
  private availableSubscriptions?: AvailableSubscriptions | undefined

  private expiredSubscriptionCheckInterval?: ReturnType<typeof setInterval>
  private expiredSubscriptionRefreshDelay = ExpiredSubscriptionCheckInterval
  private nextExpiredSubscriptionRefreshAt = 0

  constructor(
    private subscriptionApiService: SubscriptionApiServiceInterface,
    private sessions: SessionsClientInterface,
    private storage: StorageServiceInterface,
    private isApplicationUsingThirdPartyHostUseCase: IsApplicationUsingThirdPartyHost,
    protected override internalEventBus: InternalEventBusInterface,
  ) {
    super(internalEventBus)
  }

  override deinit(): void {
    clearInterval(this.expiredSubscriptionCheckInterval)
    this.expiredSubscriptionCheckInterval = undefined

    super.deinit()
  }

  async handleEvent(event: InternalEventInterface): Promise<void> {
    switch (event.type) {
      case ApplicationEvent.Launched: {
        void this.fetchOnlineSubscription()
        this.beginExpiredSubscriptionCheckTimer()

        const isThirdPartyHostUsedOrError = this.isApplicationUsingThirdPartyHostUseCase.execute()
        if (isThirdPartyHostUsedOrError.isFailed()) {
          break
        }
        const isThirdPartyHostUsed = isThirdPartyHostUsedOrError.getValue()
        if (!isThirdPartyHostUsed) {
          void this.fetchAvailableSubscriptions()
        }
        break
      }

      case ApplicationEvent.UserRolesChanged:
      case SessionEvent.Restored:
      case ApplicationEvent.SignedIn:
        void this.fetchOnlineSubscription()
        break

      case ApplicationEvent.ApplicationStageChanged: {
        const stage = (event.payload as ApplicationStageChangedEventPayload).stage
        if (stage === ApplicationStage.StorageDecrypted_09) {
          this.loadSubscriptionFromStorage()
        }
      }
    }
  }

  loadSubscriptionFromStorage(): void {
    this.onlineSubscription = this.storage.getValue(StorageKey.Subscription)
    void this.notifyEvent(SubscriptionManagerEvent.DidFetchSubscription)
  }

  hasOnlineSubscription(): boolean {
    return this.onlineSubscription != undefined
  }

  getOnlineSubscription(): Subscription | undefined {
    return this.onlineSubscription
  }

  getAvailableSubscriptions(): AvailableSubscriptions | undefined {
    return this.availableSubscriptions
  }

  get userSubscriptionName(): string {
    if (!this.onlineSubscription) {
      throw new Error('Attempting to get subscription name without a subscription.')
    }

    if (
      this.availableSubscriptions &&
      this.availableSubscriptions[this.onlineSubscription.planName as SubscriptionName]
    ) {
      return this.availableSubscriptions[this.onlineSubscription.planName as SubscriptionName].name
    }

    return ''
  }

  get userSubscriptionExpirationDate(): Date | undefined {
    if (!this.onlineSubscription) {
      return undefined
    }

    return new Date(convertTimestampToMilliseconds(this.onlineSubscription.endsAt))
  }

  get isUserSubscriptionExpired(): boolean {
    if (!this.onlineSubscription) {
      throw new Error('Attempting to check subscription expiration without a subscription.')
    }

    if (!this.userSubscriptionExpirationDate) {
      return false
    }

    return this.userSubscriptionExpirationDate.getTime() < new Date().getTime()
  }

  get isUserSubscriptionCanceled(): boolean {
    if (!this.onlineSubscription) {
      throw new Error('Attempting to check subscription expiration without a subscription.')
    }

    return this.onlineSubscription.cancelled
  }

  async acceptInvitation(inviteUuid: string): Promise<{ success: true } | { success: false; message: string }> {
    try {
      const result = await this.subscriptionApiService.acceptInvite(inviteUuid)

      if (isErrorResponse(result)) {
        return { success: false, message: getErrorFromErrorResponse(result).message }
      }

      return result.data
    } catch {
      return {
        success: false,
        message: c('B7.FilesSubscriptionHelp.Subscription.Error').t`Could not accept invitation.`,
      }
    }
  }

  async listSubscriptionInvitations(): Promise<Invitation[]> {
    try {
      const result = await this.subscriptionApiService.listInvites()

      if (isErrorResponse(result)) {
        return []
      }

      return result.data.invitations ?? []
    } catch {
      return []
    }
  }

  async inviteToSubscription(inviteeEmail: string): Promise<boolean> {
    try {
      const result = await this.subscriptionApiService.invite(inviteeEmail)

      if (isErrorResponse(result)) {
        return false
      }

      return result.data.success === true
    } catch {
      return false
    }
  }

  async cancelInvitation(inviteUuid: string): Promise<boolean> {
    try {
      const result = await this.subscriptionApiService.cancelInvite(inviteUuid)

      if (isErrorResponse(result)) {
        return false
      }

      return result.data.success === true
    } catch {
      return false
    }
  }

  public async fetchOnlineSubscription(): Promise<void> {
    if (!this.sessions.isSignedIn()) {
      return
    }

    try {
      const result = await this.subscriptionApiService.getUserSubscription({ userUuid: this.sessions.userUuid })

      if (isErrorResponse(result)) {
        return
      }

      const subscription = result.data.subscription

      this.handleReceivedOnlineSubscriptionFromServer(subscription)
    } catch (error) {
      void error
    }
  }

  /**
   * A renewal changes the subscription's end date but not necessarily the user's roles, so it may not trigger any
   * of the events that refetch the subscription. The current time is checked on an interval, rather than scheduling
   * a single timeout for the end date, so that this also works after the device wakes from sleep.
   */
  private beginExpiredSubscriptionCheckTimer(): void {
    clearInterval(this.expiredSubscriptionCheckInterval)

    this.expiredSubscriptionCheckInterval = setInterval(() => {
      void this.refreshSubscriptionIfExpired()
    }, ExpiredSubscriptionCheckInterval)
  }

  private async refreshSubscriptionIfExpired(): Promise<void> {
    if (!this.onlineSubscription || !this.isUserSubscriptionExpired) {
      this.expiredSubscriptionRefreshDelay = ExpiredSubscriptionCheckInterval
      this.nextExpiredSubscriptionRefreshAt = 0
      return
    }

    if (!this.sessions.isSignedIn() || Date.now() < this.nextExpiredSubscriptionRefreshAt) {
      return
    }

    this.nextExpiredSubscriptionRefreshAt = Date.now() + this.expiredSubscriptionRefreshDelay
    this.expiredSubscriptionRefreshDelay = Math.min(
      this.expiredSubscriptionRefreshDelay * 2,
      MaxExpiredSubscriptionRefreshDelay,
    )

    try {
      const result = await this.subscriptionApiService.getUserSubscription({ userUuid: this.sessions.userUuid })

      const wasDeinitialized = this.expiredSubscriptionCheckInterval === undefined
      if (wasDeinitialized || isErrorResponse(result)) {
        return
      }

      const subscription = result.data.subscription
      const isRenewed = subscription && convertTimestampToMilliseconds(subscription.endsAt) > Date.now()

      /**
       * The renewal may not have been processed by the server yet. Only a renewed subscription is applied, since
       * notifying observers of one that is still expired could make an editor read-only while it's being used.
       */
      if (isRenewed) {
        this.handleReceivedOnlineSubscriptionFromServer(subscription)
      }
    } catch (error) {
      void error
    }
  }

  private handleReceivedOnlineSubscriptionFromServer(subscription: Subscription | undefined): void {
    this.onlineSubscription = subscription

    this.storage.setValue(StorageKey.Subscription, subscription)

    void this.notifyEvent(SubscriptionManagerEvent.DidFetchSubscription)
  }

  async fetchAvailableSubscriptions(): Promise<void> {
    try {
      const response = await this.subscriptionApiService.getAvailableSubscriptions()

      if (isErrorResponse(response)) {
        return
      }

      this.availableSubscriptions = response.data
    } catch (error) {
      void error
    }
  }

  async confirmAppleIAP(
    params: AppleIAPReceipt,
    subscriptionToken: string,
  ): Promise<{ success: true } | { success: false; message: string }> {
    try {
      const result = await this.subscriptionApiService.confirmAppleIAP({
        ...params,
        subscription_token: subscriptionToken,
      })

      if (isErrorResponse(result)) {
        return { success: false, message: getErrorFromErrorResponse(result).message }
      }

      return result.data
    } catch {
      return { success: false, message: c('B7.FilesSubscriptionHelp.Subscription.Error').t`Could not confirm IAP.` }
    }
  }
}
