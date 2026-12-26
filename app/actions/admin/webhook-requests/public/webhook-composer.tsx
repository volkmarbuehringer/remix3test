import {
  clientEntry,
  css,
  on,
  toMixin,
  type Handle,
  type MixInput,
  type Mixable,
} from 'remix/component'
import { animateEntrance, animateExit } from '@remix-run/ui/animation'
import { theme } from '../../../../ui/theme/theme.ts'
import { routes } from '../../../../routes.ts'
import { entrance, exit } from '../../../../utils/motion.ts'

interface Row {
  id: number
  key: string
  value: string
}

interface WebhookComposerProps {
  initialPayload?: string | undefined
  editId?: string
  /**
   * Server-rendered CSRF token. The form posts natively (no fetch wrapper), so
   * the field must be present in the SSR HTML; a DOM read during SSR emits an
   * empty value and breaks no-JS submissions. Required — the page always has
   * the token.
   */
  csrfToken: string
  /** Frame target of the surrounding fragment (server-provided; omitted on a full document). */
  frameTarget?: string | undefined
  _offset?: string
  _sort?: string
  _order?: string
  _filter?: string
}

let nextId = 0

/**
 * Payload rows are client-owned and keyed. Only rows added by this entry get an
 * entrance; rows from the server render (initial load / edit-target switch) stay
 * still. `initial: false` is not used because it would also skip the first
 * insertion of every new row key. `entrance()` is evaluated at the mix site so
 * the reduced-motion preference is read at insertion, not entry load.
 */
const rowEntranceConfig = {
  opacity: 0,
  transform: 'translateY(-4px)',
  duration: 120,
  easing: 'ease-out',
} as const

/**
 * Table-row exit is opacity/translate only: animating a `<tr>`'s height is not
 * reliable across engines. The retained row keeps its old DOM state, so
 * `pointer-events` is disabled immediately while it fades.
 */
const rowExit = animateExit(
  exit({
    opacity: 0,
    transform: 'translateX(-8px)',
    pointerEvents: 'none',
    duration: 140,
    easing: 'ease-in',
    transition: { pointerEvents: { duration: 0 } },
  }),
)

function newRow(): Row {
  return { id: nextId++, key: '', value: '' }
}

function payloadToRows(payload: Record<string, unknown>): Row[] {
  let rows: Row[] = []
  for (let [key, value] of Object.entries(payload)) {
    let val: string
    if (typeof value === 'string') {
      val = value
    } else if (value !== null && typeof value === 'object') {
      val = JSON.stringify(value)
    } else {
      val = String(value)
    }
    rows.push({ id: nextId++, key, value: val })
  }
  if (rows.length === 0) rows.push(newRow())
  return rows
}

/** Editable rows for a server-rendered payload, with one empty row for a new request. */
function initialRows(serializedPayload: string | undefined): Row[] {
  let payload: Record<string, unknown> = {}
  if (serializedPayload) {
    try {
      payload = JSON.parse(serializedPayload)
    } catch {}
  }
  return Object.keys(payload).length > 0 ? payloadToRows(payload) : [newRow()]
}

/**
 * Stateful controller for the webhook payload composer.
 *
 * Constructed once in `WebhookComposer` setup and passed directly to the
 * root host's `mix` prop. Owns the key/value draft rows, client-added row
 * entrance markers, edit-target prop adoption on frame reload, and queueTask
 * focus management.
 */
class WebhookComposerController implements Mixable<HTMLElement> {
  readonly #handle: Handle<WebhookComposerProps>
  #loadedEditId: string | undefined
  #rows: Row[]
  #enteringRowIds = new Set<number>()

  constructor(handle: Handle<WebhookComposerProps>) {
    this.#handle = handle
    this.#loadedEditId = handle.props.editId
    this.#rows = initialRows(handle.props.initialPayload)
  }

  get rows(): readonly Row[] {
    return this.#rows
  }

  isEnteringRow(id: number): boolean {
    return this.#enteringRowIds.has(id)
  }

  [toMixin](): MixInput<HTMLElement> {
    return pageStyle
  }

  syncProps(): void {
    // A frame reload reconciles in place: this entry keeps its local rows
    // while receiving the reloaded page's props (guide 06 §"Client
    // navigation"). When the reused entry now edits a different row, adopt
    // that row's payload instead of submitting the previous draft to it; a
    // same-row reload keeps the in-progress draft.
    let props = this.#handle.props
    if (props.editId !== this.#loadedEditId) {
      this.#loadedEditId = props.editId
      this.#rows = initialRows(props.initialPayload)
      this.#enteringRowIds.clear()
    }
  }

  assembledPayload(): Record<string, string> {
    let obj: Record<string, string> = {}
    for (let r of this.#rows) {
      if (r.key.trim()) {
        obj[r.key] = r.value
      }
    }
    return obj
  }

