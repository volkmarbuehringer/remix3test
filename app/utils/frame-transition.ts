/**
 * Contract between the server-rendered admin lists page and the client-side frame
 * View Transition (`app/assets/frame-transition.browser.ts`).
 *
 * The attribute rides the server HTML, so it exists in both the outgoing and the
 * incoming snapshot of a grid ⇄ editor frame navigation. The transition only names
 * the region for the duration of `document.startViewTransition()`; a
 * `view-transition-name` must stay unique, so it is never authored in CSS.
 */
export const ADMIN_LISTS_TRANSITION_REGION = 'admin-lists'
export const ADMIN_LISTS_TRANSITION_NAME = 'admin-lists-content'
export const ADMIN_LISTS_TRANSITION_SELECTOR = `[data-frame-transition-region="${ADMIN_LISTS_TRANSITION_REGION}"]`

/**
 * Marks a server-rendered page content region that a same-document frame
 * navigation may fade. `document` is the top-level page shell; `content` is a
 * sidebar layout's page content section. The frame commit hook chooses one
 * marker by navigation target before starting the transition.
 */
const FRAME_PAGE_TRANSITION_ATTR = 'data-frame-transition-page'
export const FRAME_PAGE_TRANSITION_DOCUMENT = 'document'
export const FRAME_PAGE_TRANSITION_CONTENT = 'content'
export const FRAME_PAGE_TRANSITION_NAME = 'app-page-content'
export const FRAME_PAGE_TRANSITION_SELECTOR = `[${FRAME_PAGE_TRANSITION_ATTR}]`
export const FRAME_PAGE_TRANSITION_DOCUMENT_SELECTOR = `[${FRAME_PAGE_TRANSITION_ATTR}="${FRAME_PAGE_TRANSITION_DOCUMENT}"]`
export const FRAME_PAGE_TRANSITION_CONTENT_SELECTOR = `[${FRAME_PAGE_TRANSITION_ATTR}="${FRAME_PAGE_TRANSITION_CONTENT}"]`
