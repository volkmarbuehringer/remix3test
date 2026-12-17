import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { DarkTheme, Theme } from '../../theme.tsx'

const SURFACES = ['lvl0', 'lvl1', 'lvl2', 'lvl3', 'lvl4'] as const
const TEXTS = ['primary', 'secondary', 'muted', 'link'] as const
const ACTIONS = ['primary', 'secondary', 'danger'] as const
const STATUS_ACTIONS = ['success', 'warning'] as const
const ACTION_STATES = ['background', 'backgroundHover', 'backgroundActive'] as const

const TEXT_AA = 4.5
const NON_TEXT_AA = 3

function parseHex(color: string): [number, number, number] {
  let hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1]
  if (!hex) throw new Error(`Expected a 6-digit hex color, got "${color}"`)

  let channels = [0, 2, 4].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
  return [channels[0]!, channels[1]!, channels[2]!]
}

function luminance(value: string): number {
  let [r, g, b] = parseHex(value).map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrast(foreground: string, background: string): number {
  let foregroundLuminance = luminance(foreground)
  let backgroundLuminance = luminance(background)
  let lighter = Math.max(foregroundLuminance, backgroundLuminance)
  let darker = Math.min(foregroundLuminance, backgroundLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}

function asColor(value: string | number, label: string): string {
  if (typeof value !== 'string') {
    throw new Error(`${label}: expected a color string, got ${typeof value}`)
  }
  return value
}

function assertContrast(
  label: string,
  foreground: string | number,
  background: string | number,
  minimum: number,
): void {
  let foregroundColor = asColor(foreground, label)
  let backgroundColor = asColor(background, label)
  let ratio = contrast(foregroundColor, backgroundColor)
  assert.ok(
    ratio >= minimum,
    `${label}: ${foregroundColor} on ${backgroundColor} is ${ratio.toFixed(2)}:1; expected at least ${minimum}:1`,
  )
}

describe('theme contrast', () => {
  for (let [mode, values] of [
    ['light', Theme.values],
    ['dark', DarkTheme.values],
  ] as const) {
    describe(mode, () => {
      it('keeps text tokens at WCAG AA on every surface level', () => {
        for (let surface of SURFACES) {
          for (let token of TEXTS) {
            assertContrast(
              `${mode} colors.text.${token} on surface.${surface}`,
              values.colors.text[token],
              values.surface[surface],
              TEXT_AA,
            )
          }

          assertContrast(
            `${mode} focus ring on surface.${surface}`,
            values.colors.focus.ring,
            values.surface[surface],
            NON_TEXT_AA,
          )
          assertContrast(
            `${mode} surface.dangerText on surface.${surface}`,
            values.surface.dangerText,
            values.surface[surface],
            TEXT_AA,
          )
          assertContrast(
            `${mode} surface.successText on surface.${surface}`,
            values.surface.successText,
            values.surface[surface],
            TEXT_AA,
          )
        }

        assertContrast(
          `${mode} danger text on danger surface`,
          values.surface.dangerText,
          values.surface.dangerBg,
          TEXT_AA,
        )
        assertContrast(
          `${mode} success text on success surface`,
          values.surface.successText,
          values.surface.successBg,
          TEXT_AA,
        )
      })

      it('keeps action foregrounds at WCAG AA in every interaction state', () => {
        for (let actionName of ACTIONS) {
          let action = values.colors.action[actionName]
          for (let state of ACTION_STATES) {
            assertContrast(
              `${mode} action.${actionName}.foreground on ${state}`,
              action.foreground,
              action[state],
              TEXT_AA,
            )
          }
        }

        for (let statusName of STATUS_ACTIONS) {
          let status = values.colors[statusName]
          for (let state of ACTION_STATES) {
            assertContrast(
              `${mode} ${statusName}.foreground on ${state}`,
              status.foreground,
              status[state],
              TEXT_AA,
            )
          }
        }
      })
    })
  }
})
