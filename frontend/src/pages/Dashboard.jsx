import { Link } from 'react-router-dom';
import { Doughnut, Bar, Line } from 'react-chartjs-2';
import { Chart as ChartJS, ArcElement, BarElement, CategoryScale, LinearScale, LineElement, PointElement, Tooltip, Legend, Filler } from 'chart.js';
import { ClipboardList, Clock, CircleCheck, TriangleAlert, Inbox, Star, Gauge, Plus } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Button, Card, Empty, ErrorBox, PageHeader, PriorityBadge, Skeleton, Stat, StatusBadge, fmtDate, useFetch } from '../ui.jsx';

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, LineElement, PointElement, Tooltip, Legend, Filler);
const GREEN = '#1f7a4d', PALETTE = ['#f0b429', '#3b82c4', '#6b5bd2', '#e8803a', '#1f7a4d', '#8a94a0'];
const opts = { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { boxWidth: 12 } } } };
const axes = { ...opts, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } };
const ChartBox = ({ title, children, empty }) => <Card title={title}><div className="chart-box">{empty ? <Empty title="No data yet" /> : children}</div></Card>;

export default function Dashboard() {
  const { user } = useAuth();
  const { data: s, loading, error, reload } = useFetch(() => api.get('/stats').then((r) => r.data), []);
  const role = user.role;
  const title = { consumer: 'Your complaints', restaurant: user.restaurant?.name || 'Your restaurant', officer: 'Your caseload', admin: 'Platform overview' }[role];
  const header = <PageHeader title={title} subtitle={`Welcome, ${user.name}`} actions={role === 'consumer' ? <Link to="/complaints/new"><Button icon={Plus}>New complaint</Button></Link> : role === 'admin' ? <Link to="/queue"><Button variant="secondary" icon={Inbox}>Dispatch queue</Button></Link> : null} />;
  if (loading) return <>{header}<div className="grid stats">{[0, 1, 2, 3].map((i) => <div key={i} className="stat"><Skeleton rows={2} /></div>)}</div><Card><Skeleton rows={6} /></Card></>;
  if (error) return <>{header}<ErrorBox message={error} onRetry={reload} /></>;

  const open = s.total - s.statuses.Resolved - s.statuses.Rejected;
  const cards = {
    consumer: [['Total submitted', s.total, ClipboardList], ['Open', open, Clock, 'warn'], ['Resolved', s.statuses.Resolved, CircleCheck, 'ok'], ['Feedback pending', s.feedbackPending, Star]],
    restaurant: [['Complaints received', s.total, ClipboardList], ['Open', open, Clock, 'warn'], ['Resolved', s.statuses.Resolved, CircleCheck, 'ok'], ['Overdue (SLA)', s.overdue, TriangleAlert, s.overdue ? 'bad' : undefined]],
    officer: [['Assigned to you', s.total, ClipboardList], ['Active cases', s.workload?.active, Clock, 'warn'], ['Capacity', s.workload ? `${s.workload.active} / ${s.workload.capacity}` : '-', Gauge], ['Overdue (SLA)', s.overdue, TriangleAlert, s.overdue ? 'bad' : undefined]],
    admin: [['Total complaints', s.total, ClipboardList], ['Waiting in queue', s.unassigned, Inbox, s.unassigned ? 'warn' : undefined], ['Overdue (SLA)', s.overdue, TriangleAlert, s.overdue ? 'bad' : undefined], ['Avg. resolution', s.avgResolutionHours == null ? '-' : `${s.avgResolutionHours} h`, Gauge]],
  }[role];
  const stLabels = Object.keys(s.statuses), catLabels = Object.keys(s.categories), zoneLabels = Object.keys(s.zones);
  return (
    <>
      {header}
      <div className="grid stats">{cards.map(([label, value, icon, tone]) => <Stat key={label} label={label} value={value} icon={icon} tone={tone} />)}</div>
      {role === 'officer' && s.workload && (
        <Card title="Workload"><div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={s.workload.capacity} aria-valuenow={s.workload.active} aria-label="Workload"><span style={{ width: `${Math.min(100, (s.workload.active / s.workload.capacity) * 100)}%` }} /></div>
          <p className="muted">{s.workload.active} of {s.workload.capacity} active cases. {s.workload.availability ? 'You are available for new assignments.' : 'You are marked unavailable; no new cases will be assigned.'}</p></Card>
      )}
      {s.total === 0 ? <Card><Empty title="No complaints yet">{role === 'consumer' ? 'Report a food safety issue to get started.' : 'Complaints will appear here when they are assigned.'}</Empty></Card> : (
        <div className="grid charts">
          <ChartBox title="By status" empty={!s.total}><Doughnut data={{ labels: stLabels, datasets: [{ data: stLabels.map((k) => s.statuses[k]), backgroundColor: ['#f0b429', '#3b82c4', '#6b5bd2', '#e8803a', GREEN, '#8a94a0'] }] }} options={opts} /></ChartBox>
          <ChartBox title="By category"><Bar data={{ labels: catLabels, datasets: [{ data: catLabels.map((k) => s.categories[k]), backgroundColor: GREEN, borderRadius: 4 }] }} options={axes} /></ChartBox>
          <ChartBox title="By priority"><Bar data={{ labels: Object.keys(s.priorities), datasets: [{ data: Object.values(s.priorities), backgroundColor: ['#c0392b', '#e8803a', '#f0b429', '#8a94a0'], borderRadius: 4 }] }} options={axes} /></ChartBox>
          <ChartBox title="Last 6 months"><Line data={{ labels: s.monthly.map((m) => m.month), datasets: [{ data: s.monthly.map((m) => m.count), borderColor: GREEN, backgroundColor: 'rgba(31,122,77,.12)', fill: true, tension: 0.3 }] }} options={axes} /></ChartBox>
          {role === 'admin' && <ChartBox title="By zone" empty={!zoneLabels.length}><Bar data={{ labels: zoneLabels, datasets: [{ data: zoneLabels.map((k) => s.zones[k]), backgroundColor: PALETTE[1], borderRadius: 4 }] }} options={axes} /></ChartBox>}
        </div>
      )}
      <Card title="Recent complaints" actions={<Link to="/complaints">View all</Link>} pad={false}>
        {!s.recent.length ? <Empty title="No recent complaints" /> : (
          <div className="table-wrap"><table><thead><tr><th>Complaint</th><th>Restaurant</th><th>Priority</th><th>Status</th><th>Submitted</th></tr></thead>
            <tbody>{s.recent.map((c) => <tr key={c._id}><td><Link to={`/complaints/${c._id}`}>{c.complaintId}</Link></td><td>{c.restaurant?.name}</td><td><PriorityBadge priority={c.priority} /></td><td><StatusBadge status={c.status} /></td><td>{fmtDate(c.createdAt)}</td></tr>)}</tbody></table></div>)}
      </Card>
    </>
  );
}
