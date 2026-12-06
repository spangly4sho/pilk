import { typicalScope, typicalServing } from '/shared/benchmark.js';
import { BASE_BLEND, MILK_TYPES, PEPSI_TYPES, getMilkType, getPepsiType } from '/shared/catalog.js';
import { blendKey, generateNames } from '/shared/names.js';
import {
  RATIO_PRESETS,
  formatOz,
  formatPerOz,
  formatRatio,
  formatUsd,
  parseRatio,
  priceSummary,
  ratioShares,
  simplifyRatio,
} from '/shared/pricing.js';
import { createPilkGlass } from '/glass.js';
import { createStoreMap } from '/map.js';

const $ = (id) => document.getElementById(id);

const state = {
  status: null,
  pepsiType: BASE_BLEND.pepsi,
  milkType: BASE_BLEND.milk,
  ratio: { pepsi: 3, milk: 1 },
  servingOz: 12,
  location: { zip: '', lat: null, lng: null },
  radiusMiles: 10,
  customNames: {},
  nameSeed: 0,
  results: null,
  activeStoreId: null,
  searching: false,
  searchSeq: 0,
  averages: null, // government (BLS) average prices for the current region
  averagesZip: null,
  averagesSeq: 0,
};

const storeMap = createStoreMap($('map'), { onSelect: (id) => selectStore(id, 'map') });
const glass = createPilkGlass($('glass'), { onStatus: (text) => ($('slosh-status').textContent = text) });

/* ---------------- helpers ---------------- */

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer;
function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 4000);
}

function setStatus(message, isError = false) {
  const el = $('store-status');
  el.textContent = message;
  el.classList.toggle('error', isError);
}

const hasCoords = (loc) => Number.isFinite(loc.lat) && Number.isFinite(loc.lng);
const canSearch = () => Boolean(state.location.zip) || hasCoords(state.location) || state.status?.provider.requiresLocation === false;

/* ---------------- config persistence ---------------- */

let pendingPatch = {};
let saveTimer;

function saveConfig(patch, delay = 400) {
  for (const [key, value] of Object.entries(patch)) {
    pendingPatch[key] = key === 'customNames' ? { ...pendingPatch.customNames, ...value } : value;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushConfig, delay);
}

async function flushConfig({ keepalive = false } = {}) {
  clearTimeout(saveTimer);
  const patch = pendingPatch;
  pendingPatch = {};
  if (Object.keys(patch).length === 0) return;
  try {
    await api('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
      keepalive,
    });
  } catch (err) {
    showToast(`Couldn't save settings: ${err.message}`);
  }
}

/* ---------------- rendering: provider ---------------- */

function renderProvider() {
  const badge = $('provider-badge');
  const provider = state.status?.provider;
  if (!provider) return;
  badge.hidden = false;
  badge.textContent = provider.isDemo ? 'Demo data' : 'Live · Kroger';
  badge.className = `chip-status ${provider.isDemo ? 'is-demo' : 'is-live'}`;
  const notice = $('notice');
  notice.hidden = !provider.isDemo;
  notice.replaceChildren(
    state.status.notice ?? '',
    provider.isDemo ? h('button', { type: 'button', class: 'link-btn', onclick: openSources }, 'Add a free Kroger key for live data') : null,
  );
}

/* ---------------- data sources (API keys) ---------------- */

const KEY_UI = {
  kroger: { name: 'Kroger', form: 'kroger-form', state: 'kroger-state', msg: 'kroger-msg', remove: 'kroger-remove', inputs: ['kroger-id', 'kroger-secret'], envVars: 'KROGER_CLIENT_ID and KROGER_CLIENT_SECRET environment variables' },
  serpapi: { name: 'SerpApi', form: 'serpapi-form', state: 'serpapi-state', msg: 'serpapi-msg', remove: 'serpapi-remove', inputs: ['serpapi-key'], envVars: 'SERPAPI_API_KEY environment variable' },
};

function setKeyMessage(service, text, kind) {
  const el = $(KEY_UI[service].msg);
  el.textContent = text ?? '';
  el.className = `key-msg${kind ? ` is-${kind}` : ''}`;
}

