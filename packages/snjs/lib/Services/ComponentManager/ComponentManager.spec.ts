import { PreferencesService } from '../Preferences/PreferencesService'
import { ComponentAction, IframeComponentFeatureDescription } from '@standardnotes/features'
import { ComponentMessage, GenericItem, Environment, Platform, UIFeature } from '@standardnotes/models'
import {
  ComponentViewerInterface,
  ComponentViewerItem,
  InternalEventBusInterface,
  AlertService,
  DeviceInterface,
  MutatorClientInterface,
  ItemManagerInterface,
  SyncServiceInterface,
  PreferenceServiceInterface,
} from '@standardnotes/services'
import { ItemManager } from '@Lib/Services/Items/ItemManager'
import { FeaturesService } from '@Lib/Services/Features/FeaturesService'
import { ComponentManager } from './ComponentManager'
import { SyncService } from '../Sync/SyncService'
import { LoggerInterface, UuidGenerator } from '@standardnotes/utils'

describe('featuresService', () => {
  let items: ItemManagerInterface
  let mutator: MutatorClientInterface
  let features: FeaturesService
  let alerts: AlertService
  let sync: SyncServiceInterface
  let prefs: PreferenceServiceInterface
  let eventBus: InternalEventBusInterface
  let device: DeviceInterface
  let logger: LoggerInterface

  const createManager = (environment: Environment, platform: Platform) => {
    const manager = new ComponentManager(
      items,
      mutator,
      sync,
      features,
      prefs,
      alerts,
      environment,
      platform,
      device,
      logger,
      eventBus,
    )

    return manager
  }

  beforeEach(() => {
    global.window = {
      addEventListener: jest.fn(),
      attachEvent: jest.fn(),
    } as unknown as Window & typeof globalThis
    logger = {} as jest.Mocked<LoggerInterface>
    logger.info = jest.fn()

    sync = {} as jest.Mocked<SyncService>
    sync.sync = jest.fn()

    items = {} as jest.Mocked<ItemManager>
    items.getItems = jest.fn().mockReturnValue([])
    items.addObserver = jest.fn()

    mutator = {} as jest.Mocked<MutatorClientInterface>
    mutator.createItem = jest.fn()
    mutator.changeComponent = jest.fn().mockReturnValue({} as jest.Mocked<GenericItem>)
    mutator.setItemsToBeDeleted = jest.fn()
    mutator.changeItem = jest.fn()
    mutator.changeFeatureRepo = jest.fn()

    features = {} as jest.Mocked<FeaturesService>

    prefs = {} as jest.Mocked<PreferencesService>
    prefs.addEventObserver = jest.fn()

    alerts = {} as jest.Mocked<AlertService>
    alerts.confirm = jest.fn()
    alerts.alert = jest.fn()

    eventBus = {} as jest.Mocked<InternalEventBusInterface>
    eventBus.publish = jest.fn()

    device = {} as jest.Mocked<DeviceInterface>
  })

  it('should create manager', () => {
    const manager = createManager(Environment.Web, Platform.MacWeb)

    expect(manager).toBeDefined()
  })

  describe('locale', () => {
    const createViewer = (manager: ComponentManager) =>
      manager.createComponentViewer(
        {
          displayName: 'Editor',
          uniqueIdentifier: { value: 'editor' },
        } as unknown as UIFeature<IframeComponentFeatureDescription>,
        { uuid: 'note-uuid' } as unknown as ComponentViewerItem,
      )

    const openViewer = (viewer: ComponentViewerInterface) => {
      const postMessage = jest.fn()
      viewer.setWindow({ postMessage } as unknown as Window)
      return postMessage
    }

    const messagesFor = (postMessage: jest.Mock, action: ComponentAction): ComponentMessage[] =>
      postMessage.mock.calls.map(([message]) => message).filter((message) => message.action === action)

    const createLocaleManager = () => {
      const manager = createManager(Environment.Web, Platform.MacWeb)
      jest.spyOn(manager, 'urlForFeature').mockReturnValue('https://editor')
      jest.spyOn(manager, 'urlsForActiveThemes').mockReturnValue([])
      jest.spyOn(manager, 'getComponentPreferences').mockReturnValue(undefined)
      return manager
    }

    beforeEach(() => {
      UuidGenerator.SetGenerator(() => 'session-key')
      features.addEventObserver = jest.fn()
    })

    it('registers components with the default locale when none has been set', () => {
      const postMessage = openViewer(createViewer(createLocaleManager()))

      const [registration] = messagesFor(postMessage, ComponentAction.ComponentRegistered)
      expect(registration.data.locale).toBe('en_US')
    })

    it('registers components with the locale that is current when they open', () => {
      const manager = createLocaleManager()
      const viewer = createViewer(manager)
      manager.setLocale('fr_FR')

      const postMessage = openViewer(viewer)

      const [registration] = messagesFor(postMessage, ComponentAction.ComponentRegistered)
      expect(registration.data.locale).toBe('fr_FR')
      expect(alerts.alert).not.toHaveBeenCalled()
    })

    it('sends locale changes to every open component', () => {
      const manager = createLocaleManager()
      const windows = [openViewer(createViewer(manager)), openViewer(createViewer(manager))]

      manager.setLocale('fr_FR')

      for (const postMessage of windows) {
        const changes = messagesFor(postMessage, ComponentAction.LocaleChanged)
        expect(changes.map((message) => message.data)).toEqual([{ locale: 'fr_FR' }])
      }
    })

    it('does not notify components when the locale is unchanged', () => {
      const manager = createLocaleManager()
      const postMessage = openViewer(createViewer(manager))

      manager.setLocale('en_US')

      expect(messagesFor(postMessage, ComponentAction.LocaleChanged)).toHaveLength(0)
    })
  })
})
