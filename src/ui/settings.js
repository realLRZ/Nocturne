'use strict';
(async function () {
  const api = window.nocturne;
  const $ = (id) => document.getElementById(id);
  const ACCENTS = ['#9B8CFF', '#6FB7FF', '#7FD1A8', '#F2B266', '#FF7A90', '#EDEDED'];
  let s = await api.getSettings();
  const THEMED = ['barColor', 'barOpacity', 'accent', 'radius', 'textColor'];
  const save = (partial) => {
    if (Object.keys(partial).some((k) => THEMED.includes(k))) partial = { ...partial, theme: 'Custom' };
    Object.assign(s, partial); api.saveSettings(partial);
    if ('theme' in partial && typeof paintThemes === 'function') paintThemes();
  };

  $('ver').textContent = 'v' + s.version;
  $('close').addEventListener('click', () => api.closeSettings());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.closeSettings(); });

  function paintAccent() {
    document.documentElement.style.setProperty('--accent', s.accent);
    $('swatches').querySelectorAll('.sw').forEach((b) => { const on = b.dataset.c.toLowerCase() === String(s.accent).toLowerCase(); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  }
  for (const c of ACCENTS) {
    const b = document.createElement('button');
    b.className = 'sw'; b.dataset.c = c; b.style.background = c; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', 'Accent ' + c);
    b.addEventListener('click', () => { save({ accent: c }); paintAccent(); });
    $('swatches').appendChild(b);
  }
  paintAccent();

  const range = (id, fmt, parse) => {
    const el = $(id), val = $(id + 'Val');
    el.value = s[id]; val.textContent = fmt(s[id]);
    el.addEventListener('input', () => { val.textContent = fmt(parse(el.value)); });
    el.addEventListener('change', () => save({ [id]: parse(el.value) }));
  };
  range('barOpacity', (v) => Math.round(v * 100) + '%', Number);
  range('iconSize', (v) => v + 'px', (v) => parseInt(v, 10));
  range('radius', (v) => v + 'px', (v) => parseInt(v, 10));
  const bc = $('barColor'); bc.value = s.barColor || '#000000';
  bc.addEventListener('change', () => save({ barColor: bc.value }));
  $('monitorsNote').textContent = s.monitors > 1 ? `${s.monitors} monitors found` : 'Only one monitor found right now';

  // Themes
  const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
  async function paintThemes() {
    const list = await api.themesList();
    const box = $('themes'); box.textContent = '';
    for (const t of list) {
      const b = document.createElement('button');
      b.className = 'theme' + (t.name === s.theme ? ' on' : '');
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(t.name === s.theme));
      const bar = document.createElement('span'); bar.className = 'bar';
      const inner = document.createElement('span');
      inner.style.cssText = `flex:1;height:16px;border-radius:${Math.min(8, t.radius ?? 8)}px;background:${hexA(t.barColor || '#000000', t.barOpacity ?? 0.5)};display:flex;align-items:center;gap:4px;padding:0 4px`;
      for (let i = 0; i < 3; i++) { const d = document.createElement('i'); d.style.background = i === 0 ? (t.accent || '#9B8CFF') : 'rgba(255,255,255,.35)'; inner.appendChild(d); }
      bar.appendChild(inner);
      const name = document.createElement('span'); name.textContent = t.name;
      b.append(bar, name);
      b.addEventListener('click', () => { api.themeApply(t.name); setTimeout(reload, 150); });
      box.appendChild(b);
    }
  }
  async function reload() {
    s = await api.getSettings();
    for (const id of ['barOpacity', 'iconSize', 'radius']) { $(id).value = s[id]; $(id).dispatchEvent(new Event('input')); }
    bc.value = s.barColor; for (const id of ['magnify']) $(id).checked = !!s[id];
    paintAccent(); paintThemes();
  }
  paintThemes();
  $('themeImport').addEventListener('click', async () => {
    const r = await api.themeImport();
    if (!r) return;
    $('themeMsg').textContent = r.error || `Imported "${r.name}"`;
    if (!r.error) reload();
  });
  $('themeExport').addEventListener('click', async () => {
    const r = await api.themeExport(s.theme && s.theme !== 'Nocturne' ? s.theme + ' (mine)' : 'My theme');
    if (r && r.path) $('themeMsg').textContent = 'Saved to ' + r.path;
  });

  for (const id of ['autoUpdate', 'clipboardHistory', 'allMonitors', 'showTray', 'showMedia', 'magnify', 'showStats', 'showPreviews', 'scrollVolume', 'autoHideFullscreen', 'startWithWindows', 'hideWindowsTaskbar', 'reserveSpace', 'hardwareAcceleration', 'showStatus', 'showWeather']) {
    const el = $(id); el.checked = !!s[id];
    el.addEventListener('change', () => save({ [id]: el.checked }));
  }
  for (const id of ['hideMode', 'middleClick', 'position', 'otherMonitorApps', 'launcherOpens', 'clockOpens', 'bellOpens', 'desktopSwitcher', 'weatherUnits']) {
    const el = $(id); el.value = s[id];
    el.addEventListener('change', () => save({ [id]: el.value }));
  }
  // Updates
  const showUpdate = (u) => {
    if (!u) return;
    $('updateStatus').textContent = u.message || (u.status === 'idle' ? 'Waiting to check' : u.status);
    $('updateInstall').hidden = u.status !== 'ready';
  };
  if (api.onUpdate) api.onUpdate(showUpdate);
  api.updateState().then(showUpdate);
  $('updateCheck').addEventListener('click', async () => { $('updateStatus').textContent = 'Checking…'; showUpdate(await api.updateCheck()); });
  $('updateInstall').addEventListener('click', () => api.updateInstall());
  const repo = $('updateRepo'); repo.value = s.updateRepo || '';
  repo.addEventListener('change', () => {
    const v = repo.value.trim();
    if (v === '' || /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(v)) { save({ updateRepo: v }); $('updateStatus').textContent = 'Saved — checking…'; }
    else $('updateStatus').textContent = 'That should look like owner/name, e.g. realLRZ/Nocturne';
  });

  // Profiles
  let themeNames = [];
  api.themesList().then((l) => { themeNames = l.map((t) => t.name); renderProfiles(lastProfiles); });
  let lastProfiles = [];
  function renderProfiles(list) {
    lastProfiles = list || [];
    const box = $('profilesBox'); box.textContent = '';
    if (!lastProfiles.length) { const p = document.createElement('p'); p.className = 'msg'; p.textContent = 'No profiles yet.'; box.appendChild(p); return; }
    for (const pr of lastProfiles) {
      const card = document.createElement('div'); card.className = 'prof';
      const top = document.createElement('div'); top.className = 'top2';
      const name = document.createElement('input'); name.type = 'text'; name.value = pr.name; name.setAttribute('aria-label', 'Profile name');
      name.addEventListener('change', () => api.profileUpdate(pr.id, { name: name.value }));
      const run = document.createElement('button'); run.className = 'btn accent'; run.textContent = 'Open';
      run.addEventListener('click', () => api.profileActivate(pr.id));
      const refresh = document.createElement('button'); refresh.className = 'btn'; refresh.textContent = 'Use apps open now';
      refresh.addEventListener('click', () => api.profileUpdate(pr.id, { refresh: true }));
      const del = document.createElement('button'); del.className = 'btn'; del.textContent = 'Delete';
      del.addEventListener('click', () => { if (del.dataset.sure) api.profileDelete(pr.id); else { del.dataset.sure = '1'; del.textContent = 'Sure?'; } });
      top.append(name, run, refresh, del);
      const chips = document.createElement('div'); chips.className = 'chips';
      for (const a of pr.apps) {
        const c = document.createElement('span'); c.className = 'chip'; c.textContent = a.name;
        const x = document.createElement('button'); x.textContent = '✕'; x.setAttribute('aria-label', 'Remove ' + a.name + ' from ' + pr.name);
        x.addEventListener('click', () => api.profileUpdate(pr.id, { removeApp: a.path }));
        c.appendChild(x); chips.appendChild(c);
      }
      const opts = document.createElement('div'); opts.className = 'opts';
      const l1 = document.createElement('label'); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = pr.minimizeOthers;
      cb.addEventListener('change', () => api.profileUpdate(pr.id, { minimizeOthers: cb.checked }));
      l1.append(cb, document.createTextNode('Minimise other apps'));
      const l2 = document.createElement('label'); l2.textContent = 'Theme ';
      const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Theme for ' + pr.name);
      for (const t of ['', ...themeNames]) { const o = document.createElement('option'); o.value = t; o.textContent = t || 'Keep current'; sel.appendChild(o); }
      sel.value = pr.theme || '';
      sel.addEventListener('change', () => api.profileUpdate(pr.id, { theme: sel.value }));
      l2.appendChild(sel);
      opts.append(l1, l2);
      card.append(top, chips, opts);
      box.appendChild(card);
    }
  }
  if (api.onProfiles) api.onProfiles(renderProfiles);
  api.profilesList().then(renderProfiles);
  $('saveProfile').addEventListener('click', async () => {
    const r = await api.profileSaveCurrent($('newProfileName').value);
    $('profileMsg').textContent = r && r.error ? r.error : `Saved "${r.name}" with ${r.count} app${r.count === 1 ? '' : 's'}`;
    if (r && !r.error) $('newProfileName').value = '';
  });


  // Weather place
  const placeText = (p) => (p ? `${p.name}${p.detail ? ', ' + p.detail : ''}` : 'No place chosen yet');
  $('weatherNow').textContent = placeText(s.weatherPlace);
  async function searchPlace() {
    const q = $('weatherQuery').value.trim();
    const box = $('weatherResults'); box.textContent = '';
    if (q.length < 2) return;
    const msg = document.createElement('p'); msg.className = 'msg'; msg.textContent = 'Searching…'; box.appendChild(msg);
    const list = await api.weatherSearch(q);
    box.textContent = '';
    if (!list) { msg.textContent = 'Couldn’t search right now. Check your internet connection.'; box.appendChild(msg); return; }
    if (!list.length) { msg.textContent = 'No places found. Try a nearby town.'; box.appendChild(msg); return; }
    for (const p of list) {
      const b = document.createElement('button'); b.setAttribute('role', 'option');
      b.append(document.createTextNode(p.name));
      const sm = document.createElement('small'); sm.textContent = p.detail; b.appendChild(sm);
      b.addEventListener('click', () => {
        save({ weatherPlace: { name: p.name, detail: p.detail, lat: p.lat, lon: p.lon }, showWeather: true });
        $('showWeather').checked = true; $('weatherNow').textContent = placeText(p); box.textContent = ''; $('weatherQuery').value = '';
      });
      box.appendChild(b);
    }
  }
  $('weatherSearch').addEventListener('click', searchPlace);
  $('weatherQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchPlace(); });

  // Calendar link
  $('icalUrl').value = s.icalUrl || '';
  $('icalSave').addEventListener('click', () => {
    const v = $('icalUrl').value.trim();
    let ok = v === '';
    try { if (v) { const u = new URL(v.replace(/^webcal:/i, 'https:')); ok = u.protocol === 'https:'; } } catch (e) { ok = false; }
    if (!ok) { $('icalMsg').textContent = 'That doesn’t look like a calendar link. It should start with https:// or webcal://'; return; }
    save({ icalUrl: v });
    $('icalMsg').textContent = v ? 'Saved. Your events will appear in the calendar in a moment.' : 'Calendar link removed.';
  });

  // Folder stacks
  function renderStacks(list) {
    const box = $('stacksBox'); box.textContent = '';
    if (!list.length) { const p = document.createElement('p'); p.className = 'msg'; p.textContent = 'No folders in the dock.'; box.appendChild(p); return; }
    for (const st of list) {
      const row = document.createElement('div'); row.className = 'stackrow';
      const name = document.createElement('span'); name.textContent = st.path; name.title = st.path;
      const del = document.createElement('button'); del.className = 'btn'; del.textContent = 'Remove';
      del.addEventListener('click', () => { const next = (s.stacks || []).filter((p) => p !== st.path); save({ stacks: next }); renderStacks(next.map((p) => ({ path: p }))); });
      row.append(name, del); box.appendChild(row);
    }
  }
  renderStacks((s.stacks || []).map((p) => ({ path: p })));
  $('stackAdd').addEventListener('click', async () => {
    const list = await api.stackAdd();
    if (list) { s.stacks = list.map((x) => x.path); renderStacks(list); }
  });

  // Clipboard
  const csc = $('clipboardShortcut'); csc.value = s.clipboardShortcut || '';
  csc.addEventListener('change', () => { if (csc.value.trim()) save({ clipboardShortcut: csc.value.trim() }); });

  const sc = $('paletteShortcut'); sc.value = s.paletteShortcut;
  sc.addEventListener('change', () => { if (sc.value.trim()) save({ paletteShortcut: sc.value.trim() }); });
})();
