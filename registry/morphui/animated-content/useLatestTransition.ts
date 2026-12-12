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

import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'

type Play = (element: Element, keyframes: Keyframe[], duration?: number) => void
type RunningAnimation = { element: Element, animation: Animation, finished: Promise<unknown> }
type Transition = { animations: RunningAnimation[] }

interface TransitionContext {
  interrupted: boolean
  retain: (element: Element) => boolean
}

interface TransitionOptions<T> {
  duration: number
  easing?: string
  interruptible?: boolean
  prepare: (previous: T, current: T, context: TransitionContext) => ((play: Play) => void) | undefined
  equals?: (previous: T, current: T) => boolean
  shouldReset?: (previous: T, current: T) => boolean
}

export function useLatestTransition<T>(read: () => T, options: TransitionOptions<T>) {
  const state = shallowRef<{ current: T, previous?: T }>({ current: read() })
  const equals = options.equals ?? Object.is
  let mounted = false
  let supported = false
  let preference: MediaQueryList | undefined
  let active: Transition | undefined

  function cancel(retained?: Set<RunningAnimation>) {
    const transition = active
    active = undefined
    transition?.animations.forEach((entry) => {
      if (!retained?.has(entry)) entry.animation.cancel()
    })
  }

  function settle(current: T) {
    cancel()
    state.value = { current }
  }

  async function run(transition: Transition, play: (animate: Play) => void) {
    await nextTick()
    if (active !== transition) return

    try {
      play((element, keyframes, duration = options.duration) => {
        const animation = element.animate(keyframes, {
          duration,
          easing: options.easing ?? 'ease-out',
          fill: 'both',
        })
        transition.animations.push({ element, animation, finished: animation.finished.catch(() => undefined) })
      })
      await Promise.all(transition.animations.map(entry => entry.finished))
    } catch {
      if (active === transition) settle(read())
      return
    }

    if (active !== transition) return
    state.value = { current: state.value.current }
    // Let Vue remove the outgoing layer before the next transition measures it.
    await nextTick()
    if (active !== transition) return
    cancel()
    sync()
  }

  function sync() {
    const latest = read()
    const { current } = state.value

    if (!mounted || !supported || preference?.matches || options.shouldReset?.(current, latest)) {
      if (active || !equals(current, latest)) settle(latest)
      return
    }
    if (equals(current, latest) || (active && !options.interruptible)) return

    // Read the in-flight presentation before cancellation clears its styles.
    const retained = new Set<RunningAnimation>()
    const play = options.prepare(current, latest, {
      interrupted: Boolean(active),
      retain(element) {
        const entry = active?.animations.find(entry => entry.element === element && entry.animation.playState !== 'finished')
        if (!entry) return false
        retained.add(entry)
        return true
      },
    })
    if (!play) {
      settle(latest)
      return
    }

    cancel(retained)
    const transition: Transition = { animations: [...retained] }
    active = transition
    state.value = { current: latest, previous: current }
    void run(transition, play)
  }

  watch(read, sync)

  onMounted(() => {
    mounted = true
    supported = typeof Element.prototype.animate === 'function'
    preference = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    preference?.addEventListener('change', sync)
    settle(read())
  })

  onBeforeUnmount(() => {
    preference?.removeEventListener('change', sync)
    cancel()
  })

  return state
}
