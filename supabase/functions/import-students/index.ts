import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json',
}

type ImportRow = {
  rowNumber: number
  admissionNumber: string
  email: string
}

type RowResult = {
  rowNumber: number
  admissionNumber: string
  email: string
  status: 'imported' | 'skipped'
  message: string
}

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders })
}

function admissionNumber(value: unknown) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toUpperCase()
  return /^[A-Z0-9][A-Z0-9._/-]{0,49}$/.test(normalized) ? normalized : null
}

function emailAddress(value: unknown) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return normalized.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ? normalized
    : null
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return respond(405, { error: 'Use POST for student imports.' })

  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) {
    return respond(401, { error: 'Sign in as a main coordinator to import students.' })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond(500, { error: 'The student import function is not configured.' })
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: actorResult, error: actorError } = await userClient.auth.getUser()
  if (actorError || !actorResult.user) {
    return respond(401, { error: 'Your sign-in session could not be verified.' })
  }

  const [roleResult, profileResult] = await Promise.all([
    adminClient.from('user_roles').select('role').eq('user_id', actorResult.user.id).maybeSingle(),
    adminClient.from('profiles').select('is_suspended').eq('id', actorResult.user.id).maybeSingle(),
  ])
  if (roleResult.error || profileResult.error) {
    return respond(500, { error: 'Could not verify coordinator permissions.' })
  }
  if (
    roleResult.data?.role !== 'main_coordinator'
    || !profileResult.data
    || profileResult.data.is_suspended
    || actorResult.user.app_metadata?.must_change_password === true
  ) {
    return respond(403, { error: 'Active main coordinator access is required.' })
  }

  let payload: { action?: unknown; rows?: unknown; password?: unknown; batchId?: unknown }
  try {
    payload = await request.json()
  } catch {
    return respond(400, { error: 'Send a valid JSON request.' })
  }

  if (payload.action === 'rollback') {
    const { data: latestBatch, error: latestError } = await adminClient
      .from('student_import_batches')
      .select('id, status')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (latestError) return respond(500, { error: 'Could not find the latest import batch.' })
    if (!latestBatch || latestBatch.status === 'rolled_back') {
      return respond(409, { error: 'There is no latest import batch available to undo.' })
    }
    if (latestBatch.status === 'processing') {
      return respond(409, { error: 'The latest import batch is still processing.' })
    }
    if (typeof payload.batchId === 'string' && payload.batchId !== latestBatch.id) {
      return respond(409, { error: 'A newer import exists. Only the latest batch can be undone.' })
    }

    const { data: batchUsers, error: batchUsersError } = await adminClient
      .from('student_import_batch_users')
      .select('user_id, admission_number')
      .eq('batch_id', latestBatch.id)
    if (batchUsersError) return respond(500, { error: 'Could not load the latest batch.' })
    if (!batchUsers?.length) {
      return respond(409, { error: 'The latest batch did not create any accounts to undo.' })
    }

    const usersToDelete: string[] = []
    for (const importedUser of batchUsers) {
      const { data: target, error: targetError } = await adminClient.auth.admin.getUserById(
        importedUser.user_id,
      )
      if (targetError?.status === 404) continue
      if (targetError || !target.user) {
        return respond(500, {
          error: `Could not verify whether admission ${importedUser.admission_number} has signed in.`,
        })
      }
      if (target.user.last_sign_in_at) {
        return respond(409, {
          error: `Rollback is no longer available: admission ${importedUser.admission_number} has signed in.`,
        })
      }
      usersToDelete.push(importedUser.user_id)
    }

    let deleted = 0
    for (const userId of usersToDelete) {
      const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId)
      if (deleteError) {
        await adminClient
          .from('student_import_batches')
          .update({ status: 'rollback_failed' })
          .eq('id', latestBatch.id)
        return respond(500, {
          error: `Rollback stopped after deleting ${deleted} of ${batchUsers.length} accounts: ${deleteError.message}`,
        })
      }
      deleted += 1
    }

    const { error: updateError } = await adminClient
      .from('student_import_batches')
      .update({ status: 'rolled_back', completed_at: new Date().toISOString() })
      .eq('id', latestBatch.id)
    if (updateError) {
      return respond(500, {
        error: `Deleted ${deleted} accounts, but could not record the rollback: ${updateError.message}`,
      })
    }
    return respond(200, { message: `Rolled back ${deleted} imported student accounts.` })
  }

  if (payload.action !== 'import') return respond(400, { error: 'Choose a supported import action.' })
  if (!Array.isArray(payload.rows) || payload.rows.length === 0 || payload.rows.length > 250) {
    return respond(400, { error: 'Choose a spreadsheet with 1 to 250 student rows.' })
  }
  if (typeof payload.password !== 'string' || payload.password.length < 16) {
    return respond(400, { error: 'The one-time batch password must contain at least 16 characters.' })
  }

  const rows = payload.rows as ImportRow[]
  const results: RowResult[] = []
  const candidates: Array<ImportRow & { admission: string; emailAddress: string }> = []
  const seenAdmissions = new Set<string>()
  const seenEmails = new Set<string>()

  for (const [index, rawRow] of rows.entries()) {
    const admission = admissionNumber(rawRow?.admissionNumber)
    const email = emailAddress(rawRow?.email)
    const rowNumber = Number.isInteger(rawRow?.rowNumber) ? rawRow.rowNumber : index + 2
    if (!admission || !email) {
      results.push({
        rowNumber,
        admissionNumber: typeof rawRow?.admissionNumber === 'string' ? rawRow.admissionNumber : '',
        email: typeof rawRow?.email === 'string' ? rawRow.email : '',
        status: 'skipped',
        message: 'Admission number or email is invalid.',
      })
      continue
    }
    if (seenAdmissions.has(admission) || seenEmails.has(email)) {
      results.push({
        rowNumber,
        admissionNumber: admission,
        email,
        status: 'skipped',
        message: 'Duplicate admission number or email in this spreadsheet.',
      })
      continue
    }
    seenAdmissions.add(admission)
    seenEmails.add(email)
    candidates.push({ ...rawRow, rowNumber, admission, emailAddress: email })
  }

  if (candidates.length === 0) {
    return respond(200, { batchId: null, importedCount: 0, results })
  }

  const { data: existingProfiles, error: existingError } = await adminClient
    .from('profiles')
    .select('admission_number')
    .in('admission_number', candidates.map((row) => row.admission))
  if (existingError) return respond(500, { error: 'Could not check existing admission numbers.' })
  const existingAdmissions = new Set(
    (existingProfiles ?? []).map((profile) => profile.admission_number?.toUpperCase()),
  )

  const { data: batch, error: batchError } = await adminClient
    .from('student_import_batches')
    .insert({
      created_by: actorResult.user.id,
      row_count: rows.length,
      status: 'processing',
    })
    .select('id')
    .single()
  if (batchError || !batch) {
    return respond(500, { error: 'Could not start the student import batch.' })
  }

  let importedCount = 0
  for (const row of candidates) {
    if (existingAdmissions.has(row.admission)) {
      results.push({
        rowNumber: row.rowNumber,
        admissionNumber: row.admission,
        email: row.emailAddress,
        status: 'skipped',
        message: 'Admission number is already registered.',
      })
      continue
    }

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email: row.emailAddress,
      password: payload.password,
      // Confirm email on creation so students can sign in once with the temporary
      // batch password; must_change_password gates all app and DB access until
      // they verify a one-time email OTP and set a personal password.
      email_confirm: true,
      user_metadata: {
        full_name: `Student ${row.admission}`,
      },
      app_metadata: {
        must_change_password: true,
      },
    })
    if (createError || !created.user) {
      results.push({
        rowNumber: row.rowNumber,
        admissionNumber: row.admission,
        email: row.emailAddress,
        status: 'skipped',
        message: createError?.message ?? 'Could not create the account.',
      })
      continue
    }

    const { error: profileError } = await adminClient
      .from('profiles')
      .update({ admission_number: row.admission })
      .eq('id', created.user.id)
    if (profileError) {
      const { error: cleanupError } = await adminClient.auth.admin.deleteUser(created.user.id)
      const { error: trackingError } = cleanupError
        ? await adminClient.from('student_import_batch_users').insert({
            batch_id: batch.id,
            user_id: created.user.id,
            admission_number: row.admission,
            email: row.emailAddress,
          })
        : { error: null }
      results.push({
        rowNumber: row.rowNumber,
        admissionNumber: row.admission,
        email: row.emailAddress,
        status: 'skipped',
        message: cleanupError
          ? `Profile setup failed and account cleanup failed: ${profileError.message}; ${cleanupError.message}${trackingError ? ` Tracking failed: ${trackingError.message}` : ''}`
          : `Profile setup failed; the new account was removed: ${profileError.message}`,
      })
      continue
    }

    const { error: recordError } = await adminClient
      .from('student_import_batch_users')
      .insert({
        batch_id: batch.id,
        user_id: created.user.id,
        admission_number: row.admission,
        email: row.emailAddress,
      })
    if (recordError) {
      const { error: cleanupError } = await adminClient.auth.admin.deleteUser(created.user.id)
      results.push({
        rowNumber: row.rowNumber,
        admissionNumber: row.admission,
        email: row.emailAddress,
        status: 'skipped',
        message: cleanupError
          ? `Batch recording failed and account cleanup failed: ${recordError.message}; ${cleanupError.message}`
          : `Batch recording failed; the new account was removed: ${recordError.message}`,
      })
      continue
    }

    importedCount += 1
    results.push({
      rowNumber: row.rowNumber,
      admissionNumber: row.admission,
      email: row.emailAddress,
      status: 'imported',
      message: 'Account created; email OTP verification required on first sign-in.',
    })
  }

  if (importedCount === 0) {
    const { count: trackedCount } = await adminClient
      .from('student_import_batch_users')
      .select('user_id', { count: 'exact', head: true })
      .eq('batch_id', batch.id)
    if (trackedCount === 0) {
      await adminClient.from('student_import_batches').delete().eq('id', batch.id)
      return respond(200, { batchId: null, importedCount: 0, results })
    }
  }

  const hasSkippedRows = results.some((result) => result.status === 'skipped')
  const { error: finishError } = await adminClient
    .from('student_import_batches')
    .update({
      status: hasSkippedRows ? 'completed_with_errors' : 'completed',
      completed_at: new Date().toISOString(),
    })
    .eq('id', batch.id)
  if (finishError) {
    return respond(500, {
      error: `Imported ${importedCount} accounts, but could not finalize batch ${batch.id}: ${finishError.message}`,
      batchId: batch.id,
      importedCount,
      results,
    })
  }

  return respond(200, { batchId: batch.id, importedCount, results })
})
