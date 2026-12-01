import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Download, Search, Upload, X, RotateCcw, ClipboardList } from 'lucide-react';
import { api, errMsg, downloadReport } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Button, Card, CATEGORIES, ConfirmDialog, Empty, ErrorBox, Field, PageHeader, Pagination, PriorityBadge, Skeleton, STATUSES, StatusBadge, fmtDate, isOverdue, useDebounced, useFetch, useToast } from '../ui.jsx';

function EvidenceImage({ url, label }) {
  const [src, setSrc] = useState(url.startsWith('/api/uploads/files/') ? null : url);
  useEffect(() => {
    if (!url.startsWith('/api/uploads/files/')) { setSrc(url); return; }
    let disposed = false, blobUrl;
    api.get(url.slice(4), { responseType: 'blob' }).then(({ data }) => {
      if (!disposed) { blobUrl = URL.createObjectURL(data); setSrc(blobUrl); }
    }).catch(() => setSrc(null));
    return () => { disposed = true; if (blobUrl) URL.revokeObjectURL(blobUrl); };
  }, [url]);
  return src ? <a href={src} target="_blank" rel="noreferrer noopener"><img src={src} alt={label} /></a> : <span className="hint">Image unavailable</span>;
}

/* ---------- image uploader ---------- */
let uploadStatus = null;
export function ImageUploader({ purpose, value, onChange }) {
  const [enabled, setEnabled] = useState(uploadStatus);
  const [busy, setBusy] = useState(false); const toast = useToast();
  useEffect(() => { if (uploadStatus === null) api.get('/uploads/status').then((r) => { uploadStatus = r.data.enabled; setEnabled(uploadStatus); }).catch(() => setEnabled(false)); }, []);
  if (enabled === null) return null;
  if (!enabled) return <p className="hint">Image uploads are not configured on this server, so photos cannot be attached.</p>;
  const pick = async (e) => {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    if (files.some(f => f.size > 5 * 1024 * 1024)) return toast.error('Each image must be at most 5 MB');
    if (value.length + files.length > 5) return toast.error('You can attach at most 5 images');
    const fd = new FormData(); files.forEach((f) => fd.append('files', f));
    setBusy(true);
    try { const { data } = await api.post(`/uploads?purpose=${purpose}`, fd); onChange([...value, ...data.files.map((f) => f.url)]); } catch (x) { toast.error(errMsg(x)); }
    setBusy(false);
  };
  return (
    <div className="uploader">
      <label className="btn btn-secondary btn-sm"><Upload size={16} />{busy ? 'Uploading...' : 'Attach images'}<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={pick} disabled={busy} /></label>
      <small className="hint">JPEG, PNG or WebP, up to 5 MB each, max 5 images</small>
      <div className="thumbs">{value.map((u) => <span key={u} className="thumb"><EvidenceImage url={u} label="Uploaded evidence" /><button type="button" aria-label="Remove image" onClick={() => onChange(value.filter((x) => x !== u))}><X size={12} /></button></span>)}</div>
    </div>
  );
}
const Images = ({ urls, label }) => (urls?.length ? <div className="thumbs">{urls.map((u) => <EvidenceImage key={u} url={u} label={label} />)}</div> : null);

