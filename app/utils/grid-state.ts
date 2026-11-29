import { redirect } from 'remix/response/redirect'

import { parseId } from './ids.ts'

export interface GridState {
  offset: string
  sort: string
  order: string
  filter: string
  period?: string | undefined
  status?: string | undefined
}

export function gridStateFromURL(url: URL): GridState {
  return {
    offset: url.searchParams.get('offset') || '',
    sort: url.searchParams.get('sort') || '',
    order: url.searchParams.get('order') || '',
    filter: url.searchParams.get('filter') || '',
    period: url.searchParams.get('period') || '',
    status: url.searchParams.get('status') || '',
  }
}

export function gridStateFromForm(parsed: Record<string, string>): GridState {
  return {
    offset: parsed._offset || '',
    sort: parsed._sort || '',
    order: parsed._order || '',
    filter: parsed._filter || '',
    period: parsed._period || '',
    status: parsed._status || '',
  }
}

export function gridStateFromFormData(formData: FormData): GridState {
  return {
    offset: (formData.get('_offset') as string) ?? '',
    sort: (formData.get('_sort') as string) ?? '',
    order: (formData.get('_order') as string) ?? '',
    filter: (formData.get('_filter') as string) ?? '',
    period: (formData.get('_period') as string) ?? '',
    status: (formData.get('_status') as string) ?? '',
  }
}

export function gridStateToParams(state: GridState): URLSearchParams {
  let params = new URLSearchParams()
  if (state.offset) params.set('offset', state.offset)
  if (state.sort) params.set('sort', state.sort)
  if (state.order) params.set('order', state.order)
  if (state.filter) params.set('filter', state.filter)
  if (state.period) params.set('period', state.period)
  if (state.status) params.set('status', state.status)
  return params
}

export function editingRedirect(
  base: string,
  editingId: number | string | null,
  state: GridState,
  status: 302 | 303,
): Response {
  let params = gridStateToParams(state)
  if (editingId != null) {
    params.set('editing', String(editingId))
  }
  let qs = params.toString()
  let url = base + (qs ? '?' + qs : '')
  return redirect(url, status)
}

/**
 * GET twin for a PUT/DELETE row-action path (`…/:id`). The frame commits that
 * path as its src, so a reload lands here; send it to the grid's edit panel, or
 * to the plain grid when the id is unusable or the row was just deleted (the
 * edit panel then renders nothing and the grid shows alone).
 */
export function editPanelRedirect(indexHref: string, rawId: string | undefined): Response {
  let id = parseId(rawId)
  if (id === undefined || id < 1) return redirect(indexHref, 303)
  return redirect(indexHref + '?editing=' + id, 303)
}

function gridStateOffset(state: GridState): number | undefined {
  let n = Number(state.offset)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

function gridStateSort(state: GridState): string | undefined {
  return state.sort || undefined
}

export function gridStateDirection(state: GridState): 'asc' | 'desc' | undefined {
  // Whitelist instead of casting: hidden grid-state fields are client-supplied, and an
  // invalid value must fall back to the caller's default rather than reach a raw-SQL
  // ORDER BY compiler (which throws on anything that is not asc/desc).
  return state.order === 'asc' || state.order === 'desc' ? state.order : undefined
}

function gridStateFilter(state: GridState): string | undefined {
  return state.filter || undefined
}

function gridStatePeriod(state: GridState): string | undefined {
  return state.period || undefined
}

function gridStateStatus(state: GridState): string | undefined {
  return state.status || undefined
}

/** The loader overrides derived from submitted grid-state form fields. */
interface GridStateOverrides {
  offset: number | undefined
  sortColumn: string | undefined
  sortDirection: 'asc' | 'desc' | undefined
  filter: string | undefined
  period: string | undefined
  status: string | undefined
}

/**
 * Build the `offset`/`sortColumn`/`sortDirection`/`filter`/`period`/`status` overrides that
 * grid page-data loaders accept from submitted grid-state form fields.
 *
 * Controllers re-render a page after a validation or constraint error, and every branch needs
 * the same six values; building them once keeps those branches to a single spread and routes
 * the direction through the one whitelist in {@link gridStateDirection}. Values are
 * `| undefined`-friendly for `exactOptionalPropertyTypes`.
 */
export function gridStateOverrides(state: GridState): GridStateOverrides {
  return {
    offset: gridStateOffset(state),
    sortColumn: gridStateSort(state),
    sortDirection: gridStateDirection(state),
    filter: gridStateFilter(state),
    period: gridStatePeriod(state),
    status: gridStateStatus(state),
  }
}
