import { useEffect, useState } from 'react';
import { adminApi } from '../services/admin.js';

const blankCatalog = { teachers: [], classrooms: [], subjects: [], assignments: [] };

export default function AdminSetup({ students, onChanged }) {
  const [catalog, setCatalog] = useState(blankCatalog);
  const [selectedRole, setSelectedRole] = useState('TEACHER');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function refresh() {
    const data = await adminApi.catalog();
    setCatalog(data);
  }
  useEffect(() => { refresh().catch((e) => setError(e.message)); }, []);
  async function run(action, done) {
    setError(''); setMessage('');
    try { await action(); await refresh(); await onChanged?.(); setMessage(done); return true; }
    catch (e) { setError(e.message); return false; }
  }
  async function createUser(event) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const role = form.get('role');
    const user = { name: String(form.get('name') ?? '').trim(), email: String(form.get('email') ?? '').trim(), password: form.get('password'), role };
    if (role === 'STUDENT') user.studentId = form.get('studentId');
    const ok = await run(() => adminApi.createUser(user), 'Account created. Share the initial password securely with its owner.');
    if (ok) { element.reset(); setSelectedRole('TEACHER'); }
  }
  async function createClassroom(event) {
    event.preventDefault();
    const element = event.currentTarget;
    const f = new FormData(element);
    const number = (key) => { const v = f.get(key); return v === '' || v == null ? null : Number(v); };
    const latitude = number('latitude');
    const longitude = number('longitude');
    if ((latitude === null) !== (longitude === null)) {
      setMessage('');
      setError('Enter both latitude and longitude, or leave both blank.');
      return;
    }
    const ok = await run(() => adminApi.createClassroom({
      name: String(f.get('name') ?? '').trim(),
      building: String(f.get('building') ?? '').trim(),
      latitude,
      longitude,
      radiusMeters: number('radius') ?? 30,
      bluetoothRequired: f.get('beaconRequired') === 'on',
      beaconId: String(f.get('beaconId') ?? '').trim() || null,
      beaconPublicKey: String(f.get('beaconPublicKey') ?? '').trim() || null,
    }), 'Classroom saved.');
    if (ok) element.reset();
  }
  async function createSubject(event) {
    event.preventDefault(); const element = event.currentTarget; const f = new FormData(element);
    const ok = await run(() => adminApi.createSubject({ code: String(f.get('code') ?? '').trim(), name: String(f.get('name') ?? '').trim() }), 'Subject saved.');
    if (ok) element.reset();
  }
  async function addNetwork(event) {
    event.preventDefault(); const element = event.currentTarget; const f = new FormData(element);
    const ok = await run(() => adminApi.addNetwork(f.get('classroomId'), { networkIdentity: String(f.get('networkIdentity') ?? '').trim(), displayName: String(f.get('displayName') ?? '').trim() }), 'Network identity saved. Controller integration is required.');
    if (ok) element.reset();
  }
  async function createAssignment(event) {
    event.preventDefault(); const element = event.currentTarget; const f = new FormData(element);
    const studentIds = [...element.querySelectorAll('input[name="studentIds"]:checked')].map((input) => input.value);
    const ok = await run(() => adminApi.createAssignment({ teacherId: f.get('teacherId'), classroomId: f.get('classroomId'), subjectId: f.get('subjectId'), label: String(f.get('label') ?? '').trim(), studentIds }), 'Class assignment created.');
    if (ok) element.reset();
  }
  async function updateContacts(event) {
    event.preventDefault(); const element = event.currentTarget; const f = new FormData(element);
    const ok = await run(() => adminApi.updateContacts(f.get('studentId'), { email: String(f.get('email') ?? '').trim() || null, parentEmail: String(f.get('parentEmail') ?? '').trim() || null }), 'Student and parent contacts saved.');
    if (ok) element.reset();
  }

  return (
    <section className="panel setup-panel">
      <div className="section-heading"><div><p className="eyebrow">CAMPUS CONFIGURATION</p><h2>Accounts, classrooms and classes</h2></div></div>
      {error && <p className="setup-message error" role="alert">{error}</p>}{message && <p className="setup-message" role="status">{message}</p>}
      <div className="setup-grid">
        <form className="setup-card" onSubmit={createUser}><h3>Create account</h3>
          <label className="field"><span>Role</span><select name="role" value={selectedRole} onChange={(e) => setSelectedRole(e.target.value)}><option value="TEACHER">Teacher</option><option value="STUDENT">Student</option></select></label>
          <label className="field"><span>Name</span><input name="name" required maxLength="160" /></label>
          <label className="field"><span>Email</span><input type="email" name="email" required /></label>
          <label className="field"><span>Initial password (12+ characters)</span><input type="password" name="password" minLength="12" required autoComplete="new-password" /></label>
          {selectedRole === 'STUDENT' && <label className="field"><span>Link student roster record</span><select name="studentId" required><option value="">Select student</option>{students.map((s) => <option key={s.id} value={s.id}>{s.registerNumber} · {s.name}</option>)}</select></label>}
          <button className="primary-button">Create account</button>
        </form>
        <form className="setup-card" onSubmit={createClassroom}><h3>Register classroom</h3>
          <label className="field"><span>Room name</span><input name="name" required /></label><label className="field"><span>Building</span><input name="building" /></label>
          <div className="compact-fields"><label className="field"><span>Latitude</span><input type="number" name="latitude" step="any" /></label><label className="field"><span>Longitude</span><input type="number" name="longitude" step="any" /></label></div>
          <label className="field"><span>Radius in metres</span><input type="number" name="radius" defaultValue="30" min="5" max="500" /></label>
          <label className="field"><span>Beacon ID (mobile integration)</span><input name="beaconId" /></label><label className="field"><span>Beacon public key (PEM)</span><textarea name="beaconPublicKey" rows="3" /></label>
          <label className="check-field"><input type="checkbox" name="beaconRequired" /> Require signed Bluetooth beacon evidence</label>
          <button className="primary-button">Save classroom</button>
        </form>
        <form className="setup-card" onSubmit={createSubject}><h3>Add subject</h3><label className="field"><span>Subject code</span><input name="code" required /></label><label className="field"><span>Subject name</span><input name="name" required /></label><button className="primary-button">Save subject</button></form>
        <form className="setup-card" onSubmit={addNetwork}><h3>Register school Wi-Fi identity</h3><p className="setup-note">Use an opaque ID from the trusted controller. Student-entered SSIDs are never accepted as evidence.</p>
          <label className="field"><span>Classroom</span><select name="classroomId" required><option value="">Select classroom</option>{catalog.classrooms.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field"><span>Controller network identity</span><input name="networkIdentity" required minLength="8" /></label><label className="field"><span>Display label</span><input name="displayName" required /></label><button className="primary-button">Register network</button>
        </form>
        <form className="setup-card setup-card-wide" onSubmit={createAssignment}><h3>Assign teacher, subject, room and roster</h3>
          <div className="compact-fields"><label className="field"><span>Teacher</span><select name="teacherId" required><option value="">Select teacher</option>{catalog.teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="field"><span>Classroom</span><select name="classroomId" required><option value="">Select room</option>{catalog.classrooms.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="field"><span>Subject</span><select name="subjectId" required><option value="">Select subject</option>{catalog.subjects.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}</select></label>
          <label className="field"><span>Class label</span><input name="label" required placeholder="e.g. CS Year 2 - Section A" /></label></div>
          <div className="roster-picks">{students.map((s) => <label key={s.id}><input type="checkbox" name="studentIds" value={s.id} /> {s.registerNumber} · {s.name}</label>)}</div>
          <button className="primary-button">Create class assignment</button>
        </form>
        <form className="setup-card" onSubmit={updateContacts}><h3>Student and parent contacts</h3><label className="field"><span>Student</span><select name="studentId" required><option value="">Select student</option>{students.map((s) => <option key={s.id} value={s.id}>{s.registerNumber} · {s.name}</option>)}</select></label>
          <label className="field"><span>Student email</span><input type="email" name="email" /></label><label className="field"><span>Parent email</span><input type="email" name="parentEmail" /></label><button className="primary-button">Save contacts</button></form>
      </div>
      <div className="setup-lists"><div><h3>Teachers</h3>{catalog.teachers.map((t) => <p key={t.id}>{t.name} · {t.email}</p>)}</div><div><h3>Class assignments</h3>{catalog.assignments.map((a) => <p key={a.id}>{a.label} · {a.subject} · {a.classroom} · {a.student_count} students</p>)}</div></div>
    </section>
  );
}
