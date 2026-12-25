/**
 * Shared input-length ceilings for untrusted auth/user/form fields.
 *
 * Keeping the limits in one helper prevents the form schemas, the API schemas,
 * the rate-limit keys and the audit sinks from drifting apart. Values are
 * measured in characters after trimming/normalization unless noted.
 */

/** RFC 5321 maximum email address length. */
export const EMAIL_MAX_LENGTH = 254

/** Maximum display name length. */
export const NAME_MAX_LENGTH = 100

/** Minimum plaintext password length enforced before complexity checks. */
export const PASSWORD_MIN_LENGTH = 10

/** Maximum plaintext password length bound to cap PBKDF2 input work. */
export const PASSWORD_MAX_LENGTH = 256

/** Maximum appointment title length shared by the form and JSON schemas. */
export const APPOINTMENT_TITLE_MAX_LENGTH = 80
