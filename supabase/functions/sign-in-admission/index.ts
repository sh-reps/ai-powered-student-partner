import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json',
}

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders })
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return respond(405, { error: 'Use POST to sign in.' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond(500, { error: 'Admission-number sign-in is not configured.' })
  }

  let payload: { admissionNumber?: unknown; password?: unknown }
  try {
    payload = await request.json()
  } catch {
    return respond(400, { error: 'Admission number or password is incorrect.' })
  }
  if (
    typeof payload.admissionNumber !== 'string'
    || typeof payload.password !== 'string'
    || !/^[A-Z0-9][A-Z0-9._/-]{0,49}$/i.test(payload.admissionNumber.trim())
  ) {
    return respond(400, { error: 'Admission number or password is incorrect.' })
  }

  const admission = payload.admissionNumber.trim().toUpperCase()
  const ipAddress = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  const rateKeyBytes = new TextEncoder().encode(`${ipAddress}:${admission}`)
  const rateHash = await crypto.subtle.digest('SHA-256', rateKeyBytes)
  const rateKey = Array.from(new Uint8Array(rateHash), (value) => value.toString(16).padStart(2, '0')).join('')

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: allowed, error: rateError } = await adminClient.rpc(
    'consume_admission_login_attempt',
    { p_key_hash: rateKey },
  )
  if (rateError) return respond(500, { error: 'Sign-in is temporarily unavailable.' })
  if (!allowed) {
    return respond(429, { error: 'Too many attempts. Wait 15 minutes and try again.' })
  }

  const { data: profile, error: profileError } = await adminClient
    .from('profiles')
    .select('id')
    .eq('admission_number', admission)
    .maybeSingle()
  if (profileError || !profile) {
    return respond(400, { error: 'Admission number or password is incorrect.' })
  }
  const { data: account, error: accountError } = await adminClient.auth.admin.getUserById(profile.id)
  if (accountError || !account.user?.email || !account.user.email_confirmed_at) {
    return respond(400, { error: 'Admission number or password is incorrect.' })
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: signIn, error: signInError } = await authClient.auth.signInWithPassword({
    email: account.user.email,
    password: payload.password,
  })
  if (signInError || !signIn.session) {
    return respond(400, { error: 'Admission number or password is incorrect.' })
  }

  return respond(200, {
    access_token: signIn.session.access_token,
    refresh_token: signIn.session.refresh_token,
  })
})
