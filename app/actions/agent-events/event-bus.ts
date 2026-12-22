import { MAX_MESSAGE_LENGTH } from '../../utils/message-limits.ts'

export { MAX_MESSAGE_LENGTH }

export type BaseEvent =
  | { type: 'request.received'; message: string; adminUserId: number; adminEmail: string }
  | { type: 'request.validated'; message: string; adminUserId: number; adminEmail: string }
  | { type: 'request.invalid'; error: string }
  | {
      type: 'intent.classified'
      intent: string
      params: Record<string, unknown>
      adminUserId: number
      adminEmail: string
    }
  | { type: 'intent.unclear'; text: string }
  | {
      type: 'entities.resolved'
      intent: string
      params: Record<string, unknown>
      resolved: Record<string, unknown>
      adminUserId: number
      adminEmail: string
    }
  | { type: 'entities.notfound'; error: string; intent?: string }
  | {
      type: 'workflow.requested'
      workflowId: string
      input: Record<string, unknown>
      navigate: { href: string; target: string }
      summary: string
    }
  | { type: 'navigate'; href: string; target: string }
  | { type: 'message'; text: string }

export type EventHandler = {
  name: string
  eventType: BaseEvent['type']
  handle(event: BaseEvent, emit: (e: BaseEvent) => void, signal?: AbortSignal): Promise<void> | void
}

export class EventBus {
  #handlers = new Map<string, EventHandler[]>()

  register(handler: EventHandler): void {
    let existing = this.#handlers.get(handler.eventType) || []
    existing.push(handler)
    this.#handlers.set(handler.eventType, existing)
  }

  async *run(initialEvent: BaseEvent, signal?: AbortSignal): AsyncGenerator<BaseEvent> {
    let queue: BaseEvent[] = [initialEvent]

    while (queue.length > 0) {
      if (signal?.aborted) return
      let event = queue.shift()!
      yield event
      if (signal?.aborted) return

      let handlers = this.#handlers.get(event.type) || []
      for (let handler of handlers) {
        let emitted: BaseEvent[] = []
        await handler.handle(event, (e) => void emitted.push(e), signal)
        if (signal?.aborted) return
        queue.push(...emitted)
      }
    }
  }
}
