import * as form from '@remix-run/ui/form'
import type { FieldBinding } from '@remix-run/ui/form'
import { css, type Handle, type MixInput, type RemixNode } from 'remix/component'

import { table } from './mixins/admin-table.ts'
import { input } from './mixins/input.ts'
import { theme } from './theme/theme.ts'

type TextType = 'text' | 'email' | 'date' | 'password' | 'search' | 'tel' | 'url' | 'time'

interface FormFieldProps {
  field: FieldBinding
  label: RemixNode
  hint?: RemixNode | undefined
  required?: boolean | undefined
  containerMix?: MixInput<HTMLDivElement> | undefined
  footer?: RemixNode | undefined
  children: (control: { hintId: string }) => RemixNode
}

interface TextFieldProps {
  field: FieldBinding
  label: RemixNode
  hint?: RemixNode | undefined
  required?: boolean | undefined
  containerMix?: MixInput<HTMLDivElement> | undefined
  type?: TextType | undefined
  defaultValue?: string | undefined
  placeholder?: string | undefined
  minLength?: number | undefined
  maxLength?: number | undefined
  min?: string | number | undefined
  max?: string | number | undefined
  step?: string | number | undefined
  autoComplete?: string | undefined
  disabled?: boolean | undefined
  readOnly?: boolean | undefined
  editorAutofocus?: boolean | undefined
  inputMix?: MixInput<HTMLInputElement> | undefined
  controlWrapMix?: MixInput<HTMLDivElement> | undefined
  controlSuffix?: RemixNode | undefined
  footer?: RemixNode | undefined
  'aria-describedby'?: string | undefined
}

interface SelectFieldProps {
  field: FieldBinding
  label: RemixNode
  hint?: RemixNode | undefined
  required?: boolean | undefined
  containerMix?: MixInput<HTMLDivElement> | undefined
  defaultValue?: string | undefined
  disabled?: boolean | undefined
  'aria-describedby'?: string | undefined
  children?: RemixNode
}

interface CheckboxFieldProps {
  field: FieldBinding
  label: RemixNode
  hint?: RemixNode | undefined
  containerMix?: MixInput<HTMLDivElement> | undefined
  defaultChecked?: boolean | undefined
  disabled?: boolean | undefined
  /** Render the label/hint and checkbox side-by-side as a setting toggle. */
  toggle?: boolean | undefined
  'aria-describedby'?: string | undefined
}

const requiredStarStyle = css({
  color: theme.surface.dangerText,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.bold,
})

const fieldHintStyle = css({
  marginTop: theme.space.xs,
  fontSize: theme.fontSize.xxs,
  color: theme.colors.text.muted,
})

const fieldErrorStyle = css({
  marginTop: theme.space.xs,
  fontSize: theme.fontSize.xxs,
  color: theme.surface.dangerText,
})

/**
 * `form.control()` owns the live aria-invalid state; style from it so a
 * client-side validation failure and a server submission error share one rule.
 */
const invalidControlStyle = css({
  '&[aria-invalid="true"]': {
    borderColor: theme.colors.action.danger.border,
    '&:focus': {
      borderColor: theme.colors.action.danger.border,
      boxShadow: `0 0 0 3px ${theme.colors.action.danger.background}33`,
    },
  },
})

const selectCursorStyle = css({
  cursor: 'pointer',
})

const checkboxToggleRowStyle = css({
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: theme.space.md,
  padding: theme.space.sm,
  border: `1px solid ${theme.colors.border.default}`,
  borderRadius: theme.radius.md,
  background: theme.surface.lvl0,
})

const checkboxToggleTextStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  minWidth: 0,
})

const checkboxToggleLabelStyle = css({
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
  cursor: 'pointer',
})

const checkboxToggleControlStyle = css({
  flexShrink: 0,
  width: '18px',
  height: '18px',
  marginTop: '2px',
  accentColor: theme.colors.action.primary.background,
  cursor: 'pointer',
  '&:disabled': { cursor: 'not-allowed', opacity: 0.5 },
})

/**
 * Drop explicit `undefined` props so they do not override constraints or
 * restored defaults supplied by `form.control()` (schema required/length
 * attributes and failed-submission values).
 */
function omitUndefined<T extends Record<string, unknown>>(props: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(props).filter(([, value]) => value !== undefined),
  ) as Partial<T>
}

/**
 * Shared accessible field wrapper for schemas binding through `form.Context`.
 *
 * Owns the label/required marker/hint/error markup and error association, while
 * the control-specific component below owns the input/select element and its
 * mixins. `field.id` and `field.errorId` are stable across SSR and hydration, so
 * the hint id derives from the binding instead of using per-page hardcoded ids.
 */
