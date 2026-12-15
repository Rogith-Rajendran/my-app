import { request } from './api.js';

export const studentApi = {
  device: () => request('/api/student/device'),
  registerDevice: (publicKey) => request('/api/student/device/register', { method: 'POST', body: JSON.stringify({ publicKey, deviceLabel: 'Personal browser device' }) }),
  begin: (qr) => request('/api/student/attendance/challenge', { method: 'POST', body: JSON.stringify(qr) }),
  submit: (body) => request('/api/student/attendance/submit', { method: 'POST', body: JSON.stringify(body) }),
  history: () => request('/api/student/history'),
  pendingPresence: () => request('/api/student/presence/pending'),
  beginPresence: (id) => request(`/api/student/presence/${id}/challenge`, { method: 'POST' }),
  completePresence: (id, body) => request(`/api/student/presence/${id}/complete`, { method: 'POST', body: JSON.stringify(body) }),
};
