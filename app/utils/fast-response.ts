import { FastResponse } from 'remix/node-fetch-server'

type FastResponseBody = ConstructorParameters<typeof FastResponse>[0]

/** Whether a response is the Node direct-write wrapper. */
export function isFastResponse(response: Response): boolean {
  return response instanceof FastResponse
}

/**
 * Constructs a `FastResponse` behind the app's `Response` type.
 *
 * `FastResponse` implements the standard Response surface, but Bun's global
 * `Response` augmentation adds `textStream`, so TypeScript rejects the class
 * even though it is a valid `Response` on Node. Node's `serve()` consumes it
 * directly; `server.bun.ts` materializes it before handing it to `Bun.serve()`.
 */
export function fastResponse(body: FastResponseBody, init?: ResponseInit): Response {
  return new FastResponse(body, init) as unknown as Response
}
