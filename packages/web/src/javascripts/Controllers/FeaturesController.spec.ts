import { FeaturesClientInterface, FeatureStatus } from '@standardnotes/services'
import {
  ApplicationEvent,
  InternalEventBusInterface,
  InternalFeature,
  InternalFeatureService,
  RoleName,
} from '@standardnotes/snjs'
import { FeaturesController } from './FeaturesController'

describe('FeaturesController', () => {
  let features: jest.Mocked<Pick<FeaturesClientInterface, 'getFeatureStatus' | 'hasRole'>>
  let controller: FeaturesController

  beforeEach(() => {
    features = {
      getFeatureStatus: jest.fn().mockReturnValue(FeatureStatus.Entitled),
      hasRole: jest.fn().mockReturnValue(false),
    }
    const eventBus = { addEventHandler: jest.fn() } as unknown as InternalEventBusInterface
    controller = new FeaturesController(features as unknown as FeaturesClientInterface, eventBus)
  })

  afterEach(() => {
    controller.deinit()
  })

  it('enables universal search', () => {
    expect(controller.isUniversalSearchEnabled()).toBe(true)
  })

  it('grants and revokes restore cursor position alongside scroll to bottom as roles change', async () => {
    const rolesChanged = { type: ApplicationEvent.UserRolesChanged, payload: {} }
    expect(controller.hasRestoreEditorPosition).toBe(false)
    expect(controller.hasScrollToBottom).toBe(false)

    features.hasRole.mockImplementation((role) => role.value === RoleName.NAMES.InternalTeamUser)
    await controller.handleEvent(rolesChanged)
    expect(controller.hasRestoreEditorPosition).toBe(true)
    expect(controller.hasScrollToBottom).toBe(true)

    features.hasRole.mockReturnValue(false)
    await controller.handleEvent(rolesChanged)
    expect(controller.hasRestoreEditorPosition).toBe(false)
    expect(controller.hasScrollToBottom).toBe(false)
  })

  it('keeps restore cursor position available with the dev flag and no internal role', async () => {
    jest
      .spyOn(InternalFeatureService.get(), 'isFeatureEnabled')
      .mockImplementation((feature) => feature === InternalFeature.RestoreEditorPosition)

    await controller.handleEvent({ type: ApplicationEvent.Launched, payload: {} })

    expect(controller.hasRestoreEditorPosition).toBe(true)
  })
})
