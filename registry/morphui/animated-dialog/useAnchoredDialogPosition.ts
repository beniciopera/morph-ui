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

type Edges = { left: number; top: number; right: number; bottom: number }
type Side = 'down' | 'up' | 'both'

export type DialogRect = Edges & { width: number; height: number }
export type PreferredDirection = 'auto' | 'left' | 'right' | 'up' | 'down'

export type AnchoredPlacement = {
  rect: DialogRect
  side: Side
}

export type TriggerGeometry = {
  element: HTMLElement
  bounds: DialogRect
  visible: DialogRect
}

export function dialogRect(left: number, top: number, right: number, bottom: number): DialogRect {
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function boundDialogRect(rect: Edges, bounds: Edges): DialogRect {
  return dialogRect(
    clamp(rect.left, bounds.left, bounds.right),
    clamp(rect.top, bounds.top, bounds.bottom),
    clamp(rect.right, bounds.left, bounds.right),
    clamp(rect.bottom, bounds.top, bounds.bottom),
  )
}

export function sameDialogRect(a: DialogRect, b: DialogRect) {
  return a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom
}

export function resolveAnchoredPlacement(options: {
  bounds: DialogRect
  trigger?: DialogRect
  preferredWidth: number
  naturalHeight: (width: number) => number
  usefulHeight: number
  rtl?: boolean
  previousSide?: Side
  preferredDirection?: PreferredDirection
}): AnchoredPlacement {
  const { bounds, preferredWidth, naturalHeight, usefulHeight, rtl, previousSide, preferredDirection } = options
  const anchor = options.trigger && boundDialogRect(options.trigger, bounds)
  const width = Math.min(bounds.width, Math.max(preferredWidth, anchor?.width ?? 0))
  const desiredHeight = Math.max(naturalHeight(width), anchor?.height ?? 0)

  if (!anchor) {
    const height = Math.min(desiredHeight, bounds.height)
    const left = bounds.left + (bounds.width - width) / 2
    const top = bounds.top + (bounds.height - height) / 2
    return { rect: dialogRect(left, top, left + width, top + height), side: 'both' }
  }

  const preferLeft = preferredDirection === 'left' || (preferredDirection !== 'right' && !!rtl)
  const start = preferLeft ? anchor.right - width : anchor.left
  const end = preferLeft ? anchor.left : anchor.right - width
  const fits = (left: number) => left >= bounds.left && left <= bounds.right - width
  const useEnd = !fits(start) && fits(end)
  const left = useEnd ? end : clamp(start, bounds.left, bounds.right - width)
  const room = { down: bounds.bottom - anchor.top, up: anchor.bottom - bounds.top }
  const preferUp = preferredDirection === 'up' || (preferredDirection !== 'down' && previousSide === 'up')
  const first = preferUp ? 'up' : 'down'
  const second = first === 'down' ? 'up' : 'down'
  const side = room[first] >= desiredHeight ? first
    : room[second] >= desiredHeight || room[second] > room[first] ? second : first

  if (room[side] < Math.min(desiredHeight, usefulHeight, bounds.height)) {
    const height = Math.min(desiredHeight, bounds.height)
    const top = clamp((anchor.top + anchor.bottom - height) / 2, bounds.top, bounds.bottom - height)
    return { rect: dialogRect(left, top, left + width, top + height), side: 'both' }
  }

  const height = Math.min(desiredHeight, room[side])
  const top = side === 'down' ? anchor.top : anchor.bottom - height
  return { rect: dialogRect(left, top, left + width, top + height), side }
}

function insetViewport(view: DialogRect, padding: Edges) {
  // Retain a usable box if the keyboard or zoom leaves less space than the margins.
  const scaleX = Math.min(1, Math.max(0, view.width - 1) / Math.max(1, padding.left + padding.right))
  const scaleY = Math.min(1, Math.max(0, view.height - 1) / Math.max(1, padding.top + padding.bottom))
  return dialogRect(view.left + padding.left * scaleX, view.top + padding.top * scaleY,
    view.right - padding.right * scaleX, view.bottom - padding.bottom * scaleY)
}

function clippingAncestors(element: HTMLElement) {
  const clips: { element: HTMLElement; x: boolean; y: boolean }[] = []
  let position = getComputedStyle(element).position
  for (let parent = element.parentElement; parent && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    if (position === 'absolute' || position === 'fixed') {
      const containsPositioned = [style.transform, style.translate, style.rotate, style.scale, style.perspective,
        style.filter, style.backdropFilter].some(value => value && value !== 'none') ||
        /layout|paint|strict|content/.test(style.contain) ||
        /transform|translate|rotate|scale|perspective|filter|contain/.test(style.willChange) ||
        style.contentVisibility === 'auto' || (style.containerType && style.containerType !== 'normal')
      // An out-of-flow box escapes overflow between itself and its containing block.
      if (!containsPositioned && (position === 'fixed' || style.position === 'static')) continue
    }
    const x = style.overflowX !== 'visible'
    const y = style.overflowY !== 'visible'
    if (x || y) clips.push({ element: parent, x, y })
    position = style.position
  }
  return clips
}

export function useAnchoredDialogPosition(options: {
  root: HTMLDialogElement
  layer: HTMLDivElement
  panel: HTMLDivElement
  metrics: HTMLDivElement | null
  getTrigger: () => HTMLElement | null
  getPreferredDirection: () => PreferredDirection
}) {
  const { root, layer, panel, metrics, getTrigger, getPreferredDirection } = options
  let previousSide: Side | undefined
  let lastAnchor: DialogRect | undefined
  let rtl = false
  let frame = 0
  let scrollFrame = 0
  let pendingScroll = false
  let render: ((layoutChanged: boolean) => void) | undefined
  let renderScroll: (() => boolean) | undefined
  let layoutChanged = false
  let observer: ResizeObserver | undefined
  let treeObserver: MutationObserver | undefined
  let movementObserver: IntersectionObserver | undefined
  let watchedBounds: DOMRect | undefined
  let trigger: HTMLElement | null = null
  let clips: ReturnType<typeof clippingAncestors> = []
  let dirty = true
  let height = 0
  let width = -1
  let rem = 16
  let preferredWidth = 480
  let padding: Edges = { left: 16, top: 16, right: 16, bottom: 16 }
  let placed: AnchoredPlacement | undefined

  function schedule() {
    if (!render || frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const invalidated = layoutChanged
      layoutChanged = false
      render?.(invalidated)
    })
  }

  function invalidate() {
    dirty = true
    layoutChanged = true
    schedule()
  }

  function onScroll() {
    if (scrollFrame) {
      pendingScroll = true
      return
    }
    if (frame || !renderScroll?.()) {
      schedule()
      return
    }

    // Scroll geometry is already up to date. Apply the exit correction before this paint.
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0
      if (!pendingScroll) return
      pendingScroll = false
      onScroll()
    })
  }

  function watchMovement(element: HTMLElement, bounds: DOMRect) {
    if (typeof IntersectionObserver === 'undefined' ||
      (watchedBounds?.x === bounds.x && watchedBounds.y === bounds.y &&
        watchedBounds.width === bounds.width && watchedBounds.height === bounds.height)) return
    movementObserver?.disconnect()
    watchedBounds = bounds
    const html = document.documentElement
    // Fit the observation region to the trigger, so a layout-only move from
    // this box crosses the threshold even when it stays inside the viewport.
    const margin = [-bounds.top, bounds.right - html.clientWidth, bounds.bottom - html.clientHeight, -bounds.left]
    movementObserver = new IntersectionObserver(([entry]) => {
      if (entry && !sameDialogRect(entry.boundingClientRect, bounds)) schedule()
    }, { rootMargin: margin.map(value => `${Math.ceil(value)}px`).join(' '), threshold: [0, 1] })
    movementObserver.observe(element)
  }

  function readTrigger(view: DialogRect, observeMovement: boolean) {
    const element = getTrigger()
    if (element !== trigger) {
      if (trigger) observer?.unobserve(trigger)
      movementObserver?.disconnect()
      watchedBounds = undefined
      trigger = element
      if (element) observer?.observe(element, { box: 'border-box' })
      dirty = true
    }
    if (!element?.isConnected) return
    const style = getComputedStyle(element)
    if (dirty) {
      rtl = style.direction === 'rtl'
      clips = clippingAncestors(element)
    }

    const bounds = element.getBoundingClientRect()
    if (!bounds.width || !bounds.height || style.visibility !== 'visible') return
    if (observeMovement) watchMovement(element, bounds)
    let visible = boundDialogRect(bounds, view)
    for (const clip of clips) {
      const rect = clip.element.getBoundingClientRect()
      const scaleX = rect.width / (clip.element.offsetWidth || rect.width || 1)
      const scaleY = rect.height / (clip.element.offsetHeight || rect.height || 1)
      const left = rect.left + clip.element.clientLeft * scaleX
      const top = rect.top + clip.element.clientTop * scaleY
      if (clip.x) {
        visible = boundDialogRect(visible, { ...visible, left, right: left + clip.element.clientWidth * scaleX })
      }
      if (clip.y) {
        visible = boundDialogRect(visible, { ...visible, top, bottom: top + clip.element.clientHeight * scaleY })
      }
    }
    if (visible.width > 0 && visible.height > 0) return { element, bounds, visible } satisfies TriggerGeometry
  }

  function viewportBounds() {
    const visual = window.visualViewport
    const left = visual?.offsetLeft ?? 0
    const top = visual?.offsetTop ?? 0
    return dialogRect(left, top, left + (visual?.width ?? document.documentElement.clientWidth),
      top + (visual?.height ?? document.documentElement.clientHeight))
  }

  function measureTrigger() {
    return readTrigger(viewportBounds(), false)
  }

  function measure(keepPlacement = false) {
    const origin = root.getBoundingClientRect()
    const viewport = viewportBounds()
    const current = readTrigger(viewport, !keepPlacement)
    const relative = (rect: DialogRect) => dialogRect(rect.left - origin.left, rect.top - origin.top,
      rect.right - origin.left, rect.bottom - origin.top)
    if (dirty && metrics) {
      const style = getComputedStyle(metrics)
      padding = {
        left: parseFloat(style.paddingLeft), top: parseFloat(style.paddingTop),
        right: parseFloat(style.paddingRight), bottom: parseFloat(style.paddingBottom),
      }
      rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      preferredWidth = parseFloat(getComputedStyle(metrics, '::before').width) || 30 * rem
    }

    if (!metrics) {
      dirty = false
      return { origin, current, placement: undefined }
    }

    if (current) lastAnchor = relative(current.visible)
    const view = relative(viewport)
    const placement = keepPlacement && placed ? placed : resolveAnchoredPlacement({
      bounds: insetViewport(view, padding), trigger: lastAnchor, preferredWidth,
      usefulHeight: 12 * rem, rtl, previousSide, preferredDirection: getPreferredDirection(),
      naturalHeight(nextWidth) {
        if (dirty || nextWidth !== width) {
          const previousWidth = layer.style.width
          const heightProperty = '--animated-dialog-available-height'
          const previousHeight = layer.style.getPropertyValue(heightProperty)
          layer.style.width = `${nextWidth}px`
          layer.style.setProperty(heightProperty, 'none')
          // Measure the unscaled content, including while the panel is animating.
          height = panel.offsetHeight
          layer.style.width = previousWidth
          layer.style.setProperty(heightProperty, previousHeight)
          width = nextWidth
        }
        return height
      },
    })
    if (keepPlacement && dirty) width = -1
    dirty = false
    previousSide = placement.side
    return { view, origin, current, placement }
  }

  function place(placement = measure().placement) {
    if (!placement) return

    const { rect } = placement
    if (!placed || !sameDialogRect(placed.rect, rect)) {
      layer.style.left = `${rect.left}px`
      layer.style.top = `${rect.top}px`
      layer.style.width = `${rect.width}px`
      layer.style.setProperty('--animated-dialog-available-height', `${rect.height}px`)
    }
    placed = placement
  }

  function track(update: (layoutChanged: boolean) => void, updateOnScroll: () => boolean) {
    render = update
    renderScroll = updateOnScroll
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(invalidate)
      observer.observe(panel, { box: 'border-box' })
      if (trigger) observer.observe(trigger, { box: 'border-box' })
    }
    if (typeof MutationObserver !== 'undefined') {
      treeObserver = new MutationObserver(records => {
        if (records.some(record => !root.contains(record.target))) invalidate()
      })
      treeObserver.observe(document.body, { childList: true, subtree: true })
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', invalidate, { passive: true })
    window.visualViewport?.addEventListener('resize', invalidate)
    window.visualViewport?.addEventListener('scroll', onScroll)
  }

  function stop() {
    cancelAnimationFrame(frame)
    cancelAnimationFrame(scrollFrame)
    render = undefined
    renderScroll = undefined
    observer?.disconnect()
    treeObserver?.disconnect()
    movementObserver?.disconnect()
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', invalidate)
    window.visualViewport?.removeEventListener('resize', invalidate)
    window.visualViewport?.removeEventListener('scroll', onScroll)
    for (const property of ['left', 'top', 'width', '--animated-dialog-available-height']) {
      layer.style.removeProperty(property)
    }
  }

  return { measure, measureTrigger, place, track, invalidate, stop }
}