function resetRemoveButton(service) {
  const button = $(KEY_UI[service].remove);
  delete button.dataset.confirm;
  button.textContent = service === 'kroger' ? 'Remove keys' : 'Remove key';
}

/** Show which keys are saved. `keys` is the /api/keys response (no secrets in it). */
function renderKeys(keys) {
  $('config-path').textContent = keys.file;
  $('sources-readonly').hidden = keys.canEdit;
  for (const [service, ui] of Object.entries(KEY_UI)) {
    const status = keys[service];
    const fromEnv = status.source === 'env';
    const locked = !keys.canEdit || fromEnv;
    const live = service === 'kroger' && keys.provider.id === 'kroger';
    const badge = $(ui.state);
    badge.textContent = status.configured ? `${live ? 'Connected' : 'Saved'}${status.hint ? ` · ${status.hint}` : ''}` : 'Not connected';
    badge.className = `badge ${status.configured ? 'badge-good' : 'badge-neutral'}`;
    for (const id of ui.inputs) {
      $(id).disabled = locked;
      $(id).placeholder = status.configured ? 'Saved · enter a new one to replace it' : '';
    }
    $(ui.form).querySelector('[type="submit"]').disabled = locked;
    $(ui.remove).hidden = !status.configured || locked;
    resetRemoveButton(service);
    if (fromEnv) setKeyMessage(service, `Set by the ${ui.envVars}, so it can't be changed here.`);
  }
}

async function openSources() {
  const dialog = $('sources-dialog');
  for (const service of Object.keys(KEY_UI)) setKeyMessage(service, '');
  if (!dialog.open) dialog.showModal();
  try {
    renderKeys(await api('/api/keys'));
  } catch (err) {
    setKeyMessage('kroger', `Couldn't load your saved keys: ${err.message}`, 'error');
  }
}

/** After keys change, switch to the new data source and search again if it changed. */
async function refreshProvider() {
  const before = state.status?.provider.id;
  state.status = await api('/api/status');
  renderProvider();
  if (state.status.provider.id === before) return;
  state.results = null;
  renderPrice();
  if (canSearch()) return search();
  renderStores();
  setStatus('Enter a ZIP code or use your location to find stores.');
}

async function submitKeys(service, payload) {
  const ui = KEY_UI[service];
  const button = $(ui.form).querySelector('[type="submit"]');
  const removing = payload[service] === null;
  button.disabled = true;
  setKeyMessage(service, removing ? 'Removing…' : `Checking with ${ui.name}…`);
  try {
    const keys = await api('/api/keys', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    for (const id of ui.inputs) $(id).value = '';
    renderKeys(keys);
    let message = keys.message;
    if (service === 'kroger' && !removing) message = 'Connected. Pilk now shows live Kroger prices and stock.';
    if (service === 'serpapi' && !removing) {
      const { planName, searchesLeft } = keys.account ?? {};
      message = ['Key works', planName, searchesLeft != null ? `${searchesLeft} searches left` : null].filter(Boolean).join(' · ');
      message += '. Walmart and Target prices are coming in a future update.';
    }
    setKeyMessage(service, message, 'ok');
    await refreshProvider();
  } catch (err) {
    button.disabled = false;
    setKeyMessage(service, err.message, 'error');
  }
}

function bindSources() {
  const dialog = $('sources-dialog');
  $('open-sources').addEventListener('click', openSources);
  $('close-sources').addEventListener('click', () => dialog.close());
  // Close on a click outside the panel (the backdrop).
  dialog.addEventListener('click', (e) => {
    const r = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
  });
  // Don't leave typed secrets sitting in the page.
  dialog.addEventListener('close', () => {
    for (const ui of Object.values(KEY_UI)) for (const id of ui.inputs) $(id).value = '';
  });

  $('kroger-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const clientId = $('kroger-id').value.trim();
    const clientSecret = $('kroger-secret').value.trim();
    if (!clientId || !clientSecret) return setKeyMessage('kroger', 'Enter both the client ID and the client secret.', 'error');
    submitKeys('kroger', { kroger: { clientId, clientSecret } });
  });
  $('serpapi-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const apiKey = $('serpapi-key').value.trim();
    if (!apiKey) return setKeyMessage('serpapi', 'Paste your SerpApi key first.', 'error');
    submitKeys('serpapi', { serpapi: { apiKey } });
  });
  for (const service of Object.keys(KEY_UI)) {
    const button = $(KEY_UI[service].remove);
    button.addEventListener('click', () => {
      if (button.dataset.confirm !== 'yes') {
        button.dataset.confirm = 'yes';
        button.textContent = 'Click again to remove';
        return;
      }
      submitKeys(service, { [service]: null });
    });
  }
}

