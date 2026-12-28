import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import AuthScreen from './components/AuthScreen'
import Dashboard from './components/Dashboard'
import {
  getFunctionErrorMessage,
  supabase,
  supabaseConfigError,
  type AppSupabaseClient,
} from './lib/supabase'
import './App.css'

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [sessionError, setSessionError] = useState('')
  const [passwordRecovery, setPasswordRecovery] = useState(false)

  useEffect(() => {
    if (!supabase) return

    let active = true
    const {
      data: { subscription },
    } =     supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
      setSession(nextSession)
      setSessionError('')
      setLoading(false)
    })

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setSessionError(error.message)
      setSession(data.session)
      setLoading(false)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  if (supabaseConfigError || !supabase) {
    return (
      <main className="setup-page">
        <section className="setup-card">
          <span className="brand-mark" aria-hidden="true">SP</span>
          <p className="eyebrow">One-time setup</p>
          <h1>Connect your Supabase project</h1>
          <p>
            Add the project URL and publishable key to{' '}
            <code>frontend/.env.local</code>, then restart the Vite server.
          </p>
          <pre>{supabaseConfigError}</pre>
          <p className="form-hint">
            Apply the migration in <code>supabase/migrations</code> before
            creating accounts. Never put a service-role key in the frontend.
          </p>
        </section>
      </main>
    )
  }

  if (loading) {
    return <main className="loading-page" aria-live="polite">Loading your workspace…</main>
  }

  const client = supabase

  if (!session) {
    return (
      <>
        {sessionError && (
          <p className="global-error" role="alert">
            Could not restore your sign-in session: {sessionError}
          </p>
        )}
        <AuthScreen client={client} />
      </>
    )
  }

  if (passwordRecovery) {
    return (
      <PasswordRecoveryScreen
        client={client}
        onComplete={async () => {
          const { error } = await client.auth.signOut()
          if (error) setSessionError(`Password updated, but sign-out failed: ${error.message}`)
          setPasswordRecovery(false)
        }}
      />
    )
  }

  if (session.user.app_metadata.must_change_password === true) {
    return (
      <InitialPasswordChangeScreen
        key={session.user.id}
        client={client}
        email={session.user.email ?? ''}
        onSignOut={async () => {
          const { error } = await client.auth.signOut()
          if (error) setSessionError(`Sign-out failed: ${error.message}`)
        }}
        userId={session.user.id}
      />
    )
  }

  return <Dashboard key={session.user.id} client={client} user={session.user} />
}

type PasswordRecoveryScreenProps = {
  client: AppSupabaseClient
  onComplete: () => void | Promise<void>
}

function PasswordRecoveryScreen({ client, onComplete }: PasswordRecoveryScreenProps) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (password !== confirmation) {
      setError('The passwords do not match.')
      return
    }

    setBusy(true)
    try {
      const { error: updateError } = await client.auth.updateUser({ password })
      if (updateError) throw updateError
      setSaved(true)
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not update your password.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="password-recovery-title">
        <a className="brand auth-brand" href="/" aria-label="Student Partner home">
          <span className="brand-mark" aria-hidden="true">SP</span>
          <span>Student Partner</span>
        </a>
        <p className="eyebrow">Account security</p>
        <h1 id="password-recovery-title">Choose a new password</h1>
        {saved ? (
          <>
            <p className="auth-intro">Your password has been updated.</p>
            <button className="button button-primary button-wide" onClick={onComplete} type="button">
              Continue
            </button>
          </>
        ) : (
          <form className="form-stack" onSubmit={handleSubmit}>
            {error && <p className="notice notice-error" role="alert">{error}</p>}
            <label>
              New password
              <input
                autoComplete="new-password"
                minLength={8}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </label>
            <label>
              Confirm new password
              <input
                autoComplete="new-password"
                minLength={8}
                onChange={(event) => setConfirmation(event.target.value)}
                required
                type="password"
                value={confirmation}
              />
            </label>
            <button className="button button-primary button-wide" disabled={busy} type="submit">
              {busy ? 'Updating…' : 'Update password'}
            </button>
          </form>
        )}
      </section>
    </main>
  )
}

const otpAutoSendCooldownMs = 60_000
const inFlightOtpSends = new Map<string, Promise<string | null>>()

function otpSentStorageKey(userId: string) {
  return `sp_import_otp_sent_${userId}`
}

function sendImportOtpOnce(
  client: AppSupabaseClient,
  userId: string,
  email: string,
  force = false,
): Promise<string | null> {
  const existing = inFlightOtpSends.get(userId)
  if (existing) return existing

  const storageKey = otpSentStorageKey(userId)
  if (!force) {
    try {
      const lastSentAt = Number(sessionStorage.getItem(storageKey))
      if (Number.isFinite(lastSentAt) && Date.now() - lastSentAt < otpAutoSendCooldownMs) {
        return Promise.resolve(null)
      }
    } catch {
      // Ignore storage access restrictions and proceed with sending.
    }
  }

  const request = (async (): Promise<string | null> => {
    try {
      sessionStorage.setItem(storageKey, String(Date.now()))
    } catch {
      // Ignore storage access restrictions.
    }
    try {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: window.location.origin,
        },
      })
      if (error) {
        try {
          sessionStorage.removeItem(storageKey)
        } catch {
          // Ignore storage access restrictions.
        }
        return error.message
      }
      return null
    } catch (requestError) {
      try {
        sessionStorage.removeItem(storageKey)
      } catch {
        // Ignore storage access restrictions.
      }
      return requestError instanceof Error
        ? requestError.message
        : 'Could not send a verification OTP to your email.'
    } finally {
      inFlightOtpSends.delete(userId)
    }
  })()

  inFlightOtpSends.set(userId, request)
  return request
}

