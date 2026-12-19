import { useEffect, useMemo, useState } from 'react';
import Header from '../components/Header.jsx';
import Dashboard from '../components/Dashboard.jsx';
import AddStudent from '../components/AddStudent.jsx';
import AttendanceTable from '../components/AttendanceTable.jsx';
import { studentsApi } from '../services/students.js';
import AdminSetup from './AdminSetup.jsx';
import { adminApi } from '../services/admin.js';

export default function AdminDashboard({ user, onLogout }) {
  const [students, setStudents] = useState([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');
  const [showSetup, setShowSetup] = useState(false);
  const [reportMessage, setReportMessage] = useState('');

  useEffect(() => {
    let active = true;
    studentsApi.list().then((records) => { if (active) setStudents(records); })
      .catch((error) => { if (active) setApiError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const summary = useMemo(() => {
    const present = students.filter((student) => student.attendance === 'Present').length;
    return { total: students.length, present, absent: students.length - present,
      percentage: students.length ? Math.round(present / students.length * 100) : 0 };
  }, [students]);
  const visibleStudents = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return students.filter((student) => {
      const matchesSearch = !query || student.name.toLocaleLowerCase().includes(query) || student.registerNumber.toLocaleLowerCase().includes(query);
      return matchesSearch && (filter === 'All' || student.attendance === filter);
    });
  }, [students, search, filter]);

  async function addStudent(student) {
    try {
      const created = await studentsApi.create(student);
      setStudents((current) => [created, ...current]);
      setApiError('');
    } catch (error) { setApiError(error.message); throw error; }
  }
  async function updateAttendance(id, attendance) {
    try {
      const updated = await studentsApi.setAttendance(id, attendance);
      setStudents((current) => current.map((student) => student.id === id ? updated : student));
      setApiError('');
    } catch (error) { setApiError(error.message); }
  }
  async function deleteStudent(id) {
    const target = students.find((student) => student.id === id);
    const label = target ? `${target.name} (${target.registerNumber})` : 'this student';
    if (!window.confirm(`Deactivate ${label}? Historical attendance records will be preserved.`)) return;
    try {
      await studentsApi.remove(id);
      setStudents((current) => current.filter((student) => student.id !== id));
      setApiError('');
    } catch (error) { setApiError(error.message); }
  }
  async function exportReports() {
    try {
      const { reports } = await adminApi.reports();
      const columns = ['started_at','label','subject_code','subject','classroom','total','present','absent','review','finalized_at'];
      const csv = [columns.join(','), ...reports.map((row) => columns.map((key) => `"${String(row[key] ?? '').replaceAll('"','""')}"`).join(','))].join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'attendance-report.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setReportMessage('Report downloaded.');
    } catch (error) { setReportMessage(error.message); }
  }

  return (
    <div className="app-shell">
      <Header user={user} onLogout={onLogout} />
      <main className="main-content">
        <section className="welcome-row"><div><p className="eyebrow">ADMINISTRATION</p><h2>Good day, {user.name}</h2><p className="welcome-copy">Manage the student roster and classroom attendance setup.</p></div>
          <div className="admin-actions"><button className="secondary-button" onClick={() => setShowSetup((value) => !value)}>{showSetup ? 'Hide setup' : 'Manage classes & accounts'}</button><button className="secondary-button" onClick={exportReports}>Download reports</button></div>
        </section>
        {reportMessage && <p className="form-message" role="status">{reportMessage}</p>}
        {apiError && <div className="api-notice" role="alert"><span>Student data request failed.</span><small>{apiError}</small></div>}
        {loading && <p className="loading-note" role="status">Loading student records…</p>}
        <Dashboard summary={summary} />
        {showSetup && <AdminSetup students={students} onChanged={() => studentsApi.list().then(setStudents).catch((error) => setApiError(error.message))} />}
        <AddStudent onAdd={addStudent} />
        <AttendanceTable students={visibleStudents} search={search} onSearch={setSearch} filter={filter} onFilter={setFilter} onAttendance={updateAttendance} onDelete={deleteStudent} />
        <footer className="page-footer"><span>Student Attendance Management</span><span>Stored in PostgreSQL</span></footer>
      </main>
    </div>
  );
}
