const metrics = [
  { key: 'total', label: 'Total students', icon: '♙', tone: 'blue' },
  { key: 'present', label: 'Present today', icon: '✓', tone: 'green' },
  { key: 'absent', label: 'Absent today', icon: '−', tone: 'orange' },
  { key: 'percentage', label: 'Attendance rate', icon: '◷', tone: 'violet' },
];

export default function Dashboard({ summary }) {
  return (
    <section className="metrics-grid" aria-label="Attendance summary">
      {metrics.map(({ key, label, icon, tone }) => (
        <article className="metric-card" key={key}>
          <div className={`metric-icon ${tone}`} aria-hidden="true">{icon}</div>
          <div className="metric-copy">
            <p>{label}</p>
            <strong>{summary[key]}{key === 'percentage' ? '%' : ''}</strong>
          </div>
          {key === 'percentage' && <span className="metric-caption">of all students</span>}
        </article>
      ))}
    </section>
  );
}
