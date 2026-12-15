import { request } from './api.js';

export const studentsApi = {
  list: () => request('/api/students'),
  create: (student) => request('/api/students', { method: 'POST', body: JSON.stringify(student) }),
  setAttendance: (id, attendance) => request(`/api/students/${id}/attendance`, {
    method: 'PATCH',
    body: JSON.stringify({ attendance }),
  }),
  remove: (id) => request(`/api/students/${id}`, { method: 'DELETE' }),
  updateContacts: (id, contacts) => request(`/api/admin/students/${id}/contact`, { method: 'PATCH', body: JSON.stringify(contacts) }),
};
