import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import AuthScreen from './components/AuthScreen'
import Dashboard from './components/Dashboard'
import { supabase, supabaseConfigError } from './lib/supabase'
import './App.css'

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [sessionError, setSessionError] = useState('')

  useEffect(() => {
    if (!supabase) return

    let active = true
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return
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

  if (!session) {
    return (
      <>
        {sessionError && (
          <p className="global-error" role="alert">
            Could not restore your sign-in session: {sessionError}
          </p>
        )}
        <AuthScreen client={supabase} />
      </>
    )
  }

  return <Dashboard key={session.user.id} client={supabase} user={session.user} />
}

export default App
