<script setup lang="ts" generic="Value extends string | number | boolean">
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

import { computed, shallowRef, useTemplateRef } from 'vue'
import { useLatestTransition } from './useLatestTransition'

const props = withDefaults(defineProps<{
  value: Value
  effect?: 'blur' | 'slide-up'
}>(), { effect: 'blur' })

defineSlots<{ default?: (props: { value: Value }) => unknown }>()

const viewport = useTemplateRef<HTMLSpanElement>('viewport')
const transitionEffect = shallowRef(props.effect)

const state = useLatestTransition(() => props.value, {
  duration: 200,
  prepare() {
    const element = viewport.value
    if (!element) return

    const startWidth = parseFloat(getComputedStyle(element).inlineSize)
    const effect = props.effect
    transitionEffect.value = effect

    return (play) => {
      const outgoing = element.firstElementChild
      const incoming = element.lastElementChild
      if (!outgoing || !incoming || outgoing === incoming) return

      const outgoingWidth = parseFloat(getComputedStyle(outgoing).inlineSize)
      const incomingWidth = parseFloat(getComputedStyle(incoming).inlineSize)
      const endWidth = Math.max(0, startWidth + incomingWidth - outgoingWidth)
      if (Number.isFinite(endWidth) && startWidth !== endWidth) {
        play(element, [{ inlineSize: `${startWidth}px` }, { inlineSize: `${endWidth}px` }])
      }

      if (effect === 'slide-up') {
        const center = { transform: 'translateY(0)', filter: 'blur(0px)' }
        play(outgoing, [center, { transform: 'translateY(-100%)', filter: 'blur(1.5px)' }])
        play(incoming, [{ transform: 'translateY(100%)', filter: 'blur(1.5px)' }, center])
      } else {
        const sharp = { filter: 'blur(0px)', opacity: 1 }
        const blurred = { filter: 'blur(4px)', opacity: 0 }
        play(outgoing, [sharp, blurred])
        play(incoming, [blurred, sharp])
      }
    }
  },
})

const layers = computed(() => {
  const { previous, current } = state.value
  return previous === undefined ? [current] : [previous, current]
})

const effect = computed(() => state.value.previous === undefined ? props.effect : transitionEffect.value)

function layerKey(value: Value) {
  return Object.is(value, -0) ? 'number:-0' : `${typeof value}:${value}`
}
</script>

<template>
  <span ref="viewport" class="animated-swap" :class="{ 'animated-swap--slide-up': effect === 'slide-up' }">
    <span
      v-for="(value, index) in layers"
      :key="layerKey(value)"
      class="animated-swap__layer"
      :aria-hidden="index < layers.length - 1 ? true : undefined"
      :inert="index < layers.length - 1"
    >
      <slot :value="value">{{ String(value) }}</slot>
    </span>
  </span>
</template>

<style scoped>
.animated-swap {
  display: inline-grid;
  grid-template-columns: minmax(0, 1fr);
}

.animated-swap--slide-up {
  overflow: hidden;
  overflow: clip;
}

.animated-swap__layer {
  grid-area: 1 / 1;
  justify-self: start;
  align-content: center;
  inline-size: max-content;
}
</style>
