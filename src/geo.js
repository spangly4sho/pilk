const EARTH_RADIUS_MILES = 3958.8;

export function haversineMiles(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(h));
}

/** Point `miles` away from `origin` in direction `bearingDeg`. */
export function offsetPoint(origin, miles, bearingDeg) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const d = miles / EARTH_RADIUS_MILES;
  const brng = rad(bearingDeg);
  const lat1 = rad(origin.lat);
  const lng1 = rad(origin.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
  const lng2 = lng1 + Math.atan2(Math.sin(brng) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lng: deg(lng2) };
}

/**
 * Look up a US ZIP code's approximate centre using the free, keyless
 * zippopotam.us service. Used to measure store distances and to place demo
 * stores. Returns { lat, lng, state, label }, or null when offline or the ZIP is
 * unknown.
 */
export function createZipGeocoder({ fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const cache = new Map();
  return async function geocodeZip(zip) {
    if (!/^\d{5}$/.test(zip ?? '')) return null;
    if (cache.has(zip)) return cache.get(zip);
    let result = null;
    try {
      const res = await fetchImpl(`https://api.zippopotam.us/us/${zip}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) {
        const data = await res.json();
        const place = data.places?.[0];
        const lat = Number(place?.latitude);
        const lng = Number(place?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const state = place['state abbreviation'];
          result = { lat, lng, state, label: `${place['place name']}, ${state} ${zip}` };
        }
      }
    } catch {
      // Offline or timed out: carry on without coordinates.
    }
    if (result) cache.set(zip, result);
    return result;
  };
}
