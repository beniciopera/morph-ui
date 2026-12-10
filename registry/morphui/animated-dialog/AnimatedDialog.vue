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

import { animateMini, clamp, cubicBezier, interpolate } from 'motion-v'
import { Comment, cloneVNode, nextTick, onBeforeUnmount, onMounted, shallowRef, useId, useTemplateRef, watch } from 'vue'
import type { FunctionalComponent, VNode } from 'vue'
import {
  dialogRect, sameDialogRect, useAnchoredDialogPosition,
  type DialogRect, type PreferredDirection, type TriggerGeometry,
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
  const [button] = children
  if (children.length !== 1 || !button) return children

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
const panelMotion = useTemplateRef<HTMLDivElement>('panelMotion')
const panel = useTemplateRef<HTMLDivElement>('panel')
const backdrop = useTemplateRef<HTMLDivElement>('backdrop')
const buttonLayer = useTemplateRef<HTMLDivElement>('buttonLayer')
const positionMetrics = useTemplateRef<HTMLDivElement>('positionMetrics')
let animation: ActiveTransition | undefined
let buttonVisual: HTMLDivElement | undefined
let buttonClip = ''
let hiddenTrigger: HTMLElement | undefined
let pressedMask = false
let positioner: ReturnType<typeof useAnchoredDialogPosition> | undefined
let removeMotionListener: (() => void) | undefined

const travelDuration = 0.6
const maskDuration = 0.22
const openingFade = { start: 0.04, end: 0.18 }
const closingFade = { start: 0.15, end: 0.33 }
const interruptedCloseSpeed = 0.6
const keyframeStep = 0.004
const buttonBlur = 3
const panelBlur = 6
const cubicOut = (value: number) => 1 - (1 - value) ** 3
const quadraticInOut = (value: number) => value < 0.5 ? 2 * value ** 2 : 1 - 2 * (1 - value) ** 2

// The original Bézier path joins at (0.3, 0.8). Normalize each segment for Motion.
const travelEase = interpolate([0, 0.3, 1], [0, 0.8, 1], {
  ease: [
    cubicBezier(0.305 / 0.3, 0.206 / 0.8, 0.116 / 0.3, 0.567 / 0.8),
    cubicBezier((0.394 - 0.3) / 0.7, (0.921 - 0.8) / 0.2, (0.491 - 0.3) / 0.7, 1),
  ],
})
const appearanceEase = cubicBezier(0.56, 0.27, 0, 1)
const closingBlurEase = cubicBezier(0.37, 0.35, 0, 1)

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
  const active = animation
  if (!active) return

  animation = undefined
  active.exit?.panel?.animation.cancel()
  active.exit?.button?.animation.cancel()
  active.exit?.fade?.cancel()
  for (const effect of active.effects) effect.cancel()
  active.timeline.restore()
}

function removeButtonVisual() {
  buttonVisual?.remove()
  buttonVisual = undefined
  buttonClip = ''
}

function restoreTrigger() {
  if (!hiddenTrigger) return

  // Reveal the original before re-enabling its own transitions.
  hiddenTrigger.setAttribute('data-animated-button-morphing', 'restoring')
  if (hiddenTrigger.isConnected) void getComputedStyle(hiddenTrigger).opacity
  hiddenTrigger.removeAttribute('data-animated-button-morphing')
  hiddenTrigger = undefined
}

function clipButtonVisual(element: HTMLDivElement, bounds: DialogRect, visible: DialogRect) {
  const inset = sameDialogRect(bounds, visible) ? '' :
    `inset(${visible.top - bounds.top}px ${bounds.right - visible.right}px ${bounds.bottom - visible.bottom}px ${visible.left - bounds.left}px)`
  if (buttonClip === inset) return
  element.style.clipPath = inset
  buttonClip = inset
}

function placeButtonVisual(element: HTMLDivElement, bounds: DialogRect, visible: DialogRect) {
  Object.assign(element.style, {
    left: `${bounds.left}px`, top: `${bounds.top}px`,
    width: `${bounds.width}px`, height: `${bounds.height}px`,
  })
  clipButtonVisual(element, bounds, visible)
}

