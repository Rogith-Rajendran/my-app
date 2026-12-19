function initials(name) {
  return String(name ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
}

export default function AttendanceTable({ students, search, onSearch, filter, onFilter, onAttendance, onDelete }) {
  return (
    <section className="panel roster-panel" aria-labelledby="roster-heading">
      <div className="roster-heading-row">
        <div className="section-heading roster-title">
          <div>
            <p className="eyebrow">TODAY’S REGISTER</p>
            <h2 id="roster-heading">Student attendance <span className="count-badge">{students.length}</span></h2>
          </div>
        </div>
        <div className="table-controls">
          <label className="search-box">
            <span aria-hidden="true">⌕</span>
            <input type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search students..." aria-label="Search by name or register number" />
          </label>
          <label className="filter-box">
            <span className="sr-only">Filter attendance</span>
            <select value={filter} onChange={(event) => onFilter(event.target.value)}>
              <option value="All">All status</option>
              <option value="Present">Present</option>
              <option value="Absent">Absent</option>
            </select>
          </label>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Register number</th><th>Student name</th><th>Department</th><th>Year</th><th>Attendance</th><th><span className="sr-only">Action</span></th></tr>
          </thead>
          <tbody>
            {students.map((student) => (
              <tr key={student.id}>
                <td className="register-number">{student.registerNumber}</td>
                <td><div className="student-cell"><span className="avatar">{initials(student.name)}</span><span className="student-name">{student.name}</span></div></td>
                <td className="department-cell">{student.department}</td>
                <td><span className="year-label">{student.year}</span></td>
                <td>
                  <label className={`attendance-select ${student.attendance.toLowerCase()}`}>
                    <span className="status-dot" aria-hidden="true" />
                    <select aria-label={`Attendance for ${student.name}`} value={student.attendance} onChange={(event) => onAttendance(student.id, event.target.value)}>
                      <option value="Present">Present</option>
                      <option value="Absent">Absent</option>
                    </select>
                    <span className="select-chevron" aria-hidden="true">⌄</span>
                  </label>
                </td>
                <td className="action-cell"><button type="button" className="delete-button" onClick={() => onDelete(student.id)} aria-label={`Delete ${student.name}`} title="Delete student">×</button></td>
              </tr>
            ))}
            {students.length === 0 && (
              <tr><td className="empty-cell" colSpan="6"><span className="empty-icon" aria-hidden="true">⌕</span><strong>No students found</strong><span>Try changing your search or attendance filter.</span></td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer"><span>Showing <strong>{students.length}</strong> student{students.length === 1 ? '' : 's'}</span><span><i className="footer-dot" /> Attendance updates instantly</span></div>
    </section>
  );
}
