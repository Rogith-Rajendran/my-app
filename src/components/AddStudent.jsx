import { useState } from 'react';

const initialForm = { name: '', registerNumber: '', department: '', year: '', email: '', parentEmail: '' };

export default function AddStudent({ onAdd }) {
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function update(event) {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
    if (error) setError('');
  }

  async function submit(event) {
    event.preventDefault();
    const student = {
      name: form.name.trim(),
      registerNumber: form.registerNumber.trim(),
      department: form.department.trim(),
      year: form.year,
      email: form.email.trim() || null,
      parentEmail: form.parentEmail.trim() || null,
    };
    if (!student.name || !student.registerNumber || !student.department || !student.year) {
      setError('Complete the name, register number, department, and year fields.');
      return;
    }
    setBusy(true);
    try {
      await onAdd(student);
    } catch (submitError) {
      setError(submitError.message || 'Could not add this student.');
      return;
    } finally {
      setBusy(false);
    }
    setForm(initialForm);
    setError('');
  }

  return (
    <section className="panel add-panel" aria-labelledby="add-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">STUDENT DIRECTORY</p>
          <h2 id="add-heading">Add a student</h2>
        </div>
        <span className="heading-icon" aria-hidden="true">＋</span>
      </div>
      <form onSubmit={submit} noValidate>
        <div className="form-grid">
          <label className="field">
            <span>Student name</span>
            <input name="name" value={form.name} onChange={update} placeholder="e.g. Aisha Patel" autoComplete="name" />
          </label>
          <label className="field">
            <span>Register number</span>
            <input name="registerNumber" value={form.registerNumber} onChange={update} placeholder="e.g. CS2024001" />
          </label>
          <label className="field">
            <span>Department</span>
            <input name="department" value={form.department} onChange={update} placeholder="e.g. Computer Science" />
          </label>
          <label className="field">
            <span>Year</span>
            <select name="year" value={form.year} onChange={update}>
              <option value="">Select year</option>
              <option value="1st Year">1st Year</option>
              <option value="2nd Year">2nd Year</option>
              <option value="3rd Year">3rd Year</option>
              <option value="4th Year">4th Year</option>
            </select>
          </label>
          <label className="field"><span>Student email (optional)</span><input type="email" name="email" value={form.email} onChange={update} placeholder="student@college.edu" autoComplete="email" /></label>
          <label className="field"><span>Parent email (optional)</span><input type="email" name="parentEmail" value={form.parentEmail} onChange={update} placeholder="parent@example.com" /></label>
        </div>
        <div className="form-footer">
          <p className={`form-message ${error ? 'error' : ''}`} role="status">{error || 'Student details are stored securely in PostgreSQL.'}</p>
          <button className="primary-button" type="submit" disabled={busy}><span aria-hidden="true">＋</span> {busy ? 'Adding…' : 'Add student'}</button>
        </div>
      </form>
    </section>
  );
}
