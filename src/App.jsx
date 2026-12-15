import { useEffect, useState } from 'react';
import Login from './components/Login.jsx';
import { authApi } from './services/auth.js';
import AdminDashboard from './pages/AdminDashboard.jsx';
import TeacherDashboard from './pages/TeacherDashboard.jsx';
import StudentDashboard from './pages/StudentDashboard.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    let active = true;
    authApi.me().then(({ user: current }) => { if (active) setUser(current); })
      .catch(() => { if (active) setUser(null); })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, []);

  async function login(email, password) {
    const result = await authApi.login(email, password);
    setUser(result.user);
    setAuthError('');
  }
  async function logout() {
    try { await authApi.logout(); } finally { setUser(null); }
  }

  if (checking) return <div className="app-loading" role="status">Connecting to attendance services…</div>;
  if (!user) return <Login onLogin={login} authError={authError} />;
  if (user.role === 'ADMIN') return <AdminDashboard user={user} onLogout={logout} />;
  if (user.role === 'TEACHER') return <TeacherDashboard user={user} onLogout={logout} />;
  if (user.role === 'STUDENT') return <StudentDashboard user={user} onLogout={logout} />;
  return <Login onLogin={login} authError={authError || 'This account does not have an application role.'} />;
}
