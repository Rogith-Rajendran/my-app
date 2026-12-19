const calendarFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

export default function Header({ user, onLogout }) {
  return (
    <header className="topbar">
      <div className="brand-lockup">
        <div className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div>
          <p className="eyebrow">{user?.role ? `CAMPUS ${user.role}` : 'CAMPUS ATTENDANCE'}</p>
          <h1>Student Attendance Management</h1>
        </div>
      </div>
      {user && <div className="header-account"><span>{user.name} · {user.role.toLowerCase()}</span><button type="button" onClick={onLogout}>Sign out</button></div>}
      <div className="today-pill">
        <span className="calendar-icon" aria-hidden="true">▦</span>
        <span>{calendarFormatter.format(new Date())}</span>
      </div>
    </header>
  );
}
