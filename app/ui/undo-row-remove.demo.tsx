import { clientEntry, css, type Handle } from 'remix/component'

import { routes } from '../routes.ts'
import { AdminRowDeleteUndo } from './admin-row-delete-undo.browser.tsx'
import button from './theme/button.ts'
import { theme } from './theme/theme.ts'

/**
 * @name Zeilen-Löschen mit Undo
 * @description Serverbestätigt: Zeile löschen, servergerenderte Undo-Zeile mit Countdown, Restore per Formular.
 * @order 45
 */

const DEMO_ROWS = [
  { id: 1, sender: 'Anna', content: 'Wann ist der nächste freie Termin?' },
  { id: 2, sender: 'Ben', content: 'Bitte den Raum am Freitag reservieren.' },
  { id: 3, sender: 'Clara', content: 'Die Bestätigung ist angekommen, danke!' },
] as const

interface RemovedDemoRow {
  clone: HTMLTableRowElement
}

export const UndoRowDemo = clientEntry(
  import.meta.url + '#UndoRowDemo',
  function UndoRowDemo(handle: Handle) {
    let ready = false
    handle.queueTask(() => {
      if (handle.signal.aborted || typeof document === 'undefined') return

      let removedRows = new Map<number, RemovedDemoRow>()

      function setStatus(message: string): void {
        let status = document.querySelector<HTMLElement>('[data-undo-demo-status]')
        if (status) status.textContent = message
      }

      function buildNotice(id: number, message: string): HTMLTableRowElement {
        let notice = document.createElement('tr')
        notice.setAttribute('data-undo-notice', '')
        notice.setAttribute('data-undo-id', String(id))

        let cell = document.createElement('td')
        cell.colSpan = 3

        let content = document.createElement('div')
        let text = document.createElement('span')
        text.setAttribute('role', 'status')
        text.textContent = message

        let undo = document.createElement('button')
        undo.type = 'button'
        undo.setAttribute('data-undo-action', '')
        undo.textContent = 'Rückgängig'
        undo.addEventListener('click', () => {
          let removed = removedRows.get(id)
          let parent = notice.parentNode
          if (removed && parent) {
            parent.insertBefore(removed.clone, notice)
            removedRows.delete(id)
            notice.remove()
            let restored = parent.querySelector<HTMLElement>(`tr[data-row-id="${id}"]`)
            restored?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus()
            setStatus('Server-Antwort simuliert: Zeile wiederhergestellt.')
          }
        })

        content.append(text, undo)
        let progress = document.createElement('span')
        progress.setAttribute('aria-hidden', 'true')
        progress.setAttribute('data-undo-progress', '')
        cell.append(content, progress)
        notice.append(cell)
        return notice
      }

      document.addEventListener(
        'submit',
        (event) => {
          let form = event.target
          if (!(form instanceof HTMLFormElement)) return
          if (!form.matches('[data-undo-demo-table] form[data-undo-delete]')) return
          let row = form.closest<HTMLTableRowElement>('tr[data-row-id]')
          let tbody = row?.parentElement
          if (!row || !tbody) return
          event.preventDefault()

          let id = Number(row.getAttribute('data-row-id'))
          let message =
            form.getAttribute('data-undo-message') ?? `Nachricht von Zeile ${id} entfernt.`
          removedRows.set(id, { clone: row.cloneNode(true) as HTMLTableRowElement })
          let notice = buildNotice(id, message)
          tbody.insertBefore(notice, row)
          row.remove()
          setStatus('Server-Antwort simuliert: Zeile gelöscht; Undo bleibt kurz verfügbar.')
        },
        { capture: true, signal: handle.signal },
      )

      ready = true
      void handle.update()
    })

    return () => (
      <div mix={demoWrapCss} tabIndex={-1} data-undo-focus-region="true">
        <table
          mix={tableCss}
          data-undo-demo-table="true"
          data-undo-demo-ready={ready ? 'true' : undefined}
        >
          <caption mix={captionCss}>Nachrichten (Demo-Daten)</caption>
          <thead>
            <tr>
              <th scope="col" mix={headCellCss}>
                Absender
              </th>
              <th scope="col" mix={headCellCss}>
                Nachricht
              </th>
              <th scope="col" mix={[headCellCss, actionHeadCellCss]}>
                Aktionen
              </th>
            </tr>
          </thead>
          <tbody>
            {DEMO_ROWS.map((row) => (
              <tr key={row.id} data-row-id={row.id}>
                <td mix={cellCss}>{row.sender}</td>
                <td mix={cellCss}>{row.content}</td>
                <td mix={cellCss}>
                  <form
                    method="post"
                    action={routes.ui.demo.href({ filename: 'undo-row-remove.demo.tsx' })}
                    data-undo-delete
                    data-undo-message={`Nachricht von ${row.sender} entfernt.`}
                    data-rmx-reset-scroll="manual"
                    data-rmx-reset-focus="manual"
                    mix={deleteFormCss}
                  >
                    <button type="submit" mix={button({ tone: 'danger', size: 'md' })}>
                      Löschen
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p role="status" data-undo-demo-status mix={statusCss}>
          Noch nichts gelöscht.
        </p>
      </div>
    )
  },
)

export default function UndoRowRemoveDemo(_handle: Handle) {
  return () => (
    <section mix={sectionCss}>
      <header mix={headerCss}>
        <h2 mix={headingCss}>Zeilen-Löschen mit Undo</h2>
        <p mix={bodyCss}>
          Ein Klick auf <strong>Löschen</strong> entfernt die Zeile sofort und zeigt an ihrer Stelle
          eine servergerenderte Hinweiszeile mit <strong>Rückgängig</strong> und einem Countdown.
          Der Löschvorgang wäre hier bereits auf dem Server bestätigt; „Rückgängig“ stellt die Zeile
          über das Restore-Formular wieder her und setzt den Fokus zurück auf die
          Löschen-Schaltfläche.
        </p>
        <p mix={bodyCss}>
          Hover oder Tastaturfokus im Hinweis pausieren den Countdown und starten beim Verlassen
          wieder das volle Fenster. Läuft das Fenster ab, verschwindet der Hinweis; hatte er den
          Fokus, wandert er in die Grid-Region. Die Demo simuliert Serverantwort und Restore lokal.
        </p>
      </header>

      <UndoRowDemo />
      <AdminRowDeleteUndo timeoutMs={4000} />

      <p mix={footnoteCss}>
        Serverbestätigte Undo-Zeile nach dem record-store-Cart-Muster.{' '}
        <a href={routes.ui.demo.href({ filename: 'undo-row-remove.demo.tsx' })} data-rmx-document>
          Demo zurücksetzen
        </a>
      </p>
    </section>
  )
}

const sectionCss = css({
  display: 'grid',
  gap: theme.space.lg,
})

const headerCss = css({
  display: 'grid',
  gap: theme.space.xs,
})

const headingCss = css({
  margin: 0,
  fontSize: theme.fontSize.lg,
  fontWeight: theme.fontWeight.semibold,
  lineHeight: theme.lineHeight.tight,
  color: theme.colors.text.primary,
})

const bodyCss = css({
  margin: 0,
  maxWidth: '56rem',
  fontSize: theme.fontSize.sm,
  lineHeight: theme.lineHeight.relaxed,
  color: theme.colors.text.secondary,
})

const demoWrapCss = css({
  display: 'grid',
  gap: theme.space.sm,
  '&:focus': { outline: 'none' },
})

const tableCss = css({
  width: '100%',
  borderCollapse: 'collapse',
  border: `1px solid ${theme.colors.border.subtle}`,
  borderRadius: theme.radius.lg,
  overflow: 'hidden',
  background: theme.surface.lvl0,
  '& [data-undo-notice] td': {
    padding: `${theme.space.sm} ${theme.space.md}`,
    backgroundColor: theme.surface.lvl1,
    borderBottom: `1px solid ${theme.colors.border.subtle}`,
    color: theme.colors.text.secondary,
    fontSize: theme.fontSize.sm,
    lineHeight: theme.lineHeight.normal,
    textAlign: 'left',
  },
  '& [data-undo-notice] div': {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.space.sm,
  },
  '& [data-undo-notice] [data-undo-action]': {
    font: 'inherit',
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.text.link,
    background: 'none',
    border: 'none',
    padding: `${theme.space.xs} ${theme.space.sm}`,
    cursor: 'pointer',
    textDecoration: 'underline',
    '&:focus-visible': {
      outline: `2px solid ${theme.colors.focus.ring}`,
      outlineOffset: '2px',
    },
  },
  '& [data-undo-notice] [data-undo-progress]': {
    display: 'block',
    height: '2px',
    marginTop: theme.space.xs,
    backgroundColor: theme.colors.focus.ring,
    transformOrigin: 'left center',
  },
})

const captionCss = css({
  captionSide: 'top',
  paddingBottom: theme.space.xs,
  textAlign: 'left',
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

const headCellCss = css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  textAlign: 'left',
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.muted,
  background: theme.surface.lvl1,
})

const actionHeadCellCss = css({
  width: '1%',
  whiteSpace: 'nowrap',
})

const cellCss = css({
  padding: `${theme.space.sm} ${theme.space.md}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.primary,
  verticalAlign: 'middle',
})

const deleteFormCss = css({
  margin: 0,
  display: 'inline-flex',
})

const statusCss = css({
  margin: 0,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

const footnoteCss = css({
  margin: 0,
  fontSize: theme.fontSize.xs,
  lineHeight: theme.lineHeight.normal,
  color: theme.colors.text.muted,
  '& a': {
    color: theme.colors.text.link,
  },
})