function mountButtonVisual(trigger: HTMLElement, bounds: DialogRect, visible: DialogRect, layer: HTMLDivElement) {
  if (hiddenTrigger === trigger && buttonVisual) {
    placeButtonVisual(buttonVisual, bounds, visible)
    return buttonVisual
  }

  removeButtonVisual()
  if (hiddenTrigger !== trigger) restoreTrigger()
  else trigger.setAttribute('data-animated-button-morphing', 'measuring')
  const copy = trigger.cloneNode(true) as HTMLElement
  const originals = [trigger, ...trigger.querySelectorAll('*')]
  for (const [index, node] of [copy, ...copy.querySelectorAll('*')].entries()) {
    node.removeAttribute('id')
    node.removeAttribute('autofocus')
    for (const name of node.getAttributeNames()) {
      if (name.startsWith('on')) node.removeAttribute(name)
    }
    if (!(node instanceof HTMLElement || node instanceof SVGElement)) continue

    const computed = getComputedStyle(originals[index])
    for (let i = 0; i < computed.length; i++) {
      const property = computed[i]
      node.style.setProperty(property, computed.getPropertyValue(property))
    }
    node.style.transition = 'none'
    node.style.animation = 'none'
  }
  copy.removeAttribute('data-animated-button')
  copy.removeAttribute('data-animated-button-morphing')
  if (copy instanceof HTMLButtonElement) copy.type = 'button'

  Object.assign(copy.style, {
    position: 'absolute', inset: 'auto', left: '0', top: '0',
    width: '100%', height: '100%',
    minWidth: '0', minHeight: '0', maxWidth: 'none', maxHeight: 'none',
    boxSizing: 'border-box', margin: '0',
    transform: 'none', translate: 'none', rotate: 'none', scale: 'none',
  })

  const element = document.createElement('div')
  element.style.position = 'absolute'
  placeButtonVisual(element, bounds, visible)
  element.append(copy)
  layer.append(element)
  trigger.setAttribute('data-animated-button-morphing', '')
  hiddenTrigger = trigger
  buttonVisual = element
  return element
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
  removeButtonVisual()
  restoreTrigger()
  if (element.open) element.close()
  stopPositioning()
  element.removeAttribute('data-reserve-gutter')
}

function stopPositioning() {
  positioner?.stop()
  positioner = undefined
}

function onNativeClose() {
  // The event is queued, so the dialog may already have reopened.
  const element = dialog.value
  if (!element || element.open || element.hasAttribute('data-closing')) return
  clearAnimation()
  closeModal(element)
  close()
}

function trackPosition(
  root: HTMLDialogElement,
  layer: HTMLDivElement,
  surface: HTMLDivElement,
  metrics: HTMLDivElement | null,
) {
  if (metrics) {
    const { scrollbarGutter } = getComputedStyle(document.documentElement)
    if (scrollbarGutter !== 'stable both-edges' && window.innerWidth > document.documentElement.clientWidth) {
      root.setAttribute('data-reserve-gutter', '')
    }
  }

  const tracker = useAnchoredDialogPosition({
    root, layer, panel: surface, metrics,
    getTrigger: () => document.getElementById(props.triggerId),
    getPreferredDirection: () => props.preferredDirection,
  })
  function followScroll() {
    return !!animation?.exit && followExit(animation, tracker.measureTrigger())
  }
  tracker.track((layoutChanged) => {
    const active = animation
    if (!active) {
      if (root.open) tracker.place()
      return
    }

    // Scrolling only changes the return target. Keep the running morph intact.
    if (!layoutChanged && followScroll()) return

    const layout = tracker.measure(!open.value)
    const next = measureGeometry(layer, layout)
    if (active.exit && sameDialogRect(active.timeline.geometry.panel, next.panel) &&
      followExit(active, next.trigger)) return
    if (!sameGeometry(active.timeline.geometry, next)) startTransition(open.value, layout)
  }, followScroll)
  return tracker
}