/* ---------------- rendering: pickers ---------------- */

function renderPickers() {
  const build = (container, types, name, current) =>
    container.replaceChildren(
      ...types.map((type) =>
        h(
          'label',
          { class: 'chip', style: `--swatch: ${type.color}` },
          h('input', { type: 'radio', name, value: type.id, checked: type.id === current }),
          h('span', {}, type.label),
        ),
      ),
    );
  build($('pepsi-picker'), PEPSI_TYPES, 'pepsi', state.pepsiType);
  build($('milk-picker'), MILK_TYPES, 'milk', state.milkType);
}

/* ---------------- rendering: name ---------------- */

function renderName() {
  const names = generateNames(state.pepsiType, state.milkType, { seed: state.nameSeed, count: 5 });
  const custom = state.customNames[names.key];
  const shown = custom || names.primary;

  const title = $('blend-name');
  if (title.textContent !== shown) {
    title.textContent = shown;
    // Replay the entrance so a new name eases in.
    title.classList.remove('is-changing');
    void title.offsetWidth;
    title.classList.add('is-changing');
  }
  let sub = names.isBase ? `The original · ${names.ingredients}` : names.ingredients;
  if (!names.isBase && names.descriptive !== shown) sub += ` · a.k.a. ${names.descriptive}`;
  $('blend-sub').textContent = sub;
  document.title = shown === 'Pilk' ? 'Pilk' : `${shown} · Pilk`;

  const ideas = [];
  if (custom) ideas.push(names.primary);
  if (names.descriptive !== names.primary) ideas.push(names.descriptive);
  ideas.push(...names.alternatives);
  $('name-alts').replaceChildren(
    ...[...new Set(ideas)].map((idea) =>
      h(
        'button',
        {
          type: 'button',
          class: 'name-alt',
          'aria-pressed': String(idea === shown),
          onclick: () => setCustomName(idea === names.primary ? null : idea),
        },
        idea,
      ),
    ),
  );
  $('reset-name').hidden = !custom;
}

function setCustomName(name) {
  const key = blendKey(state.pepsiType, state.milkType);
  if (name) state.customNames[key] = name;
  else delete state.customNames[key];
  saveConfig({ customNames: { [key]: name || null } }, 0);
  renderName();
}

/* ---------------- rendering: ratio ---------------- */

function renderPresets() {
  $('ratio-presets').replaceChildren(
    ...RATIO_PRESETS.map((preset) =>
      h('button', { type: 'button', class: 'preset', 'data-ratio': preset, onclick: () => setRatio(parseRatio(preset)) }, preset),
    ),
  );
}

/** Pour the current blend into the animated glass. `swirl` is for an ingredient swap. */
function renderGlass({ swirl = false } = {}) {
  const shares = ratioShares(state.ratio);
  const pepsi = getPepsiType(state.pepsiType);
  const milk = getMilkType(state.milkType);
  glass.set({ milkShare: shares.milk * 100, pepsiColor: pepsi.color, milkColor: milk.color, fizz: pepsi.fizz }, { swirl });
  $('glass').setAttribute('aria-label', `Glass of ${Math.round(shares.pepsi * 100)}% ${pepsi.label} and ${Math.round(shares.milk * 100)}% ${milk.label.toLowerCase()}`);
}

