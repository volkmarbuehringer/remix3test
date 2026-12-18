import type { Handle } from 'remix/component'
import { css } from 'remix/component'
import { theme } from '../../ui/theme/theme.ts'
import { Glyph } from '../../ui/theme/glyph/glyph.tsx'

import { routes } from '../../routes.ts'

import { Layout } from '../../ui/layout.tsx'
import {
  AuthShell,
  AuthForm,
  fieldLabelCss,
  fieldErrorCss,
  inputWrapperCss,
  inputHasToggleCss,
  toggleButtonCss,
} from '../../ui/auth-card.tsx'
import type { AuthFormErrors } from '../../ui/auth-card.tsx'
import { bodyTextCss } from '../../ui/page-primitives.tsx'
import { input } from '../../ui/mixins/input.ts'
import { PASSWORD_MIN_LENGTH } from '../../utils/password-complexity.ts'
import { PasswordComplexityChecklist } from '../../ui/password-complexity.browser.tsx'

// ── Login ──

type LoginPageProps = {
  error?: string
  errors?: AuthFormErrors
  returnTo?: string | undefined
  /** Submitted email, preserved on a failed sign-in (guide 11). */
  values?: { email?: string | undefined } | undefined
}

export function LoginPage(handle: Handle<LoginPageProps>) {
  return () => {
    let { error, errors, returnTo, values } = handle.props

    let formAction = routes.auth.login.action.href()
    if (returnTo) formAction += `?returnTo=${encodeURIComponent(returnTo)}`

    let footer = (
      <>
        <p mix={[bodyTextCss, css({ margin: 0 })]}>
          <a href={routes.auth.forgotten.index.href()} mix={footerLinkCss}>
            Passwort vergessen?
          </a>
        </p>
        <p mix={[bodyTextCss, css({ margin: 0 })]}>
          Noch kein Konto?{' '}
          <a href={routes.auth.register.index.href()} mix={footerLinkCss}>
            Hier registrieren
          </a>
        </p>
      </>
    )

    return (
      <Layout title="Anmelden">
        <AuthShell
          eyebrow="Willkommen zurück"
          title="Bei newapp anmelden"
          description="Melden Sie sich mit Ihrer E-Mail-Adresse und Ihrem Passwort an."
          header={<BrandMark />}
        >
          <AuthForm action={formAction} error={error} submitLabel="Anmelden" footer={footer}>
            <label mix={fieldLabelCss}>
              <span>E-Mail</span>
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                defaultValue={values?.email ?? ''}
                aria-invalid={errors?.email ? true : undefined}
                aria-describedby={errors?.email ? 'email-error' : undefined}
                mix={[input.base, input.focus, errors?.email ? input.error : undefined]}
              />
              {errors?.email ? (
                <span id="email-error" role="alert" mix={fieldErrorCss}>
                  {errors.email}
                </span>
              ) : null}
            </label>

            <label mix={fieldLabelCss}>
              <span>Passwort</span>
              <input
                type="password"
                name="password"
                required
                autoComplete="current-password"
                aria-invalid={errors?.password ? true : undefined}
                aria-describedby={errors?.password ? 'password-error' : undefined}
                mix={[input.base, input.focus, errors?.password ? input.error : undefined]}
              />
              {errors?.password ? (
                <span id="password-error" role="alert" mix={fieldErrorCss}>
                  {errors.password}
                </span>
              ) : null}
            </label>
          </AuthForm>
        </AuthShell>
      </Layout>
    )
  }
}

function BrandMark() {
  return () => (
    <div mix={brandMarkCss}>
      <div mix={brandDotCss} />
      <span mix={brandLabelCss}>newapp</span>
    </div>
  )
}

const brandMarkCss = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  marginBottom: theme.space.sm,
})

const brandDotCss = css({
  width: theme.space.sm,
  height: theme.space.sm,
  borderRadius: theme.radius.full,
  backgroundColor: theme.colors.action.primary.background,
  flexShrink: 0,
})

