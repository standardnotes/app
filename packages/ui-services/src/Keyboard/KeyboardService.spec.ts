/** @jest-environment jsdom */

import { Environment, Platform } from '@standardnotes/snjs'
import { DELETE_NOTE_KEYBOARD_COMMAND, SCROLL_NOTE_TO_BOTTOM_KEYBOARD_COMMAND } from './KeyboardCommands'
import { KeyboardKeyEvent } from './KeyboardKeyEvent'
import { KeyboardModifier } from './KeyboardModifier'
import { KeyboardService } from './KeyboardService'

describe('component keyboard forwarding', () => {
  const service = new KeyboardService(Platform.MacWeb, Environment.Web)
  const modifiers = { ctrlKey: false, shiftKey: false, altKey: false }

  afterAll(() => service.deinit())

  it('tracks modifiers without running Delete Note', () => {
    const onKeyDown = jest.fn()
    const removeHandler = service.addCommandHandler({
      command: DELETE_NOTE_KEYBOARD_COMMAND,
      notElementIds: ['editor'],
      onKeyDown,
    })

    service.handleComponentKeyboardEvent(
      { key: 'Backspace', code: 'Backspace', ...modifiers, metaKey: true },
      KeyboardKeyEvent.Down,
    )
    expect(service.activeModifiers.has(KeyboardModifier.Meta)).toBe(true)
    expect(onKeyDown).not.toHaveBeenCalled()

    service.handleComponentKeyboardEvent(
      { key: 'Meta', code: 'MetaLeft', ...modifiers, metaKey: false },
      KeyboardKeyEvent.Up,
    )
    expect(service.activeModifiers.size).toBe(0)
    removeHandler()
  })

  it('dispatches only scroll to end when its handler is registered', () => {
    const onKeyDown = jest.fn()
    const onKeyUp = jest.fn()
    const key = { key: 'ArrowDown', code: 'ArrowDown', ...modifiers, metaKey: true }
    service.handleComponentKeyboardEvent(key, KeyboardKeyEvent.Down)

    const removeHandler = service.addCommandHandler({
      command: SCROLL_NOTE_TO_BOTTOM_KEYBOARD_COMMAND,
      onKeyDown,
      onKeyUp,
    })
    service.handleComponentKeyboardEvent(key, KeyboardKeyEvent.Down)
    service.handleComponentKeyboardEvent(key, KeyboardKeyEvent.Up)
    removeHandler()
    service.handleComponentKeyboardEvent(key, KeyboardKeyEvent.Down)
    expect(onKeyDown).toHaveBeenCalledTimes(1)
    expect(onKeyUp).not.toHaveBeenCalled()
  })
})
