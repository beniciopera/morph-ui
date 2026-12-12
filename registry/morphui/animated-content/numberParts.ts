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

interface NumberToken {
  key: string
  text: string
  digit: boolean
}

export function createNumberFormat(locale: string, options?: Intl.NumberFormatOptions) {
  const formatter = new Intl.NumberFormat(locale, options)
  const resolved = formatter.resolvedOptions()
  const digits = new Intl.NumberFormat(resolved.locale, {
    numberingSystem: resolved.numberingSystem,
    useGrouping: false,
  })
  return {
    formatter,
    key: JSON.stringify(resolved),
    locale: resolved.locale,
    standard: resolved.notation === 'standard',
    glyphs: Array.from({ length: 10 }, (_, digit) => digits.format(digit)),
  }
}

export function formatNumber(value: number, format: ReturnType<typeof createNumberFormat>) {
  const parts = format.formatter.formatToParts(value)
  return {
    value,
    formatKey: format.key,
    locale: format.locale,
    text: parts.map(part => part.value).join(''),
    tokens: format.standard && Number.isFinite(value) ? digitTokens(parts) : undefined,
  }
}

export function digitRoll(glyphs: string[], from: string | undefined, to: string, direction: 1 | -1) {
  const start = from === undefined ? -1 : glyphs.indexOf(from)
  const end = glyphs.indexOf(to)
  if (start < 0 || end < 0) return [from ?? '', to]

  const base = glyphs.length
  const steps = ((end - start) * direction + base) % base || base
  return Array.from({ length: steps + 1 }, (_, step) => glyphs[(start + step * direction + base) % base])
}

function digitTokens(parts: Intl.NumberFormatPart[]): NumberToken[] {
  let integer = parts.reduce((length, part) => (
    part.type === 'integer' ? length + Array.from(part.value).length : length
  ), 0)
  let fraction = 0
  const occurrences = new Map<string, number>()

  return parts.flatMap<NumberToken>((part) => {
    if (part.type === 'integer') {
      return Array.from(part.value, text => ({ key: `integer-${--integer}`, text, digit: true }))
    }
    if (part.type === 'fraction') {
      return Array.from(part.value, text => ({ key: `fraction-${++fraction}`, text, digit: true }))
    }
    if (part.type === 'group') {
      return { key: `group-${integer}`, text: part.value, digit: false }
    }

    const index = occurrences.get(part.type) ?? 0
    occurrences.set(part.type, index + 1)
    return { key: `${part.type}-${index}`, text: part.value, digit: false }
  })
}