const brandLabelCss = css({
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.wide,
  textTransform: 'uppercase',
  color: theme.colors.text.muted,
})

// ── Register ──

type RegisterPageProps = {
  error?: string
  errors?: AuthFormErrors
  formValues?: Record<string, string>
}

export function RegisterPage(handle: Handle<RegisterPageProps>) {
  return () => {
    let { error, errors, formValues } = handle.props

    let footer = (
      <p mix={[bodyTextCss, css({ margin: 0 })]}>
        Bereits ein Konto?{' '}
        <a href={routes.auth.login.index.href()} mix={footerLinkCss}>
          Hier anmelden
        </a>
      </p>
    )

    return (
      <Layout title="Konto erstellen">
        <AuthShell
          eyebrow="Los geht's"
          title="Konto erstellen"
          description="Geben Sie Ihre Daten ein, um ein neues Konto zu erstellen."
        >
          <AuthForm
            action={routes.auth.register.action.href()}
            error={error}
            submitLabel="Konto erstellen"
            footer={footer}
          >
            <label mix={fieldLabelCss}>
              <span>Name</span>
              <input
                type="text"
                name="name"
                required
                autoComplete="name"
                minLength={8}
                defaultValue={formValues?.name ?? ''}
                aria-invalid={errors?.name ? true : undefined}
                aria-describedby={errors?.name ? 'name-error' : undefined}
                mix={[input.base, input.focus, errors?.name ? input.error : undefined]}
              />
              {errors?.name ? (
                <span id="name-error" role="alert" mix={fieldErrorCss}>
                  {errors.name}
                </span>
              ) : null}
            </label>

            <label mix={fieldLabelCss}>
              <span>E-Mail</span>
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                defaultValue={formValues?.email ?? ''}
                aria-invalid={errors?.email ? true : undefined}
                aria-describedby={errors?.email ? 'email-error' : undefined}
                mix={[input.base, input.focus, errors?.email ? input.error : undefined]}
              />
              {errors?.email ? (
                <span id="email-error" role="alert" mix={fieldErrorCss}>
                  {errors.email}
                </span>
              ) : null}
            </label>

            <label mix={fieldLabelCss}>
              <span>Passwort</span>
              <p id="password-hint" mix={hintCss}>
                Das Passwort muss mindestens 10 Zeichen lang sein sowie mindestens eine Zahl und ein
                Sonderzeichen enthalten.
              </p>
              <div mix={inputWrapperCss}>
                <input
                  type="password"
                  name="password"
                  required
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  aria-invalid={errors?.password ? true : undefined}
                  aria-describedby={`password-hint${errors?.password ? ' password-error' : ''}`}
                  mix={[
                    input.base,
                    input.focus,
                    errors?.password ? input.error : undefined,
                    inputHasToggleCss,
                  ]}
                />
                <button
                  type="button"
                  data-toggle-pw="password"
                  aria-label="Passwort anzeigen"
                  mix={toggleButtonCss}
                >
                  <Glyph name="eye" width={18} height={18} />
                </button>
              </div>
              {errors?.password ? (
                <span id="password-error" role="alert" mix={fieldErrorCss}>
                  {errors.password}
                </span>
              ) : null}
              <PasswordComplexityChecklist fieldName="password" />
            </label>

            <label mix={fieldLabelCss}>
              <span>Passwort bestätigen</span>
              <div mix={inputWrapperCss}>
                <input
                  type="password"
                  name="confirmPassword"
                  required
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  aria-invalid={errors?.confirmPassword ? true : undefined}
                  aria-describedby={errors?.confirmPassword ? 'confirm-password-error' : undefined}
                  mix={[
                    input.base,
                    input.focus,
                    errors?.confirmPassword ? input.error : undefined,
                    inputHasToggleCss,
                  ]}
                />
                <button
                  type="button"
                  data-toggle-pw="confirmPassword"
                  aria-label="Passwort anzeigen"
                  mix={toggleButtonCss}
                >
                  <Glyph name="eye" width={18} height={18} />
                </button>
              </div>
              {errors?.confirmPassword ? (
                <span id="confirm-password-error" role="alert" mix={fieldErrorCss}>
                  {errors.confirmPassword}
                </span>
              ) : null}
            </label>
          </AuthForm>
        </AuthShell>
      </Layout>
    )
  }
}