function renderRatio(source) {
  const shares = ratioShares(state.ratio);
  if (source !== 'inputs') {
    $('ratio-pepsi').value = state.ratio.pepsi;
    $('ratio-milk').value = state.ratio.milk;
  }
  $('ratio-pepsi').removeAttribute('aria-invalid');
  $('ratio-milk').removeAttribute('aria-invalid');
  if (source !== 'slider') $('milk-share').value = Math.round(shares.milk * 100);
  $('milk-share-out').textContent = `${Math.round(shares.milk * 100)}%`;
  $('serving').value = state.servingOz;

  const current = formatRatio(simplifyRatio(state.ratio));
  for (const btn of $('ratio-presets').children) btn.setAttribute('aria-pressed', String(btn.dataset.ratio === current));

  renderGlass();

  const pepsiOz = state.servingOz * shares.pepsi;
  const milkOz = state.servingOz * shares.milk;
  $('pour-line').textContent = `Pour ${formatOz(pepsiOz)} ${getPepsiType(state.pepsiType).label} + ${formatOz(milkOz)} ${getMilkType(state.milkType).label.toLowerCase()}.`;
}

function setRatio(ratio, source) {
  if (!ratio) return;
  state.ratio = ratio;
  renderRatio(source);
  renderPrice();
  renderStoreList();
  saveConfig({ ratio });
}

/* ---------------- rendering: price ---------------- */

function stat(label, value, note) {
  return h('div', { class: 'stat' }, h('dt', {}, label), h('dd', {}, value, note ? h('small', {}, note) : null));
}

/** replaceChildren, skipping empty slots (replaceChildren would print null as text). */
const fill = (el, ...nodes) => el.replaceChildren(...nodes.filter(Boolean));

/** Big price, per-ounce line, stats and the Pepsi/milk cost split. */
function priceBlock({ total, perOz, pepsiCost, milkCost, pepsiOz, milkOz }, stats) {
  const pepsi = getPepsiType(state.pepsiType);
  const milk = getMilkType(state.milkType);
  const pepsiPct = total > 0 ? (pepsiCost / total) * 100 : 50;
  return [
    h(
      'div',
      { class: 'price-head' },
      h('p', { class: 'price-big' }, formatUsd(total)),
      h('p', { class: 'price-unit' }, `per ${state.servingOz} fl oz serving · ${formatPerOz(perOz)}`),
    ),
    h('dl', { class: 'stat-grid' }, ...stats),
    h(
      'div',
      { class: 'split' },
      h(
        'div',
        { class: 'split-bar', role: 'img', 'aria-label': `Pepsi is ${Math.round(pepsiPct)}% of the cost` },
        h('span', { style: `width:${pepsiPct}%; background:${pepsi.color}` }),
        h('span', { style: `width:${100 - pepsiPct}%; background:${milk.color}` }),
      ),
      h(
        'div',
        { class: 'split-legend' },
        h('span', {}, h('span', { class: 'key', style: `background:${pepsi.color}` }), `Pepsi ${formatOz(pepsiOz)} ${formatUsd(pepsiCost)}`),
        h('span', {}, h('span', { class: 'key', style: `background:${milk.color}` }), `Milk ${formatOz(milkOz)} ${formatUsd(milkCost)}`),
      ),
    ),
  ];
}

function priceItemStat(item) {
  return stat(item.label, `${formatUsd(item.price)} / ${item.unit}`, `${item.areaLabel} avg · ${item.periodLabel}`);
}

function blsLink() {
  const source = state.averages?.source;
  return h('a', { href: source?.url ?? 'https://www.bls.gov/cpi/factsheets/average-prices.htm', target: '_blank', rel: 'noopener noreferrer' }, 'U.S. Bureau of Labor Statistics');
}

function comparison(price, typical) {
  const pct = Math.round(((price - typical) / typical) * 100);
  return pct === 0 ? 'about the same as' : `${Math.abs(pct)}% ${pct > 0 ? 'above' : 'below'}`;
}

