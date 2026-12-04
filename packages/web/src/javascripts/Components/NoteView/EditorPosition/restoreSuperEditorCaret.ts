import { SNNote } from '@standardnotes/models'
import { PreferenceServiceInterface } from '@standardnotes/snjs'
import { $findMatchingParent } from '@lexical/utils'
import { $getSelection, $isElementNode, $isRangeSelection, $isRootNode, LexicalEditor, NodeKey } from 'lexical'
import { isRestoreEditorPositionEnabled, shouldRestoreCaret } from './shouldRestoreCaret'
import { $selectCaretTextOffset } from './superCaretOffset'

export function restoreSuperEditorCaret(
  editor: LexicalEditor,
  note: SNNote,
  preferences: PreferenceServiceInterface,
): void {
  if (!isRestoreEditorPositionEnabled(preferences)) {
    return
  }

  const root = editor.getRootElement()
  root?.focus({ preventScroll: true })

  if (!root || !shouldRestoreCaret(note, preferences)) {
    return
  }

  let blockKey: NodeKey | undefined
  editor.update(
    () => {
      if (!$selectCaretTextOffset(note.lastCaretOffset)) {
        return
      }

      const selection = $getSelection()
      if ($isRangeSelection(selection)) {
        blockKey = $findMatchingParent(
          selection.anchor.getNode(),
          (node) => $isElementNode(node) && !node.isInline() && !$isRootNode(node),
        )?.getKey()
      }
    },
    { discrete: true },
  )

  const block = blockKey && editor.getElementByKey(blockKey)
  if (block && block.offsetHeight > 0 && block.offsetHeight <= root.clientHeight) {
    block.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}
