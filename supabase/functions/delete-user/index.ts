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
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  if (request.method !== 'POST') {
    return respond(405, { error: 'Use POST for account deletion.' })
  }

  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) {
    return respond(401, { error: 'Sign in as a main coordinator to continue.' })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond(500, { error: 'The account deletion function is not configured.' })
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data: userData, error: userError } = await userClient.auth.getUser()
  if (userError || !userData.user) {
    return respond(401, { error: 'Your sign-in session could not be verified.' })
  }

  let payload: { userId?: unknown }
  try {
    payload = await request.json()
  } catch {
    return respond(400, { error: 'Send a valid JSON request.' })
  }
  if (typeof payload.userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.userId)) {
    return respond(400, { error: 'Choose a valid account.' })
  }

  const { data: actorRole, error: actorRoleError } = await adminClient
    .from('user_roles')
    .select('role')
    .eq('user_id', userData.user.id)
    .maybeSingle()
  const { data: actorProfile, error: actorProfileError } = await adminClient
    .from('profiles')
    .select('is_suspended')
    .eq('id', userData.user.id)
    .maybeSingle()
  if (actorRoleError || actorProfileError) {
    return respond(500, { error: 'Could not verify coordinator permissions.' })
  }
  if (
    actorRole?.role !== 'main_coordinator'
    || !actorProfile
    || actorProfile.is_suspended
    || userData.user.app_metadata?.must_change_password === true
  ) {
    return respond(403, { error: 'Main coordinator access is required.' })
  }
  if (payload.userId === userData.user.id) {
    return respond(400, { error: 'You cannot delete your own account.' })
  }

  const { data: target, error: targetError } = await adminClient.auth.admin.getUserById(
    payload.userId,
  )
  if (targetError || !target.user) {
    return respond(404, { error: 'The selected account does not exist.' })
  }

  const { data: auditId, error: prepareError } = await adminClient.rpc(
    'prepare_account_deletion',
    {
      p_actor_user_id: userData.user.id,
      p_target_user_id: payload.userId,
    },
  )
  if (prepareError || !auditId) {
    return respond(400, {
      error: prepareError?.message ?? 'Could not prepare the account deletion.',
    })
  }

  const { error: deletionError } = await adminClient.auth.admin.deleteUser(payload.userId)
  if (deletionError) {
    const { error: auditError } = await adminClient.rpc('complete_account_deletion', {
      p_audit_id: auditId,
      p_error: deletionError.message,
      p_succeeded: false,
    })
    return respond(500, {
      error: auditError
        ? `${deletionError.message} The deletion audit could not be updated: ${auditError.message}`
        : deletionError.message,
    })
  }

  const { error: completionError } = await adminClient.rpc('complete_account_deletion', {
    p_audit_id: auditId,
    p_error: null,
    p_succeeded: true,
  })
  if (completionError) {
    return respond(500, {
      error: `Account deleted, but its audit record could not be finalized: ${completionError.message}`,
    })
  }

  return respond(200, { message: 'Account permanently deleted.' })
})