  addRow = (): void => {
    let row = newRow()
    this.#rows = [...this.#rows, row]
    this.#enteringRowIds.add(row.id)
    void this.#handle.update()
    // The insert event has fired by the next commit; drop the marker so a
    // later render does not keep carrying the entrance mixin.
    this.#handle.queueTask((signal?: AbortSignal) => {
      if (this.#handle.signal.aborted || signal?.aborted) return
      this.#enteringRowIds.delete(row.id)
    })
  }

  /** Focus the replacement/neighbour after a removal; the exiting row is retained. */
  #focusRow(id: number | null, focusKeyInput = false): void {
    this.#handle.queueTask((signal?: AbortSignal) => {
      if (this.#handle.signal.aborted || signal?.aborted) return
      if (id !== null) {
        let row = document.querySelector<HTMLElement>(`[data-webhook-row="${id}"]`)
        let target = focusKeyInput
          ? row?.querySelector<HTMLInputElement>('input[type="text"]')
          : row?.querySelector<HTMLButtonElement>('button[type="button"]')
        if (target) {
          target.focus()
          return
        }
      }
      document.querySelector<HTMLButtonElement>('[data-webhook-add-row]')?.focus()
    })
  }

  removeRow = (id: number): void => {
    let index = this.#rows.findIndex((row) => row.id === id)
    if (index === -1) return
    let nextFocusId = this.#rows[index + 1]?.id ?? this.#rows[index - 1]?.id ?? null
    this.#rows = this.#rows.filter((r) => r.id !== id)
    let replacement: Row | null = null
    if (this.#rows.length === 0) {
      let next = newRow()
      replacement = next
      this.#rows = [next]
      this.#enteringRowIds.add(next.id)
      this.#handle.queueTask((signal?: AbortSignal) => {
        if (this.#handle.signal.aborted || signal?.aborted) return
        this.#enteringRowIds.delete(next.id)
      })
    }
    void this.#handle.update()
    this.#focusRow(nextFocusId ?? replacement?.id ?? null, replacement !== null)
  }

  updateKey = (id: number, key: string): void => {
    this.#rows = this.#rows.map((r) => (r.id === id ? { ...r, key } : r))
    void this.#handle.update()
  }

  updateValue = (id: number, value: string): void => {
    this.#rows = this.#rows.map((r) => (r.id === id ? { ...r, value } : r))
    void this.#handle.update()
  }
}

export const WebhookComposer = clientEntry(
  import.meta.url + '#WebhookComposer',
  function WebhookComposer(handle: Handle<WebhookComposerProps>) {
    let controller = new WebhookComposerController(handle)

    return () => {
      let props = handle.props
      controller.syncProps()
      let isEdit = !!props.editId

      let json = controller.assembledPayload()
      let jsonStr = JSON.stringify(json, null, 2)
      let action = props.editId
        ? routes.admin.webhookRequests.update.href({ id: props.editId })
        : routes.admin.webhookRequests.create.action.href()

      let cancelUrl = routes.admin.webhookRequests.index.href()
      if (isEdit) {
        let p = new URLSearchParams()
        if (props._offset && props._offset !== '0') p.set('offset', props._offset)
        if (props._sort && props._sort !== 'created_at') p.set('sort', props._sort)
        if (props._order && props._order !== 'desc') p.set('order', props._order)
        if (props._filter) p.set('filter', props._filter)
        let qs = p.toString()
        if (qs) cancelUrl += '?' + qs
      }

      return (
        <div mix={controller}>
          <form method="POST" action={action} data-rmx-target={props.frameTarget} mix={formStyle}>
            <input type="hidden" name="payload" value={jsonStr} />
            <input type="hidden" name="_csrf" value={props.csrfToken} />
            {isEdit && <input type="hidden" name="_method" value="PUT" />}

            {isEdit && props._offset !== undefined && (
              <input type="hidden" name="_offset" value={props._offset} />
            )}
            {isEdit && props._sort !== undefined && (
              <input type="hidden" name="_sort" value={props._sort} />
            )}
            {isEdit && props._order !== undefined && (
              <input type="hidden" name="_order" value={props._order} />
            )}
            {isEdit && props._filter !== undefined && (
              <input type="hidden" name="_filter" value={props._filter} />
            )}

            <div mix={gridWrap}>
              <table mix={gridTable}>
                <thead>
                  <tr>
                    <th mix={thKey}>Schlüssel</th>
                    <th mix={thValue}>Wert</th>
                    <th mix={thAction}></th>
                  </tr>
                </thead>
                <tbody>
                  {controller.rows.map((row, index) => (
                    <tr
                      key={row.id}
                      data-webhook-row={row.id}
                      mix={[
                        ...(controller.isEnteringRow(row.id)
                          ? [animateEntrance(entrance(rowEntranceConfig))]
                          : []),
                        rowExit,
                      ]}
                    >
                      <td mix={tdKey}>
                        <input
                          type="text"
                          value={row.key}
                          placeholder="Schlüssel"
                          aria-label={`Schlüssel ${index + 1}`}
                          mix={[
                            inputStyle,
                            on('input', (e) =>
                              controller.updateKey(row.id, (e.target as HTMLInputElement).value),
                            ),
                          ]}
                        />
                      </td>
                      <td mix={tdValue}>
                        <input
                          type="text"
                          value={row.value}
                          placeholder="Wert"
                          aria-label={`Wert ${index + 1}`}
                          mix={[
                            inputStyle,
                            on('input', (e) =>
                              controller.updateValue(row.id, (e.target as HTMLInputElement).value),
                            ),
                          ]}
                        />
                      </td>
                      <td mix={tdAction}>
                        <button
                          type="button"
                          aria-label={`Zeile ${index + 1} entfernen`}
                          mix={[removeBtnStyle, on('click', () => controller.removeRow(row.id))]}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              data-webhook-add-row=""
              mix={[addBtnStyle, on('click', controller.addRow)]}
            >
              + Zeile hinzufügen
            </button>

            <div mix={previewSection}>
              <span mix={previewLabel}>Vorschau</span>
              <pre mix={previewStyle}>{jsonStr}</pre>
            </div>

            <div mix={actionsStyle}>
              <a href={cancelUrl} data-rmx-target={props.frameTarget} mix={cancelLinkStyle}>
                Abbrechen
              </a>
              <button type="submit" mix={submitBtnStyle}>
                {isEdit ? 'Speichern' : 'In Tabelle speichern'}
              </button>
            </div>
          </form>
        </div>
      )
    }
  },
)

const pageStyle = css({
  maxWidth: '700px',
})

const formStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.space.md,
})

const gridWrap = css({
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.lg,
  overflow: 'hidden',
})

const gridTable = css({
  width: '100%',
  borderCollapse: 'collapse',
})

const thKey = css({
  textAlign: 'left',
  padding: `${theme.space.sm} ${theme.space.md}`,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.muted,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  background: theme.surface.lvl2,
  borderBottom: `1px solid ${theme.colors.border.default}`,
  width: '35%',
})

const thValue = css({
  textAlign: 'left',
  padding: `${theme.space.sm} ${theme.space.md}`,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.muted,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  background: theme.surface.lvl2,
  borderBottom: `1px solid ${theme.colors.border.default}`,
})

const thAction = css({
  width: '40px',
  background: theme.surface.lvl2,
  borderBottom: `1px solid ${theme.colors.border.default}`,
})

const tdKey = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
})