function InitialPasswordChangeScreen({
  client,
  userId,
  email,
  onSignOut,
}: {
  client: AppSupabaseClient
  userId: string
  email: string
  onSignOut: () => void | Promise<void>
}) {
  const [otp, setOtp] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [otpSent, setOtpSent] = useState(false)
  const [sendingOtp, setSendingOtp] = useState(() => Boolean(email))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const displayError =
    error || (!email ? 'This account does not have an email address for OTP verification.' : '')

  const dispatchOtp = useCallback(
    async (force: boolean) => {
      if (!email) return
      setSendingOtp(true)
      setError('')
      const sendError = await sendImportOtpOnce(client, userId, email, force)
      setSendingOtp(false)
      if (sendError) {
        setError(sendError)
      } else {
        setOtpSent(true)
      }
    },
    [client, email, userId],
  )

  useEffect(() => {
    if (!email) return
    let active = true
    void sendImportOtpOnce(client, userId, email, false).then((sendError) => {
      if (!active) return
      setSendingOtp(false)
      if (sendError) {
        setError(sendError)
      } else {
        setOtpSent(true)
      }
    })
    return () => {
      active = false
    }
  }, [client, email, userId])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!email) return
    setError('')
    const trimmedOtp = otp.trim()
    if (trimmedOtp.length < 6) {
      setError('Enter the verification OTP sent to your email.')
      return
    }
    if (password !== confirmation) {
      setError('The passwords do not match.')
      return
    }

    setBusy(true)
    try {
      const { data, error: functionError } = await client.functions.invoke<{
        message?: string
        error?: string
      }>('change-import-password', {
        body: { password, otp: trimmedOtp },
      })
      if (functionError) {
        throw new Error(
          await getFunctionErrorMessage(
            functionError,
            'Could not verify the OTP or update your password.',
          ),
        )
      }
      if (data?.error) throw new Error(data.error)

      try {
        sessionStorage.removeItem(otpSentStorageKey(userId))
      } catch {
        // Ignore storage access restrictions.
      }

      const { error: signInError } = await client.auth.signInWithPassword({
        email,
        password,
      })
      if (signInError) {
        setSaved(true)
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Could not update your password.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="initial-password-title">
        <a className="brand auth-brand" href="/" aria-label="Student Partner home">
          <span className="brand-mark" aria-hidden="true">SP</span>
          <span>Student Partner</span>
        </a>
        <p className="eyebrow">First sign-in verification</p>
        <h1 id="initial-password-title">Verify OTP &amp; set password</h1>
        {saved ? (
          <>
            <p className="auth-intro">
              Your OTP was verified and your password was updated. Sign in with your new password
              to continue.
            </p>
            <button
              className="button button-primary button-wide"
              onClick={() => void onSignOut()}
              type="button"
            >
              Continue to sign in
            </button>
          </>
        ) : (
          <>
            <p className="auth-intro">
              Verify your email OTP and replace the temporary batch password before entering your
              account.
            </p>
            {sendingOtp && (
              <p className="field-hint" role="status">
                Sending verification OTP to {email}…
              </p>
            )}
            {!sendingOtp && otpSent && (
              <p className="notice notice-success" role="status">
                Verification OTP sent to {email}.
              </p>
            )}
            {displayError && <p className="notice notice-error" role="alert">{displayError}</p>}
            <form className="form-stack" onSubmit={handleSubmit}>
              <label>
                Email OTP
                <input
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={12}
                  onChange={(event) => setOtp(event.target.value)}
                  placeholder="Enter OTP from email"
                  required
                  value={otp}
                />
              </label>
              <label>
                New password
                <input
                  autoComplete="new-password"
                  minLength={8}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type="password"
                  value={password}
                />
              </label>
              <label>
                Confirm new password
                <input
                  autoComplete="new-password"
                  minLength={8}
                  onChange={(event) => setConfirmation(event.target.value)}
                  required
                  type="password"
                  value={confirmation}
                />
              </label>
              <button className="button button-primary button-wide" disabled={busy} type="submit">
                {busy ? 'Verifying…' : 'Verify OTP & continue'}
              </button>
            </form>
            <p className="auth-switch">
              Didn&apos;t receive the code?{' '}
              <button
                className="text-button"
                disabled={busy || sendingOtp}
                onClick={() => void dispatchOtp(true)}
                type="button"
              >
                {sendingOtp ? 'Sending…' : 'Resend OTP'}
              </button>
            </p>
            <p className="auth-switch">
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void onSignOut()}
                type="button"
              >
                Sign out
              </button>
            </p>
          </>
        )}
      </section>
    </main>
  )
}

export default App
