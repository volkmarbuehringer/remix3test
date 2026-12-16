import { css, type CSSMixinDescriptor } from 'remix/component'

/**
 * View Transition type for the client grid row ⇄ edit-panel pair.
 *
 * Chrome/Safari activate a named transition group only while this type is
 * present on the running transition, so unrelated grid rows stay unnamed and
 * cross-fade normally. The matching type is added by the frame commit hook in
 * `app/assets/frame-transition.browser.ts`.
 */
export function clientEditTransitionType(id: number): string {
  return `client-edit-${id}`
}

/**
 * Names the grid row's ID cell and the edit panel's ID badge with one stable
 * transition name while `clientEditTransitionType(id)` is active.
 *
 * Callers on the grid must omit this mixin for the row that is currently being
 * edited — the panel badge and the grid cell must never share a name in the
 * same snapshot.
 */
export function clientEditItemTransition(id: number): CSSMixinDescriptor {
  let type = clientEditTransitionType(id)
  let styles: Parameters<typeof css>[0] = {}
  styles[`:root:active-view-transition-type(${type}) &`] = {
    viewTransitionName: `client-edit-item-${id}`,
  }
  return css(styles)
}
