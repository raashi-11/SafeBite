import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Pencil, Trash2, Play, Search } from 'lucide-react';
import { api, errMsg } from '../api.js';
import { Alert, Button, Card, ConfirmDialog, Empty, ErrorBox, Field, Modal, PageHeader, Pagination, PriorityBadge, Skeleton, fmtDate, fmtDay, useDebounced, useFetch, useToast } from '../ui.jsx';

const Table = ({ loading, error, reload, rows, empty, children, head }) => (
  loading ? <div className="card-b"><Skeleton rows={6} /></div> : error ? <div className="card-b"><ErrorBox message={error} onRetry={reload} /></div> : !rows.length ? <Empty title={empty} /> :
  <div className="table-wrap"><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
);
const Tag = ({ on, yes = 'Active', no = 'Inactive' }) => <span className={`badge ${on ? 'st-resolved' : 'neutral'}`}>{on ? yes : no}</span>;
const SearchBox = ({ id, value, onChange }) => <Field id={id} label="Search"><div className="input-ic"><Search size={16} aria-hidden="true" /><input id={id} value={value} onChange={onChange} maxLength={100} placeholder="Search..." /></div></Field>;

/* ---------- users ---------- */
export function UsersPage() {
  const [f, setF] = useState({ search: '', role: '', active: '' }); const [page, setPage] = useState(1); const q = useDebounced(f.search);
  const [confirm, setConfirm] = useState(null); const [add, setAdd] = useState(false); const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => api.get('/admin/users', { params: { page, limit: 15, ...Object.fromEntries(Object.entries({ ...f, search: q }).filter(([, v]) => v !== '')) } }).then((r) => r.data), [page, q, f.role, f.active]);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const [recipient, setRecipient] = useState(null);
  const toggle = (u) => () => api.patch(`/admin/users/${u._id}`, { active: !u.active }).then(() => { toast.success(u.active ? 'User deactivated' : 'User reactivated'); reload(); });
  return (
    <>
      <PageHeader title="Users" subtitle="Deactivate accounts instead of deleting them. Roles cannot be changed here." actions={<Button icon={Plus} onClick={() => setAdd(true)}>Add administrator</Button>} />
      <Card className="filters"><div className="filter-grid">
        <SearchBox id="us" value={f.search} onChange={set('search')} />
        <Field id="ur" label="Role"><select id="ur" value={f.role} onChange={set('role')}><option value="">All</option>{['consumer', 'restaurant', 'officer', 'admin'].map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field id="ua" label="Status"><select id="ua" value={f.active} onChange={set('active')}><option value="">All</option><option value="true">Active</option><option value="false">Inactive</option></select></Field>
      </div></Card>
      <Card pad={false}>
        <Table {...{ loading, error, reload }} rows={data?.items || []} empty="No users match" head={['Name', 'Email', 'Role', 'Restaurant', 'Status', 'Joined', '']}>
          {data?.items.map((u) => <tr key={u._id}><td>{u.name}</td><td>{u.email}</td><td>{u.role}</td><td>{u.restaurant?.name || '-'}</td><td><Tag on={u.active} /></td><td>{fmtDay(u.createdAt)}</td>
            <td className="right">{u.active && <Button size="sm" variant="ghost" onClick={() => setRecipient(u)}>Notify</Button>}<Button size="sm" variant={u.active ? 'danger-ghost' : 'secondary'} onClick={() => setConfirm(u)}>{u.active ? 'Deactivate' : 'Reactivate'}</Button></td></tr>)}
        </Table>
        {data && <div className="card-b"><Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></div>}
      </Card>
      {confirm && <ConfirmDialog title={`${confirm.active ? 'Deactivate' : 'Reactivate'} ${confirm.name}?`} message={confirm.active ? 'They will be signed out immediately and unable to log in. Their records are kept.' : 'They will be able to sign in again.'} confirmLabel={confirm.active ? 'Deactivate' : 'Reactivate'} danger={confirm.active} onConfirm={toggle(confirm)} onClose={() => setConfirm(null)} />}
      {recipient && <NotificationForm user={recipient} onClose={() => setRecipient(null)} />}
      {add && <AdminForm onClose={() => setAdd(false)} onSaved={() => { setAdd(false); reload(); }} />}
    </>
  );
}
function NotificationForm({ user, onClose }) {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async event => {
    event.preventDefault();
    setBusy(true);
    try { await api.post(`/admin/users/${user._id}/notifications`, { title, message }); toast.success('Notification sent'); onClose(); }
    catch (error) { toast.error(errMsg(error)); setBusy(false); }
  };
  return <Modal title={'Notify ' + user.name} onClose={onClose}><form onSubmit={submit}>
    <Field id="notify-title" label="Title"><input id="notify-title" required maxLength={100} value={title} onChange={e => setTitle(e.target.value)} /></Field>
    <Field id="notify-message" label="Message"><textarea id="notify-message" required maxLength={1000} value={message} onChange={e => setMessage(e.target.value)} /></Field>
    <Button type="submit" loading={busy}>Send notification</Button>
  </form></Modal>;
}
function AdminForm({ onClose, onSaved }) {
  const [f, setF] = useState({ name: '', email: '', password: '' }); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const toast = useToast();
  const submit = async (e) => { e.preventDefault(); setBusy(true); setMsg(''); try { await api.post('/admin/users', f); toast.success('Administrator created'); onSaved(); } catch (x) { setMsg(errMsg(x)); setBusy(false); } };
  return <Modal title="Add administrator" onClose={onClose}><form onSubmit={submit}>{msg && <Alert type="error">{msg}</Alert>}
    <Field id="an" label="Name"><input id="an" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
    <Field id="ae" label="Email"><input id="ae" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
    <Field id="ap" label="Temporary password" hint="8+ characters with a letter and a number"><input id="ap" type="password" required autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
    <div className="row end"><Button variant="ghost" type="button" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Create</Button></div></form></Modal>;
}

