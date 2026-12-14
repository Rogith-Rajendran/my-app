async function request(path, options) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      message = body.error || message;
    } catch {
      // Keep the HTTP status message when the response has no JSON body.
    }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

export const studentsApi = {
  list: () => request('/api/students'),
  create: (student) => request('/api/students', { method: 'POST', body: JSON.stringify(student) }),
  setAttendance: (id, attendance) => request(`/api/students/${id}/attendance`, {
    method: 'PATCH',
    body: JSON.stringify({ attendance }),
  }),
  remove: (id) => request(`/api/students/${id}`, { method: 'DELETE' }),
};
