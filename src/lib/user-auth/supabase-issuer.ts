export function supabaseAuthIssuer(supabaseUrl: string | undefined): string {
  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL is not set; user tokens cannot be verified')
  }
  let origin: string
  try {
    origin = new URL(supabaseUrl).origin
  } catch {
    throw new Error(`SUPABASE_URL is not a valid URL: ${supabaseUrl}`)
  }
  return `${origin}/auth/v1`
}
