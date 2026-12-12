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

import { computed, shallowRef, useTemplateRef } from 'vue'
import { createNumberFormat, digitRoll, formatNumber } from './numberParts'
import { useLatestTransition } from './useLatestTransition'

const props = withDefaults(defineProps<{
  value: number
  locale?: string
  format?: Intl.NumberFormatOptions
}>(), { locale: 'en-US' })

type Direction = 1 | -1

interface DigitMotion {
  direction: Direction
  glyphs: string[]
  from: string
  to: string
  filter: string
}

interface TokenPosition {
  left: number
  opacity: number
  text: string
}

interface RollFrame {
  direction: Direction
  digits: Map<string, DigitMotion>
  exiting: { key: string, position: TokenPosition }[]
  top: number
}

const viewport = useTemplateRef<HTMLSpanElement>('viewport')
const visual = useTemplateRef<HTMLElement>('visual')
const exitLayer = useTemplateRef<HTMLSpanElement>('exitLayer')
const formatter = computed(() => createNumberFormat(props.locale, { ...props.format }))
const snapshot = computed(() => formatNumber(props.value, formatter.value))
const moving = shallowRef<RollFrame>()
let lastUpdate = -Infinity

function tokenNodes(line: HTMLElement) {
  return new Map(Array.from(line.querySelectorAll<HTMLElement>('[data-digit-token]'), node => [node.dataset.digitToken!, node]))
}

function readReel(track: Element, direction: Direction) {
  const glyphs = Array.from(track.children, row => row.textContent ?? '')
  const style = getComputedStyle(track)
  const rowHeight = parseFloat(style.blockSize) / glyphs.length
  if (!(rowHeight > 0)) return

  const transform = style.transform === 'none' ? 0 : new DOMMatrixReadOnly(style.transform).m42
  const last = glyphs.length - 1
  const reverse = track.classList.contains('animated-digits__track--reverse')
  const rawPosition = reverse ? last + transform / rowHeight : -transform / rowHeight
  const position = Math.max(0, Math.min(rawPosition, last))
  const nearest = Math.round(position)
  const filter = style.filter === 'none' ? 'blur(0px)' : style.filter

  if (Math.abs(position - nearest) < .001) {
    return { glyph: glyphs[nearest], partial: undefined, filter }
  }

  const row = Math.floor(position)
  const progress = position - row
  if (reverse === (direction === -1)) {
    return { glyph: glyphs[row], partial: { glyph: glyphs[row + 1], progress }, filter }
  }
  // Reversing the row order preserves the two glyphs already in view.
  return { glyph: glyphs[row + 1], partial: { glyph: glyphs[row], progress: 1 - progress }, filter }
}

const state = useLatestTransition(() => snapshot.value, {
  duration: 420,
  easing: 'cubic-bezier(.22, .72, .25, 1)',
  interruptible: true,
  equals: (before, after) => Object.is(before.value, after.value) && before.formatKey === after.formatKey,
  shouldReset: (before, after) => before.formatKey !== after.formatKey || !after.tokens,
  prepare(before, after, { interrupted, retain }) {
    const container = viewport.value
    const line = visual.value
    if (!container || !line || !before.tokens || !after.tokens) return

    const crossesZero = (before.value < 0 && after.value > 0) || (before.value > 0 && after.value < 0)
    const sameText = !crossesZero && before.text === after.text
    if (!interrupted && sameText) return

    const now = performance.now()
    const interval = now - lastUpdate
    lastUpdate = now
    const rapid = interrupted && interval < 120
    const duration = rapid ? Math.max(95, Math.min(180, interval * 2)) : undefined
    const previous = new Map(before.tokens.map(token => [token.key, token]))
    const next = new Map(after.tokens.map(token => [token.key, token]))
    const trend = after.value > before.value ? 1 : -1
    const direction = sameText ? moving.value?.direction ?? trend : trend
    const widthBefore = parseFloat(getComputedStyle(container).inlineSize)
    const positions = new Map<string, TokenPosition>()
    const exiting = new Map<string, TokenPosition>()
    const nodesBefore = tokenNodes(line)

    exitLayer.value?.querySelectorAll<HTMLElement>('[data-exit-token]').forEach((node) => {
      const key = node.dataset.exitToken!
      const text = node.textContent ?? ''
      const opacity = parseFloat(getComputedStyle(node).opacity || '1')
      if (opacity <= .01) return
      const position = { left: parseFloat(node.style.left), opacity, text }
      if (next.get(key)?.text === text) positions.set(key, position)
      else exiting.set(key, position)
    })

    for (const [key, node] of nodesBefore) {
      const token = previous.get(key)
      if (!token) continue
      const incoming = next.get(key)
      const position = {
        left: node.offsetLeft,
        opacity: parseFloat(getComputedStyle(node).opacity || '1'),
        text: token.text,
      }
      positions.set(key, position)
      if (node.offsetWidth > 0 && (!incoming || (!token.digit && token.text !== incoming.text))) {
        const track = node.querySelector('.animated-digits__track')
        const reel = track && readReel(track, direction)
        const glyph = reel && (reel.partial && reel.partial.progress > .5 ? reel.partial.glyph : reel.glyph)
        exiting.set(key, { ...position, text: glyph ?? position.text })
      }
    }

    const digits = new Map<string, DigitMotion>()
    const retained = new Set<string>()
    for (const token of after.tokens) {
      if (!token.digit) continue
      const track = nodesBefore.get(token.key)?.querySelector('.animated-digits__track')
      const motion = moving.value?.digits.get(token.key)
      if (!crossesZero && previous.get(token.key)?.text === token.text && motion && track && retain(track)) {
        digits.set(token.key, motion)
        retained.add(token.key)
        continue
      }
      const reel = track && readReel(track, direction)
      const glyph = reel?.glyph ?? positions.get(token.key)?.text
      const partial = reel?.partial
      if (!crossesZero && !partial && glyph === token.text) continue

      const start = partial?.progress ?? 0
      const origin = partial?.glyph ?? glyph
      let tail = [token.text]
      if (crossesZero || origin !== token.text) {
        tail = rapid ? [origin ?? '', token.text] : digitRoll(formatter.value.glyphs, origin, token.text, direction)
      }
      const glyphs = partial ? [glyph ?? '', ...tail] : tail
      const last = glyphs.length - 1
      const translate = (row: number) => `translateY(${-100 * row / glyphs.length}%)`
      digits.set(token.key, {
        direction,
        glyphs,
        from: translate(direction === 1 ? start : last - start),
        to: translate(direction === 1 ? last : 0),
        filter: reel?.filter || 'blur(0px)',
      })
    }
    moving.value = { direction, digits, exiting: Array.from(exiting, ([key, position]) => ({ key, position })), top: line.offsetTop }

    return (animate) => {
      const play: typeof animate = (element, keyframes) => animate(element, keyframes, duration)
      const widthAfter = parseFloat(getComputedStyle(container).inlineSize)
      const nodes = Array.from(tokenNodes(line), ([key, node]) => ({ key, node, left: node.offsetLeft }))
      if (Number.isFinite(widthBefore) && Number.isFinite(widthAfter) && widthBefore !== widthAfter) {
        play(container, [{ inlineSize: `${widthBefore}px` }, { inlineSize: `${widthAfter}px` }])
      }

      for (const { key, node, left } of nodes) {
        const position = positions.get(key)
        if (position && position.left !== left) {
          play(node, [{ left: `${position.left - left}px` }, { left: '0px' }])
        }

        const roll = digits.get(key)
        const track = roll && node.querySelector('.animated-digits__track')
        if (roll && track && !retained.has(key)) {
          play(track, [
            { transform: roll.from, filter: roll.filter },
            { filter: 'blur(.8px)' },
            { transform: roll.to, filter: 'blur(0px)' },
          ])
        }

        const opacity = roll || position?.text === next.get(key)?.text ? position?.opacity ?? 1 : 0
        if (opacity < 1) {
          play(node, [{ opacity }, { opacity: 1, offset: .7 }, { opacity: 1 }])
        }
      }

      exitLayer.value?.querySelectorAll<HTMLElement>('[data-exit-token]').forEach((node) => {
        play(node, [{ opacity: Number(node.style.opacity) }, { opacity: 0, offset: .65 }, { opacity: 0 }])
      })
    }
  },
})

