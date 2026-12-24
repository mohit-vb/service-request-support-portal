import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!supabaseUrl || typeof supabaseUrl !== 'string') {
  throw new Error(
    'Missing environment variable: VITE_SUPABASE_URL. ' +
    'Create a .env.local file based on .env.example and restart the dev server.',
  )
}

if (!supabasePublishableKey || typeof supabasePublishableKey !== 'string') {
  throw new Error(
    'Missing environment variable: VITE_SUPABASE_PUBLISHABLE_KEY. ' +
    'Create a .env.local file based on .env.example and restart the dev server.',
  )
}

export const supabase = createClient(supabaseUrl, supabasePublishableKey)

export type { SupabaseClient } from '@supabase/supabase-js'