function renderPrice() {
  const body = $('price-body');
  const scope = $('price-scope');
  const pepsi = getPepsiType(state.pepsiType);
  const milk = getMilkType(state.milkType);
  const isDemo = state.status?.provider.isDemo !== false;
  const summary = state.results ? priceSummary(state.results.stores, state.ratio, state.servingOz) : null;
  const typical = typicalServing(state.averages, state.pepsiType, state.milkType, state.ratio, state.servingOz);
  const hasTypical = Boolean(typical && !typical.unavailable);
  const noBlsMilk = typical?.unavailable
    ? h('p', { class: 'price-note' }, `There's no government average for ${milk.label.toLowerCase()}: BLS only tracks plain dairy milk.`)
    : null;
  const storeStats = (s) => [
    stat('Lowest', formatUsd(s.low), s.count > 1 ? s.cheapest.name : null),
    stat('Highest', formatUsd(s.high)),
    stat('Per gallon', formatUsd(s.perOz * 128)),
  ];
  const noneInStock =
    state.results && !summary
      ? h('p', { class: 'price-note' }, `None of the ${state.results.checked} stores checked have both ${pepsi.label} and ${milk.label.toLowerCase()} in stock. Try a wider radius or another blend.`)
      : null;

  // Live store prices lead; the government average is shown for comparison.
  if (summary && !isDemo) {
    scope.textContent = `${summary.count} store${summary.count === 1 ? '' : 's'} · ${formatRatio(state.ratio)}`;
    fill(
      body,
      ...priceBlock({ ...summary, total: summary.average }, storeStats(summary)),
      hasTypical
        ? h(
            'p',
            { class: 'price-note' },
            `That's ${comparison(summary.average, typical.total)} the typical ${formatUsd(typical.total)} (${typicalScope(typical)}) from `,
            blsLink(),
            ' average retail prices.',
          )
        : noBlsMilk,
    );
    return;
  }

  // Demo stores are simulated, so real government averages lead when BLS covers the blend.
  if (hasTypical) {
    scope.textContent = `${typicalScope(typical)} · ${formatRatio(state.ratio)}`;
    fill(
      body,
      ...priceBlock(typical, [priceItemStat(typical.pepsi), priceItemStat(typical.milk), stat('Per gallon', formatUsd(typical.perOz * 128))]),
      h(
        'p',
        { class: 'price-note' },
        'Average retail prices from the ',
        blsLink(),
        `. BLS tracks soft drinks in general, not Pepsi by name.${isDemo && state.results ? ' Store prices below are simulated.' : ''}`,
      ),
      noneInStock,
    );
    return;
  }

  if (summary) {
    scope.textContent = `${summary.count} ${isDemo ? 'demo ' : ''}store${summary.count === 1 ? '' : 's'} · ${formatRatio(state.ratio)}`;
    fill(body, ...priceBlock({ ...summary, total: summary.average }, storeStats(summary)), noBlsMilk);
    return;
  }

  scope.textContent = '';
  const waiting = state.searching ? 'Checking shelves at nearby stores…' : 'Find stores to see what your Pilk costs.';
  fill(body, noneInStock ?? h('p', { class: 'muted' }, waiting), noBlsMilk);
}

/** Load government average prices for the saved ZIP's region (US-wide without a ZIP). */
async function loadAverages() {
  const zip = hasCoords(state.location) ? '' : state.location.zip || '';
  if (state.averages && state.averagesZip === zip) return;
  const seq = ++state.averagesSeq;
  try {
    const data = await api(`/api/averages${zip ? `?zip=${zip}` : ''}`);
    if (seq !== state.averagesSeq) return;
    state.averages = data;
    state.averagesZip = zip;
  } catch {
    if (seq !== state.averagesSeq) return;
    state.averages = null; // the price card falls back to store prices
  }
  renderPrice();
}

/* ---------------- rendering: stores ---------------- */

function stockBadge(stock) {
  if (stock === 'high') return h('span', { class: 'badge badge-good' }, 'In stock');
  if (stock === 'low') return h('span', { class: 'badge badge-warn' }, 'Low stock');
  return h('span', { class: 'badge badge-neutral' }, 'Stock not reported');
}

function productName(product) {
  const brand = product.brand?.trim();
  if (!brand || product.description.toLowerCase().includes(brand.toLowerCase())) return product.description;
  return `${brand} ${product.description}`;
}

