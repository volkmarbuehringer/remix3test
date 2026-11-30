import type { Handle, RemixNode } from 'remix/component'

import { GridStateHiddenInputs } from '../grid-state-hidden.tsx'
import { DirtyFormGuard } from '../dirty-form-guard.browser.tsx'
import { EditorAutofocus } from '../editor-autofocus.browser.tsx'
import { FormErrorFocus } from '../form-error-focus.browser.tsx'
import { table } from '../mixins/admin-table.ts'
import { panelEntrance } from '../mixins/panel-entrance.ts'
import { RestfulForm } from '../restful-form.tsx'
import { Glyph } from '../theme/glyph/glyph.tsx'
import type { GridState } from '../../utils/grid-state.ts'

export interface AdminFormPanelProps {
  method: 'PUT' | 'POST'
  action: string
  frameTarget?: string | undefined
  novalidate?: boolean | undefined
  /** Keep the support-agent submit marker on agent-aware create forms. */
  agentForm?: boolean | undefined
  /** Hidden grid state preserved across the submit. */
  state: GridState
  title: RemixNode
  /** Optional identity suffix in the header, e.g. `#42`. */
  headerId?: RemixNode
  closeHref?: string | undefined
  closeLabel?: string | undefined
  closeTitle?: string | undefined
  /** Panel content after the header (identity/meta/body/actions). */
  children: RemixNode
}

/**
 * Shared inline-editor shell: entrance animation, `RestfulForm`, hidden grid
 * state, the three editor affordances, panel header and close link.
 *
 * The affordance set used to be copy-pasted per page and had already drifted
 * (users was missing `EditorAutofocus`/`FormErrorFocus`; offerings had none).
 * Building them into the shell makes the default complete and leaves an
 * exemption visible at the call site instead of silently missing.
 */
export function AdminFormPanel(handle: Handle<AdminFormPanelProps>) {
  return () => {
    let {
      method,
      action,
      frameTarget,
      novalidate = false,
      agentForm = false,
      state,
      title,
      headerId,
      closeHref,
      closeLabel = 'Panel schließen',
      closeTitle,
      children,
    } = handle.props

    return (
      <div mix={panelEntrance}>
        <RestfulForm
          method={method}
          action={action}
          data-rmx-target={frameTarget}
          novalidate={novalidate}
          {...(agentForm ? { 'data-agent-form': 'true' } : {})}
        >
          <GridStateHiddenInputs state={state} />
          <EditorAutofocus />
          <DirtyFormGuard />
          <FormErrorFocus />

          <div mix={table.panel}>
            <div mix={table.panelHeader}>
              <span mix={table.panelTitle}>{title}</span>
              {headerId}
              {closeHref ? (
                <a
                  href={closeHref}
                  data-rmx-target={frameTarget}
                  aria-label={closeLabel}
                  title={closeTitle}
                  mix={table.panelClose}
                >
                  <Glyph name="close" width={15} height={15} />
                </a>
              ) : null}
            </div>
            {children}
          </div>
        </RestfulForm>
      </div>
    )
  }
}
