<script setup lang="ts">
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

import gsap from 'gsap'
import { CustomEase } from 'gsap/CustomEase'
import { Flip } from 'gsap/Flip'
import { Comment, cloneVNode, nextTick, onBeforeUnmount, onMounted, shallowRef, useId, useTemplateRef, watch } from 'vue'
import type { FunctionalComponent, VNode } from 'vue'
import {
  dialogRect, sameDialogRect, useAnchoredDialogPosition,
  type DialogRect, type PreferredDirection,
} from './useAnchoredDialogPosition'

type CloseSlot = { close: () => void }

const props = withDefaults(defineProps<{
  triggerId: string
  position?: 'centered' | 'anchored'
  preferredDirection?: PreferredDirection
  closeOnEscape?: boolean
  dismissableMask?: boolean
  ariaLabel?: string
  ariaLabelledby?: string
  ariaDescribedby?: string
}>(), {
  position: 'centered',
  preferredDirection: 'auto',
  closeOnEscape: true,
  dismissableMask: false,
})
const open = defineModel<boolean>('open', { required: true })
const position = shallowRef(props.position)
const slots = defineSlots<{
  default?(props: CloseSlot): unknown
  content?(props: CloseSlot): unknown
  header?(props: CloseSlot): unknown
  title?(): unknown
  description?(): unknown
  actions?(): unknown
  close?(props: CloseSlot): VNode[]
  body?(props: CloseSlot): unknown
  footer?(props: CloseSlot): unknown
}>()

const id = useId()
const titleId = `${id}-title`
const descriptionId = `${id}-description`

function hasStructuredContent() {
  return slots.header || slots.title || slots.description || slots.actions || slots.close || slots.body || slots.footer
}

const CloseTrigger: FunctionalComponent<{ render: (props: CloseSlot) => VNode[] }> = ({ render }) => {
  const children = render({ close }).filter(child => child.type !== Comment)
  if (children.length !== 1) return children

  const [button] = children
  return cloneVNode(button, {
    type: button.props?.type ?? 'button',
    onClick: (event: MouseEvent) => {
      const trigger = event.currentTarget
      if (!event.defaultPrevented && trigger instanceof HTMLElement &&
        !trigger.matches(':disabled, [aria-disabled="true"]')) close()
    },
  })
}

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const panelLayer = useTemplateRef<HTMLDivElement>('panelLayer')
const panel = useTemplateRef<HTMLDivElement>('panel')
const backdrop = useTemplateRef<HTMLDivElement>('backdrop')
const buttonLayer = useTemplateRef<HTMLDivElement>('buttonLayer')
let animation: gsap.core.Timeline | undefined
let interruptedClose: gsap.core.Tween | undefined
let opening = false
let hiddenTrigger: HTMLElement | undefined
let buttonVisual: HTMLDivElement | undefined
let pressedMask = false
let anchored: ReturnType<typeof useAnchoredDialogPosition> | undefined
let removeMotionListener: (() => void) | undefined

const travelDuration = 0.6
const interruptedCloseSpeed = 0.6
const interruptedCloseEase = 'power2.out'
const backdropFade = { opacity: 0, duration: 0.22, ease: 'power1.inOut' }
const openingFade = { start: 0.04, duration: 0.14, ease: 'power1.inOut' }
const closingFade = { start: 0.15, duration: 0.21, ease: 'power1.inOut' }
const enlargedButton = { scale: 1.1, filter: 'blur(6px)' }

function interruptedCloseDuration(elapsed: number) {
  return elapsed / interruptedCloseSpeed
}