/* ---------- restaurants ---------- */
export function RestaurantsPage() {
  const [f, setF] = useState({ search: '', status: 'active' }); const [page, setPage] = useState(1); const q = useDebounced(f.search);
  const [edit, setEdit] = useState(null); const [confirm, setConfirm] = useState(null); const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => api.get('/restaurants', { params: { page, limit: 15, status: f.status, search: q || undefined } }).then((r) => r.data), [page, q, f.status]);
  const toggle = (r) => () => api.post(`/restaurants/${r._id}/${r.active ? 'deactivate' : 'activate'}`).then((res) => { toast.success(r.active ? `Deactivated (${res.data.openComplaints} open complaints kept)` : 'Reactivated'); reload(); });
  return (
    <>
      <PageHeader title="Restaurants" subtitle="Restaurants are deactivated, never deleted, so complaint history is preserved." actions={<Button icon={Plus} onClick={() => setEdit({})}>Add restaurant</Button>} />
      <Card className="filters"><div className="filter-grid"><SearchBox id="rs" value={f.search} onChange={(e) => { setF({ ...f, search: e.target.value }); setPage(1); }} />
        <Field id="rst" label="Status"><select id="rst" value={f.status} onChange={(e) => { setF({ ...f, status: e.target.value }); setPage(1); }}><option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option></select></Field></div></Card>
      <Card pad={false}>
        <Table {...{ loading, error, reload }} rows={data?.items || []} empty="No restaurants found" head={['Name', 'Prefix', 'City', 'Zone', 'Verified', 'Status', '']}>
          {data?.items.map((r) => <tr key={r._id}><td>{r.name}</td><td><code>{r.prefix}</code></td><td>{r.city || '-'}</td><td>{r.zone}</td><td><Tag on={r.verified} yes="Verified" no="Unverified" /></td><td><Tag on={r.active} /></td>
            <td className="right"><Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit(r)} aria-label={`Edit ${r.name}`}>Edit</Button><Button size="sm" variant={r.active ? 'danger-ghost' : 'secondary'} onClick={() => setConfirm(r)}>{r.active ? 'Deactivate' : 'Reactivate'}</Button></td></tr>)}
        </Table>
        {data && <div className="card-b"><Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></div>}
      </Card>
      {edit && <RestaurantForm r={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {confirm && <ConfirmDialog title={`${confirm.active ? 'Deactivate' : 'Reactivate'} ${confirm.name}?`} message={confirm.active ? 'Consumers will no longer be able to file new complaints against it. Existing complaints are kept.' : 'It will be available to consumers again.'} confirmLabel={confirm.active ? 'Deactivate' : 'Reactivate'} danger={confirm.active} onConfirm={toggle(confirm)} onClose={() => setConfirm(null)} />}
    </>
  );
}
function RestaurantForm({ r, onClose, onSaved }) {
  const isNew = !r._id; const toast = useToast();
  const [f, setF] = useState({ name: r.name || '', prefix: r.prefix || '', address: r.address || '', city: r.city || '', contactEmail: r.contactEmail || '', phone: r.phone || '', zone: r.zone || 'Central', verified: !!r.verified, managerName: '', managerEmail: '', managerPassword: '' });
  const [er, setEr] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); const x = {}; if (f.name.trim().length < 2) x.name = 'Enter a name'; if (isNew && !/^[A-Za-z]{3}$/.test(f.prefix)) x.prefix = 'Exactly three letters'; setEr(x); if (Object.keys(x).length) return;
    setBusy(true); setMsg('');
    const body = { ...f, prefix: undefined }; for (const k of ['address', 'city', 'contactEmail', 'phone']) if (!body[k]) delete body[k];
    try { if (isNew) await api.post('/restaurants', { ...body, prefix: f.prefix }); else { await api.patch(`/restaurants/${r._id}`, body); if (!r.owner && f.managerEmail) await api.post(`/restaurants/${r._id}/account`, { name: f.managerName, email: f.managerEmail, password: f.managerPassword }); } toast.success('Restaurant saved'); onSaved(); } catch (y) { setMsg(errMsg(y)); setBusy(false); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return <Modal title={isNew ? 'Add restaurant' : `Edit ${r.name}`} onClose={onClose}><form onSubmit={submit} noValidate>{msg && <Alert type="error">{msg}</Alert>}
    <Field id="rn" label="Name" error={er.name}><input id="rn" value={f.name} onChange={set('name')} /></Field>
    <Field id="rp" label="Prefix" error={er.prefix} hint={isNew ? 'Three letters, used in complaint IDs. Cannot be changed later.' : 'Prefix cannot be changed'}><input id="rp" value={f.prefix} disabled={!isNew} maxLength={3} onChange={(e) => setF({ ...f, prefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} /></Field>
    <Field id="ra" label="Address"><input id="ra" value={f.address} onChange={set('address')} /></Field>
    <div className="grid-2"><Field id="rc" label="City"><input id="rc" value={f.city} onChange={set('city')} /></Field><Field id="rz" label="Zone"><RegionInput id="rz" value={f.zone} onChange={set('zone')} /></Field></div>
    <div className="grid-2"><Field id="re" label="Contact email"><input id="re" type="email" value={f.contactEmail} onChange={set('contactEmail')} /></Field><Field id="rph" label="Phone"><input id="rph" value={f.phone} onChange={set('phone')} /></Field></div>
    {(isNew || !r.owner) && <>
      <h3>Restaurant manager account</h3>
      <Field id="manager-name" label="Manager name"><input id="manager-name" value={f.managerName} onChange={set('managerName')} required={isNew} /></Field>
      <Field id="manager-email" label="Manager login email"><input id="manager-email" type="email" value={f.managerEmail} onChange={set('managerEmail')} required={isNew} /></Field>
      <Field id="manager-password" label="Initial password"><input id="manager-password" type="password" autoComplete="new-password" value={f.managerPassword} onChange={set('managerPassword')} required={isNew} /></Field>
    </>}
    <label className="radio"><input type="checkbox" checked={f.verified} onChange={(e) => setF({ ...f, verified: e.target.checked })} />Verified restaurant</label>
    <div className="row end"><Button variant="ghost" type="button" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div></form></Modal>;
}

/* ---------- officers ---------- */
export function OfficersPage() {
  const { data, loading, error, reload } = useFetch(() => api.get('/admin/officers').then((r) => r.data), []);
  const [edit, setEdit] = useState(null); const [confirm, setConfirm] = useState(null); const toast = useToast();
  const flip = (o) => () => api.patch(`/admin/officers/${o._id}`, { availability: !o.availability }).then(() => { toast.success('Availability updated'); reload(); });
  const deact = (o) => () => api.patch(`/admin/users/${o._id}`, { active: !o.active }).then(() => { toast.success('Officer updated'); reload(); });
  return (
    <>
      <PageHeader title="Officers" subtitle="Capacity limits how many active cases an officer can hold; unavailable officers are skipped by routing." actions={<Button icon={Plus} onClick={() => setEdit({})}>Add officer</Button>} />
      <Card pad={false}>
        <Table {...{ loading, error, reload }} rows={data || []} empty="No officers yet" head={['Code', 'Name', 'Zone', 'Load', 'Availability', 'Account', '']}>
          {data?.map((o) => <tr key={o._id}><td><code>{o.officerCode}</code></td><td>{o.name}<div className="muted small">{o.email}</div></td><td>{o.zone}</td>
            <td><div className="meter meter-sm" aria-hidden="true"><span style={{ width: `${Math.min(100, (o.load / o.capacity) * 100)}%` }} /></div>{o.load} / {o.capacity}</td>
            <td><Button size="sm" variant="ghost" onClick={flip(o)} aria-pressed={o.availability}>{o.availability ? 'Available' : 'Unavailable'}</Button></td><td><Tag on={o.active} /></td>
            <td className="right"><Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit(o)} aria-label={`Edit ${o.name}`}>Edit</Button><Button size="sm" variant={o.active ? 'danger-ghost' : 'secondary'} onClick={() => setConfirm(o)}>{o.active ? 'Deactivate' : 'Reactivate'}</Button></td></tr>)}
        </Table>
      </Card>
      {edit && <OfficerForm o={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {confirm && <ConfirmDialog title={`${confirm.active ? 'Deactivate' : 'Reactivate'} ${confirm.name}?`} message={confirm.active ? 'The officer cannot log in or receive new cases. Cases already assigned stay with them until reassigned.' : 'The officer can sign in again.'} confirmLabel={confirm.active ? 'Deactivate' : 'Reactivate'} danger={confirm.active} onConfirm={deact(confirm)} onClose={() => setConfirm(null)} />}
    </>
  );
}
function OfficerForm({ o, onClose, onSaved }) {
  const isNew = !o._id; const toast = useToast();
  const [f, setF] = useState({ name: o.name || '', email: '', password: '', zone: o.zone || '', officerCode: o.officerCode || '', capacity: o.capacity || 3 }); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try { isNew ? await api.post('/admin/officers', { ...f, capacity: Number(f.capacity) }) : await api.patch(`/admin/officers/${o._id}`, { name: f.name, zone: f.zone, capacity: Number(f.capacity) }); toast.success('Officer saved'); onSaved(); } catch (x) { setMsg(errMsg(x)); setBusy(false); }
  };
  return <Modal title={isNew ? 'Add officer' : `Edit ${o.name}`} onClose={onClose}><form onSubmit={submit}>{msg && <Alert type="error">{msg}</Alert>}
    <Field id="on" label="Name"><input id="on" required value={f.name} onChange={set('name')} /></Field>
    {isNew && <><Field id="oe" label="Email"><input id="oe" type="email" required value={f.email} onChange={set('email')} /></Field>
      <Field id="op" label="Temporary password" hint="8+ characters with a letter and a number"><input id="op" type="password" required autoComplete="new-password" value={f.password} onChange={set('password')} /></Field>
      <Field id="oc" label="Officer code" hint="e.g. FSO-09"><input id="oc" required value={f.officerCode} onChange={set('officerCode')} /></Field></>}
    <div className="grid-2"><Field id="oz" label="Zone"><RegionInput id="oz" value={f.zone} onChange={set('zone')} placeholder="Zone 1" /></Field><Field id="ocap" label="Capacity"><input id="ocap" type="number" min={1} max={50} required value={f.capacity} onChange={set('capacity')} /></Field></div>
    <div className="row end"><Button variant="ghost" type="button" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div></form></Modal>;
}

/* ---------- routing ---------- */
function Regions() {
  const { data, loading, error, reload } = useFetch(() => api.get('/admin/regions').then(r => r.data), []);
  const [name, setName] = useState('');
  const toast = useToast();
  const add = async event => {
    event.preventDefault();
    try { await api.post('/admin/regions', { name }); setName(''); await reload(); }
    catch (error) { toast.error(errMsg(error)); }
  };
  const toggle = async region => {
    try { await api.patch(`/admin/regions/${region._id}`, { active: !region.active }); await reload(); }
    catch (error) { toast.error(errMsg(error)); }
  };
  return <Card title="Districts and zones">
    <form className="row" onSubmit={add}>
      <Field id="region-name" label="Region name"><input id="region-name" required minLength={2} maxLength={40} list="region-suggestions" value={name} onChange={e => setName(e.target.value)} /></Field>
      <datalist id="region-suggestions">{data?.suggested?.map(n => <option key={n}>{n}</option>)}</datalist>
      <Button type="submit">Add region</Button>
    </form>
    <Table {...{ loading, error, reload }} rows={data?.items || []} empty="No regions configured" head={['Region', 'Status', '']}>
      {data?.items?.map(region => <tr key={region._id}><td>{region.name}</td><td><Tag on={region.active} /></td><td><Button variant="ghost" onClick={() => toggle(region)}>{region.active ? 'Deactivate' : 'Activate'}</Button></td></tr>)}
    </Table>
  </Card>;
}

function RegionInput({ id, value, onChange }) {
  const { data } = useFetch(() => api.get('/admin/regions').then(r => r.data), []);
  return <><input {...{ id, value, onChange }} list={id + '-regions'} required maxLength={40} />
    <datalist id={id + '-regions'}><option>Central</option>{data?.items?.filter(r => r.active).map(r => <option key={r._id}>{r.name}</option>)}</datalist></>;
}

export function RoutingPage() {
  const { data, loading, error, reload } = useFetch(() => api.get('/admin/routing').then((r) => r.data), []);
  const [edit, setEdit] = useState(null); const [confirm, setConfirm] = useState(null); const toast = useToast();
  const flip = (r) => api.patch(`/admin/routing/${r.prefix}/active`, { active: !r.active }).then(() => { toast.success(r.active ? 'Mapping deactivated: central fallback applies' : 'Mapping activated'); reload(); }).catch((e) => toast.error(errMsg(e)));
  return (
    <>
      <PageHeader title="Routing rules" subtitle="Map a three-letter restaurant prefix to a zone with a primary and backup officer. Changes apply to future complaints only; existing assignments are never moved." actions={<Button icon={Plus} onClick={() => setEdit({})}>Add mapping</Button>} />
      <Card pad={false}>
        <Table {...{ loading, error, reload }} rows={data?.routes || []} empty="No routing rules. All complaints use the central fallback." head={['Prefix', 'Zone', 'Primary officer', 'Backup officer', 'Status', '']}>
          {data?.routes.map((r) => <tr key={r._id}><td><code>{r.prefix}</code></td><td>{r.zone}</td><td>{r.primaryOfficer ? `${r.primaryOfficer.officerCode} - ${r.primaryOfficer.name}` : '-'}</td><td>{r.backupOfficer ? `${r.backupOfficer.officerCode} - ${r.backupOfficer.name}` : '-'}</td>
            <td><Tag on={r.active !== false} /></td>
            <td className="right"><Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEdit(r)} aria-label={`Edit ${r.prefix}`}>Edit</Button><Button size="sm" variant="ghost" onClick={() => flip(r)}>{r.active !== false ? 'Deactivate' : 'Activate'}</Button><Button size="sm" variant="danger-ghost" icon={Trash2} onClick={() => setConfirm(r)} aria-label={`Delete ${r.prefix}`}>Delete</Button></td></tr>)}
        </Table>
      </Card>
      <Regions />
      {edit && <RuleForm rule={edit} officers={data?.officers || []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {confirm && <ConfirmDialog title={`Delete mapping ${confirm.prefix}?`} message="Future complaints for this prefix will use the central fallback. Existing assignments are unchanged." confirmLabel="Delete mapping" danger onConfirm={() => api.delete(`/admin/routing/${confirm.prefix}`).then(() => { toast.success('Mapping deleted'); reload(); })} onClose={() => setConfirm(null)} />}
    </>
  );
}
function RuleForm({ rule, officers, onClose, onSaved }) {
  const isNew = !rule._id; const toast = useToast();
  const zones = [...new Set(officers.filter((o) => o.zone !== 'Central').map((o) => o.zone))];
  const [f, setF] = useState({ prefix: rule.prefix || '', zone: rule.zone || zones[0] || '', primary: rule.primaryOfficer?._id || '', backup: rule.backupOfficer?._id || '' }); const [er, setEr] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const inZone = officers.filter((o) => o.zone === f.zone && o.active);
  const submit = async (e) => {
    e.preventDefault(); const x = {}; if (!/^[A-Z]{3}$/.test(f.prefix)) x.prefix = 'Exactly three uppercase letters'; if (!f.zone) x.zone = 'Choose a zone'; if (!f.primary) x.primary = 'Choose a primary officer'; if (!f.backup) x.backup = 'Choose a backup officer'; if (f.primary && f.primary === f.backup) x.backup = 'Backup must differ from primary';
    setEr(x); if (Object.keys(x).length) return; setBusy(true); setMsg('');
    try { await api.put(`/admin/routing/${f.prefix}`, { zone: f.zone, primaryOfficer: f.primary, backupOfficer: f.backup }); toast.success('Mapping saved'); onSaved(); } catch (y) { setMsg(errMsg(y)); setBusy(false); }
  };
  return <Modal title={isNew ? 'Add mapping' : `Edit mapping ${rule.prefix}`} onClose={onClose}><form onSubmit={submit} noValidate>{msg && <Alert type="error">{msg}</Alert>}
    <Field id="pf" label="Prefix" error={er.prefix}><input id="pf" value={f.prefix} disabled={!isNew} maxLength={3} onChange={(e) => setF({ ...f, prefix: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} /></Field>
    <Field id="zn" label="Zone" error={er.zone}><select id="zn" value={f.zone} onChange={(e) => setF({ ...f, zone: e.target.value, primary: '', backup: '' })}><option value="">Select...</option>{zones.map((z) => <option key={z}>{z}</option>)}</select></Field>
    <Field id="po" label="Primary officer" error={er.primary}><select id="po" value={f.primary} onChange={(e) => setF({ ...f, primary: e.target.value })}><option value="">Select...</option>{inZone.map((o) => <option key={o._id} value={o._id}>{o.officerCode} - {o.name}</option>)}</select></Field>
    <Field id="bo" label="Backup officer" error={er.backup}><select id="bo" value={f.backup} onChange={(e) => setF({ ...f, backup: e.target.value })}><option value="">Select...</option>{inZone.map((o) => <option key={o._id} value={o._id}>{o.officerCode} - {o.name}</option>)}</select></Field>
    <div className="row end"><Button variant="ghost" type="button" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save mapping</Button></div></form></Modal>;
}

/* ---------- queue ---------- */
export function QueuePage() {
  const { data, loading, error, reload } = useFetch(() => api.get('/admin/queue').then((r) => r.data.items), []);
  const [busy, setBusy] = useState(false); const [res, setRes] = useState(null); const toast = useToast();
  const dispatch = async () => { setBusy(true); try { const { data: d } = await api.post('/admin/queue/dispatch'); setRes(d); toast.success(`${d.assigned} of ${d.checked} assigned`); reload(); } catch (e) { toast.error(errMsg(e)); } setBusy(false); };
  return (
    <>
      <PageHeader title="Dispatch queue" subtitle="Complaints waiting for an eligible officer, ordered by priority (with 24-hour aging) then arrival time." actions={<Button icon={Play} loading={busy} onClick={dispatch} disabled={!data?.length}>Dispatch queue</Button>} />
      {res && <Alert type="success">Checked {res.checked} complaint(s); {res.assigned} assigned. {res.checked - res.assigned > 0 && `${res.checked - res.assigned} still waiting for capacity.`}</Alert>}
      <Card pad={false}>
        <Table {...{ loading, error, reload }} rows={data || []} empty="The queue is empty. Every complaint has an officer." head={['#', 'Complaint', 'Category', 'Original', 'Effective', 'Waiting since', 'Note']}>
          {data?.map((c, i) => <tr key={c._id}><td>{i + 1}</td><td><Link to={`/complaints/${c._id}`}>{c.complaintId}</Link></td><td>{c.category}</td><td><PriorityBadge priority={c.priority} /></td><td><PriorityBadge priority={c.effectivePriority} />{c.aged && <span className="badge st-in-progress" title="Promoted by 24-hour aging">Aged</span>}</td><td>{fmtDate(c.createdAt)}</td><td className="muted small">{c.assignmentNote}</td></tr>)}
        </Table>
      </Card>
    </>
  );
}

/* ---------- activity ---------- */
export function ActivityPage() {
  const [page, setPage] = useState(1); const [entity, setEntity] = useState('');
  const { data, loading, error, reload } = useFetch(() => api.get('/admin/activity', { params: { page, limit: 20, entity: entity || undefined } }).then((r) => r.data), [page, entity]);
  return (
    <>
      <PageHeader title="Activity log" subtitle="Audit trail of important actions on the platform." />
      <Card className="filters"><div className="filter-grid"><Field id="ae" label="Entity"><select id="ae" value={entity} onChange={(e) => { setEntity(e.target.value); setPage(1); }}><option value="">All</option>{['Complaint', 'Inspection', 'User', 'Restaurant', 'RoutingRule', 'Queue'].map((x) => <option key={x}>{x}</option>)}</select></Field></div></Card>
      <Card pad={false}>
        <Table {...{ loading, error, reload }} rows={data?.items || []} empty="No activity recorded" head={['When', 'Actor', 'Action', 'Entity', 'Details']}>
          {data?.items.map((a) => <tr key={a._id}><td>{fmtDate(a.createdAt)}</td><td>{a.actor ? `${a.actor.name} (${a.actor.role})` : 'System'}</td><td>{a.action}</td><td>{a.entity}</td><td className="muted">{a.details}</td></tr>)}
        </Table>
        {data && <div className="card-b"><Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></div>}
      </Card>
    </>
  );
}