function viewportRect(rect: DialogRect, origin: DialogRect) {
  return dialogRect(rect.left + origin.left, rect.top + origin.top, rect.right + origin.left, rect.bottom + origin.top)
}

type DialogLayout = ReturnType<ReturnType<typeof useAnchoredDialogPosition>['measure']>
type Geometry = {
  panel: DialogRect
  placement?: DialogRect
  trigger?: TriggerGeometry
}

function measureGeometry(layer: HTMLDivElement, layout?: DialogLayout): Geometry {
  const panel = layer.getBoundingClientRect()
  if (!layout) return { panel }
  const { current, origin, placement } = layout
  return {
    panel,
    placement: placement && viewportRect(placement.rect, origin),
    trigger: current,
  }
}

function sameGeometry(before: Geometry, after: Geometry) {
  const { trigger: from, placement: fromPlacement } = before
  const { trigger: to, placement: toPlacement } = after
  return sameDialogRect(before.panel, after.panel) &&
    (fromPlacement && toPlacement ? sameDialogRect(fromPlacement, toPlacement) : fromPlacement === toPlacement) &&
    (from && to ? from.element === to.element && sameDialogRect(from.bounds, to.bounds) &&
      sameDialogRect(from.visible, to.visible) : from === to)
}

type Pose = { x: number; y: number; scaleX: number; scaleY: number }
const rest: Pose = { x: 0, y: 0, scaleX: 1, scaleY: 1 }

function fitTo(bounds: DialogRect, target: DialogRect): Pose {
  return {
    x: target.left + target.width / 2 - bounds.left - bounds.width / 2,
    y: target.top + target.height / 2 - bounds.top - bounds.height / 2,
    scaleX: target.width / bounds.width,
    scaleY: target.height / bounds.height,
  }
}

function transform({ x, y, scaleX, scaleY }: Pose) {
  return `translate3d(${x}px, ${y}px, 0) scale(${scaleX}, ${scaleY})`
}

function readAppearance(element: HTMLElement, blur: number) {
  return { rect: element.getBoundingClientRect(), opacity: Number(getComputedStyle(element).opacity), blur }
}

function restoreStyles(element: HTMLElement, properties: string[]) {
  const styles = properties.map(name => ({
    name, value: element.style.getPropertyValue(name), priority: element.style.getPropertyPriority(name),
  }))
  return () => {
    for (const { name, value, priority } of styles) element.style.setProperty(name, value, priority)
  }
}

type Appearance = { pose: Pose; opacity: number; blur: number }
type DialogFrame = { panel: Appearance; backdrop: number; button?: Appearance }
type DialogTimeline = {
  opening: boolean
  duration: number
  travels: boolean
  geometry: Geometry
  panel: HTMLDivElement
  panelFilter: string
  backdrop: HTMLDivElement
  button?: HTMLDivElement
  sample: (time: number) => DialogFrame
  restore: () => void
}

type Offset = { x: number; y: number }
type Translation = {
  animation: Animation
  to: Offset
}
type ExitTracking = {
  panel?: Translation
  button?: Translation
  fade?: Animation
  hidden?: boolean
  timing: () => KeyframeAnimationOptions
  startTime: () => number | null
}
type ActiveTransition = {
  timeline: DialogTimeline
  effects: ReturnType<typeof animateMini>[]
  exit?: ExitTracking
  sample: (time: number) => DialogFrame
  time: () => number
  remaining: () => number
}

function centerOffset(bounds: DialogRect, target: DialogRect): Offset {
  return {
    x: (target.left + target.right - bounds.left - bounds.right) / 2,
    y: (target.top + target.bottom - bounds.top - bounds.bottom) / 2,
  }
}

function translate(offset: Offset, weight = 1) {
  return `${offset.x * weight}px ${offset.y * weight}px`
}

