import { request } from './api.js';

export const teacherApi = {
  assignments: () => request('/api/teacher/assignments'),
  sessions: () => request('/api/teacher/sessions'),
  start: (body) => request('/api/teacher/sessions', { method: 'POST', body: JSON.stringify(body) }),
  rotateQr: (id) => request(`/api/teacher/sessions/${id}/qr`, { method: 'POST' }),
  detail: (id) => request(`/api/teacher/sessions/${id}`),
  close: (id) => request(`/api/teacher/sessions/${id}/close`, { method: 'POST' }),
  correct: (id, studentId, body) => request(`/api/teacher/sessions/${id}/records/${studentId}`, { method: 'PATCH', body: JSON.stringify(body) }),
  finalize: (id) => request(`/api/teacher/sessions/${id}/finalize`, { method: 'POST' }),
  notifications: (id) => request(`/api/teacher/sessions/${id}/notifications`),
};
