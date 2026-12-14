const calendarFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

export default function Header() {
  return (
    <header className="topbar">
      <div className="brand-lockup">
        <div className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div>
          <p className="eyebrow">CAMPUS ADMIN</p>
          <h1>Student Attendance Management</h1>
        </div>
      </div>
      <div className="today-pill">
        <span className="calendar-icon" aria-hidden="true">▦</span>
        <span>{calendarFormatter.format(new Date())}</span>
      </div>
    </header>
  );
}
