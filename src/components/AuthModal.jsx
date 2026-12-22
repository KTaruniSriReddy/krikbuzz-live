import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, LockKeyhole, ShieldCheck, Sparkles, UserRound, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { BrandMark } from './Brand.jsx';

const DEMO = {
  fan: { email: 'fan@krikbuzz.live', password: 'Fan@12345' },
  admin: { email: 'admin@krikbuzz.live', password: 'Admin@12345' }
};

export function AuthModal({ open, initialMode = 'login', reason = '', onClose, onAuthed }) {
  const dialogRef = useRef(null);
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [demoLoading, setDemoLoading] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      setMode(initialMode);
      setError('');
      setSubmitting(false);
      setDemoLoading('');
      setShowPassword(false);
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setName('');
      setError('');
    }
  }, [open]);

  function switchMode(nextMode) {
    setMode(nextMode);
    setError('');
  }

  async function submitCredentials(credentials, isDemo = false) {
    setError('');
    if (isDemo) setDemoLoading(credentials.kind);
    else setSubmitting(true);
    try {
      const path = credentials.kind === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body =
        credentials.kind === 'signup'
          ? { name: credentials.name, email: credentials.email, password: credentials.password }
          : { email: credentials.email, password: credentials.password };
      const data = await api(path, { method: 'POST', body });
      onAuthed(data);
    } catch (requestError) {
      setError(requestError?.message || 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
      setDemoLoading('');
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (mode === 'signup' && name.trim().length < 2) {
      setError('Tell us your name (at least 2 characters).');
      return;
    }
    if (!email.trim()) {
      setError('Enter your email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    submitCredentials({
      kind: mode,
      name: name.trim(),
      email: email.trim(),
      password
    });
  }

  async function loginAs(kind) {
    const credentials = DEMO[kind];
    const previousEmail = email;
    const previousPassword = password;
    setEmail(credentials.email);
    setPassword(credentials.password);
    try {
      await submitCredentials({ kind: 'login', email: credentials.email, password: credentials.password }, true);
      // If login fails, keep the prefilled demo credentials so the fan can retry.
    } catch {
      setEmail(previousEmail);
      setPassword(previousPassword);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="auth-dialog"
      aria-labelledby="auth-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current?.close();
      }}
    >
      <div className="auth-card">
        <button type="button" className="icon-button auth-close" aria-label="Close sign in" onClick={() => dialogRef.current?.close()}>
          <X size={18} />
        </button>

        <div className="auth-brand">
          <BrandMark size={42} />
          <div>
            <p className="eyebrow lime">Join the buzz</p>
            <h2 id="auth-title">{mode === 'login' ? 'Welcome back to the stand.' : 'Get on the fan bus.'}</h2>
          </div>
        </div>

        {reason ? (
          <p className="auth-reason">
            <Sparkles size={15} aria-hidden="true" /> {reason}
          </p>
        ) : null}

        <div className="auth-tabs" role="tablist" aria-label="Account action">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => switchMode('login')}
          >
            Log in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => switchMode('signup')}
          >
            Create account
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {mode === 'signup' ? (
            <label className="field">
              <span>Display name</span>
              <span className="field-control">
                <UserRound size={17} aria-hidden="true" />
                <input
                  type="text"
                  name="name"
                  autoComplete="name"
                  placeholder="e.g. Rohan"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={40}
                  required
                />
              </span>
            </label>
          ) : null}

          <label className="field">
            <span>Email</span>
            <span className="field-control">
              <span className="field-at" aria-hidden="true">@</span>
              <input
                type="email"
                name="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={254}
                required
              />
            </span>
          </label>

          <label className="field">
            <span>Password</span>
            <span className="field-control">
              <LockKeyhole size={17} aria-hidden="true" />
              <input
                type={showPassword ? 'text' : 'password'}
                name="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                maxLength={100}
                minLength={6}
                required
              />
              <button
                type="button"
                className="field-reveal"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </span>
          </label>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          <button type="submit" className="button button-lime button-wide" disabled={submitting || Boolean(demoLoading)}>
            {submitting ? 'Checking…' : mode === 'login' ? 'Log in' : 'Create my fan account'}
          </button>
        </form>

        <div className="auth-divider">
          <span>or try a ready-made account</span>
        </div>

        <div className="demo-actions">
          <button
            type="button"
            className="button button-outline"
            onClick={() => loginAs('fan')}
            disabled={submitting || Boolean(demoLoading)}
          >
            <UserRound size={16} aria-hidden="true" />
            {demoLoading === 'fan' ? 'Entering…' : 'Demo fan'}
          </button>
          <button
            type="button"
            className="button button-outline"
            onClick={() => loginAs('admin')}
            disabled={submitting || Boolean(demoLoading)}
          >
            <ShieldCheck size={16} aria-hidden="true" />
            {demoLoading === 'admin' ? 'Entering…' : 'Demo admin'}
          </button>
        </div>

        <p className="auth-note">
          New accounts are fans. The admin demo account can trigger the next ball from the match menu.
          No card, no spam — just cricket.
        </p>
      </div>
    </dialog>
  );
}
