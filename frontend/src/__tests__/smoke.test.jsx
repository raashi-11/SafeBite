import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('socket.io-client', () => ({ io: () => ({ on() {}, close() {} }) }));
vi.mock('react-chartjs-2', () => ({ Doughnut: () => <div data-testid="chart" />, Bar: () => <div data-testid="chart" />, Line: () => <div data-testid="chart" /> }));

const stats = { total: 3, overdue: 1, unassigned: 1, statuses: { Pending: 1, Assigned: 1, 'In Progress': 0, 'Information Requested': 0, Resolved: 1, Rejected: 0 }, categories: { Hygiene: 2, Service: 1 }, priorities: { P1: 1, P2: 1, P3: 0, P4: 1 }, zones: { 'Zone 1': 2 }, monthly: [{ month: '2026-11', count: 3 }], avgResolutionHours: 12.5, feedbackPending: 1, workload: { active: 1, capacity: 3, availability: true }, recent: [{ _id: 'c1', complaintId: 'COMP-20261128-ABC1234', status: 'Assigned', priority: 1, category: 'Hygiene', createdAt: new Date().toISOString(), restaurant: { name: 'Demo Garden' } }] };
const complaint = { _id: 'c1', complaintId: 'COMP-20261128-ABC1234', description: 'Glass in soup', category: 'Foreign-Object', priority: 1, urgency: 'Normal', status: 'Assigned', createdAt: new Date().toISOString(), slaDeadline: new Date(Date.now() + 1e7).toISOString(), restaurant: { _id: 'r1', name: 'Demo Garden', prefix: 'ABC' }, consumer: { name: 'Asha', email: 'a@x.test' }, assignedOfficer: { _id: 'o1', name: 'Officer One', officerCode: 'FSO-01', zone: 'Zone 1' }, history: [{ status: 'Pending', note: 'Complaint submitted', at: new Date().toISOString(), by: { name: 'Asha' } }], images: [] };
const page = (items) => ({ items, total: items.length, page: 1, pages: 1, limit: 15 });
const officer = { _id: 'o1', name: 'Officer One', email: 'o1@x.test', officerCode: 'FSO-01', zone: 'Zone 1', capacity: 3, load: 1, availability: true, active: true };

const routes = {
  '/stats': () => stats,
  '/complaints': () => page([{ ...complaint, assignedOfficer: officer }]),
  '/complaints/c1': () => ({ complaint, inspections: [], assignments: [] }),
  '/restaurants': () => page([{ _id: 'r1', name: 'Demo Garden', prefix: 'ABC', city: 'Bengaluru', zone: 'Zone 1', active: true, verified: true }]),
  '/uploads/status': () => ({ enabled: false }),
  '/notifications': () => ({ ...page([{ _id: 'n1', title: 'Complaint assigned', message: 'COMP-1 assigned', read: false, createdAt: new Date().toISOString() }]), unread: 1 }),
  '/admin/users': () => page([{ _id: 'u1', name: 'Asha', email: 'a@x.test', role: 'consumer', active: true, createdAt: new Date().toISOString() }]),
  '/admin/officers': () => [officer],
  '/admin/routing': () => ({ routes: [{ _id: 'rr1', prefix: 'ABC', zone: 'Zone 1', active: true, primaryOfficer: officer, backupOfficer: { ...officer, _id: 'o2', officerCode: 'FSO-05', name: 'Backup' } }], officers: [officer] }),
  '/admin/regions': () => ({ items: [], suggested: ['Mysuru'] }),
  '/admin/queue': () => ({ items: [{ ...complaint, status: 'Pending', effectivePriority: 1, aged: true, assignmentNote: 'No eligible officer' }] }),
  '/admin/activity': () => page([{ _id: 'a1', action: 'created', entity: 'Restaurant', details: 'ABC', createdAt: new Date().toISOString(), actor: { name: 'Admin', role: 'admin' } }]),
};
let role = 'consumer';
vi.mock('../api.js', async () => {
  const get = vi.fn(async (url) => {
    const path = url.split('?')[0];
    if (path === '/auth/me') return { data: { user: { id: 'u', _id: 'u', name: 'Tester', email: 't@x.test', role, restaurant: role === 'restaurant' ? { _id: 'r1', name: 'Demo Garden', prefix: 'ABC' } : undefined } } };
    if (path === '/restaurants' && role === 'restaurant') return { data: { items: [{ _id: 'r1', name: 'Demo Garden', prefix: 'ABC', zone: 'Zone 1', active: true, address: '1 Road', city: 'Bengaluru' }] } };
    if (!routes[path]) throw Object.assign(new Error(`unmocked ${path}`), { response: { data: { message: `unmocked ${path}` } } });
    return { data: routes[path]() };
  });
  return { api: { get, post: vi.fn(async () => ({ data: { category: 'Foreign-Object', priority: 1, manualReview: false } })), patch: vi.fn(async () => ({ data: {} })), put: vi.fn(), delete: vi.fn() },
    getToken: () => 'tok', setToken: () => {}, API_BASE: '', errMsg: (e) => e?.response?.data?.message || e?.message, downloadReport: vi.fn() };
});

