/**
 * Canonical client role/status values shared by the browser form schema and
 * the table write hook. Keeping them in one browser-safe module prevents the
 * request validation and the data-layer rules from drifting apart.
 */
export const CLIENT_ROLES = ['Admin', 'Editor', 'Viewer'] as const
export type ClientRole = (typeof CLIENT_ROLES)[number]

export const CLIENT_STATUSES = ['Active', 'Inactive'] as const
export type ClientStatus = (typeof CLIENT_STATUSES)[number]
