'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import styles from '@/components/ui/form-styles.module.css'

type AuthMode = 'email-code' | 'password'

const MIN_EMAIL_CODE_LENGTH = 6
const MAX_EMAIL_CODE_LENGTH = 10
const EMAIL_CODE_RESEND_SECONDS = 60

function isEmailRateLimitError(error: { code?: string; status?: number }) {
  return error.code === 'over_email_send_rate_limit' || error.status === 429
}

export default function LoginPage() {
  const router = useRouter()
  const [mode, setMode] = useState<AuthMode>('email-code')
  const [email, setEmail] = useState('')
  const [emailCode, setEmailCode] = useState('')
  const [codeSent, setCodeSent] = useState(false)
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [resendSeconds, setResendSeconds] = useState(0)
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null)

  const [supabase] = useState(() => createClient())

  useEffect(() => {
    let active = true

    function openDashboard() {
      if (!active) return
      router.replace('/dashboard')
      router.refresh()
    }

    async function checkForSession() {
      const { data } = await supabase.auth.getSession()
      if (data.session) openDashboard()
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        openDashboard()
      }
    })

    const checkWhenVisible = () => {
      if (document.visibilityState === 'visible') void checkForSession()
    }

    void checkForSession()
    document.addEventListener('visibilitychange', checkWhenVisible)
    window.addEventListener('focus', checkForSession)
    window.addEventListener('pageshow', checkForSession)

    return () => {
      active = false
      subscription.unsubscribe()
      document.removeEventListener('visibilitychange', checkWhenVisible)
      window.removeEventListener('focus', checkForSession)
      window.removeEventListener('pageshow', checkForSession)
    }
  }, [router, supabase])

  useEffect(() => {
    if (resendSeconds <= 0) return

    const timeout = window.setTimeout(() => {
      setResendSeconds((seconds) => Math.max(0, seconds - 1))
    }, 1000)

    return () => window.clearTimeout(timeout)
  }, [resendSeconds])

  async function requestEmailCode() {
    setLoading(true)
    setMessage(null)

    const normalizedEmail = email.trim().toLowerCase()
    const { error } = await supabase.auth.signInWithOtp({
      email: normalizedEmail,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    })

    if (error && isEmailRateLimitError(error)) {
      setEmail(normalizedEmail)
      setEmailCode('')
      setCodeSent(true)
      setResendSeconds(EMAIL_CODE_RESEND_SECONDS)
      setMessage({
        type: 'error',
        text: 'Email sending is temporarily at its limit. Enter the newest code already in your inbox, use password sign-in, or try again in about an hour.',
      })
    } else if (error) {
      setMessage({ type: 'error', text: error.message })
    } else {
      setEmail(normalizedEmail)
      setEmailCode('')
      setCodeSent(true)
      setResendSeconds(EMAIL_CODE_RESEND_SECONDS)
      setMessage({ type: 'success', text: 'Enter the code from your email.' })
    }

    setLoading(false)
  }

  async function handleEmailCodeRequest(e: React.FormEvent) {
    e.preventDefault()
    await requestEmailCode()
  }

  async function handleEmailCodeVerification(e: React.FormEvent) {
    e.preventDefault()
    const token = emailCode.replace(/\D/g, '')
    if (token.length < MIN_EMAIL_CODE_LENGTH || token.length > MAX_EMAIL_CODE_LENGTH) {
      setMessage({ type: 'error', text: 'Enter the complete code from your email.' })
      return
    }

    setLoading(true)
    setMessage(null)
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token,
      type: 'email',
    })

    if (error) {
      setMessage({ type: 'error', text: 'That code is invalid or expired. Request a new code and try again.' })
      setLoading(false)
      return
    }

    setLoading(false)
    router.replace('/dashboard')
    router.refresh()
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setMessage(null)

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    if (error) {
      setMessage({ type: 'error', text: error.message })
    } else {
      router.replace('/dashboard')
      router.refresh()
    }

    setLoading(false)
  }

  return (
    <>
      {message && (
        <div className={message.type === 'error' ? styles.messageError : styles.messageSuccess}>
          {message.text}
        </div>
      )}

      {mode === 'email-code' && !codeSent ? (
        <form onSubmit={handleEmailCodeRequest}>
          <div className={styles.formGroup}>
            <label htmlFor="email" className={styles.label}>
              Email address
            </label>
            <input
              id="email"
              type="email"
              className={styles.input}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
          </div>

          <button type="submit" className={styles.button} disabled={loading || resendSeconds > 0}>
            {loading
              ? 'Sending code...'
              : resendSeconds > 0
                ? `Try again in ${resendSeconds}s`
                : 'Email me a code'}
          </button>

          <div className={styles.formActions}>
            <button
              type="button"
              className={styles.link}
              onClick={(event) => {
                if (!event.currentTarget.form?.reportValidity()) return
                setEmail(email.trim().toLowerCase())
                setEmailCode('')
                setCodeSent(true)
                setMessage({ type: 'success', text: 'Enter the newest code from your email.' })
              }}
              disabled={loading || !email.trim()}
            >
              I already have a code
            </button>
          </div>

          <div className={styles.divider}>or</div>

          <button
            type="button"
            className={styles.buttonSecondary}
            onClick={() => {
              setMode('password')
              setMessage(null)
            }}
          >
            Sign in with password
          </button>
        </form>
      ) : mode === 'email-code' ? (
        <form onSubmit={handleEmailCodeVerification}>
          <div className={styles.formGroup}>
            <label htmlFor="email-code" className={styles.label}>
              Email code
            </label>
            <input
              id="email-code"
              type="text"
              className={styles.input}
              placeholder="Code from email"
              value={emailCode}
              onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, MAX_EMAIL_CODE_LENGTH))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6,10}"
              maxLength={MAX_EMAIL_CODE_LENGTH}
              required
              autoFocus
            />
          </div>

          <button type="submit" className={styles.button} disabled={loading}>
            {loading ? 'Checking code...' : 'Sign in'}
          </button>

          <div className={styles.formActions}>
            <button
              type="button"
              className={styles.link}
              onClick={() => void requestEmailCode()}
              disabled={loading || resendSeconds > 0}
            >
              {resendSeconds > 0 ? `Send a new code in ${resendSeconds}s` : 'Send a new code'}
            </button>
            <button
              type="button"
              className={styles.link}
              onClick={() => {
                setCodeSent(false)
                setEmailCode('')
                setEmail('')
                setMessage(null)
              }}
              disabled={loading}
            >
              Use a different email
            </button>
            <button
              type="button"
              className={styles.link}
              onClick={() => {
                setMode('password')
                setMessage(null)
              }}
              disabled={loading}
            >
              Use password
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handlePasswordLogin}>
          <div className={styles.formGroup}>
            <label htmlFor="email" className={styles.label}>
              Email address
            </label>
            <input
              id="email"
              type="email"
              className={styles.input}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
          </div>

          <div className={styles.formGroup}>
            <label htmlFor="password" className={styles.label}>
              Password
            </label>
            <input
              id="password"
              type="password"
              className={styles.input}
              placeholder="Your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button type="submit" className={styles.button} disabled={loading}>
            {loading ? 'Signing in...' : 'Sign in'}
          </button>

          <div className={styles.divider}>or</div>

          <button
            type="button"
            className={styles.buttonSecondary}
            onClick={() => {
              setMode('email-code')
              setCodeSent(false)
              setMessage(null)
            }}
          >
            Use email code instead
          </button>
        </form>
      )}
    </>
  )
}