function FormField(handle: Handle<FormFieldProps>) {
  return () => {
    let { field, label, hint, required = false, containerMix, footer, children } = handle.props
    let hintId = `${field.id}-hint`

    return (
      <div mix={[table.fieldGroup, containerMix]}>
        <label mix={[table.label, form.label(field)]}>
          {label}
          {required ? (
            <>
              {' '}
              <span aria-hidden="true" mix={requiredStarStyle}>
                *
              </span>
            </>
          ) : null}
        </label>
        {children({ hintId })}
        {hint ? (
          <div id={hintId} mix={fieldHintStyle}>
            {hint}
          </div>
        ) : null}
        {field.errors.length > 0 ? (
          <div role="alert" mix={[fieldErrorStyle, form.error(field)]}>
            {field.errors.join(' ')}
          </div>
        ) : null}
        {footer}
      </div>
    )
  }
}

/** Single-line input bound to the shared schema's constraints and feedback. */
export function TextField(handle: Handle<TextFieldProps>) {
  return () => {
    let {
      field,
      label,
      hint,
      required,
      containerMix,
      type = 'text',
      defaultValue,
      placeholder,
      minLength,
      maxLength,
      min,
      max,
      step,
      autoComplete,
      disabled,
      readOnly,
      editorAutofocus,
      inputMix,
      controlWrapMix,
      controlSuffix,
      footer,
      'aria-describedby': describedBy,
    } = handle.props
    let hintId = `${field.id}-hint`
    let shared = omitUndefined({
      required,
      defaultValue,
      placeholder,
      minLength,
      maxLength,
      min,
      max,
      step,
      autoComplete,
      disabled,
      readOnly,
      'data-editor-autofocus-field': editorAutofocus ? '' : undefined,
      'aria-describedby':
        [describedBy, hint ? hintId : undefined].filter(Boolean).join(' ') || undefined,
      mix: [
        input.base,
        input.focus,
        invalidControlStyle,
        form.control(field),
        ...(inputMix ? [inputMix] : []),
      ],
    })

    function control() {
      switch (type) {
        case 'email':
          return <input {...shared} type="email" />
        case 'date':
          return <input {...shared} type="date" />
        case 'password':
          return <input {...shared} type="password" />
        case 'search':
          return <input {...shared} type="search" />
        case 'tel':
          return <input {...shared} type="tel" />
        case 'url':
          return <input {...shared} type="url" />
        case 'time':
          return <input {...shared} type="time" />
        default:
          return <input {...shared} type="text" />
      }
    }

    let rendered = control()
    let content =
      controlWrapMix || controlSuffix ? (
        <div mix={[controlWrapMix]}>
          {rendered}
          {controlSuffix}
        </div>
      ) : (
        rendered
      )

    return (
      <FormField
        field={field}
        label={label}
        hint={hint}
        required={required}
        containerMix={containerMix}
        footer={footer}
      >
        {() => content}
      </FormField>
    )
  }
}

/** Select bound to the shared schema's constraints, restoration, and feedback. */
export function SelectField(handle: Handle<SelectFieldProps>) {
  return () => {
    let {
      field,
      label,
      hint,
      required,
      containerMix,
      children,
      defaultValue,
      disabled,
      'aria-describedby': describedBy,
    } = handle.props
    let hintId = `${field.id}-hint`

    let shared = omitUndefined({
      required,
      defaultValue,
      disabled,
      'aria-describedby':
        [describedBy, hint ? hintId : undefined].filter(Boolean).join(' ') || undefined,
      mix: [input.base, input.focus, invalidControlStyle, selectCursorStyle, form.control(field)],
    })

    return (
      <FormField
        field={field}
        label={label}
        hint={hint}
        required={required}
        containerMix={containerMix}
      >
        {() => <select {...shared}>{children}</select>}
      </FormField>
    )
  }
}

/** Checkbox/Switch bound to the shared schema's restoration and feedback. */
export function CheckboxField(handle: Handle<CheckboxFieldProps>) {
  return () => {
    let {
      field,
      label,
      hint,
      containerMix,
      defaultChecked,
      disabled,
      toggle = false,
      'aria-describedby': describedBy,
    } = handle.props
    let hintId = `${field.id}-hint`
    let ariaDescribedBy =
      [describedBy, hint ? hintId : undefined].filter(Boolean).join(' ') || undefined

    if (!toggle) {
      return (
        <FormField field={field} label={label} hint={hint} containerMix={containerMix}>
          {() => (
            <input
              type="checkbox"
              {...omitUndefined({ defaultChecked, disabled, 'aria-describedby': ariaDescribedBy })}
              mix={[form.control(field)]}
            />
          )}
        </FormField>
      )
    }

    return (
      <div mix={[table.fieldGroup, containerMix]}>
        <div mix={checkboxToggleRowStyle}>
          <span mix={checkboxToggleTextStyle}>
            <label mix={[checkboxToggleLabelStyle, form.label(field)]}>{label}</label>
            {hint ? (
              <span id={hintId} mix={fieldHintStyle}>
                {hint}
              </span>
            ) : null}
          </span>
          <input
            type="checkbox"
            {...omitUndefined({ defaultChecked, disabled, 'aria-describedby': ariaDescribedBy })}
            mix={[checkboxToggleControlStyle, form.control(field)]}
          />
        </div>
        {field.errors.length > 0 ? (
          <div role="alert" mix={[fieldErrorStyle, form.error(field)]}>
            {field.errors.join(' ')}
          </div>
        ) : null}
      </div>
    )
  }
}
