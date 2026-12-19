import { useCallback, useEffect, useMemo, useState } from 'react';
import Header from '../components/Header.jsx';
import { teacherApi } from '../services/teacher.js';

export default function TeacherDashboard({ user, onLogout }) {
  const [assignments, setAssignments] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [selectedAssignment, setSelectedAssignment] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);

  const refreshLists = useCallback(async () => {
    const [classData, sessionData] = await Promise.all([teacherApi.assignments(), teacherApi.sessions()]);
    setAssignments(classData.assignments);
    setSessions(sessionData.sessions);
    setSelectedAssignment((current) => current || classData.assignments[0]?.id || '');
  }, []);

  useEffect(() => { refreshLists().catch((e) => setError(e.message)).finally(() => setLoading(false)); }, [refreshLists]);
  useEffect(() => {
    if (!sessionId) { setDetail(null); return undefined; }
    let active = true;
    const refresh = () => teacherApi.detail(sessionId).then((data) => { if (active) setDetail(data); }).catch((e) => { if (active) setError(e.message); });
    void refresh();
    const timer = setInterval(refresh, 4000);
    return () => { active = false; clearInterval(timer); };
  }, [sessionId]);

  async function startSession(event) {
    event.preventDefault(); setError(''); setMessage('');
    try {
      const f = new FormData(event.currentTarget);
      const result = await teacherApi.start({ assignmentId: selectedAssignment, challengeIntervalMinutes: Number(f.get('interval')), challengeWindowMinutes: Number(f.get('window')) });
      setSessionId(result.session.id);
      await refreshLists();
      setMessage('Attendance session started.');
    } catch (e) { setError(e.message); }
  }
  async function closeSession() {
    setError('');
    try {
      await teacherApi.close(sessionId);
      setMessage('Session closed. Review the roster before final approval.');
      const [fresh] = await Promise.all([teacherApi.detail(sessionId), refreshLists()]);
      setDetail(fresh);
    } catch (e) { setError(e.message); }
  }
  async function finalizeSession() {
    setError('');
    try {
      const response = await teacherApi.finalize(sessionId);
      setMessage(response.message);
      const [fresh] = await Promise.all([teacherApi.detail(sessionId), refreshLists()]);
      setDetail(fresh);
    } catch (e) { setError(e.message); }
  }
  async function correctRecord(studentId, event) {
    event.preventDefault(); setError('');
    const form = event.currentTarget;
    const f = new FormData(form);
    const reason = String(f.get('reason') ?? '').trim();
    if (reason.length < 4) { setError('Correction reason must be at least 4 characters.'); return; }
    try {
      await teacherApi.correct(sessionId, studentId, { status: f.get('status'), reason });
      setMessage('Attendance correction saved with an audit record.');
      form.reset();
      const fresh = await teacherApi.detail(sessionId); setDetail(fresh);
    } catch (e) { setError(e.message); }
  }
  function downloadSession() {
    if (!detail) return;
    const headers = ['register_number','name','status','verified_at','correction_reason'];
    const csv = [headers.join(','), ...detail.records.map((r) => headers.map((h) => `"${String(r[h] ?? '').replaceAll('"','""')}"`).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `attendance-${sessionId}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const records = detail?.records ?? [];
  const counts = useMemo(() => ({ total: records.length, present: records.filter((r) => r.status === 'PRESENT').length,
    absent: records.filter((r) => r.status === 'ABSENT').length, review: records.filter((r) => r.status === 'REVIEW_REQUIRED').length,
    suspicious: detail?.attempts?.filter((r) => ['REJECTED','DUPLICATE','EXPIRED'].includes(r.status)).length ?? 0 }), [records, detail?.attempts]);

  return (
    <div className="app-shell"><Header user={user} onLogout={onLogout} /><main className="main-content">
      <section className="welcome-row"><div><p className="eyebrow">TEACHER WORKSPACE</p><h2>Good day, {user.name}</h2><p className="welcome-copy">Start a class session and review each verification outcome.</p></div><button className="secondary-button" onClick={downloadSession} disabled={!detail}>Download roster</button></section>
      {error && <div className="api-notice" role="alert">{error}</div>}{message && <p className="form-message" role="status">{message}</p>}
      {loading ? <p className="loading-note">Loading assigned classes…</p> : assignments.length === 0 ? <section className="panel empty-panel"><h2>No classes assigned</h2><p>Ask an administrator to assign a classroom, subject and roster to your account.</p></section> : <>
        <section className="panel session-start"><div className="section-heading"><div><p className="eyebrow">NEW SESSION</p><h2>Start attendance</h2></div></div>
          <form className="start-session-form" onSubmit={startSession}><label className="field"><span>Assigned class, subject and room</span><select value={selectedAssignment} onChange={(e) => setSelectedAssignment(e.target.value)}>{assignments.map((a) => <option key={a.id} value={a.id}>{a.label} · {a.subject} · {a.classroom} ({a.student_count})</option>)}</select></label>
            <label className="field"><span>Random check interval (minutes)</span><input type="number" name="interval" defaultValue="12" min="3" max="60" /></label><label className="field"><span>Response window (minutes)</span><input type="number" name="window" defaultValue="3" min="1" max="10" /></label><button className="primary-button">Start session</button>
          </form>
        </section>
        <section className="panel history-panel"><div className="section-heading"><div><p className="eyebrow">SESSION HISTORY</p><h2>Recent attendance sessions</h2></div></div>
          <div className="session-history-list">{sessions.map((s) => <button key={s.id} className={`history-session ${sessionId === s.id ? 'selected' : ''}`} onClick={() => setSessionId(s.id)}><strong>{s.label}</strong><span>{s.subject} · {s.classroom} · {new Date(s.started_at).toLocaleString()}</span><em>{s.status} · {s.present} present · {s.absent} absent · {s.review} review</em></button>)}</div>
        </section>
        {detail && <TeacherSession detail={detail} counts={counts} onClose={closeSession} onFinalize={finalizeSession} onCorrect={correctRecord} />}
      </>}
      <footer className="page-footer"><span>Attendance changes are audited</span><span>Classroom presence is checked by the server</span></footer>
    </main></div>
  );
}

function TeacherSession({ detail, counts, onClose, onFinalize, onCorrect }) {
  const session = detail.session;
  const [qr, setQr] = useState(null);
  const [qrError, setQrError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notifyInfo, setNotifyInfo] = useState(null);
  const rotate = useCallback(async () => {
    try { const next = await teacherApi.rotateQr(session.id); setQr(next); setQrError(''); }
    catch (e) { setQrError(e.message); }
  }, [session.id]);
  useEffect(() => {
    if (session.status !== 'ACTIVE') { setQr(null); return undefined; }
    void rotate(); const timer = setInterval(rotate, 25_000); return () => clearInterval(timer);
  }, [session.status, rotate]);
  useEffect(() => {
    if (session.status !== 'FINALIZED') { setNotifyInfo(null); return undefined; }
    let active = true;
    teacherApi.notifications(session.id).then((data) => { if (active) setNotifyInfo(data); }).catch(() => {});
    return () => { active = false; };
  }, [session.id, session.status]);
  async function doAction(action) { setBusy(true); try { await action(); } finally { setBusy(false); } }

  return <section className="panel live-session-panel">
    <div className="section-heading"><div><p className="eyebrow">{session.status} SESSION</p><h2>{session.label} · {session.subject} · {session.classroom}</h2></div><span className="count-badge">{new Date(session.started_at).toLocaleTimeString()}</span></div>
    <div className="live-metrics"><div><strong>{counts.total}</strong><span>Total</span></div><div><strong>{counts.present}</strong><span>Present</span></div><div><strong>{counts.absent}</strong><span>Absent</span></div><div><strong>{counts.review}</strong><span>Needs review</span></div><div><strong>{counts.suspicious}</strong><span>Suspicious attempts</span></div><div><strong>{counts.total ? Math.round(counts.present/counts.total*100) : 0}%</strong><span>Attendance</span></div></div>
    {session.status === 'ACTIVE' && <div className="qr-stage"><div>{qr ? <img src={qr.qrCode} alt="Rotating classroom attendance QR code" /> : <p>Generating secure QR code…</p>}<p>Refreshes every 30 seconds. Expires at {qr ? new Date(qr.expiresAt).toLocaleTimeString() : '—'}</p>{qrError && <p className="form-message error">{qrError}</p>}</div><div><h3>Students must complete all configured checks</h3><p>QR + registered device + current GPS + required controller or beacon evidence.</p><button className="secondary-button" onClick={rotate}>Refresh code now</button><button className="primary-button" disabled={busy} onClick={() => doAction(onClose)}>Close session for review</button></div></div>}
    {session.status === 'REVIEW' && <div className="review-banner"><strong>Review is required before final approval.</strong><p>Resolve every “Needs review” record. Absence emails are queued only after finalization.</p><button className="primary-button" disabled={busy || counts.review > 0} onClick={() => doAction(onFinalize)}>Finalize attendance</button>{counts.review > 0 && <span>{counts.review} unresolved review record(s)</span>}</div>}
    {session.status === 'FINALIZED' && <div className="review-banner"><strong>Attendance finalized.</strong><p>Notification status is shown below.{notifyInfo && !notifyInfo.smtpConfigured ? ' SMTP is not configured; emails remain queued.' : ''}</p>{detail.notifications?.map((n) => <span key={n.status}>{n.status}: {n.count} </span>)}</div>}
    <div className="table-wrap"><table className="teacher-roster"><thead><tr><th>Register number</th><th>Student</th><th>Status</th><th>Verification time</th><th>Correction / evidence</th></tr></thead><tbody>
      {detail.records.map((record) => <tr key={record.id}><td>{record.register_number}</td><td>{record.name}</td><td><span className={`status-pill ${record.status.toLowerCase()}`}>{record.status.replace('_',' ')}</span></td><td>{record.verified_at ? new Date(record.verified_at).toLocaleTimeString() : '—'}</td>
        <td>{session.status === 'REVIEW' ? <form className="correction-form" onSubmit={(event) => onCorrect(record.id, event)}><select name="status" defaultValue={record.status === 'PRESENT' ? 'PRESENT' : 'ABSENT'}><option value="PRESENT">Present</option><option value="ABSENT">Absent</option></select><input name="reason" placeholder="Correction reason" minLength="4" required /><button className="secondary-button">Save</button></form> : record.correction_reason || '—'}</td></tr>)}
      {detail.records.length===0 && <tr><td colSpan="5" className="empty-cell">No enrolled students in this class.</td></tr>}
    </tbody></table></div>
    <div className="attempts-panel"><h3>Recent verification attempts</h3>{detail.attempts.length===0 ? <p>No failed or review attempts.</p> : detail.attempts.slice(0,20).map((a) => <p key={a.id}><strong>{a.status}</strong> · {a.reason_code} · {new Date(a.created_at).toLocaleTimeString()}</p>)}</div>
  </section>;
}
