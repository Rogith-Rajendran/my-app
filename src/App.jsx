import { useEffect, useMemo, useState } from 'react';
import Header from './components/Header.jsx';
import Dashboard from './components/Dashboard.jsx';
import AddStudent from './components/AddStudent.jsx';
import AttendanceTable from './components/AttendanceTable.jsx';
import { studentsApi } from './services/students.js';

export default function App() {
  const [students, setStudents] = useState([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');

  useEffect(() => {
    let active = true;
    studentsApi.list()
      .then((records) => { if (active) setStudents(records); })
      .catch((error) => { if (active) setApiError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const summary = useMemo(() => {
    const present = students.filter((student) => student.attendance === 'Present').length;
    return {
      total: students.length,
      present,
      absent: students.length - present,
      percentage: students.length ? Math.round((present / students.length) * 100) : 0,
    };
  }, [students]);

  const visibleStudents = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return students.filter((student) => {
      const matchesSearch = !query || student.name.toLocaleLowerCase().includes(query) || student.registerNumber.toLocaleLowerCase().includes(query);
      const matchesFilter = filter === 'All' || student.attendance === filter;
      return matchesSearch && matchesFilter;
    });
  }, [students, search, filter]);

  async function addStudent(student) {
    try {
      const created = await studentsApi.create(student);
      setStudents((current) => [created, ...current]);
      setApiError('');
    } catch (error) {
      setApiError(error.message);
      throw error;
    }
  }

  async function updateAttendance(id, attendance) {
    try {
      const updated = await studentsApi.setAttendance(id, attendance);
      setStudents((current) => current.map((student) => student.id === id ? updated : student));
      setApiError('');
    } catch (error) {
      setApiError(error.message);
    }
  }

  async function deleteStudent(id) {
    try {
      await studentsApi.remove(id);
      setStudents((current) => current.filter((student) => student.id !== id));
      setApiError('');
    } catch (error) {
      setApiError(error.message);
    }
  }

  return (
    <div className="app-shell">
      <Header />
      <main className="main-content">
        <section className="welcome-row">
          <div>
            <p className="eyebrow">OVERVIEW</p>
            <h2>Good day, Administrator <span aria-hidden="true">✦</span></h2>
            <p className="welcome-copy">Here’s what’s happening with your students today.</p>
          </div>
          <div className="live-indicator"><span /> Live overview</div>
        </section>

        {apiError && <div className="api-notice" role="alert"><span>{loading ? 'Connecting to the attendance API…' : 'Student data request failed.'}</span><small>{apiError}</small></div>}
        {loading && <p className="loading-note" role="status">Loading student records…</p>}
        <Dashboard summary={summary} />
        <AddStudent onAdd={addStudent} />
        <AttendanceTable
          students={visibleStudents}
          search={search}
          onSearch={setSearch}
          filter={filter}
          onFilter={setFilter}
          onAttendance={updateAttendance}
          onDelete={deleteStudent}
        />
        <footer className="page-footer"><span>Student Attendance Management</span><span>Made for a more organized campus</span></footer>
      </main>
    </div>
  );
}