function copyButton(trigger: HTMLElement, bounds: DialogRect) {
  const copy = trigger.cloneNode(true) as HTMLElement
  const originals = [trigger, ...trigger.querySelectorAll('*')]
  const copies = [copy, ...copy.querySelectorAll('*')]

  // Read the button's visible styles even when preparing a copy for the return trip.
  if (trigger === hiddenTrigger) trigger.setAttribute('data-animated-button-morphing', 'measuring')
  for (const [index, node] of copies.entries()) {
    node.removeAttribute('id')
    node.removeAttribute('autofocus')
    node.removeAttribute('data-flip-id')
    for (const name of node.getAttributeNames()) {
      if (name.startsWith('on')) node.removeAttribute(name)
    }

    if (!(node instanceof HTMLElement || node instanceof SVGElement)) continue
    const computed = getComputedStyle(originals[index])
    for (let propertyIndex = 0; propertyIndex < computed.length; propertyIndex++) {
      const property = computed[propertyIndex]
      node.style.setProperty(property, computed.getPropertyValue(property))
    }
    node.style.transition = 'none'
    node.style.animation = 'none'
  }
  if (trigger === hiddenTrigger) trigger.setAttribute('data-animated-button-morphing', '')

  copy.removeAttribute('data-animated-button')
  copy.removeAttribute('data-animated-button-morphing')
  if (copy instanceof HTMLButtonElement) copy.type = 'button'
  Object.assign(copy.style, {
    position: 'static', margin: '0', boxSizing: 'border-box',
    width: '100%', height: '100%', minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none',
    transform: 'none', translate: 'none', rotate: 'none', scale: 'none',
  })

  const visual = document.createElement('div')
  Object.assign(visual.style, {
    position: 'absolute', left: `${bounds.left}px`, top: `${bounds.top}px`,
    width: `${bounds.width}px`, height: `${bounds.height}px`,
  })
  visual.append(copy)
  return visual
}

function close() {
  open.value = false
}

function cancel(event: Event) {
  event.preventDefault()
  if (props.closeOnEscape) close()
}

function onPointerDown(event: PointerEvent) {
  pressedMask = event.button === 0 && event.target === event.currentTarget
}

function onPointerUp(event: PointerEvent) {
  if (event.target !== event.currentTarget) resetMaskPress()
}

function resetMaskPress() {
  pressedMask = false
}

function onMaskClick(event: MouseEvent) {
  const clickedMask = pressedMask && event.target === event.currentTarget
  resetMaskPress()
  if (props.dismissableMask && clickedMask) close()
}

function clearAnimation() {
  interruptedClose?.kill()
  interruptedClose = undefined
  animation?.revert()
  animation = undefined
  panelLayer.value?.style.removeProperty('transform')
  buttonLayer.value?.style.removeProperty('transform')
  buttonVisual?.remove()
  buttonVisual = undefined
}

function restoreTrigger() {
  if (!hiddenTrigger) return

  // Restore opacity before re-enabling the trigger's own CSS transitions.
  hiddenTrigger.setAttribute('data-animated-button-morphing', 'restoring')
  void getComputedStyle(hiddenTrigger).opacity
  hiddenTrigger.removeAttribute('data-animated-button-morphing')
  hiddenTrigger = undefined
}

function mountButtonCopy(trigger: HTMLElement, copy: HTMLDivElement, layer: HTMLDivElement) {
  buttonVisual?.remove()
  if (hiddenTrigger !== trigger) restoreTrigger()
  hiddenTrigger = trigger
  trigger.setAttribute('data-animated-button-morphing', '')
  buttonVisual = copy
  layer.append(copy)
}

function clearExit(element: HTMLDialogElement) {
  if (!element.hasAttribute('data-closing')) return

  if (element.popover === 'manual') {
    element.hidePopover()
    element.removeAttribute('popover')
  }
  element.inert = false
  element.removeAttribute('data-closing')
}

function beginExit(element: HTMLDialogElement) {
  if (!element.open) return

  // Release the native modal immediately and keep its surface for the exit animation.
  resetMaskPress()
  element.setAttribute('data-closing', '')
  element.close()
  element.inert = true
  if (typeof element.showPopover === 'function') {
    element.popover = 'manual'
    element.showPopover()
  }
}

function showModal(element: HTMLDialogElement) {
  if (element.open) return

  clearExit(element)
  element.showModal()
}