const { default: App } = await import('../App.jsx');
const { AuthProvider } = await import('../auth.jsx');
const { ToastProvider } = await import('../ui.jsx');
const mount = (path, r) => { role = r; return render(<MemoryRouter initialEntries={[path]}><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></MemoryRouter>); };
beforeEach(() => cleanup());

const cases = [
  ['consumer', '/', 'Your complaints'], ['consumer', '/complaints/new', 'New complaint'], ['consumer', '/complaints', 'My complaints'], ['consumer', '/complaints/c1', 'COMP-20261128-ABC1234'], ['consumer', '/notifications', 'Complaint assigned'], ['consumer', '/profile', 'Profile'],
  ['restaurant', '/', 'Demo Garden'], ['restaurant', '/complaints', 'Complaints'], ['restaurant', '/restaurant', 'Contact details'], ['restaurant', '/complaints/c1', 'Respond to this complaint'],
  ['officer', '/', 'Your caseload'], ['officer', '/complaints', 'Assigned cases'], ['officer', '/complaints/c1', 'Record inspection'],
  ['admin', '/', 'Platform overview'], ['admin', '/complaints', 'Complaints'], ['admin', '/queue', 'Dispatch queue'], ['admin', '/users', 'Users'], ['admin', '/restaurants', 'Restaurants'], ['admin', '/officers', 'Officers'], ['admin', '/routing', 'Routing rules'], ['admin', '/activity', 'Activity log'], ['admin', '/complaints/c1', 'Update status'],
];
describe('role pages render without runtime errors', () => {
  for (const [r, path, text] of cases) {
    it(`${r} ${path}`, async () => {
      mount(path, r);
      await waitFor(() => expect(screen.getAllByText(text, { exact: false }).length).toBeGreaterThan(0), { timeout: 4000 });
      expect(screen.queryByText(/unmocked/)).toBeNull();
    });
  }
  it('admin detail shows reassign control', async () => { mount('/complaints/c1', 'admin'); await waitFor(() => expect(screen.getAllByText('Reassign officer').length).toBeGreaterThan(0)); });
  it('every role sidebar link is present', async () => {
    mount('/', 'admin'); await waitFor(() => screen.getByText('Platform overview'));
    for (const l of ['Overview', 'Complaints', 'Dispatch queue', 'Users', 'Restaurants', 'Officers', 'Routing', 'Activity log', 'Notifications', 'Profile']) expect(screen.getAllByText(l).length).toBeGreaterThan(0);
  });
  it('consumer cannot reach admin routes', async () => { mount('/users', 'consumer'); await waitFor(() => screen.getByText('Page not found')); });
});