function followTranslation(
  element: HTMLElement,
  previous: Translation | undefined,
  to: Offset,
  exit: ExitTracking,
  remaining: number,
  weight: number,
) {
  const oldTarget = previous?.to ?? rest
  if (oldTarget.x === to.x && oldTarget.y === to.y) return previous

  const timing = exit.timing()
  const keyframes = [
    { translate: timing.easing ? '0px 0px' : translate(to, weight) },
    { translate: translate(to) },
  ]

  if (previous) {
    const effect = previous.animation.effect as KeyframeEffect
    effect.setKeyframes(keyframes)
    if (!timing.easing) {
      effect.updateTiming({ duration: remaining })
      previous.animation.currentTime = 0
    }
    previous.to = to
    return previous
  }
  const correction = element.animate(keyframes, timing.easing ? timing : { duration: remaining, fill: 'both' })
  if (timing.easing) {
    const startTime = exit.startTime()
    if (startTime === null) correction.currentTime = Number(timing.duration) - remaining
    else correction.startTime = startTime
  }
  return { animation: correction, to }
}

function anchorWeight(timeline: DialogTimeline, time: number) {
  const progress = progressAt(time, 0, travelDuration, travelEase)
  return timeline.opening ? 1 - progress : progress
}

function fadeExitTarget(exit: ExitTracking, layer: HTMLElement | null, hidden: boolean, remaining: number) {
  if (!layer || (exit.hidden ?? false) === hidden) return

  const opacity = Number(getComputedStyle(layer).opacity)
  exit.fade?.cancel()
  exit.hidden = hidden
  exit.fade = layer.animate([{ opacity }, { opacity: hidden ? 0 : 1 }], {
    duration: Math.min(remaining, 80), fill: 'both',
  })
}

function followExit(active: ActiveTransition, target?: TriggerGeometry) {
  const { timeline, exit } = active
  const source = timeline.geometry.trigger
  if (!exit || !source) return false
  const remaining = active.remaining()
  if (!remaining) return true
  const fadeLayer = timeline.button ? buttonLayer.value : panelLayer.value
  if (!target || target.element !== source.element) {
    fadeExitTarget(exit, fadeLayer, true, remaining)
    return true
  }
  if (source.bounds.width !== target.bounds.width || source.bounds.height !== target.bounds.height) return false
  fadeExitTarget(exit, fadeLayer, false, remaining)

  const time = active.time()
  const weight = anchorWeight(timeline, time)
  if (active.sample(time).panel.opacity > 0) {
    exit.panel = followTranslation(timeline.panel, exit.panel, centerOffset(source.visible, target.visible),
      exit, remaining, weight)
  }
  if (timeline.button) {
    exit.button = followTranslation(timeline.button, exit.button, centerOffset(source.bounds, target.bounds),
      exit, remaining, weight)
    clipButtonVisual(timeline.button, target.bounds, target.visible)
  }
  return true
}

function progressAt(time: number, start: number, end: number, ease: (value: number) => number) {
  return ease(clamp(0, 1, (time - start) / (end - start)))
}

function blurFilter(radius: number, base = 'none') {
  if (!radius) return base
  const blur = `blur(${radius}px)`
  return base === 'none' ? blur : `${base} ${blur}`
}

