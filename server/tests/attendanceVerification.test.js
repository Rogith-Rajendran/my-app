import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLocation, haversineMeters } from '../services/location.js';
import { evaluateAttendanceEvidence } from '../services/attendanceVerification.js';

const room = { latitude: 12.9716, longitude: 77.5946, radius_meters: 30, max_gps_accuracy_meters: 50,
  wifi_required: true, bluetooth_required: false };
const here = () => ({ latitude: room.latitude, longitude: room.longitude, accuracy: 8, timestamp: Date.now() });

test('Haversine distance is symmetric and zero at the same point', () => {
  assert.equal(haversineMeters(12, 77, 12, 77), 0);
  assert.ok(Math.abs(haversineMeters(12, 77, 12.001, 77) - haversineMeters(12.001, 77, 12, 77)) < 0.001);
});

test('location rejects outside, stale and inaccurate readings', () => {
  assert.equal(checkLocation(here(), room).ok, true);
  assert.equal(checkLocation({ ...here(), latitude: room.latitude + 0.01 }, room).reason, 'OUTSIDE_CLASSROOM_RADIUS');
  assert.equal(checkLocation({ ...here(), timestamp: Date.now() - 120_000 }, room).reason, 'STALE_LOCATION');
  assert.equal(checkLocation({ ...here(), accuracy: 80 }, room).reason, 'GPS_ACCURACY_INSUFFICIENT');
  assert.equal(checkLocation(null, room).reason, 'LOCATION_UNAVAILABLE');
});

test('automatic attendance needs configured physical-proximity evidence', () => {
  assert.equal(evaluateAttendanceEvidence({ location: here(), classroom: { ...room, wifi_required: false }, wifiOk: true, bluetoothOk: true }).status, 'REVIEW_REQUIRED');
  assert.equal(evaluateAttendanceEvidence({ location: here(), classroom: room, wifiOk: true, bluetoothOk: true }).status, 'VERIFIED');
  assert.equal(evaluateAttendanceEvidence({ location: here(), classroom: room, wifiOk: false, bluetoothOk: true }).status, 'WIFI_NOT_VERIFIED');
  assert.equal(evaluateAttendanceEvidence({ location: here(), classroom: room, wifiOk: true, bluetoothOk: true, duplicate: true }).status, 'DUPLICATE');
  assert.equal(evaluateAttendanceEvidence({ location: { ...here(), latitude: room.latitude + 0.01 }, classroom: room, wifiOk: true, bluetoothOk: true }).status, 'REJECTED');
});
