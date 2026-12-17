import * as assert from 'remix/assert'
import { css, type Handle } from 'remix/component'
import { render } from 'remix/component/test'
import { describe, it } from 'remix/test'

// Guards the vendor cascade-layer shape the app's layout overrides rely on.
//
// Since #12522 (`9681e820`) every `css()` class shares ONE `@layer rmx` block:
// the client inserts a single `@layer rmx {}` grouping rule into its adopted
// sheet and appends class rules inside it. Pins up to `f2e79b36` instead used a
// per-class `@layer rmx.<class>` sublayer, where registration order beat
// specificity. If a future pin regresses to sublayers, the app's nested
// parent→child overrides and `!important` escapes change meaning silently —
// fail here first. See learned `remix3-css-and-layout/css-overrides-and-resets.md`
// and `app/ui/document-shell.test.ts` for the matching SSR assertion.

const card = css({
  display: 'grid',
  gap: '8px',
  '& [data-title]': { fontWeight: '600' },
})
const cell = css({ padding: '4px 0' })

function Example(_handle: Handle) {
  return () => (
    <section mix={[card]}>
      <span data-title>Title</span>
      <div mix={[cell]}>Cell</div>
    </section>
  )
}

function isLayerBlock(rule: CSSRule): rule is CSSLayerBlockRule {
  return (
    typeof (rule as CSSLayerBlockRule).name === 'string' &&
    'cssRules' in rule &&
    (rule as CSSLayerBlockRule).name === 'rmx'
  )
}

function sharedLayerBlocks(): CSSLayerBlockRule[] {
  let blocks: CSSLayerBlockRule[] = []
  for (let sheet of document.adoptedStyleSheets) {
    for (let rule of sheet.cssRules) {
      if (isLayerBlock(rule)) blocks.push(rule)
    }
  }
  return blocks
}

describe('css() cascade layer shape', () => {
  it('puts every class rule in one shared @layer rmx block', (t) => {
    let { cleanup } = render(<Example />)
    t.after(cleanup)

    let blocks = sharedLayerBlocks()
    assert.equal(blocks.length, 1, 'exactly one @layer rmx block must exist')

    let block = blocks[0]!
    let rules = [...block.cssRules]
    assert.ok(rules.length >= 2, 'class rules must live inside @layer rmx')

    let rulesText = rules.map((rule) => rule.cssText).join('\n')
    assert.match(rulesText, /display:\s*grid/, 'the card class rule lives in the rmx layer')
    assert.match(rulesText, /\[data-title\]/, 'nested parent→child rules stay in the layer')

    let sheetText = document.adoptedStyleSheets
      .flatMap((sheet) => [...sheet.cssRules])
      .map((rule) => rule.cssText)
      .join('\n')
    assert.ok(
      !/@layer rmx\./.test(sheetText),
      'css() must not create per-class @layer rmx.<class> sublayers',
    )
  })
})