function itemLine(product, type) {
  return h(
    'li',
    {},
    h(
      'span',
      { class: 'item-line' },
      h('span', { class: 'key', style: `background:${type.color}`, 'aria-hidden': 'true' }),
      h('span', {}, productName(product), ' ', h('span', { class: 'item-meta' }, `· ${product.size} · ${formatUsd(product.price)} (${formatPerOz(product.unitPrice)})`)),
    ),
    h('span', { class: 'item-badges' }, product.onSale ? h('span', { class: 'badge badge-sale' }, 'Sale') : null, stockBadge(product.stock)),
  );
}

function addressLine(store) {
  const { line1, city, state: st } = store.address ?? {};
  return [line1, [city, st].filter(Boolean).join(', ')].filter(Boolean).join(', ');
}

function directionsUrl(store) {
  const params = new URLSearchParams({ api: '1' });
  if (Number.isFinite(store.lat)) params.set('destination', `${store.lat},${store.lng}`);
  else params.set('destination', `${store.name}, ${addressLine(store)}`);
  return `https://www.google.com/maps/dir/?${params}`;
}

function northEastIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M7 17L17 7M9 7h8v8');
  svg.append(path);
  return svg;
}

function storesWithBoth() {
  return (state.results?.stores ?? []).filter((s) => s.hasBoth);
}

function renderStoreList() {
  const list = $('store-list');
  if (!state.results) {
    list.replaceChildren();
    return;
  }
  const stores = storesWithBoth();
  const summary = priceSummary(stores, state.ratio, state.servingOz);
  if (stores.length === 0) {
    list.replaceChildren(h('li', { class: 'empty' }, 'No nearby store has both ingredients in stock right now.'));
    return;
  }
  list.replaceChildren(
    ...stores.map((store, i) => {
      const isCheapest = summary && summary.count > 1 && summary.cheapest.id === store.id;
      return h(
        'li',
        {
          class: `store${store.id === state.activeStoreId ? ' is-active' : ''}`,
          'data-id': store.id,
          onclick: (e) => {
            if (!e.target.closest('a, button')) selectStore(store.id, 'list');
          },
        },
        h(
          'div',
          { class: 'store-head' },
          h('span', { class: 'pin', 'aria-hidden': 'true' }, i + 1),
          h('div', {}, h('h3', {}, store.name), h('p', { class: 'store-addr' }, addressLine(store))),
          h(
            'div',
            { class: `store-price${isCheapest ? ' is-lowest' : ''}` },
            h('strong', {}, formatUsd(summary?.byStore[store.id])),
            h('span', {}, isCheapest ? 'lowest' : 'per serving'),
          ),
        ),
        h('ul', { class: 'store-items' }, itemLine(store.pepsi.best, getPepsiType(state.pepsiType)), itemLine(store.milk.best, getMilkType(state.milkType))),
        h(
          'div',
          { class: 'store-foot' },
          store.distanceMiles != null ? h('span', {}, `${store.distanceMiles} mi away`) : null,
          storeMap.available ? h('button', { type: 'button', class: 'link-btn', onclick: () => selectStore(store.id, 'list') }, 'Show on map') : null,
          h('a', { href: directionsUrl(store), target: '_blank', rel: 'noopener noreferrer' }, 'Directions', northEastIcon()),
        ),
      );
    }),
  );
}

function renderMissing() {
  const details = $('missing');
  const missing = (state.results?.stores ?? []).filter((s) => !s.hasBoth);
  if (missing.length === 0) {
    details.hidden = true;
    return;
  }
  const pepsi = getPepsiType(state.pepsiType).label;
  const milk = getMilkType(state.milkType).label.toLowerCase();
  details.hidden = false;
  details.querySelector('summary').textContent = `${missing.length} store${missing.length === 1 ? '' : 's'} missing an ingredient`;
  $('missing-list').replaceChildren(
    ...missing.map((store) => {
      const lacks = store.error
        ? `couldn't check (${store.error})`
        : [!store.pepsi.best && pepsi, !store.milk.best && milk].filter(Boolean).join(' or ') + ' not in stock';
      return h('li', {}, h('strong', {}, store.name), store.distanceMiles != null ? ` (${store.distanceMiles} mi)` : '', ` — ${lacks}`);
    }),
  );
}

