import type { Handle, RemixNode } from 'remix/component'
import { css } from 'remix/component'

import button from './button.ts'
import { input as inputStyles } from '../mixins/input.ts'
import { theme } from './theme.ts'

/**
 * @name Design foundations
 * @description Farbrollen, Typografie, Abstände, Radien, Steuerhöhen und Zustände aus dem Theme-Vertrag.
 * @order 1
 */

function fill(value: string) {
  return css({ backgroundColor: value })
}

const surfaceSwatches = [
  { label: 'surface.lvl0', use: 'Seite / tiefste Fläche', mix: fill(theme.surface.lvl0) },
  { label: 'surface.lvl1', use: 'Angehobene Fläche', mix: fill(theme.surface.lvl1) },
  { label: 'surface.lvl2', use: 'Vertiefte Fläche', mix: fill(theme.surface.lvl2) },
  { label: 'surface.lvl3', use: 'Cursor / Hover', mix: fill(theme.surface.lvl3) },
  { label: 'surface.lvl4', use: 'Stärkste Fläche', mix: fill(theme.surface.lvl4) },
  { label: 'surface.dangerBg', use: 'Gefahrenfläche', mix: fill(theme.surface.dangerBg) },
  { label: 'surface.successBg', use: 'Erfolgsfläche', mix: fill(theme.surface.successBg) },
]

const inkSwatches = [
  { label: 'text.primary', mix: css({ color: theme.colors.text.primary }) },
  { label: 'text.secondary', mix: css({ color: theme.colors.text.secondary }) },
  { label: 'text.muted', mix: css({ color: theme.colors.text.muted }) },
  { label: 'text.link', mix: css({ color: theme.colors.text.link }) },
  { label: 'brand.accent', mix: css({ color: theme.colors.brand.accent }) },
  { label: 'surface.dangerText', mix: css({ color: theme.surface.dangerText }) },
  { label: 'surface.successText', mix: css({ color: theme.surface.successText }) },
]

const borderSwatches = [
  { label: 'border.subtle', mix: fill(theme.colors.border.subtle) },
  { label: 'border.default', mix: fill(theme.colors.border.default) },
  { label: 'border.strong', mix: fill(theme.colors.border.strong) },
  { label: 'border.control', use: 'Steuergrenze (3:1)', mix: fill(theme.colors.border.control) },
  { label: 'focus.ring', use: 'Fokusrahmen (3:1)', mix: fill(theme.colors.focus.ring) },
]

const actionSwatches = [
  {
    label: 'action.primary',
    mix: css({
      backgroundColor: theme.colors.action.primary.background,
      color: theme.colors.action.primary.foreground,
      borderColor: theme.colors.action.primary.border,
    }),
  },
  {
    label: 'action.secondary',
    mix: css({
      backgroundColor: theme.colors.action.secondary.background,
      color: theme.colors.action.secondary.foreground,
      borderColor: theme.colors.action.secondary.border,
    }),
  },
  {
    label: 'action.danger',
    mix: css({
      backgroundColor: theme.colors.action.danger.background,
      color: theme.colors.action.danger.foreground,
      borderColor: theme.colors.action.danger.border,
    }),
  },
  {
    label: 'success',
    mix: css({
      backgroundColor: theme.colors.success.background,
      color: theme.colors.success.foreground,
      borderColor: theme.colors.success.border,
    }),
  },
  {
    label: 'warning',
    mix: css({
      backgroundColor: theme.colors.warning.background,
      color: theme.colors.warning.foreground,
      borderColor: theme.colors.warning.border,
    }),
  },
]

const typeScale = [
  ['xxxs', '10 px'],
  ['xxs', '11 px'],
  ['xs', '12 px'],
  ['sm', '13 px'],
  ['md', '14 px'],
  ['lg', '16 px'],
  ['xl', '20 px'],
  ['xxl', '28 px'],
  ['displaySm', '36 px'],
  ['displayMd', '48 px'],
] as const

const typeSamples = typeScale.map(([token, label]) => ({
  label,
  token: `fontSize.${token}`,
  mix: css({ fontSize: theme.fontSize[token], lineHeight: theme.lineHeight.tight }),
}))

const fontSamples = [
  { label: 'fontFamily.sans / mono', mix: css({ fontFamily: theme.fontFamily.sans }) },
  { label: 'fontFamily.display', mix: css({ fontFamily: theme.fontFamily.display }) },
]

const weightSamples = (['normal', 'medium', 'semibold', 'bold'] as const).map((weight) => ({
  label: `fontWeight.${weight}`,
  mix: css({ fontWeight: theme.fontWeight[weight] }),
}))

const spacingTokens = ['px', 'xs', 'sm', 'md', 'lg', 'xl', 'xxl'] as const

