import { useState } from 'react';

export default function Login({ onLogin, authError }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try { await onLogin(email.trim(), password); }
    catch (loginError) { setError(loginError.message); }
    finally { setBusy(false); }
  }

  return (
    <main className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand-mark auth-mark" aria-hidden="true"><span /><span /><span /></div>
        <p className="eyebrow">CAMPUS ATTENDANCE</p>
        <h1>Sign in to your account</h1>
        <p className="auth-copy">Use the account provided by your campus administrator.</p>
        <label className="field"><span>Email address</span><input autoComplete="username" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label className="field"><span>Password</span><input autoComplete="current-password" type="password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        {(error || authError) && <p className="form-message error" role="alert">{error || authError}</p>}
        <button className="primary-button auth-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