const frame = computed(() => state.value.previous ? moving.value : undefined)
</script>

<template>
  <span ref="viewport" class="animated-digits">
    <bdi class="animated-digits__accessible" :lang="state.current.locale">{{ state.current.text }}</bdi>
    <bdi
      ref="visual"
      class="animated-digits__visual"
      :lang="state.current.locale"
      aria-hidden="true"
    >
      <template v-if="state.current.tokens">
        <span
          v-for="token in state.current.tokens"
          :key="token.key"
          :data-digit-token="token.key"
          class="animated-digits__token"
          :class="{ 'animated-digits__digit': token.digit }"
        >
          <span :class="{ 'animated-digits__placeholder': frame?.digits.has(token.key) }">{{ token.text }}</span>
          <span v-if="frame?.digits.has(token.key)" class="animated-digits__reel">
            <span
              class="animated-digits__track"
              :class="{ 'animated-digits__track--reverse': frame.digits.get(token.key)?.direction === -1 }"
              :style="{ transform: frame.digits.get(token.key)?.from }"
            >
              <span v-for="(glyph, index) in frame.digits.get(token.key)?.glyphs" :key="index" class="animated-digits__glyph">{{ glyph }}</span>
            </span>
          </span>
        </span>
      </template>
      <template v-else>{{ state.current.text }}</template>
    </bdi>
    <span v-if="frame?.exiting.length" ref="exitLayer" class="animated-digits__exit" aria-hidden="true">
      <span
        v-for="token in frame.exiting"
        :key="token.key"
        :data-exit-token="token.key"
        class="animated-digits__exit-token"
        :style="{ left: `${token.position.left}px`, top: `${frame.top}px`, opacity: token.position.opacity }"
      >{{ token.position.text }}</span>
    </span>
  </span>
</template>

<style scoped>
.animated-digits {
  display: inline-block;
  position: relative;
  white-space: nowrap;
  text-align: left;
  font-variant-numeric: tabular-nums;
}

.animated-digits__visual {
  display: inline-block;
  inline-size: max-content;
  white-space: pre;
}

.animated-digits__token { position: relative; }
.animated-digits__placeholder { color: transparent; }

.animated-digits__reel {
  position: absolute;
  inset-inline: 0;
  inset-block-start: 50%;
  block-size: 1lh;
  overflow: hidden;
  mask-image: linear-gradient(to bottom, transparent, black 17%, black 83%, transparent);
  transform: translateY(-50%);
  text-align: center;
  user-select: none;
  pointer-events: none;
}

.animated-digits__track {
  position: absolute;
  inset-inline: 0;
  inset-block-start: 0;
  display: flex;
  flex-direction: column;
}

.animated-digits__track--reverse { flex-direction: column-reverse; }

.animated-digits__glyph {
  block-size: 1lh;
  flex: none;
}

.animated-digits__exit {
  position: absolute;
  inset: 0;
  pointer-events: none;
  user-select: none;
}

.animated-digits__exit-token {
  position: absolute;
  white-space: pre;
}

.animated-digits__accessible {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  user-select: none;
}
</style>
