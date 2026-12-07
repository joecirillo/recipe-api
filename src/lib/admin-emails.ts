export function isAdminEmail(email: string | null, adminEmails: string | undefined): boolean {
  if (!email || !adminEmails) return false
  const normalized = email.trim().toLowerCase()
  return adminEmails.split(',').some((entry) => entry.trim().toLowerCase() === normalized)
}