async function renderStores() {
  renderStoreList();
  renderMissing();
  const layout = document.querySelector('.stores-layout');
  if (!state.results) {
    layout.classList.remove('has-map');
    $('map').hidden = true;
    return;
  }

  const res = state.results;
  const pepsi = getPepsiType(state.pepsiType).label;
  const milk = getMilkType(state.milkType).label.toLowerCase();
  const near = res.center?.label && res.center.label !== 'Stores near you' ? ` near ${res.center.label}` : '';
  setStatus(
    res.checked === 0
      ? `No stores found${near}. Try a wider radius.`
      : `${res.withBoth} of ${res.checked} store${res.checked === 1 ? '' : 's'}${near} have ${pepsi} and ${milk} in stock.`,
  );

  const stores = storesWithBoth();
  const summary = priceSummary(stores, state.ratio, state.servingOz);
  // Lay out the map column before Leaflet measures it, so fitBounds uses the real size.
  layout.classList.toggle('has-map', stores.length > 0);
  $('map').hidden = stores.length === 0;
  if (stores.length === 0) return;
  const shown = await storeMap.show({
    center: res.center,
    stores,
    popupFor: (store) =>
      h('div', {}, h('strong', {}, store.name), h('br'), `${formatUsd(summary?.byStore[store.id])} per serving`, h('br'), h('small', {}, addressLine(store))),
  });
  if (!shown) {
    layout.classList.remove('has-map');
    $('map').hidden = true;
  }
  renderStoreList(); // adds "Show on map" links once the map is ready
}

