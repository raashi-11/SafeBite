import axios from 'axios';

const KEY = 'safebite_token';
export const getToken = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const setToken = (t) => { try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* storage unavailable */ } };
export const API_BASE = import.meta.env.VITE_API_URL || '';

export const api = axios.create({ baseURL: `${API_BASE}/api`, timeout: 20000 });
api.interceptors.request.use((cfg) => { const t = getToken(); if (t) cfg.headers.Authorization = `Bearer ${t}`; return cfg; });
api.interceptors.response.use((r) => r, (err) => {
  if (err.response?.status === 401 && getToken() && !String(err.config?.url).includes('/auth/login')) {
    setToken(null); window.dispatchEvent(new Event('safebite:logout'));
  }
  return Promise.reject(err);
});

export const errMsg = (e) => e?.response?.data?.message || (e?.request ? 'Cannot reach the server. Please check your connection.' : e?.message || 'Something went wrong');

export async function downloadReport(complaint) {
  const res = await api.get(`/complaints/${complaint._id}/report`, { responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a'); a.href = url; a.download = `inspection-${complaint.complaintId}.pdf`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
