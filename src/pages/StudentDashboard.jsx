import { useCallback, useEffect, useRef, useState } from 'react';
import Header from '../components/Header.jsx';
import { studentApi } from '../services/student.js';
import { createDeviceKey, loadDeviceKey, signDeviceMessage } from '../services/deviceKeys.js';

function readLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition((position) => resolve({
      latitude: position.coords.latitude, longitude: position.coords.longitude,
      accuracy: position.coords.accuracy, timestamp: position.timestamp,
    }), () => resolve(null), { enableHighAccuracy: true, maximumAge: 0, timeout: 12_000 });
  });
}

export default function StudentDashboard({ user, onLogout }) {
  const [device, setDevice] = useState(null);
  const [deviceKeyAvailable, setDeviceKeyAvailable] = useState(null);
  const [history, setHistory] = useState({ records: [], attendancePercentage: 0 });
  const [challenges, setChallenges] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [lastResult, setLastResult] = useState(null);
  const [scannerError, setScannerError] = useState('');
  const scannerRef = useRef(null);
  const scanStarted = useRef(false);

  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([studentApi.device(), studentApi.history(), studentApi.pendingPresence()]);
    if (results[0].status === 'fulfilled') setDevice(results[0].value.device);
    if (results[1].status === 'fulfilled') setHistory(results[1].value);
    if (results[2].status === 'fulfilled') setChallenges(results[2].value.challenges);
    const failed = results.find((r) => r.status === 'rejected');
    if (failed && failed.reason.status !== 401) setError(failed.reason.message);
  }, []);
  useEffect(() => { refresh().catch((e) => setError(e.message)); const timer = setInterval(() => refresh().catch((e) => setError(e.message)), 15_000); return () => clearInterval(timer); }, [refresh]);
  useEffect(() => {
    if (!device) { setDeviceKeyAvailable(null); return; }
    loadDeviceKey(user.studentId).then((key) => setDeviceKeyAvailable(Boolean(key?.privateKey))).catch(() => setDeviceKeyAvailable(false));
  }, [device, user.studentId]);

  const verifyScan = useCallback(async (decoded) => {
    if (scanStarted.current) return;
    scanStarted.current = true;
    setScanning(false);
    try { await scannerRef.current?.clear(); } catch (e) { setScannerError(e.message || 'Camera scanner could not be stopped cleanly.'); }
    setBusy(true); setError(''); setMessage(''); setLastResult(null);
    try {
      let qr;
      try { qr = JSON.parse(decoded); }
      catch { throw new Error('This is not a valid classroom attendance QR code.'); }
      if (qr.v !== 1 || typeof qr.sessionId !== 'string' || typeof qr.token !== 'string') throw new Error('This is not a classroom attendance QR code.');
      const key = await loadDeviceKey(user.studentId);
      if (!device || !key?.privateKey) throw new Error('Register this personal device first. If it was replaced, ask an administrator to revoke the old device.');
      const challenge = await studentApi.begin({ sessionId: qr.sessionId, token: qr.token });
      const signature = await signDeviceMessage(key.privateKey, `attendance-v1|${challenge.challengeId}|${challenge.nonce}|${qr.token}`);
      const location = await readLocation();
      let beaconAssertion;
      if (window.CampusAttendanceNative?.getBeaconAssertion) {
        beaconAssertion = await window.CampusAttendanceNative.getBeaconAssertion({ nonce: challenge.nonce, sessionId: qr.sessionId, studentId: user.studentId });
      }
      const result = await studentApi.submit({ challengeId: challenge.challengeId, nonce: challenge.nonce, token: qr.token, signature, location, beaconAssertion });
      setLastResult(result);
      setMessage(result.message);
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); scanStarted.current = false; }
  }, [device, refresh, user.studentId]);

  useEffect(() => {
    if (!scanning) return undefined;
    setScannerError('');
    let active = true;
    let scanner;
    import('html5-qrcode').then(({ Html5QrcodeScanner }) => {
      if (!active) return;
      scanner = new Html5QrcodeScanner('student-qr-reader', { fps: 8, qrbox: { width: 250, height: 250 }, aspectRatio: 1 }, false);
      scannerRef.current = scanner;
      scanner.render((decoded) => { if (active) void verifyScan(decoded); }, () => {});
    }).catch((e) => { if (active) setScannerError(e.message || 'QR scanner could not be loaded.'); });
    return () => {
      active = false;
      if (scanner) void scanner.clear().catch((e) => console.warn('Could not stop QR scanner:', e.message));
      scannerRef.current = null;
    };
  }, [scanning, verifyScan]);

  async function registerDevice() {
    setBusy(true); setError(''); setMessage('');
    try {
      const pair = await createDeviceKey(user.studentId);
      await studentApi.registerDevice(pair.publicKey);
      setMessage('This browser is registered as your personal device. Keep access to this device key.');
      await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function completePresence(challengeId) {
    setBusy(true); setError('');
    try {
      const key = await loadDeviceKey(user.studentId);
      if (!key?.privateKey) throw new Error('The registered device key is unavailable. Ask an administrator for device replacement approval.');
      const challenge = await studentApi.beginPresence(challengeId);
      const signature = await signDeviceMessage(key.privateKey, `presence-v1|${challenge.challengeId}|${challenge.nonce}`);
      const location = await readLocation();
      let beaconAssertion;
      if (window.CampusAttendanceNative?.getBeaconAssertion) beaconAssertion = await window.CampusAttendanceNative.getBeaconAssertion({ nonce: challenge.nonce, sessionId: challenge.sessionId, studentId: user.studentId });
      const result = await studentApi.completePresence(challengeId, { nonce: challenge.nonce, signature, location, beaconAssertion });
      setLastResult(result); setMessage(result.message); await refresh();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const statusMessage = lastResult && <div className={`verification-result ${lastResult.success ? 'success' : 'review'}`} role="status"><strong>{lastResult.status.replaceAll('_',' ')}</strong><span>{lastResult.message}</span>
    {lastResult.checks && <small>GPS: {lastResult.checks.location} · Wi-Fi: {lastResult.checks.wifi} · Bluetooth: {lastResult.checks.bluetooth}</small>}</div>;

  return <div className="app-shell"><Header user={user} onLogout={onLogout} /><main className="main-content">
    <section className="welcome-row"><div><p className="eyebrow">STUDENT WORKSPACE</p><h2>Hello, {user.name}</h2><p className="welcome-copy">Attendance is recorded only after device, QR and configured classroom checks.</p></div><div className="live-indicator"><span />Attendance {history.attendancePercentage}%</div></section>
    {error && <div className="api-notice" role="alert">{error}</div>}{message && <p className="form-message" role="status">{message}</p>}
    <div className="student-grid">
      <section className="panel student-device"><p className="eyebrow">PERSONAL DEVICE</p><h2>{device ? 'Device registered' : 'Register your device'}</h2><p>{device ? `${device.device_label} · active since ${new Date(device.registered_at).toLocaleDateString()}` : 'One active device is allowed per student. The private signing key stays in this browser’s secure key store.'}</p>
        {!device && <button className="primary-button" disabled={busy} onClick={registerDevice}>{busy ? 'Registering…' : 'Register this device'}</button>}
        {device && deviceKeyAvailable === false && <p className="form-message error">This browser key is unavailable. Ask an administrator to approve device replacement.</p>}
      </section>
      <section className="panel student-scan"><p className="eyebrow">CLASSROOM ATTENDANCE</p><h2>Scan your class QR code</h2><p>Location is requested for this verification event only. A web browser cannot prove Wi-Fi or Bluetooth presence by itself.</p>
        <button className="primary-button" disabled={busy || !device} onClick={() => setScanning((value) => !value)}>{scanning ? 'Stop camera' : 'Open QR scanner'}</button>
        {scanning && <div id="student-qr-reader" className="scanner-container" />}{scannerError && <p className="form-message error">{scannerError}</p>}{statusMessage}
        <div className="integration-note"><strong>Network and beacon checks</strong><span>School Wi-Fi must be attested by the campus controller. Bluetooth requires a compatible campus mobile integration. Without configured proximity evidence, attendance goes to teacher review.</span></div>
      </section>
      {challenges.length > 0 && <section className="panel presence-panel"><p className="eyebrow">PRESENCE CHECK</p><h2>Verify you are still in class</h2>{challenges.map((c) => <div className="presence-request" key={c.id}><span>{c.subject} · {c.classroom} · respond by {new Date(c.expires_at).toLocaleTimeString()}</span><button className="primary-button" disabled={busy} onClick={() => completePresence(c.id)}>Verify now</button></div>)}</section>}
      <section className="panel student-history"><p className="eyebrow">ATTENDANCE HISTORY</p><h2>{history.attendancePercentage}% finalized attendance</h2><div className="table-wrap"><table><thead><tr><th>Date</th><th>Subject</th><th>Class</th><th>Status</th></tr></thead><tbody>{history.records.map((r) => <tr key={r.session_id}><td>{new Date(r.started_at).toLocaleDateString()}</td><td>{r.subject}</td><td>{r.label}</td><td>{r.finalized_at ? r.status.replaceAll('_', ' ') : 'Pending finalization'}</td></tr>)}{history.records.length===0 && <tr><td colSpan="4" className="empty-cell">No attendance history yet.</td></tr>}</tbody></table></div></section>
    </div>
    <footer className="page-footer"><span>Location is collected only during an attendance check</span><span>Contact your administrator to replace a lost device</span></footer>
  </main></div>;
}
