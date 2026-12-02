import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { api, errMsg, setToken } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Button, Card, Empty, ErrorBox, Field, PageHeader, Pagination, Skeleton, fmtDate, useFetch, useToast } from '../ui.jsx';

export function NotificationsPage() {
  const { refreshUnread } = useAuth(); const nav = useNavigate(); const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(() => api.get('/notifications', { params: { page, limit: 15 } }).then((r) => r.data), [page]);
  const toast = useToast();
  const open = async (n) => { if (!n.read) { await api.patch(`/notifications/${n._id}/read`).catch(() => {}); refreshUnread(); } if (n.link) nav(n.link); else reload(); };
  const all = async () => { try { await api.patch('/notifications/read-all'); toast.success('All notifications marked as read'); refreshUnread(); reload(); } catch (e) { toast.error(errMsg(e)); } };
  return (
    <>
      <PageHeader title="Notifications" subtitle="Updates about your complaints, assignments and responses." actions={<Button variant="secondary" icon={CheckCheck} onClick={all} disabled={!data?.unread}>Mark all as read</Button>} />
      <Card pad={false}>
        {loading ? <div className="card-b"><Skeleton rows={5} /></div> : error ? <div className="card-b"><ErrorBox message={error} onRetry={reload} /></div> : !data.items.length ? <Empty icon={Bell} title="You're all caught up">New notifications will appear here instantly.</Empty> : (
          <ul className="notifs">{data.items.map((n) => (
            <li key={n._id} className={n.read ? '' : 'unread'}><button onClick={() => open(n)}><strong>{n.title}</strong><span>{n.message}</span><small className="muted">{fmtDate(n.createdAt)}{!n.read && ' · Unread'}</small></button></li>))}</ul>)}
        {data && <div className="card-b"><Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></div>}
      </Card>
    </>
  );
}

export function ProfilePage() {
  const { user, refresh } = useAuth(); const toast = useToast();
  const [p, setP] = useState({ name: user.name, phone: user.phone || '' }); const [pm, setPm] = useState(''); const [pb, setPb] = useState(false);
  const [c, setC] = useState({ currentPassword: '', newPassword: '', confirm: '' }); const [cm, setCm] = useState(''); const [cb, setCb] = useState(false);
  const saveP = async (e) => { e.preventDefault(); setPm(''); if (p.name.trim().length < 2) return setPm('Enter your name'); setPb(true); try { await api.patch('/auth/profile', { name: p.name, phone: p.phone || undefined }); await refresh(); toast.success('Profile updated'); } catch (x) { setPm(errMsg(x)); } setPb(false); };
  const saveC = async (e) => {
    e.preventDefault(); setCm('');
    if (c.newPassword !== c.confirm) return setCm('New passwords do not match'); if (!c.currentPassword) return setCm('Enter your current password');
    setCb(true);
    try { const { data } = await api.post('/auth/change-password', { currentPassword: c.currentPassword, newPassword: c.newPassword }); setToken(data.token); await refresh(); setC({ currentPassword: '', newPassword: '', confirm: '' }); toast.success('Password changed'); } catch (x) { setCm(errMsg(x)); }
    setCb(false);
  };
  return (
    <>
      <PageHeader title="Profile" subtitle={`${user.email} · ${user.role}`} />
      <div className="two-col eq">
        <Card title="Your details"><form onSubmit={saveP} noValidate>{pm && <Alert type="error">{pm}</Alert>}
          <Field id="pn" label="Name"><input id="pn" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
          <Field id="pp" label="Phone"><input id="pp" type="tel" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} /></Field>
          <Field id="pe" label="Email" hint="Email and role cannot be changed here"><input id="pe" value={user.email} disabled /></Field>
          <Button type="submit" loading={pb}>Save changes</Button></form></Card>
        <Card title="Change password"><form onSubmit={saveC} noValidate>{cm && <Alert type="error">{cm}</Alert>}
          <Field id="cp" label="Current password"><input id="cp" type="password" autoComplete="current-password" value={c.currentPassword} onChange={(e) => setC({ ...c, currentPassword: e.target.value })} /></Field>
          <Field id="np" label="New password" hint="8+ characters with a letter and a number"><input id="np" type="password" autoComplete="new-password" value={c.newPassword} onChange={(e) => setC({ ...c, newPassword: e.target.value })} /></Field>
          <Field id="cf" label="Confirm new password"><input id="cf" type="password" autoComplete="new-password" value={c.confirm} onChange={(e) => setC({ ...c, confirm: e.target.value })} /></Field>
          <Button type="submit" loading={cb}>Change password</Button></form></Card>
      </div>
    </>
  );
}

export function MyRestaurant() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => api.get('/restaurants').then((r) => r.data.items[0]), []);
  const [f, setF] = useState(null); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  if (loading) return <Card><Skeleton rows={5} /></Card>;
  if (error || !data) return <ErrorBox message={error || 'Restaurant not found'} onRetry={reload} />;
  const form = f || { address: data.address || '', city: data.city || '', contactEmail: data.contactEmail || '', phone: data.phone || '' };
  const save = async (e) => {
    e.preventDefault(); setMsg(''); setBusy(true); const body = {}; for (const [k, v] of Object.entries(form)) if (v) body[k] = v;
    try { await api.patch('/restaurants/me', body); toast.success('Restaurant details saved'); setF(null); reload(); } catch (x) { setMsg(errMsg(x)); } setBusy(false);
  };
  return (
    <>
      <PageHeader title={data.name} subtitle={`Complaint ID prefix: ${data.prefix} · Zone: ${data.zone}${data.active ? '' : ' · DEACTIVATED'}`} />
      <Card title="Contact details"><form onSubmit={save} className="form-narrow" noValidate>{msg && <Alert type="error">{msg}</Alert>}
        <Field id="ma" label="Address"><input id="ma" value={form.address} onChange={(e) => setF({ ...form, address: e.target.value })} /></Field>
        <Field id="mc" label="City"><input id="mc" value={form.city} onChange={(e) => setF({ ...form, city: e.target.value })} /></Field>
        <Field id="me" label="Contact email"><input id="me" type="email" value={form.contactEmail} onChange={(e) => setF({ ...form, contactEmail: e.target.value })} /></Field>
        <Field id="mp" label="Phone"><input id="mp" value={form.phone} onChange={(e) => setF({ ...form, phone: e.target.value })} /></Field>
        <p className="hint">The name, prefix and verification status are managed by an administrator.</p>
        <Button type="submit" loading={busy}>Save</Button></form></Card>
    </>
  );
}
