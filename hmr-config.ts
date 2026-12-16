export const HMR_READY_TIMEOUT_MS = 30_000

/** Parses an optional port env override, rejecting non-integers and out-of-range values. */
export function configuredPort(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  let port = Number.parseInt(value, 10)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new TypeError(`Invalid ${name} port: ${value}`)
  }
  return port
}