/* ---------- list ---------- */
export function ComplaintList() {
  const { user } = useAuth(); const role = user.role;
  const blank = { search: '', status: '', category: '', priority: '', from: '', to: '', restaurant: '', officer: '', sort: 'createdAt', order: 'desc' };
  const [f, setF] = useState(blank); const [page, setPage] = useState(1);
  const q = useDebounced(f.search);
  const { data, loading, error, reload } = useFetch(() => {
    const params = { page, limit: 15, ...Object.fromEntries(Object.entries({ ...f, search: q }).filter(([, v]) => v !== '')) };
    return api.get('/complaints', { params }).then((r) => r.data);
  }, [page, q, f.status, f.category, f.priority, f.from, f.to, f.restaurant, f.officer, f.sort, f.order]);
  const rests = useFetch(() => (role === 'admin' || role === 'consumer' ? api.get('/restaurants', { params: { limit: 200 } }).then((r) => r.data.items) : Promise.resolve([])), []);
  const officers = useFetch(() => (role === 'admin' ? api.get('/admin/officers').then((r) => r.data) : Promise.resolve([])), []);
  useEffect(() => { const h = () => reload(); window.addEventListener('safebite:notification', h); return () => window.removeEventListener('safebite:notification', h); }, [reload]);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setPage(1); };
  const active = Object.entries(f).some(([k, v]) => v !== '' && !['sort', 'order'].includes(k));
  const title = role === 'consumer' ? 'My complaints' : role === 'officer' ? 'Assigned cases' : 'Complaints';
  return (
    <>
      <PageHeader title={title} subtitle="Search, filter and sort. Results are paginated on the server." actions={role === 'consumer' ? <Link to="/complaints/new"><Button>New complaint</Button></Link> : null} />
      <Card className="filters">
        <div className="filter-grid">
          <Field id="fs" label="Search"><div className="input-ic"><Search size={16} aria-hidden="true" /><input id="fs" placeholder="Complaint ID or description" value={f.search} onChange={set('search')} maxLength={100} /></div></Field>
          <Field id="fst" label="Status"><select id="fst" value={f.status} onChange={set('status')}><option value="">All</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field id="fc" label="Category"><select id="fc" value={f.category} onChange={set('category')}><option value="">All</option>{CATEGORIES.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field id="fp" label="Priority"><select id="fp" value={f.priority} onChange={set('priority')}><option value="">All</option>{[1, 2, 3, 4].map((p) => <option key={p} value={p}>P{p}</option>)}</select></Field>
          <Field id="ff" label="From"><input id="ff" type="date" value={f.from} onChange={set('from')} /></Field>
          <Field id="ft" label="To"><input id="ft" type="date" value={f.to} onChange={set('to')} /></Field>
          {(role === 'admin' || role === 'consumer') && <Field id="fr" label="Restaurant"><select id="fr" value={f.restaurant} onChange={set('restaurant')}><option value="">All</option>{(rests.data || []).map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}</select></Field>}
          {role === 'admin' && <Field id="fo" label="Officer"><select id="fo" value={f.officer} onChange={set('officer')}><option value="">All</option>{(officers.data || []).map((o) => <option key={o._id} value={o._id}>{o.officerCode} - {o.name}</option>)}</select></Field>}
          <Field id="fsort" label="Sort by"><select id="fsort" value={f.sort} onChange={set('sort')}><option value="createdAt">Date submitted</option><option value="priority">Priority</option><option value="status">Status</option><option value="category">Category</option></select></Field>
          <Field id="ford" label="Order"><select id="ford" value={f.order} onChange={set('order')}><option value="desc">Descending</option><option value="asc">Ascending</option></select></Field>
        </div>
        {active && <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => { setF(blank); setPage(1); }}>Reset filters</Button>}
      </Card>
      <Card pad={false}>
        {loading ? <div className="card-b"><Skeleton rows={6} /></div> : error ? <div className="card-b"><ErrorBox message={error} onRetry={reload} /></div> : !data.items.length ? (
          <Empty icon={ClipboardList} title={active ? 'No complaints match your filters' : 'No complaints yet'}>{active ? 'Try clearing a filter.' : role === 'consumer' ? 'Submit your first complaint to see it here.' : 'Nothing to show right now.'}</Empty>
        ) : (
          <div className="table-wrap"><table><thead><tr><th>Complaint</th><th>Restaurant</th><th>Category</th><th>Priority</th><th>Status</th>{role === 'admin' && <th>Officer</th>}<th>Submitted</th></tr></thead>
            <tbody>{data.items.map((c) => (
              <tr key={c._id}><td><Link to={`/complaints/${c._id}`}>{c.complaintId}</Link>{isOverdue(c) && <span className="badge overdue" title="SLA deadline passed">Overdue</span>}</td>
                <td>{c.restaurant?.name}</td><td>{c.category}{c.manualReview && <span className="badge st-pending" title="Needs manual review">Review</span>}</td>
                <td><PriorityBadge priority={c.priority} emergency={c.urgency === 'Emergency'} /></td><td><StatusBadge status={c.status} /></td>
                {role === 'admin' && <td>{c.assignedOfficer ? c.assignedOfficer.officerCode : <span className="muted">Unassigned</span>}</td>}<td>{fmtDate(c.createdAt)}</td></tr>))}</tbody></table></div>)}
        {data && <div className="card-b"><Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></div>}
      </Card>
    </>
  );
}

