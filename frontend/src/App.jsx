import { useState } from 'react';
import { NavLink, Navigate, Route, Routes, Link, useLocation } from 'react-router-dom';
import { LayoutDashboard, FilePlus2, ListChecks, Bell, User, Building2, Users, UserCog, Route as RouteIcon, Inbox, ScrollText, LogOut, Menu, X, ShieldCheck, Store } from 'lucide-react';
import { useAuth } from './auth.jsx';
import { Spinner } from './ui.jsx';
import { Login, Register, Forgot, Reset } from './pages/Auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import { ComplaintList, ComplaintDetail, NewComplaint } from './pages/Complaints.jsx';
import { UsersPage, RestaurantsPage, OfficersPage, RoutingPage, QueuePage, ActivityPage } from './pages/Admin.jsx';
import { NotificationsPage, ProfilePage, MyRestaurant } from './pages/Account.jsx';

const NAV = {
  consumer: [['/', 'Dashboard', LayoutDashboard], ['/complaints/new', 'New complaint', FilePlus2], ['/complaints', 'My complaints', ListChecks], ['/notifications', 'Notifications', Bell], ['/profile', 'Profile', User]],
  restaurant: [['/', 'Dashboard', LayoutDashboard], ['/complaints', 'Complaints', ListChecks], ['/restaurant', 'My restaurant', Store], ['/notifications', 'Notifications', Bell], ['/profile', 'Profile', User]],
  officer: [['/', 'Dashboard', LayoutDashboard], ['/complaints', 'Assigned cases', ListChecks], ['/notifications', 'Notifications', Bell], ['/profile', 'Profile', User]],
  admin: [['/', 'Overview', LayoutDashboard], ['/complaints', 'Complaints', ListChecks], ['/queue', 'Dispatch queue', Inbox], ['/users', 'Users', Users], ['/restaurants', 'Restaurants', Building2], ['/officers', 'Officers', UserCog], ['/routing', 'Routing', RouteIcon], ['/activity', 'Activity log', ScrollText], ['/notifications', 'Notifications', Bell], ['/profile', 'Profile', User]],
};
const ROLE_LABEL = { consumer: 'Consumer', restaurant: 'Restaurant', officer: 'Food safety officer', admin: 'Administrator' };

function Shell({ children }) {
  const { user, logout, unread } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const items = NAV[user.role];
  return (
    <div className="shell">
      <a href="#main" className="skip">Skip to content</a>
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Primary">
        <div className="brand"><ShieldCheck size={26} aria-hidden="true" /><span>SafeBite</span><button className="icon-btn side-x" aria-label="Close menu" onClick={() => setOpen(false)}><X size={18} /></button></div>
        <nav>
          {items.map(([to, label, Icon]) => (
            <NavLink key={to} to={to} end={to === '/' || to === '/complaints'} className={({ isActive }) => `nav-i ${isActive ? 'active' : ''}`} onClick={() => setOpen(false)}>
              <Icon size={18} aria-hidden="true" /><span>{label}</span>
              {to === '/notifications' && unread > 0 && <span className="count" aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="side-foot"><div className="who"><strong>{user.name}</strong><span>{ROLE_LABEL[user.role]}</span></div>
          <button className="nav-i" onClick={logout}><LogOut size={18} aria-hidden="true" /><span>Sign out</span></button></div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <div className="main-col">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={22} /></button>
          <span className="top-title">{ROLE_LABEL[user.role]} workspace</span>
          <Link to="/notifications" className="icon-btn bell" aria-label={`Notifications, ${unread} unread`}><Bell size={20} />{unread > 0 && <span className="dot">{unread > 9 ? '9+' : unread}</span>}</Link>
        </header>
        <main id="main" className="content" key={loc.pathname.split('/')[1]} tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner label="Loading SafeBite" />;
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} /><Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<Forgot />} /><Route path="/reset-password" element={<Reset />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  const r = user.role;
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/complaints" element={<ComplaintList />} />
        {r === 'consumer' && <Route path="/complaints/new" element={<NewComplaint />} />}
        <Route path="/complaints/:id" element={<ComplaintDetail />} />
        {r === 'restaurant' && <Route path="/restaurant" element={<MyRestaurant />} />}
        {r === 'admin' && <>
          <Route path="/queue" element={<QueuePage />} /><Route path="/users" element={<UsersPage />} /><Route path="/restaurants" element={<RestaurantsPage />} />
          <Route path="/officers" element={<OfficersPage />} /><Route path="/routing" element={<RoutingPage />} /><Route path="/activity" element={<ActivityPage />} />
        </>}
        <Route path="/notifications" element={<NotificationsPage />} /><Route path="/profile" element={<ProfilePage />} />
        <Route path="/login" element={<Navigate to="/" replace />} /><Route path="/register" element={<Navigate to="/" replace />} />
        <Route path="*" element={<div className="empty"><h3>Page not found</h3><Link to="/">Go to dashboard</Link></div>} />
      </Routes>
    </Shell>
  );
}
