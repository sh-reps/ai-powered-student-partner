import { useState, type FormEvent } from 'react'
import type { AppSupabaseClient } from '../lib/supabase'

type AuthScreenProps = {
  client: AppSupabaseClient
}

function AuthScreen({ client }: AuthScreenProps) {
  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in')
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
      if (mode === 'sign-up') {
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
        const { error: signInError } = await client.auth.signInWithPassword({
          email: email.trim(),
          password,
        })
        if (signInError) throw signInError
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

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <a className="brand auth-brand" href="/" aria-label="Student Partner home">
          <span className="brand-mark" aria-hidden="true">SP</span>
          <span>Student Partner</span>
        </a>
        <p className="eyebrow">Your campus, connected</p>
        <h1 id="auth-title">{isSignUp ? 'Create your account' : 'Welcome back'}</h1>
        <p className="auth-intro">
          {isSignUp
            ? 'Sign up to access academic information and campus updates.'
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
            Email
            <input
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label>
            Password
            <input
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              minLength={8}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
          <button className="button button-primary button-wide" disabled={busy} type="submit">
            {busy ? 'Please wait…' : isSignUp ? 'Create account' : 'Sign in'}
          </button>
        </form>

        <p className="auth-switch">
          {isSignUp ? 'Already registered?' : 'New to Student Partner?'}{' '}
          <button
            className="text-button"
            onClick={() => {
              setMode(isSignUp ? 'sign-in' : 'sign-up')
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
      </section>
    </main>
  )
}

export default AuthScreen