const spaceSamples = spacingTokens.map((token) => ({
  label: `space.${token}`,
  mix: css({ width: theme.space[token], backgroundColor: theme.colors.brand.background }),
}))

const radiusTokens = ['sm', 'md', 'lg', 'xl', 'full'] as const

const radiusSamples = radiusTokens.map((token) => ({
  label: `radius.${token}`,
  mix: css({ borderRadius: theme.radius[token] }),
}))

const controlSizes = ['sm', 'md', 'lg'] as const

const controlSamples = controlSizes.map((size) => ({
  label: `control.height.${size}`,
  mix: css({ height: theme.control.height[size] }),
}))

function Section(handle: Handle<{ title: string; children?: RemixNode; id?: string }>) {
  return () => (
    <section mix={sectionCss} aria-labelledby={handle.props.id}>
      <h2 id={handle.props.id} mix={sectionTitleCss}>
        {handle.props.title}
      </h2>
      {handle.props.children}
    </section>
  )
}

export default function FoundationsDemo(_handle: Handle) {
  return () => (
    <div mix={rootCss}>
      <p mix={noteCss}>
        Alle Beispiele lesen die typisierten Theme-Tokens und folgen dadurch automatisch dem aktiven
        Farbschema. Keine Hex-, RGB- oder Pixelwerte in Produkt-CSS schreiben — stattdessen
        <code> theme.* </code> verwenden.
      </p>

      <Section title="Oberflächen" id="foundations-surfaces">
        <div mix={tileGridCss}>
          {surfaceSwatches.map((item) => (
            <div key={item.label} mix={tileCss}>
              <span mix={[swatchCss, item.mix]} aria-hidden="true" />
              <code mix={codeLabelCss}>{item.label}</code>
              {item.use ? <span mix={hintCss}>{item.use}</span> : null}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Text, Rahmen und Aktionen" id="foundations-colors">
        <div mix={tileGridCss}>
          {inkSwatches.map((item) => (
            <div key={item.label} mix={tileCss}>
              <span mix={[inkSampleCss, item.mix]} aria-hidden="true">
                Aa
              </span>
              <code mix={codeLabelCss}>{item.label}</code>
            </div>
          ))}
          {borderSwatches.map((item) => (
            <div key={item.label} mix={tileCss}>
              <span mix={[swatchCss, item.mix]} aria-hidden="true" />
              <code mix={codeLabelCss}>{item.label}</code>
              {item.use ? <span mix={hintCss}>{item.use}</span> : null}
            </div>
          ))}
          {actionSwatches.map((item) => (
            <div key={item.label} mix={tileCss}>
              <span mix={[actionSampleCss, item.mix]}>Aa</span>
              <code mix={codeLabelCss}>{item.label}</code>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Typografie" id="foundations-type">
        <div mix={typeListCss}>
          {typeSamples.map((item) => (
            <div key={item.label} mix={typeRowCss}>
              <code mix={codeLabelCss}>{item.token}</code>
              <span mix={[item.mix, typeSampleCss]}>Verwaltung {item.label}</span>
            </div>
          ))}
        </div>
        <div mix={stackCss}>
          {fontSamples.map((item) => (
            <div key={item.label} mix={stackCss}>
              <code mix={codeLabelCss}>{item.label}</code>
              <span mix={[item.mix, css({ fontSize: theme.fontSize.lg })]}>
                Verwaltung, Termine und Listen
              </span>
            </div>
          ))}
          <div mix={inlineRowCss}>
            {weightSamples.map((item) => (
              <span key={item.label} mix={[item.mix, css({ fontSize: theme.fontSize.md })]}>
                {item.label}
              </span>
            ))}
          </div>
        </div>
      </Section>

      <Section title="Abstände, Radien und Steuerhöhen" id="foundations-geometry">
        <div mix={geometryGridCss}>
          <div mix={stackCss}>
            <code mix={codeLabelCss}>space.*</code>
            {spaceSamples.map((item) => (
              <div key={item.label} mix={spaceRowCss}>
                <span mix={[spaceBarTrackCss, item.mix]} aria-hidden="true" />
                <code mix={codeLabelCss}>{item.label}</code>
              </div>
            ))}
          </div>
          <div mix={stackCss}>
            <code mix={codeLabelCss}>radius.*</code>
            <div mix={inlineRowCss}>
              {radiusSamples.map((item) => (
                <div key={item.label} mix={radiusItemCss}>
                  <span mix={[radiusBoxCss, item.mix]} aria-hidden="true" />
                  <code mix={codeLabelCss}>{item.label}</code>
                </div>
              ))}
            </div>
          </div>
          <div mix={stackCss}>
            <code mix={codeLabelCss}>control.height.*</code>
            <div mix={stackCss}>
              {controlSamples.map((item) => (
                <div key={item.label} mix={controlRowCss}>
                  <span mix={[controlBoxCss, item.mix]} aria-hidden="true" />
                  <code mix={codeLabelCss}>{item.label}</code>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Section>

      <Section title="Zustände" id="foundations-states">
        <div mix={inlineRowCss}>
          <button type="button" mix={button({ tone: 'primary' })}>
            Primär
          </button>
          <button type="button" mix={button({ tone: 'secondary' })}>
            Sekundär
          </button>
          <button type="button" mix={button({ tone: 'danger' })}>
            Gefahr
          </button>
          <button type="button" mix={button({ tone: 'ghost' })}>
            Ghost
          </button>
          <button type="button" mix={button({ tone: 'primary' })} disabled>
            Deaktiviert
          </button>
        </div>
        <div mix={fieldGridCss}>
          <label mix={fieldCss} htmlFor="foundations-input">
            <span mix={fieldLabelCss}>Eingabe (Fokusring)</span>
            <input
              id="foundations-input"
              type="text"
              placeholder="Name eingeben…"
              mix={[inputStyles.base, inputStyles.focus]}
            />
          </label>
          <label mix={fieldCss} htmlFor="foundations-error">
            <span mix={fieldLabelCss}>Fehlerzustand</span>
            <input
              id="foundations-error"
              type="text"
              defaultValue="Ungültiger Wert"
              aria-invalid="true"
              mix={[inputStyles.base, inputStyles.error]}
            />
          </label>
        </div>
      </Section>
    </div>
  )
}

const rootCss = css({
  display: 'grid',
  gap: theme.space.xl,
  minWidth: 0,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.normal,
  color: theme.colors.text.primary,
})

const noteCss = css({
  margin: 0,
  maxWidth: '60rem',
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.relaxed,
})

const sectionCss = css({
  display: 'grid',
  gap: theme.space.md,
})

const sectionTitleCss = css({
  margin: 0,
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  lineHeight: theme.lineHeight.tight,
  color: theme.colors.text.primary,
})

const tileGridCss = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(11rem, 100%), 1fr))',
  gap: theme.space.sm,
})

const tileCss = css({
  display: 'grid',
  gap: theme.space.xs,
  alignContent: 'start',
  padding: theme.space.sm,
  border: `1px solid ${theme.colors.border.subtle}`,
  borderRadius: theme.radius.md,
  backgroundColor: theme.surface.lvl0,
})

const swatchCss = css({
  display: 'block',
  minHeight: theme.space.xxl,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.sm,
})

const inkSampleCss = css({
  display: 'flex',
  alignItems: 'center',
  minHeight: theme.space.xxl,
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.semibold,
})

const actionSampleCss = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: theme.space.xxl,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
})

const codeLabelCss = css({
  fontFamily: theme.fontFamily.mono,
  fontSize: theme.fontSize.xxs,
  color: theme.colors.text.muted,
  overflowWrap: 'anywhere',
})

const hintCss = css({
  fontSize: theme.fontSize.xxs,
  color: theme.colors.text.secondary,
})

const typeListCss = css({
  display: 'grid',
  gap: theme.space.xs,
  minWidth: 0,
})

const typeRowCss = css({
  display: 'flex',
  alignItems: 'baseline',
  gap: theme.space.md,
  flexWrap: 'wrap',
  minWidth: 0,
})

const typeSampleCss = css({
  minWidth: 0,
  maxWidth: '100%',
  overflowWrap: 'anywhere',
})

const stackCss = css({
  display: 'grid',
  gap: theme.space.sm,
  minWidth: 0,
})

const inlineRowCss = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.space.md,
  minWidth: 0,
})

const geometryGridCss = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))',
  gap: theme.space.xl,
  minWidth: 0,
})

const spaceRowCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
})

const spaceBarTrackCss = css({
  display: 'block',
  flex: 'none',
  height: theme.space.sm,
  borderRadius: theme.radius.sm,
})

const radiusItemCss = css({
  display: 'grid',
  gap: theme.space.xs,
})

const radiusBoxCss = css({
  display: 'block',
  width: theme.space.xxl,
  height: theme.space.xl,
  border: `1px solid ${theme.colors.border.control}`,
  backgroundColor: theme.surface.lvl2,
})

const controlRowCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
})

const controlBoxCss = css({
  display: 'block',
  width: theme.space.xxl,
  border: `1px solid ${theme.colors.border.control}`,
  borderRadius: theme.radius.sm,
  backgroundColor: theme.surface.lvl2,
})

const fieldGridCss = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))',
  gap: theme.space.md,
  maxWidth: '48rem',
  minWidth: 0,
})

const fieldCss = css({
  display: 'grid',
  gap: theme.space.xs,
})

const fieldLabelCss = css({
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.secondary,
})
