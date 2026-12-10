/*
 * SPDX-License-Identifier: MIT
 *
 * MIT License
 *
 * Copyright (c) 2026 Benicio Pera
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
 * following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial
 * portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
 * LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
 * EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
 * USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

import { Comment, cloneVNode, defineComponent, mergeProps, type SlotsType, type VNode } from 'vue'

export default defineComponent({
  name: 'AnimatedButton',
  inheritAttrs: false,
  props: {
    id: { type: String, required: true },
    dialogId: { type: String, required: true },
    open: { type: Boolean, required: true },
  },
  emits: { 'update:open': (_open: boolean) => true },
  slots: Object as SlotsType<{ default: () => VNode[] }>,
  setup(props, { attrs, emit, slots }) {
    function activate(event: MouseEvent) {
      const trigger = event.currentTarget
      if (event.defaultPrevented || props.open || !(trigger instanceof HTMLElement)) return
      if (trigger.matches(':disabled, [aria-disabled="true"]')) return

      trigger.focus({ preventScroll: true })
      emit('update:open', true)
    }

    return () => {
      const children = slots.default?.().filter(child => child.type !== Comment) ?? []
      const [button] = children
      if (children.length !== 1 || !button) return children

      return cloneVNode(button, mergeProps(attrs, {
        id: props.id,
        type: button.props?.type ?? attrs.type ?? 'button',
        'aria-haspopup': 'dialog',
        'aria-controls': props.dialogId,
        'data-animated-button': '',
        onClick: activate,
      }))
    }
  },
})
