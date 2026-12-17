import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { DarkTheme, Theme } from '../../theme.tsx'

const SURFACES = ['lvl0', 'lvl1', 'lvl2', 'lvl3', 'lvl4'] as const
const TEXTS = ['primary', 'secondary', 'muted', 'link'] as const
const ACTIONS = ['primary', 'secondary', 'danger'] as const
const STATUS_ACTIONS = ['success', 'warning'] as const
const ACTION_STATES = ['background', 'backgroundHover', 'backgroundActive'] as const
const BRAND_SOLID_STATES = ['background', 'backgroundHover', 'backgroundActive'] as const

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

      it('keeps control boundaries at WCAG 1.4.11 non-text contrast', () => {
        for (let surface of SURFACES) {
          assertContrast(
            `${mode} colors.border.control on surface.${surface}`,
            values.colors.border.control,
            values.surface[surface],
            NON_TEXT_AA,
          )
          // Error/outline control edges use the danger border token, so it
          // must clear the same non-text threshold on every surface.
          assertContrast(
            `${mode} action.danger.border on surface.${surface}`,
            values.colors.action.danger.border,
            values.surface[surface],
            NON_TEXT_AA,
          )
        }

        // The same boundary must hold when a control sits on the secondary
        // action fill (including its hover/active states).
        for (let state of ACTION_STATES) {
          assertContrast(
            `${mode} colors.border.control on action.secondary.${state}`,
            values.colors.border.control,
            values.colors.action.secondary[state],
            NON_TEXT_AA,
          )
        }
      })

      it('keeps checkbox accent fills at WCAG 1.4.11 non-text contrast', () => {
        let accents = [
          ['focus.ring', values.colors.focus.ring],
          ['success.foreground', values.colors.success.foreground],
          ['action.primary.background', values.colors.action.primary.background],
          ['action.danger.border', values.colors.action.danger.border],
        ] as const

        for (let surface of SURFACES) {
          for (let [label, color] of accents) {
            assertContrast(
              `${mode} ${label} checkbox accent on surface.${surface}`,
              color,
              values.surface[surface],
              NON_TEXT_AA,
            )
          }
        }
      })

      it('keeps the brand accent readable and its solid fill accessible', () => {
        for (let surface of SURFACES) {
          assertContrast(
            `${mode} brand.accent on surface.${surface}`,
            values.colors.brand.accent,
            values.surface[surface],
            TEXT_AA,
          )
          assertContrast(
            `${mode} brand.border on surface.${surface}`,
            values.colors.brand.border,
            values.surface[surface],
            NON_TEXT_AA,
          )
        }

        assertContrast(
          `${mode} brand.accent on brand.subtle`,
          values.colors.brand.accent,
          values.colors.brand.subtle,
          TEXT_AA,
        )

        for (let state of BRAND_SOLID_STATES) {
          assertContrast(
            `${mode} brand.foreground on brand.${state}`,
            values.colors.brand.foreground,
            values.colors.brand[state],
            TEXT_AA,
          )
        }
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

        // Primary actions are the solid brand fill; the two token groups must
        // not drift into separate palettes again.
        for (let state of BRAND_SOLID_STATES) {
          assert.equal(
            values.colors.action.primary[state],
            values.colors.brand[state],
            `${mode} action.primary.${state} must match brand.${state}`,
          )
        }
        assert.equal(
          values.colors.action.primary.foreground,
          values.colors.brand.foreground,
          `${mode} action.primary.foreground must match brand.foreground`,
        )
        assert.equal(
          values.colors.action.primary.border,
          values.colors.brand.border,
          `${mode} action.primary.border must match brand.border`,
        )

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
