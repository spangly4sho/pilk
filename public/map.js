/**
 * Store map. Leaflet + OpenStreetMap tiles load from a CDN on first use; when
 * offline the map stays hidden and the store list still works.
 */
const LEAFLET = {
  css: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  cssIntegrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
  js: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  jsIntegrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=',
};

let leafletPromise = null;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  leafletPromise ??= new Promise((resolve, reject) => {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: LEAFLET.css, integrity: LEAFLET.cssIntegrity, crossOrigin: '' });
    const script = Object.assign(document.createElement('script'), { src: LEAFLET.js, integrity: LEAFLET.jsIntegrity, crossOrigin: '' });
    const timer = setTimeout(() => reject(new Error('Map library timed out')), 10000);
    script.onload = () => {
      clearTimeout(timer);
      window.L ? resolve(window.L) : reject(new Error('Map library failed to load'));
    };
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Map library unavailable'));
    };
    document.head.append(link, script);
  }).catch((err) => {
    leafletPromise = null; // allow a retry on the next search
    throw err;
  });
  return leafletPromise;
}

export function createStoreMap(container, { onSelect } = {}) {
  let map = null;
  let layer = null;
  const markers = new Map();
  let activeId = null;

  function pinIcon(L, label, active) {
    return L.divIcon({
      className: '',
      html: `<div class="map-pin${active ? ' is-active' : ''}">${Number(label)}</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
      popupAnchor: [0, -14],
    });
  }

  return {
    /** Draw stores; resolves false if the map can't be shown. */
    async show({ center, stores, popupFor }) {
      let L;
      try {
        L = await loadLeaflet();
      } catch {
        container.hidden = true;
        return false;
      }
      container.hidden = false;
      if (!map) {
        map = L.map(container, { scrollWheelZoom: false });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
        layer = L.layerGroup().addTo(map);
      }
      map.invalidateSize();
      layer.clearLayers();
      markers.clear();

      const points = [];
      if (center && Number.isFinite(center.lat)) {
        const you = L.marker([center.lat, center.lng], {
          icon: L.divIcon({ className: '', html: '<div class="map-you"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }),
          keyboard: false,
          zIndexOffset: -100,
        });
        you.bindTooltip(center.label || 'Search center');
        layer.addLayer(you);
        points.push([center.lat, center.lng]);
      }
      stores.forEach((store, i) => {
        if (!Number.isFinite(store.lat) || !Number.isFinite(store.lng)) return;
        const marker = L.marker([store.lat, store.lng], {
          icon: pinIcon(L, i + 1, store.id === activeId),
          title: store.name,
          riseOnHover: true,
        });
        marker._pilkLabel = i + 1;
        marker.bindPopup(popupFor(store)); // a DOM node, so store names are never parsed as HTML
        marker.on('click', () => onSelect?.(store.id));
        layer.addLayer(marker);
        markers.set(store.id, marker);
        points.push([store.lat, store.lng]);
      });

      if (points.length === 1) map.setView(points[0], 13);
      else if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [32, 32], maxZoom: 14 });
      return true;
    },

    setActive(id) {
      activeId = id;
      if (!window.L) return;
      for (const [storeId, marker] of markers) {
        marker.setIcon(pinIcon(window.L, marker._pilkLabel, storeId === id));
        marker.setZIndexOffset(storeId === id ? 1000 : 0);
      }
    },

    focus(id) {
      const marker = markers.get(id);
      if (!map || !marker) return;
      map.setView(marker.getLatLng(), Math.max(map.getZoom(), 13), { animate: true });
      marker.openPopup();
    },

    get available() {
      return Boolean(map) && !container.hidden;
    },
  };
}
