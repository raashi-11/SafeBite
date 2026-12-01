import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { api, errMsg } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Button, Field } from '../ui.jsx';

function AuthFrame({ title, subtitle, children, footer }) {
  return (
    <div className="auth-wrap">
      <div className="auth-side"><ShieldCheck size={44} aria-hidden="true" /><h1>SafeBite</h1><p>Smart food safety complaint, restaurant management and inspection platform.</p>
        <small>Academic demonstration application. Zone mappings, SLA values and demo data are illustrative; this is not an official government platform.</small></div>
      <div className="auth-card"><h2>{title}</h2><p className="muted">{subtitle}</p>{children}<div className="auth-foot">{footer}</div></div>
    </div>
  );
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PW = (p) => p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p);

export function Login() {
  const { login } = useAuth(); const nav = useNavigate();
  const [f, setF] = useState({ email: '', password: '' }); const [err, setErr] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); const er = {};
    if (!EMAIL.test(f.email)) er.email = 'Enter a valid email address'; if (!f.password) er.password = 'Enter your password';
    setErr(er); setMsg(''); if (Object.keys(er).length) return;
    setBusy(true);
    try { await login(f.email, f.password); nav('/'); } catch (x) { setMsg(errMsg(x)); setBusy(false); }
  };
  return (
    <AuthFrame title="Sign in" subtitle="Welcome back. Sign in to continue." footer={<><Link to="/forgot-password">Forgot password?</Link><span>New here? <Link to="/register">Create an account</Link></span></>}>
      <form onSubmit={submit} noValidate>
        {msg && <Alert type="error">{msg}</Alert>}
        <Field id="email" label="Email" error={err.email}><input id="email" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field id="password" label="Password" error={err.password}><input id="password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Button type="submit" loading={busy} className="w-full">Sign in</Button>
      </form>
    </AuthFrame>
  );
}

export function Register() {
  const { register } = useAuth(); const nav = useNavigate();
  const [role, setRole] = useState('consumer');
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', restaurantName: '', restaurantPrefix: '', restaurantAddress: '' });
  const [err, setErr] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: k === 'restaurantPrefix' ? e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) : e.target.value });
  const submit = async (e) => {
    e.preventDefault(); const er = {};
    if (f.name.trim().length < 2) er.name = 'Enter your full name'; if (!EMAIL.test(f.email)) er.email = 'Enter a valid email address';
    if (!PW(f.password)) er.password = 'Use 8+ characters with at least one letter and one number';
    if (role === 'restaurant') { if (f.restaurantName.trim().length < 2) er.restaurantName = 'Enter the restaurant name'; if (!/^[A-Z]{3}$/.test(f.restaurantPrefix)) er.restaurantPrefix = 'Exactly three letters (A-Z)'; }
    setErr(er); setMsg(''); if (Object.keys(er).length) return;
    setBusy(true);
    try { await register({ ...f, role, phone: f.phone || undefined }); nav('/'); } catch (x) { setMsg(errMsg(x)); setBusy(false); }
  };
  return (
    <AuthFrame title="Create your account" subtitle="Consumers report issues; restaurants respond to them. Officer and admin accounts are provisioned by an administrator." footer={<span>Already registered? <Link to="/login">Sign in</Link></span>}>
      <form onSubmit={submit} noValidate>
        {msg && <Alert type="error">{msg}</Alert>}
        <div className="seg" role="radiogroup" aria-label="Account type">
          {['consumer', 'restaurant'].map((r) => <button key={r} type="button" role="radio" aria-checked={role === r} className={role === r ? 'on' : ''} onClick={() => setRole(r)}>{r === 'consumer' ? 'Consumer' : 'Restaurant owner'}</button>)}
        </div>
        <Field id="name" label="Full name" error={err.name}><input id="name" autoComplete="name" value={f.name} onChange={set('name')} /></Field>
        <Field id="email" label="Email" error={err.email}><input id="email" type="email" autoComplete="email" value={f.email} onChange={set('email')} /></Field>
        <Field id="phone" label="Phone (optional)"><input id="phone" type="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} /></Field>
        <Field id="password" label="Password" error={err.password} hint="8+ characters, with a letter and a number"><input id="password" type="password" autoComplete="new-password" value={f.password} onChange={set('password')} /></Field>
        {role === 'restaurant' && <>
          <Field id="rn" label="Restaurant name" error={err.restaurantName}><input id="rn" value={f.restaurantName} onChange={set('restaurantName')} /></Field>
          <Field id="rp" label="Restaurant prefix" error={err.restaurantPrefix} hint="Three letters used in complaint IDs, e.g. ABC"><input id="rp" value={f.restaurantPrefix} onChange={set('restaurantPrefix')} maxLength={3} /></Field>
          <Field id="ra" label="Address (optional)"><input id="ra" value={f.restaurantAddress} onChange={set('restaurantAddress')} /></Field>
        </>}
        <Button type="submit" loading={busy} className="w-full">Create account</Button>
      </form>
    </AuthFrame>
  );
}

export function Forgot() {
  const [email, setEmail] = useState(''); const [done, setDone] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (!EMAIL.test(email)) return setErr('Enter a valid email address');
    setBusy(true);
    try { const { data } = await api.post('/auth/forgot-password', { email }); setDone(data.message); } catch (x) { setErr(errMsg(x)); }
    setBusy(false);
  };
  return (
    <AuthFrame title="Reset your password" subtitle="We will email you a link that expires in 30 minutes." footer={<Link to="/login">Back to sign in</Link>}>
      {done ? <Alert type="success">{done} If email is not configured on this server (development), the link is printed in the server console.</Alert> : (
        <form onSubmit={submit} noValidate>{err && <Alert type="error">{err}</Alert>}
          <Field id="email" label="Email"><input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></Field>
          <Button type="submit" loading={busy} className="w-full">Send reset link</Button></form>)}
    </AuthFrame>
  );
}

export function Reset() {
  const [sp] = useSearchParams(); const token = sp.get('token') || '';
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr] = useState(''); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (!PW(pw)) return setErr('Use 8+ characters with at least one letter and one number'); if (pw !== pw2) return setErr('Passwords do not match');
    setBusy(true);
    try { await api.post('/auth/reset-password', { token, password: pw }); setOk(true); } catch (x) { setErr(errMsg(x)); }
    setBusy(false);
  };
  return (
    <AuthFrame title="Choose a new password" subtitle="Reset links work once and expire after 30 minutes." footer={<Link to="/login">Back to sign in</Link>}>
      {ok ? <Alert type="success">Password reset. You can now <Link to="/login">sign in</Link>.</Alert> : !token ? <Alert type="error">This reset link is missing its token. Request a new one.</Alert> : (
        <form onSubmit={submit} noValidate>{err && <Alert type="error">{err}</Alert>}
          <Field id="p1" label="New password"><input id="p1" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field id="p2" label="Confirm new password"><input id="p2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          <Button type="submit" loading={busy} className="w-full">Reset password</Button></form>)}
    </AuthFrame>
  );
}