function createTimeline(
  opening: boolean,
  surface: HTMLDivElement,
  mask: HTMLDivElement,
  geometry: Geometry,
  button?: HTMLDivElement,
): DialogTimeline {
  const bounds = geometry.trigger?.visible
  const travel = bounds && geometry.panel.width && geometry.panel.height ? fitTo(geometry.panel, bounds) : undefined
  const { opacity: surfaceOpacity, filter: panelFilter } = getComputedStyle(surface)
  const maskOpacity = Number(getComputedStyle(mask).opacity)
  const restoreSurface = restoreStyles(surface, ['transform', 'opacity', 'filter'])
  const restoreBackdrop = restoreStyles(mask, ['opacity'])
  const fade = opening ? openingFade : closingFade
  const duration = travel ? (!opening && !button ? 0.7 : travelDuration) : maskDuration

  return {
    opening, duration, travels: !!travel, geometry, panel: surface, panelFilter, backdrop: mask, button,
    sample(time) {
      const maskFade = progressAt(time, 0, maskDuration, quadraticInOut)
      const backdrop = maskOpacity * (opening ? maskFade : 1 - maskFade)
      if (!travel) {
        return {
          panel: { pose: rest, opacity: Number(surfaceOpacity) * (opening ? maskFade : 1 - maskFade), blur: 0 },
          backdrop,
          button: button && { pose: rest, opacity: 0, blur: 0 },
        }
      }

      const progress = progressAt(time, 0, travelDuration, travelEase)
      const fit = opening ? 1 - progress : progress
      const crossfade = progressAt(time, fade.start, fade.end, quadraticInOut)
      const scaleX = 1 + (travel.scaleX - 1) * fit
      const scaleY = 1 + (travel.scaleY - 1) * fit
      const surfaceBlur = opening ? 1 - progressAt(time, 0, openingFade.end, appearanceEase)
        : progressAt(time, closingFade.start, closingFade.end, closingBlurEase)
      const surfaceFade = button ? (opening ? crossfade : 1 - crossfade)
        : (opening ? 1 : 1 - progressAt(time, 0, duration, appearanceEase))
      const panel = {
        pose: { x: travel.x * fit, y: travel.y * fit, scaleX, scaleY },
        opacity: Number(surfaceOpacity) * surfaceFade,
        blur: surfaceBlur * panelBlur,
      }
      if (!button) return { panel, backdrop }

      const emphasis = opening ? progressAt(time, 0, openingFade.end, cubicOut) : 1 - crossfade
      const scale = 1 + 0.1 * emphasis
      const buttonProgress = opening ? progress : 1 - progress
      return {
        panel, backdrop,
        button: {
          pose: { x: -travel.x * buttonProgress, y: -travel.y * buttonProgress, scaleX: scale, scaleY: scale },
          opacity: opening ? 1 - crossfade : crossfade,
          blur: emphasis * buttonBlur,
        },
      }
    },
    restore() {
      restoreSurface()
      restoreBackdrop()
    },
  }
}

function finishTransition(element: HTMLDialogElement, opening: boolean) {
  clearAnimation()
  if (opening) {
    removeButtonVisual()
    if (positionMetrics.value) positioner?.place()
    else stopPositioning()
  } else closeModal(element)
}

function continueAppearance(frame: Appearance, start: Appearance, visible: Appearance, weight: number): Appearance {
  return {
    pose: {
      x: frame.pose.x + (visible.pose.x - start.pose.x) * weight,
      y: frame.pose.y + (visible.pose.y - start.pose.y) * weight,
      scaleX: frame.pose.scaleX * (1 + (visible.pose.scaleX / start.pose.scaleX - 1) * weight),
      scaleY: frame.pose.scaleY * (1 + (visible.pose.scaleY / start.pose.scaleY - 1) * weight),
    },
    opacity: clamp(0, 1, frame.opacity + (visible.opacity - start.opacity) * weight),
    blur: Math.max(0, frame.blur + (visible.blur - start.blur) * weight),
  }
}

