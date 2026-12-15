import { request } from './api.js';

export const adminApi = {
  catalog: () => request('/api/admin/catalog'),
  createUser: (user) => request('/api/admin/users', { method: 'POST', body: JSON.stringify(user) }),
  createClassroom: (classroom) => request('/api/admin/classrooms', { method: 'POST', body: JSON.stringify(classroom) }),
  addNetwork: (id, network) => request(`/api/admin/classrooms/${id}/networks`, { method: 'POST', body: JSON.stringify(network) }),
  createSubject: (subject) => request('/api/admin/subjects', { method: 'POST', body: JSON.stringify(subject) }),
  createAssignment: (assignment) => request('/api/admin/assignments', { method: 'POST', body: JSON.stringify(assignment) }),
  updateContacts: (studentId, contacts) => request(`/api/admin/students/${studentId}/contact`, { method: 'PATCH', body: JSON.stringify(contacts) }),
  revokeDevice: (studentId) => request(`/api/admin/students/${studentId}/devices/revoke`, { method: 'POST' }),
  audit: () => request('/api/admin/audit'),
  reports: () => request('/api/admin/reports'),
};
