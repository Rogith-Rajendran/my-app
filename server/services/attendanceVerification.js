import { checkLocation } from './location.js';

export function evaluateAttendanceEvidence({ location, classroom, wifiOk, bluetoothOk, duplicate = false }) {
  const gps = checkLocation(location, classroom);
  const proximityConfigured = Boolean(classroom.wifi_required || classroom.bluetooth_required);
  const checks = {
    identity: 'VERIFIED',
    device: 'VERIFIED',
    qr: 'VERIFIED',
    session: 'VERIFIED',
    location: gps.reason,
    distanceMeters: gps.distanceMeters ?? null,
    accuracyMeters: Number.isFinite(location?.accuracy) ? Math.round(location.accuracy) : null,
    wifi: classroom.wifi_required ? (wifiOk ? 'VERIFIED' : 'WIFI_NOT_VERIFIED') : 'NOT_REQUIRED',
    bluetooth: classroom.bluetooth_required ? (bluetoothOk ? 'VERIFIED' : 'BLUETOOTH_NOT_VERIFIED') : 'NOT_REQUIRED',
  };
  if (duplicate) return { status: 'DUPLICATE', recordStatus: null, reason: 'DUPLICATE_ATTENDANCE', checks };
  if (gps.reason === 'OUTSIDE_CLASSROOM_RADIUS') return { status: 'REJECTED', recordStatus: null, reason: gps.reason, checks };
  if (!proximityConfigured) return { status: 'REVIEW_REQUIRED', recordStatus: 'REVIEW_REQUIRED', reason: 'PROXIMITY_INTEGRATION_NOT_CONFIGURED', checks };
  if (!gps.ok) return { status: gps.reason === 'LOCATION_UNAVAILABLE' ? 'LOCATION_UNAVAILABLE' : 'REVIEW_REQUIRED', recordStatus: 'REVIEW_REQUIRED', reason: gps.reason, checks };
  if (!wifiOk) return { status: 'WIFI_NOT_VERIFIED', recordStatus: 'REVIEW_REQUIRED', reason: 'WIFI_NOT_VERIFIED', checks };
  if (!bluetoothOk) return { status: 'BLUETOOTH_NOT_VERIFIED', recordStatus: 'REVIEW_REQUIRED', reason: 'BLUETOOTH_NOT_VERIFIED', checks };
  return { status: 'VERIFIED', recordStatus: 'PRESENT', reason: 'ALL_CHECKS_PASSED', checks };
}
