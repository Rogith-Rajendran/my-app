const EARTH_RADIUS_METERS = 6_371_000;

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const rad = (value) => value * Math.PI / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function checkLocation(location, classroom, now = Date.now()) {
  if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)
    || !Number.isFinite(location.accuracy) || !Number.isFinite(location.timestamp)) {
    return { ok: false, status: 'LOCATION_UNAVAILABLE', reason: 'LOCATION_UNAVAILABLE' };
  }
  if (Math.abs(now - location.timestamp) > 60_000) return { ok: false, status: 'REVIEW_REQUIRED', reason: 'STALE_LOCATION' };
  if (location.accuracy < 0 || location.accuracy > classroom.max_gps_accuracy_meters) {
    return { ok: false, status: 'REVIEW_REQUIRED', reason: 'GPS_ACCURACY_INSUFFICIENT' };
  }
  if (classroom.latitude == null || classroom.longitude == null) {
    return { ok: false, status: 'REVIEW_REQUIRED', reason: 'CLASSROOM_LOCATION_NOT_CONFIGURED' };
  }
  const distanceMeters = haversineMeters(location.latitude, location.longitude, classroom.latitude, classroom.longitude);
  if (distanceMeters > classroom.radius_meters) return { ok: false, status: 'REJECTED', reason: 'OUTSIDE_CLASSROOM_RADIUS', distanceMeters: Math.round(distanceMeters) };
  return { ok: true, status: 'VERIFIED', reason: 'LOCATION_VERIFIED', distanceMeters: Math.round(distanceMeters) };
}