function playTimeline(element: HTMLDialogElement, timeline: DialogTimeline, from: number, opening: boolean, initial?: DialogFrame) {
  const to = opening === timeline.opening ? timeline.duration : 0
  const span = Math.abs(to - from)
  const interruptedClose = timeline.opening && !opening
  const duration = span / (interruptedClose ? interruptedCloseSpeed : 1)
  if (!duration) {
    finishTransition(element, opening)
    return
  }

  // Sample the motion once in timeline order, including the exact phase boundaries.
  const steps = Math.ceil(span / keyframeStep)
  const points = new Set([from, to])
  for (let index = 1; index < steps; index++) points.add(from + (to - from) * index / steps)
  const boundaries = [openingFade.start, openingFade.end, closingFade.start, closingFade.end,
    maskDuration, travelDuration]
  for (const time of boundaries) {
    if (time > Math.min(from, to) && time < Math.max(from, to)) points.add(time)
  }
  const direction = Math.sign(to - from)
  const ordered = [...points].sort((a, b) => (a - b) * direction)
  const offsets = ordered.map(time => {
    const progress = clamp(0, 1, (time - from) / (to - from))
    // Invert cubic-out so the interrupted close can still run as native keyframes.
    return interruptedClose ? 1 - Math.cbrt(1 - progress) : progress
  })
  const start = initial && timeline.sample(from)
  function sample(time: number): DialogFrame {
    const frame = timeline.sample(time)
    if (!initial || !start) return frame

    // Blend any change in bounds out over the remaining path.
    const weight = 1 - Math.abs(time - from) / span
    return {
      panel: continueAppearance(frame.panel, start.panel, initial.panel, weight),
      backdrop: clamp(0, 1, frame.backdrop + (initial.backdrop - start.backdrop) * weight),
      button: frame.button && start.button && initial.button
        ? continueAppearance(frame.button, start.button, initial.button, weight)
        : frame.button,
    }
  }
  const frames = ordered.map(sample)
  const options = { duration, times: offsets, ease: 'linear' as const }
  const panelEffect = animateMini(timeline.panel, {
    opacity: frames.map(frame => frame.panel.opacity),
    ...(timeline.travels || initial ? {
      transform: frames.map(frame => transform(frame.panel.pose)),
      filter: frames.map(frame => blurFilter(frame.panel.blur, timeline.panelFilter)),
    } : {}),
  }, options)
  const effects = [
    panelEffect,
    animateMini(timeline.backdrop, { opacity: frames.map(frame => frame.backdrop) }, options),
  ]
  if (timeline.button) {
    const buttonFrames = frames.flatMap(frame => frame.button ? [frame.button] : [])
    effects.push(animateMini(timeline.button, {
      transform: buttonFrames.map(frame => transform(frame.pose)),
      opacity: buttonFrames.map(frame => frame.opacity),
      filter: buttonFrames.map(frame => blurFilter(frame.blur)),
    }, options))
  }

  const elapsed = () => panelEffect.state === 'finished' ? duration : panelEffect.time
  let exitTiming: KeyframeAnimationOptions | undefined
  const active: ActiveTransition = {
    timeline, effects, sample,
    exit: !opening && timeline.travels ? {
      timing() {
        if (!exitTiming) {
          exitTiming = { duration: duration * 1000, fill: 'both' }
          // Use the same clock and sampled easing as the morph. Scroll only changes the endpoint.
          if (CSS.supports('animation-timing-function', 'linear(0, 1)')) {
            const stops = ordered.map((time, i) => `${anchorWeight(timeline, time).toFixed(6)} ${(offsets[i] * 100).toFixed(5)}%`)
            exitTiming.easing = `linear(${stops.join(', ')})`
          }
        }
        return exitTiming
      },
      startTime: () => panelEffect.startTime,
    } : undefined,
    time() {
      const progress = clamp(0, 1, elapsed() / duration)
      return from + (to - from) * (interruptedClose ? cubicOut(progress) : progress)
    },
    remaining: () => Math.max(0, (duration - elapsed()) * 1000),
  }
  animation = active
  void Promise.all(effects.map(effect => effect.finished)).then(() => {
    if (animation === active) finishTransition(element, opening)
  })
}

