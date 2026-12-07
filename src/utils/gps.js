export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function requestBrowserGps() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Browser/perangkat tidak mendukung API GPS.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude, accuracy, speed, altitude } = pos.coords;
        const timestampDriftMs = Date.now() - pos.timestamp;
        // Heuristic checks for browser-side mock indicators
        const suspiciousAccuracy = accuracy === 0 || (accuracy === 1 && altitude === null && speed === 0);
        resolve({
          lat: latitude,
          lng: longitude,
          accuracy: accuracy ?? 15,
          isMocked: suspiciousAccuracy,
          timestampDriftMs,
          source: 'BROWSER_GPS',
        });
      },
      (err) => {
        let msg = 'GPS tidak aktif atau izin lokasi ditolak.';
        if (err.code === 1) msg = 'Izin akses GPS ditolak. Harap aktifkan izin lokasi lalu cek ulang.';
        else if (err.code === 2) msg = 'Sinyal GPS tidak tersedia. Pastikan GPS perangkat aktif.';
        else if (err.code === 3) msg = 'Timeout membaca GPS. Silakan cek ulang.';
        reject(new Error(msg));
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 }
    );
  });
}

export function createSimulatedValidGps(sto) {
  const jitterLat = (Math.random() - 0.5) * 0.0004;
  const jitterLng = (Math.random() - 0.5) * 0.0004;
  return {
    lat: Number((sto.lat + jitterLat).toFixed(6)),
    lng: Number((sto.lng + jitterLng).toFixed(6)),
    accuracy: Math.floor(8 + Math.random() * 10),
    isMocked: false,
    timestampDriftMs: 0,
    source: 'SIMULASI_LAPANGAN_VALID',
  };
}

export function createSimulatedFakeGps(sto) {
  return {
    lat: Number((sto.lat + 0.145).toFixed(6)),
    lng: Number((sto.lng + 0.145).toFixed(6)),
    accuracy: 0,
    isMocked: true,
    timestampDriftMs: 0,
    source: 'SIMULASI_FAKE_GPS',
  };
}