function closeModal(element: HTMLDialogElement) {
  resetMaskPress()
  clearExit(element)
  restoreTrigger()
  if (element.open) element.close()
  anchored?.stop()
  anchored = undefined
  element.removeAttribute('data-reserve-gutter')
}

function onNativeClose() {
  // The event is queued, so the dialog may already have reopened.
  const element = dialog.value
  if (!element || element.open || element.hasAttribute('data-closing')) return
  clearAnimation()
  closeModal(element)
  close()
}

function positionAnchoredPanel(
  root: HTMLDialogElement,
  layer: HTMLDivElement,
  surface: HTMLDivElement,
  buttonLayer: HTMLDivElement,
) {
  const { scrollbarGutter } = getComputedStyle(document.documentElement)
  if (scrollbarGutter !== 'stable both-edges' && window.innerWidth > document.documentElement.clientWidth) {
    root.setAttribute('data-reserve-gutter', '')
  }

  const positioner = useAnchoredDialogPosition({
    root, layer, panel: surface, buttonLayer,
    getTrigger: () => document.getElementById(props.triggerId),
    getPreferredDirection: () => props.preferredDirection,
  })
  positioner.track(() => {
    if (root.open && !animation) positioner.place()
  })
  return positioner
}

function centerOf(rect: DialogRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

function sync(reduceMotion: boolean, eases: {
  motion: gsap.EaseFunction
  appearance: gsap.EaseFunction
  closingBlur: gsap.EaseFunction
}) {
  const element = dialog.value
  const surfaceLayer = panelLayer.value
  const surface = panel.value
  const mask = backdrop.value
  const layer = buttonLayer.value
  if (!element || !surfaceLayer || !surface || !mask || !layer) return

  if (animation && !reduceMotion && (!hiddenTrigger || hiddenTrigger.isConnected)) {
    if (open.value) {
      interruptedClose?.kill()
      interruptedClose = undefined
      showModal(element)
    } else if (!opening || animation.progress() > 0) beginExit(element)

    if (open.value === opening) animation.play()
    else if (animation.progress() > 0) {
      if (opening) {
        // Move quickly through the slow end of the entrance when closing mid-flight.
        animation.pause()
        interruptedClose = animation.tweenTo(0, {
          duration: interruptedCloseDuration(animation.time()),
          ease: interruptedCloseEase,
        })
      } else animation.reverse()
    } else {
      clearAnimation()
      if (!open.value) closeModal(element)
    }
    return
  }

  clearAnimation()
  if (reduceMotion || !hiddenTrigger?.isConnected) restoreTrigger()
  if (open.value && position.value === 'anchored') {
    anchored ??= positionAnchoredPanel(element, surfaceLayer, surface, layer)
  }
  if (element.open === open.value) {
    if (open.value) anchored?.place()
    else closeModal(element)
    return
  }

  if (reduceMotion) {
    if (open.value) {
      showModal(element)
      anchored?.place()
    } else closeModal(element)
    return
  }

  opening = open.value
  // Closing the native dialog can restore focus and move the trigger before we measure it.
  if (!opening) beginExit(element)

  const origin = document.getElementById(props.triggerId)
  const bounds = origin?.getBoundingClientRect()
  let originState = origin && bounds?.width && bounds.height
    ? Flip.getState(origin)
    : undefined
  const visual = originState && bounds && origin?.hasAttribute('data-animated-button')
    ? copyButton(origin, bounds)
    : undefined

  if (opening) showModal(element)
  const layout = anchored?.measure(!opening)
  if (layout && opening) anchored?.place(layout.placement)

  let visibleBounds: DialogRect | undefined = bounds
  if (layout) {
    const current = layout.current
    if (!current || !bounds) {
      originState = undefined
    } else if (!sameDialogRect(current.bounds, current.visible)) {
      const { visible, bounds: anchor } = current
      const crop = {
        top: visible.top - anchor.top, right: anchor.right - visible.right,
        bottom: anchor.bottom - visible.bottom, left: visible.left - anchor.left,
      }
      visibleBounds = dialogRect(bounds.left + crop.left, bounds.top + crop.top,
        bounds.right - crop.right, bounds.bottom - crop.bottom)
      if (visibleBounds.width > 0 && visibleBounds.height > 0) {
        // Fit to the visible part of a trigger that is clipped by a scrolling ancestor.
        const target = document.createElement('div')
        Object.assign(target.style, {
          position: 'absolute', left: `${visibleBounds.left - layout.origin.left}px`,
          top: `${visibleBounds.top - layout.origin.top}px`,
          width: `${visibleBounds.width}px`, height: `${visibleBounds.height}px`,
        })
        layer.append(target)
        originState = Flip.getState(target)
        target.remove()
        if (visual) visual.style.clipPath = `inset(${crop.top}px ${crop.right}px ${crop.bottom}px ${crop.left}px)`
      } else {
        originState = undefined
      }
    }
  }

  const finish = () => {
    clearAnimation()
    if (open.value) anchored?.place()
    else closeModal(element)
  }

  const timeline = gsap.timeline({ paused: true, onComplete: finish, onReverseComplete: finish })
  animation = timeline
  if (opening) animation.from(mask, { ...backdropFade }, 0)
  else animation.to(mask, { ...backdropFade }, 0)

  if (!origin || !visibleBounds || !originState) {
    if (opening) animation.from(surface, { ...backdropFade }, 0)
    else animation.to(surface, { ...backdropFade }, 0)
    animation.play()
    return
  }

  const fitted = Flip.fit(surface, originState, { scale: true, getVars: true })
  const movement = { ...fitted, duration: travelDuration, ease: eases.motion }
  const { filter, borderRadius } = getComputedStyle(surface)
  const source = centerOf(visibleBounds)
  const destination = centerOf(surface.getBoundingClientRect())
  let buttonTravel: { x: number; y: number } | undefined
  if (visual) {
    if (layout) {
      visual.style.left = `${parseFloat(visual.style.left) - layout.origin.left}px`
      visual.style.top = `${parseFloat(visual.style.top) - layout.origin.top}px`
    }
    mountButtonCopy(origin, visual, layer)
    buttonTravel = { x: destination.x - source.x, y: destination.y - source.y }
  }

  const fromTrigger = opening
  let sourceOffset = { x: 0, y: 0 }
  let translation = ''
  timeline.eventCallback('onUpdate', () => {
    const current = anchored?.measure(!fromTrigger, true)
    const triggerBounds = current ? current.current?.visible : origin.getBoundingClientRect()
    // Keep the last measured position if the trigger disappears during the morph.
    if (triggerBounds?.width && triggerBounds.height) {
      const center = centerOf(triggerBounds)
      sourceOffset = {
        x: center.x + (current?.origin.left ?? 0) - source.x,
        y: center.y + (current?.origin.top ?? 0) - source.y,
      }
    }

    // Blend layout changes into the morph according to its distance from each end.
    const progress = eases.motion(Math.min(timeline.time() / travelDuration, 1))
    const weight = fromTrigger ? 1 - progress : progress
    let x = sourceOffset.x * weight
    let y = sourceOffset.y * weight
    if (current && layout && fromTrigger) {
      const before = centerOf(layout.placement.rect)
      const after = centerOf(current.placement.rect)
      x += (after.x - before.x) * progress
      y += (after.y - before.y) * progress
    }
    const next = x || y ? `translate(${x}px, ${y}px)` : ''
    if (next === translation) return

    translation = next
    surfaceLayer.style.transform = next
    if (visual) layer.style.transform = next
  })

  const travel = { duration: travelDuration, ease: eases.motion }
  if (opening) {
    animation
      .from(surface, movement, 0)
      .fromTo(surface, { filter: 'blur(8px)' }, {
        filter: 'blur(0px)', duration: 0.5, ease: eases.appearance,
      }, 0)
      .set(surface, { filter }, 0.5)
    if (visual && buttonTravel) {
      const { start, duration, ease } = openingFade
      animation
        .to(visual, { ...buttonTravel, ...travel }, 0)
        .to(visual, { ...enlargedButton, duration: start + duration, ease: 'power2.out' }, 0)
        .to(visual, { opacity: 0, duration, ease }, start)
        .fromTo(surface, { opacity: 0 }, { opacity: 1, duration, ease }, start)
    }
  } else if (visual && buttonTravel) {
    const { start, duration, ease } = closingFade
    animation
      .to(surface, movement, 0)
      .to(surface, { borderRadius: '400px', duration, ease }, start)
      .to(surface, { filter: 'blur(32px)', duration, ease: eases.closingBlur }, start)
      .to(surface, { opacity: 0, duration, ease }, start)
      .fromTo(visual, buttonTravel, { x: 0, y: 0, ...travel }, 0)
      .fromTo(visual, { ...enlargedButton, opacity: 0 }, {
        scale: 1, filter: 'blur(0px)', opacity: 1, duration, ease,
      }, start)
  } else {
    animation
      .to(surface, movement, 0)
      .to(surface, { borderRadius: '400px', duration: 0.5, ease: eases.appearance }, 0)
      .fromTo(surface, { filter: 'blur(0px)' }, {
        filter: 'blur(32px)', duration: 0.5, ease: eases.closingBlur,
      }, 0)
      .fromTo(surface, { opacity: 1 }, { opacity: 0, duration: 0.7, ease: eases.appearance }, 0)
      .set(surface, { filter, borderRadius }, 0.5)
  }
  animation.play()
}

onMounted(() => {
  gsap.registerPlugin(Flip, CustomEase)
  const eases = {
    // Position and scale follow the same curve in both directions.
    motion: CustomEase.create('', 'M0,0 C0.305,0.206 0.116,0.567 0.3,0.8 0.394,0.921 0.491,1 1,1'),
    appearance: CustomEase.create('', 'M0,0 C0.56,0.27 0,1 1,1'),
    closingBlur: CustomEase.create('', 'M0,0 C0.37,0.35 0,1 1,1'),
  }
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const onMotionChange = () => sync(motion.matches, eases)
  motion.addEventListener('change', onMotionChange)
  removeMotionListener = () => motion.removeEventListener('change', onMotionChange)
  watch(() => [props.triggerId, props.preferredDirection], () => anchored?.invalidate(), { flush: 'post' })
  watch(open, async (isOpen) => {
    if (isOpen && !dialog.value?.open && !dialog.value?.hasAttribute('data-closing') && position.value !== props.position) {
      position.value = props.position
      await nextTick()
      if (!open.value) return
    }
    sync(motion.matches, eases)
  }, { immediate: true, flush: 'post' })
})

onBeforeUnmount(() => {
  removeMotionListener?.()
  clearAnimation()
  if (dialog.value) closeModal(dialog.value)
})
</script>

<template>
  <dialog
    ref="dialog"
    class="animated-dialog"
    :data-position="position === 'anchored' ? position : undefined"
    :closedby="props.closeOnEscape ? 'closerequest' : 'none'"
    :aria-label="props.ariaLabel"
    :aria-labelledby="props.ariaLabelledby ?? (props.ariaLabel == null && slots.title && (slots.content || !slots.header) ? titleId : undefined)"
    :aria-describedby="props.ariaDescribedby ?? (slots.description && (slots.content || !slots.header) ? descriptionId : undefined)"
    @cancel="cancel"
    @close="onNativeClose"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
    @pointercancel="resetMaskPress"
    @click="onMaskClick"
  >
    <div ref="panelLayer" :class="position === 'anchored' ? 'animated-dialog__anchored-shell' : undefined">
      <div ref="panel" class="animated-dialog__panel">
        <template v-if="slots.content">
          <div v-if="slots.title || slots.description" class="animated-dialog__visually-hidden">
            <h2 v-if="slots.title" :id="titleId"><slot name="title" /></h2>
            <p v-if="slots.description" :id="descriptionId"><slot name="description" /></p>
          </div>
          <slot name="content" :close="close" />
        </template>

        <template v-else-if="hasStructuredContent()">
          <div class="animated-dialog__section animated-dialog__header" data-slot="header">
            <slot name="header" :close="close">
              <div v-if="slots.title || slots.description" class="animated-dialog__heading">
                <h2 v-if="slots.title" :id="titleId" data-slot="title"><slot name="title" /></h2>
                <p v-if="slots.description" :id="descriptionId" data-slot="description"><slot name="description" /></p>
              </div>
              <slot name="actions" />
              <CloseTrigger v-if="slots.close" :render="slots.close" />
              <button v-else class="animated-dialog__close" type="button" aria-label="Close dialog" @click="close">
                <span aria-hidden="true">×</span>
              </button>
            </slot>
          </div>
          <div v-if="slots.body || slots.default" class="animated-dialog__section" data-slot="body">
            <slot name="body" :close="close"><slot :close="close" /></slot>
          </div>
          <div v-if="slots.footer" class="animated-dialog__section" data-slot="footer">
            <slot name="footer" :close="close" />
          </div>
        </template>

        <slot v-else :close="close" />
      </div>
    </div>
    <div ref="backdrop" class="animated-dialog__backdrop" aria-hidden="true"></div>
    <div ref="buttonLayer" class="animated-dialog__button-layer" aria-hidden="true" inert></div>
  </dialog>
</template>

<style scoped>
:global([data-animated-button-morphing]) {
  transition: none !important;
}

:global([data-animated-button-morphing='']) {
  opacity: 0 !important;
}

:global(html:has(.animated-dialog:not([data-position='anchored']):modal, .animated-dialog[data-reserve-gutter]:modal)) {
  overflow: hidden;
  scrollbar-gutter: stable;
}

:global(html:has(.animated-dialog[data-position='anchored']:modal)) {
  overflow: hidden;
}

.animated-dialog {
  position: fixed;
  inset: 0;
  margin: auto;
  padding: 0;
  border: 0;
  width: min(var(--animated-dialog-width, 30rem), calc(100% - 2rem));
  max-width: none;
  max-height: none;
  overflow: visible;
  background: transparent;
  color: var(--animated-dialog-text, #202018);
}

.animated-dialog::backdrop {
  background: transparent;
}

.animated-dialog__backdrop {
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background: var(--animated-dialog-backdrop, rgba(0, 0, 0, 0.4));
  backdrop-filter: var(--animated-dialog-backdrop-blur, blur(2px));
}

.animated-dialog[data-closing] {
  display: block;
  pointer-events: none;
}

.animated-dialog[data-closing]::backdrop {
  pointer-events: none;
}

.animated-dialog__panel {
  max-height: calc(100dvh - 2rem);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 1.75rem;
  border-radius: var(--animated-dialog-radius, 1.5rem);
  background: var(--animated-dialog-surface, #fffdf4);
  box-shadow: 0 10px 10px rgb(0 0 0 / 18%);
}

.animated-dialog__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: .75rem;
}

.animated-dialog__heading {
  flex: 1 1 auto;
  min-width: 0;
}

.animated-dialog__section + .animated-dialog__section {
  margin-top: 1rem;
}

.animated-dialog__close {
  margin-inline-start: auto;
  padding: 0rem 0.5rem;  
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font-size: 1.25rem;
  cursor: pointer;
}

.animated-dialog__visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.animated-dialog__button-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

.animated-dialog[data-position='anchored'] {
  margin: 0;
  width: auto;
  height: auto;
}

.animated-dialog[data-position='anchored'] .animated-dialog__button-layer {
  position: absolute;
  padding: max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
    max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
}

.animated-dialog[data-position='anchored'] .animated-dialog__button-layer::before {
  content: '';
  position: absolute;
  width: var(--animated-dialog-width, 30rem);
  visibility: hidden;
}

.animated-dialog__anchored-shell {
  position: absolute;
  width: var(--animated-dialog-width, 30rem);
}

.animated-dialog__anchored-shell .animated-dialog__panel {
  box-sizing: border-box;
  max-height: var(--animated-dialog-available-height, calc(100dvh - 2rem));
  overflow-wrap: anywhere;
}
</style>