function startTransition(opening: boolean, measured?: DialogLayout) {
  const element = dialog.value
  const outer = panelLayer.value
  const surface = panelMotion.value
  const mask = backdrop.value
  if (!element || !outer || !surface || !mask) return

  const active = animation
  const time = active?.time() ?? 0
  const frame = active?.sample(time)
  const previousPanel = frame && readAppearance(surface, frame.panel.blur)
  const previousBackdrop = frame && Number(getComputedStyle(mask).opacity)
  const previousButton = buttonVisual && frame?.button && readAppearance(buttonVisual, frame.button.blur)
  if (active?.exit?.fade) {
    const fading = previousButton ?? previousPanel
    const fadeLayer = previousButton ? buttonLayer.value : outer
    if (fading && fadeLayer) fading.opacity *= Number(getComputedStyle(fadeLayer).opacity)
  }

  clearAnimation()
  if (opening) showModal(element)
  else beginExit(element)

  const layout = measured ?? positioner?.measure(!opening)
  if (opening && layout?.placement) positioner?.place(layout.placement)
  const geometry = measureGeometry(outer, layout)
  const anchor = geometry.trigger
  const layer = buttonLayer.value
  let button: HTMLDivElement | undefined
  if (layer && anchor?.element.hasAttribute('data-animated-button') && geometry.panel.width && geometry.panel.height) {
    button = mountButtonVisual(anchor.element, anchor.bounds, anchor.visible, layer)
  } else if (!anchor && previousButton) {
    // Let the visual finish fading if its source was clipped or removed.
    button = buttonVisual
  } else removeButtonVisual()
  if (!anchor || !button) restoreTrigger()

  const canContinue = active && active.timeline.travels === !!anchor &&
    (!anchor || !!active.timeline.button === !!button)
  const timeline = createTimeline(canContinue ? active.timeline.opening : opening, surface, mask, geometry, button)
  const start = canContinue ? Math.min(time, timeline.duration) : 0
  const buttonBounds = button && (anchor?.bounds ?? button.getBoundingClientRect())
  const initial = previousPanel && {
    panel: { ...previousPanel, pose: fitTo(geometry.panel, previousPanel.rect) },
    backdrop: previousBackdrop ?? 0,
    button: previousButton && buttonBounds && { ...previousButton, pose: fitTo(buttonBounds, previousButton.rect) },
  }
  playTimeline(element, timeline, start, opening, initial)
}

function sync(reduceMotion: boolean) {
  const element = dialog.value
  const layer = panelLayer.value
  const surface = panel.value
  const motion = panelMotion.value
  if (!element || !layer || !surface || !motion) return

  const opening = open.value
  const metrics = positionMetrics.value
  if (reduceMotion || typeof motion.animate !== 'function') {
    clearAnimation()
    removeButtonVisual()
    restoreTrigger()
    if (opening) {
      if (metrics) positioner ??= trackPosition(element, layer, surface, metrics)
      else stopPositioning()
      showModal(element)
      positioner?.place()
    } else closeModal(element)
    return
  }
  if (element.open === opening) return

  positioner ??= trackPosition(element, layer, surface, metrics)
  startTransition(opening)
}

onMounted(() => {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const onMotionChange = () => sync(motion.matches)
  motion.addEventListener('change', onMotionChange)
  removeMotionListener = () => motion.removeEventListener('change', onMotionChange)
  watch(() => [props.triggerId, props.preferredDirection], () => positioner?.invalidate(), { flush: 'post' })
  watch(open, async (isOpen) => {
    if (isOpen && !dialog.value?.open && !dialog.value?.hasAttribute('data-closing') && position.value !== props.position) {
      position.value = props.position
      await nextTick()
      if (!open.value) return
    }
    sync(motion.matches)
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
      <div ref="panelMotion">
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
    </div>
    <div ref="backdrop" class="animated-dialog__backdrop" aria-hidden="true"></div>
    <div ref="buttonLayer" class="animated-dialog__button-layer" aria-hidden="true" inert></div>
    <div v-if="position === 'anchored'" ref="positionMetrics" class="animated-dialog__position-metrics" aria-hidden="true" inert></div>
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
  backdrop-filter: var(--animated-dialog-backdrop-blur, none);
}

.animated-dialog__button-layer {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 1;
  pointer-events: none;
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
  border: var(--animated-dialog-border, none);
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

.animated-dialog[data-position='anchored'] {
  margin: 0;
  width: auto;
  height: auto;
}

.animated-dialog__position-metrics {
  position: absolute;
  inset: 0;
  visibility: hidden;
  pointer-events: none;
  padding: max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
    max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
}

.animated-dialog__position-metrics::before {
  content: '';
  position: absolute;
  width: var(--animated-dialog-width, 30rem);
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
