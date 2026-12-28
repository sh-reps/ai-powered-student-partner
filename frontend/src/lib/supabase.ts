import { createClient, FunctionsHttpError } from '@supabase/supabase-js'
import type { Database } from './database.types'
import type { SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const supabaseConfigError =
  !supabaseUrl || !supabasePublishableKey
    ? 'Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in frontend/.env.local, then restart Vite.'
    : null

export const supabase = supabaseConfigError
  ? null
  : createClient<Database>(supabaseUrl, supabasePublishableKey)

export type AppSupabaseClient = SupabaseClient<Database>

export async function getFunctionErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = (await error.context.clone().json()) as { error?: unknown }
      if (typeof body?.error === 'string' && body.error.trim().length > 0) {
        return body.error
      }
    } catch {
      // Ignore non-JSON error responses and fall through to generic message.
    }
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }
  return fallback
}
