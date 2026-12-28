import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json',
}

function respond(status: number, body: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders })
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return respond(405, { error: 'Use POST to change the password.' })

  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) {
    return respond(401, { error: 'Sign in to change your temporary password.' })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond(500, { error: 'Password change is not configured.' })
  }

  let payload: { password?: unknown; otp?: unknown }
  try {
    payload = await request.json()
  } catch {
    return respond(400, { error: 'Send a valid password-change request.' })
  }
  const otp = typeof payload.otp === 'string' ? payload.otp.trim() : ''
  if (
    typeof payload.password !== 'string'
    || payload.password.length < 8
    || otp.length < 6
    || otp.length > 12
    || /\s/.test(otp)
  ) {
    return respond(400, { error: 'Enter a password of at least 8 characters and your email OTP.' })
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: userResult, error: userError } = await userClient.auth.getUser()
  if (userError || !userResult.user || !userResult.user.email) {
    return respond(401, { error: 'Your sign-in session could not be verified.' })
  }
  if (userResult.user.app_metadata?.must_change_password !== true) {
    return respond(409, { error: 'This account does not require an initial password change.' })
  }

  const { data: profile, error: profileError } = await adminClient
    .from('profiles')
    .select('is_suspended')
    .eq('id', userResult.user.id)
    .maybeSingle()
  if (profileError) {
    return respond(500, { error: 'Could not verify your account status.' })
  }
  if (!profile || profile.is_suspended) {
    return respond(403, { error: 'This account is suspended. Contact a main coordinator.' })
  }

  // Verify the email OTP unconditionally via verifyOtp rather than updateUser(nonce),
  // since GoTrue only enforces updateUser(nonce) when the session is >24h old.
  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: verified, error: otpError } = await authClient.auth.verifyOtp({
    email: userResult.user.email,
    token: otp,
    type: 'email',
  })
  if (otpError || !verified.user || verified.user.id !== userResult.user.id) {
    return respond(400, { error: 'The verification OTP is invalid or expired.' })
  }

  const { error: updateError } = await adminClient.auth.admin.updateUserById(
    userResult.user.id,
    {
      password: payload.password,
      app_metadata: {
        ...userResult.user.app_metadata,
        must_change_password: false,
      },
    },
  )
  if (updateError) {
    return respond(400, { error: updateError.message })
  }

  return respond(200, { message: 'OTP verified and password updated.' })
})
