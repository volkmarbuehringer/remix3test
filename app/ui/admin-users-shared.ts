import { css } from 'remix/component'

import { theme } from './theme/theme.ts'

export function userInitials(name: string, email: string): string {
  let parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return (parts[0]!.charAt(0) + parts[parts.length - 1]!.charAt(0)).toUpperCase()
  }
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return email.slice(0, 2).toUpperCase()
}

export function roleLabel(role: string): string {
  return role === 'admin' ? 'Admin' : 'Kunde'
}

export const avatarStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  width: '28px',
  height: '28px',
  borderRadius: theme.radius.full,
  background: theme.surface.lvl3,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xxs,
  fontWeight: theme.fontWeight.bold,
  letterSpacing: theme.letterSpacing.normal,
})

export const avatarAdminStyle = css({
  background: theme.colors.action.primary.background,
  color: theme.colors.action.primary.foreground,
})

export const avatarLargeStyle = css({
  width: '40px',
  height: '40px',
  fontSize: theme.fontSize.xs,
})

export const emailLineStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.xs,
  minWidth: 0,
})

export const verifiedIconStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
  color: theme.colors.success.foreground,
})

export const pendingChipStyle = css({
  flexShrink: 0,
  padding: '0 4px',
  borderRadius: theme.radius.sm,
  background: theme.surface.lvl0,
  border: `1px solid ${theme.colors.border.default}`,
  color: theme.colors.text.muted,
  fontSize: theme.fontSize.xxxs,
  fontWeight: theme.fontWeight.semibold,
  whiteSpace: 'nowrap',
})

export const roleBadgeStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  padding: `2px ${theme.space.sm}`,
  borderRadius: theme.radius.full,
  background: theme.surface.lvl2,
  border: `1px solid ${theme.colors.border.default}`,
  color: theme.colors.text.secondary,
  fontSize: theme.fontSize.xs,
  fontWeight: theme.fontWeight.semibold,
  whiteSpace: 'nowrap',
})

export const roleBadgeAdminStyle = css({
  background: theme.colors.action.primary.background,
  borderColor: theme.colors.action.primary.border,
  color: theme.colors.action.primary.foreground,
})

export const panelIdentityStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: theme.space.sm,
  padding: `${theme.space.md} ${theme.space.lg}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl0,
})

export const panelIdentityTextStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '1px',
  minWidth: 0,
})

export const panelIdentityNameStyle = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: theme.fontSize.sm,
  fontWeight: theme.fontWeight.semibold,
  color: theme.colors.text.primary,
})

export const panelIdentityEmailStyle = css({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

export const panelIdStyle = css({
  marginLeft: 'auto',
  fontFamily: theme.fontFamily.mono,
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.muted,
})

export const panelMetaStyle = css({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: `${theme.space.xs} ${theme.space.md}`,
  padding: `${theme.space.sm} ${theme.space.lg}`,
  borderBottom: `1px solid ${theme.colors.border.subtle}`,
  background: theme.surface.lvl0,
})

export const panelMetaItemStyle = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '1px',
})

export const panelMetaLabelStyle = css({
  fontSize: theme.fontSize.xxxs,
  fontWeight: theme.fontWeight.semibold,
  letterSpacing: theme.letterSpacing.meta,
  textTransform: 'uppercase',
  color: theme.colors.text.muted,
})

export const panelMetaValueStyle = css({
  fontSize: theme.fontSize.xs,
  color: theme.colors.text.secondary,
  whiteSpace: 'nowrap',
})
