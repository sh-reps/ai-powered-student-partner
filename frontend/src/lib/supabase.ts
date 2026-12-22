import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types'
import type { SupabaseClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
const setupMessage =
  'Replace the placeholder VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in frontend/.env.local, then restart Vite.'

export const supabaseConfigError =
  !supabaseUrl ||
  !supabasePublishableKey ||
  supabaseUrl === 'https://your-project.supabase.co' ||
  supabasePublishableKey === 'your-supabase-publishable-key'
    ? setupMessage
    : null

export const supabase = supabaseConfigError
  ? null
  : createClient<Database>(supabaseUrl, supabasePublishableKey)

export type AppSupabaseClient = SupabaseClient<Database>
