import { type EventHandler, type BaseEvent, MAX_MESSAGE_LENGTH } from '../event-bus.ts'

export const validateHandler: EventHandler = {
  name: 'validate',
  eventType: 'request.received',
  handle(event, emit) {
    let e = event as BaseEvent & { type: 'request.received' }
    let message = e.message.trim()
    if (!message) {
      emit({ type: 'request.invalid', error: 'Nachricht ist erforderlich' })
    } else if (message.length > MAX_MESSAGE_LENGTH) {
      emit({
        type: 'request.invalid',
        error: `Nachricht ist zu lang (max. ${MAX_MESSAGE_LENGTH} Zeichen)`,
      })
    } else {
      emit({
        type: 'request.validated',
        message,
        adminUserId: e.adminUserId,
        adminEmail: e.adminEmail,
      })
    }
  },
}
