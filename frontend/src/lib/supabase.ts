import { createClient } from '@supabase/supabase-js'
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
