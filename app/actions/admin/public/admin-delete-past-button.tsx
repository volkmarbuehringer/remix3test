import { clientEntry, on, type Handle } from 'remix/component'
import { button as buttonBehavior } from '@remix-run/ui/button'
import button from '../../../ui/theme/button.ts'
import { requestConfirm } from '../../../ui/confirm-delete.browser.tsx'

interface DeletePastButtonProps {
  csrfToken: string
  offset: string
  sort: string
  order: string
  filter: string
  period: string
  status?: string
  pastCount: number
  deletePastHref: string
}

export const DeletePastButton = clientEntry(
  import.meta.url + '#DeletePastButton',
  function DeletePastButton(handle: Handle<DeletePastButtonProps>) {
    return () => {
      let { csrfToken, offset, sort, order, filter, period, status, pastCount, deletePastHref } =
        handle.props

      let clickHandler = on<HTMLButtonElement>('click', () => {
        let noun = pastCount === 1 ? 'vergangenes Angebot' : 'vergangene Angebote'
        let message = 'Wirklich ' + pastCount + ' ' + noun + ' löschen?'

        let runDelete = () => {
          let form = document.createElement('form')
          form.method = 'POST'
          form.action = deletePastHref

          let addField = (name: string, value: string) => {
            let input = document.createElement('input')
            input.type = 'hidden'
            input.name = name
            input.value = value
            form.appendChild(input)
          }

          addField('_csrf', csrfToken)
          addField('_offset', offset)
          addField('_sort', sort)
          addField('_order', order)
          addField('_filter', filter)
          addField('_period', period)
          if (status) addField('_status', status)

          document.body.appendChild(form)
          form.submit()
          form.remove()
        }

        // Prefer the grid's styled dialog; fall back to window.confirm when none.
        if (requestConfirm({ message, onConfirm: runDelete })) return
        if (!confirm(message)) return
        runDelete()
      })

      return (
        <button
          type="button"
          mix={[
            button({ tone: 'dangerOutline' }),
            // Nothing to delete: keep the button focusable/hoverable so its
            // title stays reachable, and let button() suppress activation.
            buttonBehavior({
              disabled: pastCount === 0,
              focusableWhenDisabled: true,
            }),
            clickHandler,
          ]}
          title={pastCount === 0 ? 'Keine vergangenen Angebote zu löschen.' : undefined}
        >
          Vergangene löschen{pastCount > 0 ? ` (${pastCount})` : ''}
        </button>
      )
    }
  },
)
