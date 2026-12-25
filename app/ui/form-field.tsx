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
    let { field, label, hint, required = false, containerMix, children } = handle.props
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
      'aria-describedby': describedBy,
    } = handle.props
    let hintId = `${field.id}-hint`
    let shared = {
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
      'aria-describedby': [describedBy, hintId].filter(Boolean).join(' ') || undefined,
      mix: [input.base, input.focus, invalidControlStyle, form.control(field)],
    }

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

    return (
      <FormField
        field={field}
        label={label}
        hint={hint}
        required={required}
        containerMix={containerMix}
      >
        {() => control()}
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

    return (
      <FormField
        field={field}
        label={label}
        hint={hint}
        required={required}
        containerMix={containerMix}
      >
        {() => (
          <select
            required={required}
            defaultValue={defaultValue}
            disabled={disabled}
            aria-describedby={[describedBy, hintId].filter(Boolean).join(' ') || undefined}
            mix={[
              input.base,
              input.focus,
              invalidControlStyle,
              selectCursorStyle,
              form.control(field),
            ]}
          >
            {children}
          </select>
        )}
      </FormField>
    )
  }
}