function selectStore(id, source) {
  state.activeStoreId = id;
  for (const el of $('store-list').querySelectorAll('.store')) el.classList.toggle('is-active', el.dataset.id === id);
  storeMap.setActive(id);
  if (source === 'list') storeMap.focus(id);
  if (source === 'map') {
    const el = $('store-list').querySelector(`[data-id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

/* ---------------- searching ---------------- */

async function search() {
  const seq = ++state.searchSeq;
  state.searching = true;
  state.results = null;
  state.activeStoreId = null;
  const button = $('location-form').querySelector('[type="submit"]');
  button.disabled = true;
  setStatus('Checking shelves at nearby stores…');
  renderPrice();
  renderStoreList();
  renderMissing();

  const params = new URLSearchParams({ pepsi: state.pepsiType, milk: state.milkType, radius: String(state.radiusMiles) });
  if (hasCoords(state.location)) {
    params.set('lat', state.location.lat);
    params.set('lng', state.location.lng);
  } else if (state.location.zip) {
    params.set('zip', state.location.zip);
  }

  try {
    const results = await api(`/api/stores?${params}`);
    if (seq !== state.searchSeq) return;
    state.results = results;
  } catch (err) {
    if (seq !== state.searchSeq) return;
    state.results = null;
    setStatus(err.message, true);
  }
  state.searching = false;
  button.disabled = false;
  renderPrice();
  await renderStores();
}

/* ---------------- events ---------------- */

function onBlendChange() {
  state.nameSeed = 0;
  renderName();
  renderRatio();
  renderGlass({ swirl: true });
  saveConfig({ pepsiType: state.pepsiType, milkType: state.milkType }, 0);
  if (canSearch()) search();
  else renderPrice();
}

function bindEvents() {
  $('pepsi-picker').addEventListener('change', (e) => {
    state.pepsiType = e.target.value;
    onBlendChange();
  });
  $('milk-picker').addEventListener('change', (e) => {
    state.milkType = e.target.value;
    onBlendChange();
  });

  $('shuffle-names').addEventListener('click', () => {
    state.nameSeed += 1;
    renderName();
  });
  $('custom-name-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('custom-name');
    const name = input.value.replace(/\s+/g, ' ').trim();
    if (!name) return;
    setCustomName(name);
    input.value = '';
    showToast(`Saved “${name}”`);
  });
  $('reset-name').addEventListener('click', () => setCustomName(null));

  const onPartsInput = () => {
    const ratio = parseRatio({ pepsi: $('ratio-pepsi').valueAsNumber, milk: $('ratio-milk').valueAsNumber });
    if (ratio) setRatio(ratio, 'inputs');
    else {
      $('ratio-pepsi').setAttribute('aria-invalid', 'true');
      $('ratio-milk').setAttribute('aria-invalid', 'true');
    }
  };
  $('ratio-pepsi').addEventListener('input', onPartsInput);
  $('ratio-milk').addEventListener('input', onPartsInput);
  $('milk-share').addEventListener('input', (e) => {
    const milk = Number(e.target.value);
    setRatio(simplifyRatio({ pepsi: 100 - milk, milk }), 'slider');
  });
  $('serving').addEventListener('input', (e) => {
    const oz = e.target.valueAsNumber;
    if (!(oz >= 1 && oz <= 128)) return;
    state.servingOz = oz;
    renderRatio('serving');
    renderPrice();
    renderStoreList();
    saveConfig({ servingOz: oz });
  });

  $('location-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const zip = $('zip').value.trim();
    if (zip && !/^\d{5}$/.test(zip)) {
      setStatus('ZIP code must be 5 digits.', true);
      return;
    }
    if (zip) state.location = { zip, lat: null, lng: null };
    if (!canSearch()) {
      setStatus('Enter a ZIP code or use your location.', true);
      return;
    }
    saveConfig({ location: state.location, radiusMiles: state.radiusMiles }, 0);
    loadAverages();
    search();
  });

  $('use-location').addEventListener('click', () => {
    if (!navigator.geolocation) {
      showToast('Your browser does not share location. Enter a ZIP code instead.');
      return;
    }
    const button = $('use-location');
    button.disabled = true;
    setStatus('Finding your location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        button.disabled = false;
        const round = (n) => Math.round(n * 1000) / 1000;
        state.location = { zip: '', lat: round(pos.coords.latitude), lng: round(pos.coords.longitude) };
        $('zip').value = '';
        $('zip').placeholder = 'Using your location';
        saveConfig({ location: state.location }, 0);
        loadAverages(); // no ZIP, so this is the US-wide average
        search();
      },
      (err) => {
        button.disabled = false;
        setStatus(`Couldn't get your location (${err.message}). Enter a ZIP code instead.`, true);
      },
      { timeout: 15000, maximumAge: 10 * 60 * 1000 },
    );
  });

  $('radius').addEventListener('change', (e) => {
    state.radiusMiles = Number(e.target.value);
    saveConfig({ radiusMiles: state.radiusMiles }, 0);
    if (canSearch()) search();
  });

  bindSources();
  window.addEventListener('pagehide', () => flushConfig({ keepalive: true }));
}

/* ---------------- start ---------------- */

async function init() {
  bindEvents();
  try {
    const [status, config] = await Promise.all([api('/api/status'), api('/api/config')]);
    state.status = status;
    for (const key of ['pepsiType', 'milkType', 'ratio', 'servingOz', 'location', 'radiusMiles', 'customNames']) {
      if (config[key] !== undefined) state[key] = config[key];
    }
  } catch (err) {
    showToast(`Couldn't reach the Pilk server: ${err.message}`);
  }

  if (!getPepsiType(state.pepsiType)) state.pepsiType = BASE_BLEND.pepsi;
  if (!getMilkType(state.milkType)) state.milkType = BASE_BLEND.milk;

  renderProvider();
  renderPickers();
  renderPresets();
  renderName();
  renderRatio();
  renderPrice();

  $('zip').value = state.location.zip ?? '';
  if (hasCoords(state.location)) $('zip').placeholder = 'Using your location';
  const radius = $('radius');
  if (![...radius.options].some((o) => Number(o.value) === state.radiusMiles)) {
    radius.append(h('option', { value: state.radiusMiles }, `${state.radiusMiles} miles`));
  }
  radius.value = String(state.radiusMiles);

  loadAverages();
  if (canSearch()) search();
  else setStatus('Enter a ZIP code or use your location to find stores.');
}

init();