export function RegisterSentPage(_handle: Handle<{}>) {
  return () => (
    <Layout title="E-Mail prüfen">
      <AuthShell
        eyebrow="Fast geschafft"
        title="E-Mail prüfen"
        description="Wir haben Ihnen einen Bestätigungslink an Ihre E-Mail-Adresse gesendet. Bitte prüfen Sie Ihr Postfach und klicken Sie auf den Link, um Ihre Registrierung abzuschließen."
      >
        <p mix={bodyTextCss}>Der Bestätigungslink läuft in 24 Stunden ab.</p>
        <p mix={bodyTextCss}>
          <a href={routes.auth.login.index.href()} mix={footerLinkCss}>
            Zurück zur Anmeldung
          </a>
        </p>
      </AuthShell>
    </Layout>
  )
}

// ── Forgot / Reset ──

type ForgotPageProps = {
  error?: string
  errors?: AuthFormErrors
  /** Submitted email, preserved on a failed reset request (guide 11). */
  values?: { email?: string | undefined } | undefined
}

export function ForgotPage(handle: Handle<ForgotPageProps>) {
  return () => {
    let { error, errors, values } = handle.props

    let footer = (
      <p mix={[bodyTextCss, css({ margin: 0 })]}>
        <a href={routes.auth.login.index.href()} mix={footerLinkCss}>
          Zurück zur Anmeldung
        </a>
      </p>
    )

    return (
      <Layout title="Passwort vergessen">
        <AuthShell
          eyebrow="Passwort zurücksetzen"
          title="Passwort vergessen?"
          description="Geben Sie Ihre E-Mail-Adresse ein. Wir senden Ihnen einen Link, mit dem Sie ein neues Passwort festlegen können."
        >
          <AuthForm
            action={routes.auth.forgotten.action.href()}
            error={error}
            submitLabel="Link zum Zurücksetzen senden"
            footer={footer}
          >
            <label mix={fieldLabelCss}>
              <span>E-Mail</span>
              <input
                type="email"
                name="email"
                required
                autoComplete="email"
                defaultValue={values?.email ?? ''}
                aria-invalid={errors?.email ? true : undefined}
                aria-describedby={errors?.email ? 'email-error' : undefined}
                mix={[input.base, input.focus, errors?.email ? input.error : undefined]}
              />
              {errors?.email ? (
                <span id="email-error" role="alert" mix={fieldErrorCss}>
                  {errors.email}
                </span>
              ) : null}
            </label>
          </AuthForm>
        </AuthShell>
      </Layout>
    )
  }
}

export function ForgotSentPage(_handle: Handle<{}>) {
  return () => (
    <Layout title="E-Mail prüfen">
      <AuthShell
        eyebrow="E-Mail gesendet"
        title="E-Mail prüfen"
        description="Falls ein Konto mit dieser E-Mail-Adresse existiert, haben wir Ihnen einen Link zum Zurücksetzen des Passworts gesendet."
      >
        <p mix={bodyTextCss}>Der Link läuft in 1 Stunde ab.</p>
        <p mix={bodyTextCss}>
          <a href={routes.auth.login.index.href()} mix={footerLinkCss}>
            Zurück zur Anmeldung
          </a>
        </p>
      </AuthShell>
    </Layout>
  )
}

type ResetFormPageProps = {
  token: string
  error?: string
  errors?: AuthFormErrors
}