/* ---------- new complaint ---------- */
export function NewComplaint() {
  const nav = useNavigate(); const toast = useToast();
  const rests = useFetch(() => api.get('/restaurants', { params: { limit: 200 } }).then((r) => r.data.items), []);
  const [f, setF] = useState({ restaurant: '', description: '', urgency: 'Normal', incidentAt: '', suggestedCategory: '', manualId: false, complaintId: '' });
  const [images, setImages] = useState([]); const [err, setErr] = useState({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [done, setDone] = useState(null);
  const [cls, setCls] = useState(null); const [vid, setVid] = useState(null);
  const desc = useDebounced(f.description, 450), cid = useDebounced(f.complaintId, 350);
  useEffect(() => { if (desc.trim().length < 10) { setCls(null); return; } api.post('/rules/classify', { description: desc, urgency: f.urgency }).then((r) => setCls(r.data)).catch(() => setCls(null)); }, [desc, f.urgency]);
  useEffect(() => { if (!f.manualId || !cid) { setVid(null); return; } api.post('/rules/validate', { complaint_id: cid }).then((r) => setVid(r.data)).catch(() => setVid(null)); }, [cid, f.manualId]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const sel = (rests.data || []).find((r) => r._id === f.restaurant);
  const submit = async (e) => {
    e.preventDefault(); const er = {};
    if (!f.incidentAt) er.incidentAt = 'Enter the incident date and time';
    if (!f.restaurant) er.restaurant = 'Choose a restaurant'; if (f.description.trim().length < 10) er.description = 'Describe the issue in at least 10 characters';
    if (f.manualId && f.complaintId && !vid?.valid) er.complaintId = vid?.reason || 'Enter a valid complaint ID';
    setErr(er); setMsg(''); if (Object.keys(er).length) return;
    setBusy(true);
    try {
      const body = { restaurant: f.restaurant, description: f.description.trim(), urgency: f.urgency, incidentAt: f.incidentAt ? new Date(f.incidentAt).toISOString() : undefined, suggestedCategory: f.suggestedCategory || undefined, images }; if (f.manualId && f.complaintId) body.complaintId = f.complaintId;
      const { data } = await api.post('/complaints', body); setDone(data); toast.success('Complaint submitted');
    } catch (x) { setMsg(errMsg(x)); }
    setBusy(false);
  };
  if (done) {
    const c = done.complaint, a = done.assignment;
    return (<><PageHeader title="Complaint submitted" /><Card><Alert type="success">Your complaint <strong>{c.complaintId}</strong> was received.</Alert>
      <dl className="kv"><dt>Category</dt><dd>{c.category}{c.manualReview && ' (sent for manual review)'}</dd><dt>Priority</dt><dd><PriorityBadge priority={c.priority} emergency={c.urgency === 'Emergency'} /></dd>
        <dt>Age at last refresh</dt><dd>{Math.max(0, Math.floor((Date.now() - new Date(c.createdAt)) / 3600000))} hours</dd><dt>Incident</dt><dd>{fmtDate(c.incidentAt)}</dd><dt>Priority reason</dt><dd>{c.priorityReason || 'Category rules'}</dd><dt>Routing</dt><dd>{a.note}{a.officer && ` (${a.officer.name})`}</dd><dt>Resolve by</dt><dd>{fmtDate(c.slaDeadline)}</dd></dl>
      <div className="row"><Button onClick={() => nav(`/complaints/${c._id}`)}>Track this complaint</Button><Button variant="secondary" onClick={() => { setDone(null); setF({ restaurant: '', description: '', urgency: 'Normal', incidentAt: '', suggestedCategory: '', manualId: false, complaintId: '' }); setImages([]); }}>Submit another</Button></div></Card></>);
  }
  return (
    <>
      <PageHeader title="New complaint" subtitle="Describe what happened. We classify it, set its priority and route it to a food safety officer." />
      <Card><form onSubmit={submit} noValidate className="form-narrow">
        {msg && <Alert type="error">{msg}</Alert>}
        <Field id="rest" label="Restaurant" error={err.restaurant}>{rests.loading ? <Skeleton rows={1} /> : <select id="rest" value={f.restaurant} onChange={set('restaurant')}><option value="">Select a restaurant</option>{(rests.data || []).map((r) => <option key={r._id} value={r._id}>{r.name} ({r.prefix}){r.city ? ` - ${r.city}` : ''}</option>)}</select>}</Field>
        {rests.error && <ErrorBox message={rests.error} onRetry={rests.reload} />}
        <Field id="incident" label="Incident date and time" error={err.incidentAt}><input id="incident" type="datetime-local" value={f.incidentAt} onChange={set('incidentAt')} /></Field>
        <Field id="suggested" label="Suggested category (optional)" hint="The system validates the suggestion against your description."><select id="suggested" value={f.suggestedCategory} onChange={set('suggestedCategory')}><option value="">Let the system classify</option>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field id="desc" label="What happened?" error={err.description} hint={`${f.description.length}/2000 characters`}><textarea id="desc" rows={5} maxLength={2000} value={f.description} onChange={set('description')} placeholder="e.g. I found a piece of glass in my soup" /></Field>
        {cls && <div className="preview" aria-live="polite"><strong>Preview:</strong> {cls.category}{cls.manualReview ? ' - will go to manual review' : ''} · <PriorityBadge priority={cls.priority} />{cls.conflict && <span className="muted"> · multiple categories matched; highest risk applies</span>}</div>}
        <fieldset className="field"><legend>Urgency</legend>
          {['Normal', 'Emergency'].map((u) => <label key={u} className="radio"><input type="radio" name="urg" checked={f.urgency === u} onChange={() => setF({ ...f, urgency: u })} />{u}{u === 'Emergency' && <small className="hint"> - e.g. illness after eating; overrides to P1</small>}</label>)}</fieldset>
        <label className="radio"><input type="checkbox" checked={f.manualId} onChange={(e) => setF({ ...f, manualId: e.target.checked })} />I want to enter my own complaint ID</label>
        {f.manualId ? <Field id="cid" label="Complaint ID" error={err.complaintId} hint={sel ? `Format COMP-YYYYMMDD-${sel.prefix}1234` : 'Format COMP-YYYYMMDD-AAA1234'}>
          <input id="cid" value={f.complaintId} onChange={(e) => setF({ ...f, complaintId: e.target.value.toUpperCase() })} />
          {vid && <small className={vid.valid ? 'ok-t' : 'err'}>{vid.reason} (DFA {vid.dfa ? 'accepts' : 'rejects'}, regex {vid.regex ? 'matches' : 'fails'})</small>}</Field>
          : <p className="hint">A unique complaint ID (COMP-YYYYMMDD-{sel?.prefix || 'AAA'}0000) is generated for you.</p>}
        <Field label="Photos (optional)"><ImageUploader purpose="complaint" value={images} onChange={setImages} /></Field>
        <Button type="submit" loading={busy}>Submit complaint</Button>
      </form></Card>
    </>
  );
}

/* ---------- detail ---------- */
const NEXT = { Pending: ['Rejected'], Assigned: ['In Progress', 'Information Requested', 'Resolved', 'Rejected', 'Escalated'], 'In Progress': ['Information Requested', 'Awaiting Restaurant Response', 'Resolved', 'Rejected', 'Escalated'], 'Information Requested': ['In Progress', 'Awaiting Restaurant Response', 'Resolved', 'Rejected', 'Escalated'], 'Awaiting Restaurant Response': ['In Progress', 'Escalated'], 'Under Review': ['Awaiting Restaurant Response', 'Resolved', 'Rejected', 'Escalated'], Escalated: ['In Progress', 'Rejected'] };

export function ComplaintDetail() {
  const { id } = useParams(); const { user } = useAuth(); const role = user.role;
  const { data, loading, error, reload } = useFetch(() => api.get(`/complaints/${id}`).then((r) => r.data), [id]);
  useEffect(() => { const h = () => reload(); window.addEventListener('safebite:notification', h); return () => window.removeEventListener('safebite:notification', h); }, [reload]);
  const toast = useToast();
  if (loading) return <Card><Skeleton rows={8} /></Card>;
  if (error) return <><PageHeader title="Complaint" /><ErrorBox message={error} onRetry={reload} /><p><Link to="/complaints">Back to complaints</Link></p></>;
  const { complaint: c, inspections, assignments } = data;
  const open = !['Resolved', 'Rejected'].includes(c.status);
  const dl = () => downloadReport(c).catch((e) => toast.error(errMsg(e)));
  return (
    <>
      <PageHeader title={c.complaintId} subtitle={`Submitted ${fmtDate(c.createdAt)}`} actions={inspections.length ? <Button variant="secondary" icon={Download} onClick={dl}>Download PDF report</Button> : null} />
      <div className="badges"><StatusBadge status={c.status} /><PriorityBadge priority={c.priority} emergency={c.urgency === 'Emergency'} /><span className="badge neutral">{c.category}</span>{c.manualReview && <span className="badge st-pending">Manual review</span>}{isOverdue(c) && <span className="badge overdue">SLA overdue</span>}</div>
      <div className="two-col">
        <div className="stack">
          <Card title="Details">
            <p className="pre">{c.description}</p><Images urls={c.images} label="Complaint photo" />
            <dl className="kv"><dt>Restaurant</dt><dd>{c.restaurant?.name} ({c.restaurant?.prefix}){c.restaurant?.address ? `, ${c.restaurant.address}` : ''}</dd>
              {c.consumer && <><dt>Consumer</dt><dd>{c.consumer.name}{role !== 'consumer' && ` · ${c.consumer.email}`}</dd></>}
              <dt>Officer</dt><dd>{c.assignedOfficer ? `${c.assignedOfficer.name} (${c.assignedOfficer.officerCode}, ${c.assignedOfficer.zone})` : 'Not yet assigned'}</dd>
              <dt>Age at last refresh</dt><dd>{Math.max(0, Math.floor((Date.now() - new Date(c.createdAt)) / 3600000))} hours</dd><dt>Incident</dt><dd>{fmtDate(c.incidentAt)}</dd><dt>Priority reason</dt><dd>{c.priorityReason || 'Category rules'}</dd><dt>Routing</dt><dd>{c.assignmentNote || '-'}</dd><dt>Zone</dt><dd>{c.zone || '-'}</dd><dt>Resolve by</dt><dd>{fmtDate(c.slaDeadline)}</dd>
              {c.resolutionNote && <><dt>Resolution</dt><dd>{c.resolutionNote}</dd></>}</dl>
          </Card>
          {(c.restaurantResponse || c.correctiveAction) && <Card title="Restaurant response"><p className="pre">{c.restaurantResponse}</p>{c.correctiveAction && <><h3 className="sub">Corrective action</h3><p className="pre">{c.correctiveAction}</p></>}<Images urls={c.correctiveEvidence} label="Corrective evidence" /><small className="muted">{fmtDate(c.respondedAt)}</small></Card>}
          <Card title={`Inspections (${inspections.length})`}>
            {!inspections.length ? <Empty title="No inspections recorded yet" /> : inspections.map((i) => (
              <div key={i._id} className="insp"><div className="row between"><strong>{i.result}</strong><small className="muted">{fmtDate(i.inspectionDate)} · {i.officer?.name}</small></div>
                <p className="pre">{i.findings}</p>{i.recommendations && <p className="pre"><em>Recommendations:</em> {i.recommendations}</p>}<Images urls={i.evidence} label="Inspection evidence" /></div>))}
          </Card>
          {c.feedback?.rating && <Card title="Consumer feedback"><p>{'★'.repeat(c.feedback.rating)}{'☆'.repeat(5 - c.feedback.rating)} ({c.feedback.rating}/5)</p>{c.feedback.comment && <p className="pre">{c.feedback.comment}</p>}</Card>}
        </div>
        <div className="stack">
          {(role === 'admin' || (role === 'officer' && c.status !== 'Escalated')) && open && <StatusForm c={c} onDone={reload} />}
          {(role === 'officer' || role === 'admin') && ['Assigned', 'In Progress', 'Information Requested', 'Awaiting Restaurant Response', 'Under Review'].includes(c.status) && <InspectionForm c={c} onDone={reload} />}
          {(role === 'officer' || role === 'admin') && open && !['Pending', 'Escalated'].includes(c.status) && <InvestigationNote c={c} onDone={reload} />}
          {(role === 'officer' || role === 'admin') && open && <PriorityForm c={c} onDone={reload} />}
          {c.priorityHistory?.length > 0 && <Card title="Priority history"><ol className="timeline">{c.priorityHistory.map((h, i) => <li key={i}><strong>{h.from ? `P${h.from} → ` : ''}P{h.to}</strong><span>{h.reason}</span><small>{fmtDate(h.at)}</small></li>)}</ol></Card>}
          {role === 'admin' && open && <AssignForm c={c} onDone={reload} />}
          {role === 'restaurant' && open && c.status !== 'Escalated' && <ResponseForm c={c} onDone={reload} />}
          {role === 'consumer' && c.status === 'Resolved' && !c.feedback?.rating && <FeedbackForm c={c} onDone={reload} />}
          <Card title="Status history"><ol className="timeline">{[...c.history].reverse().map((h, i) => <li key={i}><StatusBadge status={h.status} /><span>{h.note}</span><small className="muted">{fmtDate(h.at)}{h.by ? ` · ${h.by.name}` : ''}</small></li>)}</ol></Card>
          {assignments?.length > 0 && <Card title="Assignment history"><ol className="timeline">{assignments.map((a) => <li key={a._id}><span className={`badge ${a.active ? 'st-resolved' : 'neutral'}`}>{a.active ? 'Current' : 'Ended'}</span><span>{a.officer?.officerCode || '-'} · {a.decision}</span><small className="muted">{fmtDate(a.createdAt)}</small></li>)}</ol></Card>}
        </div>
      </div>
    </>
  );
}

function useAction(onDone, okMsg) {
  const toast = useToast(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const run = async (fn) => { setBusy(true); setMsg(''); try { await fn(); toast.success(okMsg); await onDone(); return true; } catch (e) { setMsg(errMsg(e)); return false; } finally { setBusy(false); } };
  return { busy, msg, run };
}

function InvestigationNote({ c, onDone }) {
  const [note, setNote] = useState('');
  const { busy, msg, run } = useAction(onDone, 'Investigation note added');
  return <Card title="Investigation notes"><form onSubmit={e => {
    e.preventDefault();
    run(() => api.post(`/complaints/${c._id}/notes`, { note }));
  }}>
    {msg && <Alert type="error">{msg}</Alert>}
    <Field id="investigation-note" label="Note for the complaint history"><textarea id="investigation-note" minLength={5} maxLength={1000} required value={note} onChange={e => setNote(e.target.value)} /></Field>
    <Button type="submit" loading={busy}>Add note</Button>
  </form></Card>;
}

function StatusForm({ c, onDone }) {
  const options = NEXT[c.status] || []; const [status, setStatus] = useState(''); const [note, setNote] = useState(''); const [confirm, setConfirm] = useState(false); const [er, setEr] = useState('');
  const { busy, msg, run } = useAction(onDone, 'Status updated');
  const closing = ['Resolved', 'Rejected', 'Escalated', 'Awaiting Restaurant Response'].includes(status);
  const go = async () => { const ok = await run(() => api.patch(`/complaints/${c._id}/status`, { status, note })); if (ok) { setStatus(''); setNote(''); } };
  const submit = (e) => { e.preventDefault(); setEr(''); if (!status) return setEr('Choose a new status'); if (closing && note.trim().length < 5) return setEr('A reason of at least 5 characters is required'); closing ? setConfirm(true) : go(); };
  return (
    <Card title="Update status"><form onSubmit={submit} noValidate>
      {(er || msg) && <Alert type="error">{er || msg}</Alert>}
      <Field id="ns" label="New status"><select id="ns" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Select...</option>{options.map((o) => <option key={o}>{o}</option>)}</select></Field>
      <Field id="nn" label={closing ? 'Reason (required)' : 'Note (optional)'}><textarea id="nn" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Button type="submit" loading={busy}>Update status</Button>
      {confirm && <ConfirmDialog title={`Mark as ${status}?`} message="The action and your reason will be recorded. The consumer and restaurant will be notified." confirmLabel={`Mark ${status}`} danger={status === 'Rejected'} onConfirm={go} onClose={() => setConfirm(false)} />}
    </form></Card>
  );
}

function InspectionForm({ c, onDone }) {
  const [f, setF] = useState({ findings: '', result: 'Follow-up Required', recommendations: '', inspectionDate: '' }); const [images, setImages] = useState([]); const [er, setEr] = useState('');
  const { busy, msg, run } = useAction(onDone, 'Inspection recorded');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setEr(''); if (f.findings.trim().length < 10) return setEr('Findings must be at least 10 characters');
    const ok = await run(() => api.post(`/complaints/${c._id}/inspections`, { ...f, inspectionDate: f.inspectionDate || undefined, recommendations: f.recommendations || undefined, evidence: images }));
    if (ok) { setF({ findings: '', result: 'Follow-up Required', recommendations: '', inspectionDate: '' }); setImages([]); }
  };
  return (
    <Card title="Record inspection"><form onSubmit={submit} noValidate>
      {(er || msg) && <Alert type="error">{er || msg}</Alert>}
      <Field id="if" label="Findings"><textarea id="if" rows={4} maxLength={4000} value={f.findings} onChange={set('findings')} /></Field>
      <Field id="ir" label="Result"><select id="ir" value={f.result} onChange={set('result')}><option>Compliant</option><option>Violation Found</option><option>Follow-up Required</option></select></Field>
      <Field id="irec" label="Recommended corrective actions"><textarea id="irec" rows={3} maxLength={2000} value={f.recommendations} onChange={set('recommendations')} /></Field>
      <Field id="id" label="Inspection date (optional)"><input id="id" type="date" max={new Date().toISOString().slice(0, 10)} value={f.inspectionDate} onChange={set('inspectionDate')} /></Field>
      <Field label="Evidence photos"><ImageUploader purpose="inspection" value={images} onChange={setImages} /></Field>
      <Button type="submit" loading={busy}>Save inspection</Button>
    </form></Card>
  );
}

function AssignForm({ c, onDone }) {
  const officers = useFetch(() => api.get('/admin/officers').then((r) => r.data), []); const [officer, setOfficer] = useState(''); const [note, setNote] = useState(''); const [er, setEr] = useState(''); const [confirm, setConfirm] = useState(false);
  const { busy, msg, run } = useAction(onDone, 'Complaint assigned');
  const list = (officers.data || []).filter((o) => o.active && String(o._id) !== String(c.assignedOfficer?._id));
  const submit = (e) => { e.preventDefault(); setEr(''); if (!officer) return setEr('Choose an officer'); if (note.trim().length < 5) return setEr('Provide an assignment reason of at least 5 characters'); c.assignedOfficer ? setConfirm(true) : go(); };
  const go = () => run(() => api.post(`/complaints/${c._id}/assign`, { officerId: officer, note }));
  return (
    <Card title={c.assignedOfficer ? 'Reassign officer' : 'Assign officer'}><form onSubmit={submit} noValidate>
      {(er || msg) && <Alert type="error">{er || msg}</Alert>}
      <Field id="ao" label="Officer"><select id="ao" value={officer} onChange={(e) => setOfficer(e.target.value)}><option value="">Select...</option>{list.map((o) => <option key={o._id} value={o._id}>{o.officerCode} - {o.name} ({o.zone}, {o.load}/{o.capacity}{o.availability ? '' : ', unavailable'})</option>)}</select></Field>
      <Field id="assignment-reason" label="Assignment reason"><textarea id="assignment-reason" value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></Field>
      <Button type="submit" variant="secondary" loading={busy}>{c.assignedOfficer ? 'Reassign' : 'Assign'}</Button>
      {confirm && <ConfirmDialog title="Reassign this complaint?" message="The current officer will lose access. Assignment history is kept." confirmLabel="Reassign" onConfirm={go} onClose={() => setConfirm(false)} />}
    </form></Card>
  );
}

function ResponseForm({ c, onDone }) {
  const [f, setF] = useState({ response: c.restaurantResponse || '', correctiveAction: c.correctiveAction || '' }); const [images, setImages] = useState(c.correctiveEvidence || []); const [er, setEr] = useState('');
  const { busy, msg, run } = useAction(onDone, 'Response submitted');
  const submit = (e) => { e.preventDefault(); setEr(''); if (f.response.trim().length < 5) return setEr('Enter a response of at least 5 characters'); run(() => api.patch(`/complaints/${c._id}/response`, { ...f, correctiveAction: f.correctiveAction || undefined, evidence: images })); };
  return (
    <Card title={c.restaurantResponse ? 'Update your response' : 'Respond to this complaint'}><form onSubmit={submit} noValidate>
      {(er || msg) && <Alert type="error">{er || msg}</Alert>}
      <Field id="rr" label="Response"><textarea id="rr" rows={4} maxLength={2000} value={f.response} onChange={(e) => setF({ ...f, response: e.target.value })} /></Field>
      <Field id="rc" label="Corrective action taken or planned"><textarea id="rc" rows={3} maxLength={2000} value={f.correctiveAction} onChange={(e) => setF({ ...f, correctiveAction: e.target.value })} /></Field>
      <Field label="Evidence photos"><ImageUploader purpose="corrective" value={images} onChange={setImages} /></Field>
      <Button type="submit" loading={busy}>Submit response</Button>
    </form></Card>
  );
}

function FeedbackForm({ c, onDone }) {
  const [rating, setRating] = useState(0); const [comment, setComment] = useState(''); const [er, setEr] = useState('');
  const { busy, msg, run } = useAction(onDone, 'Thanks for your feedback');
  const submit = (e) => { e.preventDefault(); setEr(''); if (!rating) return setEr('Choose a rating from 1 to 5'); run(() => api.post(`/complaints/${c._id}/feedback`, { rating, comment: comment || undefined })); };
  return (
    <Card title="How did we do?"><form onSubmit={submit} noValidate>
      {(er || msg) && <Alert type="error">{er || msg}</Alert>}
      <div className="stars" role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} className={n <= rating ? 'on' : ''} onClick={() => setRating(n)}>★</button>)}</div>
      <Field id="fb" label="Comment (optional)"><textarea id="fb" rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      <Button type="submit" loading={busy}>Send feedback</Button>
    </form></Card>
  );
}

function PriorityForm({ c, onDone }) {
  const [priority, setPriority] = useState(String(c.priority)); const [reason, setReason] = useState('');
  const { busy, msg, run } = useAction(onDone, 'Priority updated');
  return <Card title="Override priority"><form onSubmit={e => { e.preventDefault(); run(() => api.patch(`/complaints/${c._id}/priority`, { priority: Number(priority), reason })); }}>
    {msg && <Alert type="error">{msg}</Alert>}
    <Field id="override-priority" label="Priority"><select id="override-priority" value={priority} onChange={e => setPriority(e.target.value)}>{[1,2,3,4].map(p => <option key={p} value={p}>P{p}</option>)}</select></Field>
    <Field id="priority-reason" label="Reason"><textarea id="priority-reason" required minLength={5} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
    <Button type="submit" loading={busy}>Save priority override</Button>
  </form></Card>;
}
