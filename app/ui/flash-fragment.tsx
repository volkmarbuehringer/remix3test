import { css, type Handle, type RemixNode } from 'remix/component'
import { currentFrameTarget, currentRequestIsInlinedFrame } from '../utils/frame-target.ts'

import { FlashBanner } from './flash-banner.tsx'

const flashSlotStyle = css({ display: 'contents' })

/**
 * The single fragment-side owner of the one-shot PRG flash.
 *
 * One response must surface a flash exactly once:
 *
 * - a document render renders `<FlashBanner />` from the top-level `Layout`;
 * - a frame render wraps its content in `FlashFragment`, which renders the
 *   compact banner (and nothing on a document response — a POST re-render
 *   embeds this shell in `Layout`, which owns the flash there);
 * - a frame the server renderer inlined into a document is part of that
 *   document, so `FlashBanner` stays silent for it
 *   (`currentRequestIsInlinedFrame()`).
 *
 * Keep every fragment renderer on this component (the PRG destination paths
 * are covered by `app/frame-targets.test.ts`) instead of rendering
 * `<FlashBanner compact />` by hand.
 */
export function FlashFragment(handle: Handle<{ children?: RemixNode }>) {
  return () => {
    let isFrameResponse = currentFrameTarget() != null && !currentRequestIsInlinedFrame()
    return (
      <>
        {/* Keep one keyed slot in every fragment render. A frame response that
            has a flash banner would otherwise insert a new leading sibling and
            shift the unkeyed DOM match, replacing the page subtree (and its
            scroll/component state) instead of reconciling it in place. */}
        <div data-flash-slot="" data-rmx-key="flash" mix={flashSlotStyle}>
          {isFrameResponse ? <FlashBanner compact /> : null}
        </div>
        {handle.props.children}
      </>
    )
  }
}
