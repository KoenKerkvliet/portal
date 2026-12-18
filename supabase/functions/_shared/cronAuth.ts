// Herkent aanroepen van pg_cron aan de header `x-cron-token`.
//
// De code zelf staat versleuteld in Vault (naam 'cron_token'); pg_cron leest hem
// bij elke run uit. Deze functie kent alleen de SHA-256 uit integration_config
// (key 'cron_token_sha256'). Zie supabase/cron-token.sql.
//
// Vervangt de oude check op een service_role-JWT: de legacy API-sleutels staan uit,
// dus die Bearer werd door de gateway geweigerd (401) en de cron-jobs liepen stil.
// Functies die dit gebruiken staan op verify_jwt = false in config.toml.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function isCronRequest(req: Request): Promise<boolean> {
  const candidate = req.headers.get('x-cron-token') ?? ''
  if (!candidate) return false
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data } = await db
    .from('integration_config')
    .select('value')
    .eq('key', 'cron_token_sha256')
    .maybeSingle()
  return !!data?.value && (await sha256(candidate)) === data.value
}