const tdValue = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
})

const tdAction = css({
  padding: `${theme.space.xs} ${theme.space.sm}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  textAlign: 'center',
})

const inputStyle = css({
  width: '100%',
  padding: `${theme.space.sm} ${theme.space.md}`,
  border: `1px solid ${theme.colors.border.control}`,
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.md,
  outline: 'none',
  fontFamily: theme.fontFamily.sans,
  boxSizing: 'border-box',
  backgroundColor: theme.surface.lvl0,
  color: theme.colors.text.primary,
  '&:focus': {
    borderColor: theme.colors.focus.ring,
    boxShadow: `0 0 0 3px ${theme.colors.focus.ring}33`,
  },
  '&::placeholder': {
    color: theme.colors.text.muted,
  },
})

const removeBtnStyle = css({
  width: '28px',
  height: '28px',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: 'none',
  borderRadius: theme.radius.md,
  backgroundColor: 'transparent',
  color: theme.colors.text.muted,
  cursor: 'pointer',
  fontSize: theme.fontSize.sm,
  '&:hover': {
    backgroundColor: theme.colors.action.danger.background,
    color: theme.colors.action.danger.foreground,
  },
})

const addBtnStyle = css({
  alignSelf: 'flex-start',
  padding: `${theme.space.sm} ${theme.space.md}`,
  border: `1px dashed ${theme.colors.border.strong}`,
  borderRadius: theme.radius.md,
  backgroundColor: 'transparent',
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.sm,
  cursor: 'pointer',
  '&:hover': {
    borderColor: theme.colors.action.primary.background,
    color: theme.colors.brand.accent,
  },
})

const previewSection = css({
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.lg,
  padding: theme.space.md,
  background: theme.surface.lvl1,
})

const previewLabel = css({
  display: 'block',
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.muted,
  textTransform: 'uppercase',
  letterSpacing: theme.letterSpacing.meta,
  marginBottom: theme.space.sm,
})

const previewStyle = css({
  margin: 0,
  fontSize: theme.fontSize.sm,
  fontFamily: theme.fontFamily.mono,
  color: theme.colors.text.primary,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
})

const actionsStyle = css({
  display: 'flex',
  gap: theme.space.md,
  justifyContent: 'flex-end',
  alignItems: 'center',
})

const cancelLinkStyle = css({
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.sm,
  textDecoration: 'none',
  '&:hover': {
    color: theme.colors.text.primary,
    textDecoration: 'underline',
  },
})

const submitBtnStyle = css({
  padding: `${theme.space.sm} ${theme.space.lg}`,
  backgroundColor: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
  border: 'none',
  borderRadius: theme.radius.md,
  fontSize: theme.fontSize.md,
  fontWeight: theme.fontWeight.semibold,
  cursor: 'pointer',
  '&:hover': {
    backgroundColor: theme.colors.action.primary.backgroundHover,
  },
})