export function ResetFormPage(handle: Handle<ResetFormPageProps>) {
  return () => {
    let { token, error, errors } = handle.props

    return (
      <Layout title="Passwort zurücksetzen">
        <AuthShell
          eyebrow="Passwort zurücksetzen"
          title="Neues Passwort festlegen"
          description="Geben Sie unten Ihr neues Passwort ein."
        >
          <AuthForm
            action={routes.auth.forgottenReset.action.href({ token })}
            error={error}
            submitLabel="Neues Passwort speichern"
          >
            <label mix={fieldLabelCss}>
              <span>Neues Passwort</span>
              <p id="password-hint" mix={hintCss}>
                Das Passwort muss mindestens 10 Zeichen lang sein sowie mindestens eine Zahl und ein
                Sonderzeichen enthalten.
              </p>
              <div mix={inputWrapperCss}>
                <input
                  type="password"
                  name="password"
                  required
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  aria-invalid={errors?.password ? true : undefined}
                  aria-describedby={`password-hint${errors?.password ? ' password-error' : ''}`}
                  mix={[
                    input.base,
                    input.focus,
                    errors?.password ? input.error : undefined,
                    inputHasToggleCss,
                  ]}
                />
                <button
                  type="button"
                  data-toggle-pw="password"
                  aria-label="Passwort anzeigen"
                  mix={toggleButtonCss}
                >
                  <Glyph name="eye" width={18} height={18} />
                </button>
              </div>
              {errors?.password ? (
                <span id="password-error" role="alert" mix={fieldErrorCss}>
                  {errors.password}
                </span>
              ) : null}
              <PasswordComplexityChecklist fieldName="password" />
            </label>

            <label mix={fieldLabelCss}>
              <span>Passwort bestätigen</span>
              <div mix={inputWrapperCss}>
                <input
                  type="password"
                  name="confirmPassword"
                  required
                  autoComplete="new-password"
                  minLength={PASSWORD_MIN_LENGTH}
                  aria-invalid={errors?.confirmPassword ? true : undefined}
                  aria-describedby={errors?.confirmPassword ? 'confirm-password-error' : undefined}
                  mix={[
                    input.base,
                    input.focus,
                    errors?.confirmPassword ? input.error : undefined,
                    inputHasToggleCss,
                  ]}
                />
                <button
                  type="button"
                  data-toggle-pw="confirmPassword"
                  aria-label="Passwort anzeigen"
                  mix={toggleButtonCss}
                >
                  <Glyph name="eye" width={18} height={18} />
                </button>
              </div>
              {errors?.confirmPassword ? (
                <span id="confirm-password-error" role="alert" mix={fieldErrorCss}>
                  {errors.confirmPassword}
                </span>
              ) : null}
            </label>
          </AuthForm>
        </AuthShell>
      </Layout>
    )
  }
}

export function ResetErrorPage(handle: Handle<{ title: string; message: string }>) {
  return () => (
    <Layout title="Passwort zurücksetzen">
      <AuthShell
        eyebrow="Passwort zurücksetzen"
        title={handle.props.title}
        description={handle.props.message}
      >
        <p mix={bodyTextCss}>
          <a href={routes.auth.forgotten.index.href()} mix={footerLinkCss}>
            Neuen Link anfordern
          </a>
        </p>
      </AuthShell>
    </Layout>
  )
}

// ── Verify ──

export function VerifyErrorPage(handle: Handle<{ title: string; message: string }>) {
  return () => (
    <Layout title="E-Mail-Bestätigung">
      <AuthShell
        eyebrow="E-Mail-Bestätigung"
        title={handle.props.title}
        description={handle.props.message}
      >
        <p mix={bodyTextCss}>
          <a href={routes.auth.login.index.href()}>Zurück zur Anmeldung</a>
        </p>
      </AuthShell>
    </Layout>
  )
}

// ── Shared styles ──

const hintCss = css({
  margin: '0 0 0.25rem',
  fontSize: theme.fontSize.sm,
  color: theme.colors.text.secondary,
})

const footerLinkCss = css({
  color: theme.colors.brand.accent,
})
