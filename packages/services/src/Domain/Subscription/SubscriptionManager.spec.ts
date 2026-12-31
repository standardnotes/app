import { ApplicationStage } from './../Application/ApplicationStage'
import { SessionEvent } from './../Session/SessionEvent'
import { ApplicationEvent } from './../Event/ApplicationEvent'
import { StorageServiceInterface } from './../Storage/StorageServiceInterface'
import { SessionsClientInterface } from './../Session/SessionsClientInterface'
import { SubscriptionApiServiceInterface } from '@standardnotes/api'
import { Invitation } from '@standardnotes/models'
import { Subscription } from '@standardnotes/responses'
import { InternalEventBusInterface } from '..'
import { SubscriptionManager } from './SubscriptionManager'
import { SubscriptionManagerEvent } from './SubscriptionManagerEvent'
import { IsApplicationUsingThirdPartyHost } from '../UseCase/IsApplicationUsingThirdPartyHost'
import { Result } from '@standardnotes/domain-core'

describe('SubscriptionManager', () => {
  let subscriptionApiService: SubscriptionApiServiceInterface
  let internalEventBus: InternalEventBusInterface
  let sessions: SessionsClientInterface
  let storage: StorageServiceInterface
  let isApplicationUsingThirdPartyHostUseCase: IsApplicationUsingThirdPartyHost

  const createManager = () => new SubscriptionManager(subscriptionApiService, sessions, storage, isApplicationUsingThirdPartyHostUseCase, internalEventBus)

  beforeEach(() => {
    subscriptionApiService = {} as jest.Mocked<SubscriptionApiServiceInterface>
    subscriptionApiService.cancelInvite = jest.fn()
    subscriptionApiService.acceptInvite = jest.fn()
    subscriptionApiService.invite = jest.fn()
    subscriptionApiService.listInvites = jest.fn()

    sessions = {} as jest.Mocked<SessionsClientInterface>
    sessions.isSignedIn = jest.fn().mockReturnValue(true)

    storage = {} as jest.Mocked<StorageServiceInterface>

    internalEventBus = {} as jest.Mocked<InternalEventBusInterface>
    internalEventBus.addEventHandler = jest.fn()
    internalEventBus.publish = jest.fn()

    isApplicationUsingThirdPartyHostUseCase = {} as jest.Mocked<IsApplicationUsingThirdPartyHost>
    isApplicationUsingThirdPartyHostUseCase.execute = jest.fn().mockReturnValue(Result.ok(false))
  })

  describe('event handling', () => {
    it('should fetch subscriptions when the application has launched', async () => {
      const manager = createManager()
      jest.spyOn(manager, 'fetchOnlineSubscription')
      jest.spyOn(manager, 'fetchAvailableSubscriptions')

      await manager.handleEvent({ type: ApplicationEvent.Launched, payload: {} })

      expect(manager.fetchOnlineSubscription).toHaveBeenCalledTimes(1)
      expect(manager.fetchAvailableSubscriptions).toHaveBeenCalledTimes(1)

      manager.deinit()
    })

    it('should fetch online subscription when user roles have changed', async () => {
      const manager = createManager()
      jest.spyOn(manager, 'fetchOnlineSubscription')

      await manager.handleEvent({ type: ApplicationEvent.UserRolesChanged, payload: {} })

      expect(manager.fetchOnlineSubscription).toHaveBeenCalledTimes(1)
    })

    it('should fetch online subscription when session is restored', async () => {
      const manager = createManager()
      jest.spyOn(manager, 'fetchOnlineSubscription')

      await manager.handleEvent({ type: SessionEvent.Restored, payload: {} })

      expect(manager.fetchOnlineSubscription).toHaveBeenCalledTimes(1)
    })

    it('should fetch online subscription when user has signed in', async () => {
      const manager = createManager()
      jest.spyOn(manager, 'fetchOnlineSubscription')

      await manager.handleEvent({ type: ApplicationEvent.SignedIn, payload: {} })

      expect(manager.fetchOnlineSubscription).toHaveBeenCalledTimes(1)
    })

    it('should handle stage change and notify event', async () => {
      const manager = createManager()
      jest.spyOn(manager, 'loadSubscriptionFromStorage')
      storage.getValue = jest.fn().mockReturnValue({})

      await manager.handleEvent({
        type: ApplicationEvent.ApplicationStageChanged,
        payload: { stage: ApplicationStage.StorageDecrypted_09 },
      })

      expect(manager.loadSubscriptionFromStorage).toHaveBeenCalled()
    })
  })

  describe('refreshing an expired subscription', () => {
    const Minute = 60_000
    const Day = 24 * 60 * Minute
    const now = new Date('2026-12-01T12:00:00.000Z').getTime()

    let manager: SubscriptionManager
    let observer: jest.Mock

    const createSubscription = (endsAt: number): Subscription => ({
      planName: 'PRO_PLAN',
      endsAt: endsAt * 1_000,
      createdAt: 0,
      updatedAt: 0,
      cancelled: false,
    })

    const serverReturns = (subscription: Subscription | undefined) => {
      subscriptionApiService.getUserSubscription = jest.fn().mockResolvedValue({ data: { subscription } })
    }

    const launch = async () => {
      await manager.handleEvent({ type: ApplicationEvent.Launched, payload: {} })
      await jest.advanceTimersByTimeAsync(0)
      manager.addEventObserver(observer)
    }

    beforeEach(() => {
      jest.useFakeTimers({ now })

      storage.setValue = jest.fn()
      subscriptionApiService.getAvailableSubscriptions = jest.fn().mockResolvedValue({ data: {} })
      observer = jest.fn()
      manager = createManager()
    })

    afterEach(() => {
      manager.deinit()
      jest.useRealTimers()
    })

    it('should pick up a renewal that happens while the application is open', async () => {
      serverReturns(createSubscription(now + 5 * Minute))
      await launch()

      const renewed = createSubscription(now + 365 * Day)
      serverReturns(renewed)
      await jest.advanceTimersByTimeAsync(7 * Minute)

      expect(manager.isUserSubscriptionExpired).toBe(false)
      expect(storage.setValue).toHaveBeenLastCalledWith(expect.anything(), renewed)
      expect(observer).toHaveBeenCalledTimes(1)
      expect(observer).toHaveBeenCalledWith(SubscriptionManagerEvent.DidFetchSubscription, undefined)
    })

    it('should keep checking if the renewal is delayed or a request fails', async () => {
      serverReturns(createSubscription(now - Minute))
      await launch()

      subscriptionApiService.getUserSubscription = jest.fn().mockRejectedValue(new Error('Offline'))
      await jest.advanceTimersByTimeAsync(2 * Minute)
      expect(subscriptionApiService.getUserSubscription).toHaveBeenCalled()
      expect(manager.isUserSubscriptionExpired).toBe(true)

      serverReturns(createSubscription(now + 365 * Day))
      await jest.advanceTimersByTimeAsync(10 * Minute)
      expect(manager.isUserSubscriptionExpired).toBe(false)
    })

    it('should not notify observers while the server still reports the subscription as expired', async () => {
      serverReturns(createSubscription(now + Minute))
      await launch()

      await jest.advanceTimersByTimeAsync(30 * Minute)

      expect(subscriptionApiService.getUserSubscription).toHaveBeenCalled()
      expect(manager.isUserSubscriptionExpired).toBe(true)
      expect(observer).not.toHaveBeenCalled()
    })

    it('should not make extra requests while the subscription is active', async () => {
      serverReturns(createSubscription(now + 365 * Day))
      await launch()

      await jest.advanceTimersByTimeAsync(Day)

      expect(subscriptionApiService.getUserSubscription).toHaveBeenCalledTimes(1)
    })

    it('should back off to at most one request per hour', async () => {
      serverReturns(createSubscription(now - Minute))
      await launch()
      await jest.advanceTimersByTimeAsync(Day)

      serverReturns(createSubscription(now - Minute))
      await jest.advanceTimersByTimeAsync(Day)

      const requests = (subscriptionApiService.getUserSubscription as jest.Mock).mock.calls.length
      expect(requests).toBeGreaterThanOrEqual(23)
      expect(requests).toBeLessThanOrEqual(24)
    })

    it('should stop checking when deinitialized', async () => {
      serverReturns(createSubscription(now - Minute))
      await launch()

      manager.deinit()
      await jest.advanceTimersByTimeAsync(Day)

      expect(subscriptionApiService.getUserSubscription).toHaveBeenCalledTimes(1)
    })
  })

  it('should invite user by email to a shared subscription', async () => {
    subscriptionApiService.invite = jest.fn().mockReturnValue({ data: { success: true } })

    expect(await createManager().inviteToSubscription('test@test.te')).toBeTruthy()
  })

  it('should not invite user by email if the api fails to do so', async () => {
    subscriptionApiService.invite = jest.fn().mockReturnValue({ data: { error: 'foobar' } })

    expect(await createManager().inviteToSubscription('test@test.te')).toBeFalsy()
  })

  it('should not invite user by email if the api throws an error', async () => {
    subscriptionApiService.invite = jest.fn().mockImplementation(() => {
      throw new Error('Oops')
    })

    expect(await createManager().inviteToSubscription('test@test.te')).toBeFalsy()
  })

  it('should cancel invite to a shared subscription', async () => {
    subscriptionApiService.cancelInvite = jest.fn().mockReturnValue({ data: { success: true } })

    expect(await createManager().cancelInvitation('1-2-3')).toBeTruthy()
  })

  it('should not cancel invite if the api fails to do so', async () => {
    subscriptionApiService.cancelInvite = jest.fn().mockReturnValue({ data: { error: 'foobar' } })

    expect(await createManager().cancelInvitation('1-2-3')).toBeFalsy()
  })

  it('should not cancel invite if the api throws an error', async () => {
    subscriptionApiService.cancelInvite = jest.fn().mockImplementation(() => {
      throw new Error('Oops')
    })

    expect(await createManager().cancelInvitation('1-2-3')).toBeFalsy()
  })

  it('should list invites to a shared subscription', async () => {
    const invitation = {
      uuid: '1-2-3',
    } as jest.Mocked<Invitation>
    subscriptionApiService.listInvites = jest.fn().mockReturnValue({ data: { invitations: [invitation] } })

    expect(await createManager().listSubscriptionInvitations()).toEqual([invitation])
  })

  it('should return an empty list of invites if the api fails to fetch them', async () => {
    subscriptionApiService.listInvites = jest.fn().mockReturnValue({ data: { error: 'foobar' } })

    expect(await createManager().listSubscriptionInvitations()).toEqual([])
  })

  it('should return an empty list of invites if the api throws an error', async () => {
    subscriptionApiService.listInvites = jest.fn().mockImplementation(() => {
      throw new Error('Oops')
    })

    expect(await createManager().listSubscriptionInvitations()).toEqual([])
  })

  it('should accept invite to a shared subscription', async () => {
    subscriptionApiService.acceptInvite = jest.fn().mockReturnValue({ data: { success: true } })

    expect(await createManager().acceptInvitation('1-2-3')).toEqual({ success: true })
  })

  it('should not accept invite if the api fails to do so', async () => {
    subscriptionApiService.acceptInvite = jest.fn().mockReturnValue({ data: { error: { message: 'foobar' } } })

    expect(await createManager().acceptInvitation('1-2-3')).toEqual({ success: false, message: 'foobar' })
  })

  it('should not accept invite if the api throws an error', async () => {
    subscriptionApiService.acceptInvite = jest.fn().mockImplementation(() => {
      throw new Error('Oops')
    })

    expect(await createManager().acceptInvitation('1-2-3')).toEqual({
      success: false,
      message: 'Could not accept invitation.',
    })
  })
})
