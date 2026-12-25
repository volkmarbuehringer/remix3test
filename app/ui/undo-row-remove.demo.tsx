import { clientEntry, css, type Handle } from 'remix/component'

import { routes } from '../routes.ts'
import { AdminRowDeleteUndo } from './admin-row-delete-undo.browser.tsx'
import button from './theme/button.ts'
import { theme } from './theme/theme.ts'

/**
 * @name Zeilen-Löschen mit Undo
 * @description Prototyp: Admin-Zeile ausblenden, „Rückgängig“ im Countdown-Fenster, danach POST auslösen.
 * @order 45
 */

const DEMO_ROWS = [
  { id: 1, sender: 'Anna', content: 'Wann ist der nächste freie Termin?' },
  { id: 2, sender: 'Ben', content: 'Bitte den Raum am Freitag reservieren.' },
  { id: 3, sender: 'Clara', content: 'Die Bestätigung ist angekommen, danke!' },
] as const

export const UndoRowDemo = clientEntry(
  import.meta.url + '#UndoRowDemo',
  function UndoRowDemo(handle: Handle) {
    let ready = false
    handle.queueTask(() => {
      if (handle.signal.aborted || typeof document === 'undefined') return
      document.addEventListener(
        'submit',
        (event) => {
          let form = event.target
          if (!(form instanceof HTMLFormElement)) return
          if (form.getAttribute('data-undo-committing') !== 'true') return
          // The undo component commits by calling requestSubmit; this prototype
          // simulates the server response by removing the row instead of navigating.
          event.preventDefault()
          form.closest('tr')?.remove()
          let status = document.querySelector<HTMLElement>('[data-undo-demo-status]')
          if (status) status.textContent = 'POST simuliert: Zeile wurde gelöscht.'
        },
        { capture: true, signal: handle.signal },
      )
      ready = true
      void handle.update()
    })

    return () => (
      <div mix={demoWrapCss}>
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
          Ein Klick auf <strong>Löschen</strong> blendet die Zeile sofort aus und zeigt an ihrer
          Stelle einen Hinweis mit <strong>Rückgängig</strong> und einem Countdown. Innerhalb des
          Fensters stellt „Rückgängig“ die Zeile wieder her und setzt den Fokus zurück auf die
          Löschen-Schaltfläche. Danach löst der Prototyp den POST der Zeilenform aus.
        </p>
        <p mix={bodyCss}>
          Hover oder Tastaturfokus im Hinweis pausieren den Countdown und starten beim Verlassen
          wieder das volle Fenster. Die Demo simuliert die Serverantwort und entfernt die Zeile nach
          Ablauf lokal; eine echte Grid-Anbindung folgt dem normalen Frame-POST mit anschließendem
          Grid-Rerender.
        </p>
      </header>

      <UndoRowDemo />
      <AdminRowDeleteUndo timeoutMs={4000} />

      <p mix={footnoteCss}>
        Prototyp der record-store-Cart-Undo-Idee für Admin-Zeilen.{' '}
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
})

const tableCss = css({
  width: '100%',
  borderCollapse: 'collapse',
  border: `1px solid ${theme.colors.border.subtle}`,
  borderRadius: theme.radius.lg,
  overflow: 'hidden',
  background: theme.surface.lvl0,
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
