import { useState, type FormEvent } from 'react'
import { getFunctionErrorMessage, type AppSupabaseClient } from '../lib/supabase'

type AuthScreenProps = {
  client: AppSupabaseClient
}

function AuthScreen({ client }: AuthScreenProps) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up' | 'forgot-password'>('sign-in')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')

    try {
      if (mode === 'forgot-password') {
        const { error: resetError } = await client.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        })
        if (resetError) throw resetError
        setMessage('If an account exists for that email, a password reset link is on its way.')
      } else if (mode === 'sign-up') {
        const { data, error: signUpError } = await client.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { full_name: fullName.trim() } },
        })

        if (signUpError) throw signUpError

        if (!data.session) {
          setMessage('Check your email to confirm your account, then sign in.')
        } else {
          setMessage('Account created. Your student profile is ready.')
        }
      } else {
        if (email.includes('@')) {
          const { error: signInError } = await client.auth.signInWithPassword({
            email: email.trim(),
            password,
          })
          if (signInError) throw signInError
        } else {
          const { data, error: functionError } = await client.functions.invoke(
            'sign-in-admission',
            { body: { admissionNumber: email.trim(), password } },
          )
          if (functionError) {
            throw new Error(
              await getFunctionErrorMessage(
                functionError,
                'Admission number or password is incorrect.',
              ),
            )
          }
          if (
            typeof data?.access_token !== 'string'
            || typeof data?.refresh_token !== 'string'
          ) {
            throw new Error('Admission number or password is incorrect.')
          }
          const { error: sessionError } = await client.auth.setSession({
            access_token: data.access_token,
            refresh_token: data.refresh_token,
          })
          if (sessionError) throw sessionError
        }
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'Authentication failed. Please try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  const isSignUp = mode === 'sign-up'
  const isForgotPassword = mode === 'forgot-password'

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <a className="brand auth-brand" href="/" aria-label="Student Partner home">
          <span className="brand-mark" aria-hidden="true">SP</span>
          <span>Student Partner</span>
        </a>
        <p className="eyebrow">Your campus, connected</p>
        <h1 id="auth-title">
          {isSignUp ? 'Create your account' : isForgotPassword ? 'Reset your password' : 'Welcome back'}
        </h1>
        <p className="auth-intro">
          {isSignUp
            ? 'Sign up to access academic information and campus updates.'
            : isForgotPassword
              ? 'Enter your account email and we’ll send a secure password reset link.'
            : 'Sign in to see syllabus information, announcements, and events.'}
        </p>

        {error && <p className="notice notice-error" role="alert">{error}</p>}
        {message && <p className="notice notice-success" role="status">{message}</p>}

        <form className="form-stack" onSubmit={handleSubmit}>
          {isSignUp && (
            <label>
              Full name
              <input
                autoComplete="name"
                maxLength={100}
                onChange={(event) => setFullName(event.target.value)}
                required
                value={fullName}
              />
            </label>
          )}
          <label>
            {mode === 'sign-in' ? 'Email or admission number' : 'Email'}
            <input
              autoComplete={mode === 'sign-in' ? 'username' : 'email'}
              onChange={(event) => setEmail(event.target.value)}
              required
              placeholder={mode === 'sign-in' ? 'Email or admission number' : undefined}
              type={mode === 'sign-in' ? 'text' : 'email'}
              value={email}
            />
          </label>
          {!isForgotPassword && <label>
            Password
            <input
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              minLength={8}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>}
          <button className="button button-primary button-wide" disabled={busy} type="submit">
            {busy
              ? 'Please wait…'
              : isSignUp
                ? 'Create account'
                : isForgotPassword
                  ? 'Send reset link'
                  : 'Sign in'}
          </button>
        </form>

        {mode === 'sign-in' && (
          <p className="auth-switch">
            <button
              className="text-button"
              onClick={() => {
                setMode('forgot-password')
                setError('')
                setMessage('')
              }}
              type="button"
            >
              Forgot password?
            </button>
          </p>
        )}
        <p className="auth-switch">
          {isForgotPassword ? 'Remembered it?' : isSignUp ? 'Already registered?' : 'New to Student Partner?'}{' '}
          <button
            className="text-button"
            onClick={() => {
              setMode(isSignUp || isForgotPassword ? 'sign-in' : 'sign-up')
              setError('')
              setMessage('')
            }}
            type="button"
          >
            {isSignUp ? 'Sign in' : 'Create an account'}
          </button>
        </p>
        {isSignUp && (
          <p className="form-hint">
            New accounts start as students. Coordinator access is granted by an
            administrator.
          </p>
        )}
        {mode === 'sign-in' && (
          <p className="form-hint">
            Imported students can sign in with their admission number or email using their temporary
            password. Email OTP verification is required on first sign-in.
          </p>
        )}
      </section>
    </main>
  )
}

export default AuthScreen
