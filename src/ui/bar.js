'use strict';
(function () {
  const api = window.nocturne || mockApi();
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const icons = {};
  let S = { iconSize: 32, magnify: true, showPreviews: true, middleClick: 'new' };
  let dock = { items: [] };
  let centreOpen = false;
  let overflowing = false;

  // ----- Settings -----
  api.onSettings((s) => {
    S = { ...S, ...s };
    if (s.accent) root.style.setProperty('--accent', s.accent);
    if (/^#[0-9a-f]{6}$/i.test(s.barColor || '')) root.style.setProperty('--bar-rgb', hexRgb(s.barColor));
    if (typeof s.barOpacity === 'number') root.style.setProperty('--bar-a', String(Math.min(1, Math.max(0.2, s.barOpacity))));
    if (/^#[0-9a-f]{6}$/i.test(s.textColor || '')) { root.style.setProperty('--text', s.textColor); root.style.setProperty('--muted', `rgba(${hexRgb(s.textColor)}, 0.68)`); }
    if (Number.isInteger(s.radius)) root.style.setProperty('--radius', s.radius + 'px');
    $('stats').style.display = s.showStats === false ? 'none' : '';
    if (s.paletteShortcut) $('shortcutLabel').textContent = s.paletteShortcut.replace('Control', 'Ctrl').replace(/\+/g, ' ');
    $('dock').classList.toggle('magnify', S.magnify !== false);
    fitDock();
  });

  function hexRgb(h) { const n = parseInt(h.slice(1), 16); return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`; }

  // ----- Layout: which edge, main or second monitor -----
  let position = 'bottom';
  const isVertical = () => position === 'left' || position === 'right';
  if (api.onLayout) api.onLayout((l) => {
    position = ['bottom', 'top', 'left', 'right'].includes(l.position) ? l.position : 'bottom';
    document.body.className = `pos-${position}${isVertical() ? ' vertical' : ''}${l.primary ? '' : ' secondary'}`;
    showTray = !!l.showTray && l.primary; showMedia = !!l.showMedia && l.primary;
    renderTray(); renderMedia();
    fitDock();
  });

  // ----- Mouse pass-through: only the capsules and pop-ups catch clicks -----
  let ignoring = true;
  function setIgnore(v) { if (v !== ignoring) { ignoring = v; api.setIgnoreMouse(v); } }
  document.addEventListener('mousemove', (e) => {
    const hit = e.target.closest && e.target.closest('.hit');
    const hidden = hit && hit.classList.contains('hidden');
    setIgnore(!(hit && !hidden));
  });
  document.addEventListener('mouseleave', () => setIgnore(true));

  let busyState = false;
  function updateBusy() {
    const v = centreOpen || !!previewKey || !!dragKey || trayPopOpen || !!openPop;
    if (v !== busyState) { busyState = v; if (api.setBusy) api.setBusy(v); }
  }

  // ----- Tuck away (auto-hide modes) -----
  if (api.onTucked) api.onTucked((v) => {
    $('bar').classList.toggle('tucked', !!v);
    if (v) { toggleCentre(false); hidePreview(true); closeTrayPop(); closePop(); setIgnore(true); }
  });

  // ----- Dock -----
  const box = $('dockItems');
  function initials(name) { return (name || '?').trim().charAt(0).toUpperCase(); }

  function renderDock() {
    const keep = new Map([...box.children].map((el) => [el.dataset.key, el]));
    const order = [];
    for (const it of dock.items) {
      let el = keep.get(it.key);
      if (!el) el = makeItem(it.key);
      keep.delete(it.key);
      el.classList.toggle('active', !!it.active);
      el.classList.toggle('flash', !!it.flashing);
      el.classList.toggle('pinned', !!it.pinned);
      el.setAttribute('aria-label', it.name + (it.count > 1 ? `, ${it.count} windows` : '') + (it.flashing ? ', needs attention' : ''));
      el.dataset.name = it.name;
      el.dataset.count = it.count;
      el.dataset.running = it.running ? '1' : '';
      const src = icons[it.path];
      const sig = [src ? 'i' : 'f', it.name, it.title, it.count].join('|');
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.textContent = '';
        if (src) { const img = document.createElement('img'); img.src = src; img.alt = ''; img.draggable = false; el.appendChild(img); }
        else { const f = document.createElement('span'); f.className = 'fallback'; f.textContent = initials(it.name); el.appendChild(f); }
        const label = document.createElement('span'); label.className = 'label'; label.textContent = it.title || it.name; el.appendChild(label);
        const dots = document.createElement('span'); dots.className = 'dots';
        for (let i = 0; i < Math.min(3, it.count); i++) dots.appendChild(document.createElement('span'));
        el.appendChild(dots);
      }
      order.push(el);
    }
    keep.forEach((el) => el.remove());
    order.forEach((el, i) => { if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null); });
    fitDock();
  }

  function makeItem(key) {
    const el = document.createElement('button');
    el.className = 'app';
    el.dataset.key = key;
    el.draggable = true;
    el.addEventListener('click', () => {
      hidePreview(true);
      if (!el.dataset.running) { el.classList.remove('launching'); void el.offsetWidth; el.classList.add('launching'); }
      api.dockClick(key);
    });
    el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    el.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); hidePreview(true); if (api.dockMiddle) api.dockMiddle(key); } });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); hideTip(); hidePreview(true); api.dockMenu(key); });
    el.addEventListener('wheel', (e) => {
      if (overflowing) return; // let the dock scroll instead
      e.preventDefault();
      if (api.dockWheel && el.dataset.running) api.dockWheel(key, e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    el.addEventListener('mouseenter', () => { showTip(el); schedulePreview(el); });
    el.addEventListener('mouseleave', () => { hideTip(); cancelPreview(); });
    // Drag to reorder / pin
    el.addEventListener('dragstart', (e) => { dragKey = key; hideTip(); hidePreview(true); e.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); updateBusy(); });
    el.addEventListener('dragend', () => { el.classList.remove('dragging'); clearDrop(); dragKey = null; updateBusy(); });
    el.addEventListener('dragover', (e) => {
      if (!dragKey || dragKey === key) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const after = isVertical() ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
      clearDrop();
      el.classList.add(after ? 'drop-after' : 'drop-before');
    });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!dragKey || dragKey === key) return;
      const after = el.classList.contains('drop-after');
      clearDrop();
      reorder(dragKey, key, after);
    });
    return el;
  }

  // ----- Fit any number of apps: shrink icons, then scroll -----
  function fitDock() {
    const vert = isVertical();
    const L = $('left').getBoundingClientRect();
    const R = $('right').getBoundingClientRect();
    let avail;
    if (vert) {
      const H = window.innerHeight;
      avail = Math.max(120, Math.floor(2 * Math.min(H / 2 - L.bottom - 20, R.top - H / 2 - 20)));
      $('dock').style.maxWidth = ''; $('dock').style.maxHeight = avail + 'px';
    } else {
      const W = window.innerWidth;
      avail = Math.max(140, Math.floor(2 * Math.min(W / 2 - L.right - 20, R.left - W / 2 - 20)));
      $('dock').style.maxHeight = ''; $('dock').style.maxWidth = avail + 'px';
    }
    const n = dock.items.length;
    const hasLabel = !vert && dock.items.some((i) => i.active && (i.title || i.name));
    const need = (sz, label) => n * (sz + 12) + Math.max(0, n - 1) * 4 + 16 + (label ? 180 : 0);
    let size = Math.max(24, Math.min(44, S.iconSize || 32));
    let label = hasLabel;
    if (need(size, label) > avail) label = false;               // drop the title label first
    while (size > 24 && need(size, label) > avail) size -= 2;    // then shrink icons
    root.style.setProperty('--icon', size + 'px');
    $('dock').classList.toggle('no-label', !label);
    requestAnimationFrame(() => {
      overflowing = vert ? box.scrollHeight > box.clientHeight + 2 : box.scrollWidth > box.clientWidth + 2;
      $('dock').classList.toggle('scrolls', overflowing);
      updateArrows();
      const act = box.querySelector('.app.active');
      if (overflowing && act) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  function updateArrows() {
    const v = isVertical();
    const startGap = v ? box.scrollTop : box.scrollLeft;
    const endGap = v ? box.scrollHeight - box.clientHeight - box.scrollTop : box.scrollWidth - box.clientWidth - box.scrollLeft;
    $('scrollLeft').classList.toggle('show', overflowing && startGap > 2);
    $('scrollRight').classList.toggle('show', overflowing && endGap > 2);
  }
  const scrollDock = (amount) => box.scrollBy(isVertical() ? { top: amount, behavior: 'smooth' } : { left: amount, behavior: 'smooth' });
  box.addEventListener('scroll', updateArrows);
  $('dock').addEventListener('wheel', (e) => {
    if (!overflowing) return;
    e.preventDefault();
    scrollDock(Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX);
  }, { passive: false });
  $('scrollLeft').addEventListener('click', () => scrollDock(-(isVertical() ? box.clientHeight : box.clientWidth) * 0.7));
  $('scrollRight').addEventListener('click', () => scrollDock((isVertical() ? box.clientHeight : box.clientWidth) * 0.7));
  window.addEventListener('resize', fitDock);

  api.onDock((d) => { dock = d; renderDock(); });
  api.onIcons((map) => { Object.assign(icons, map); renderDock(); });

  // ----- Drag to reorder and pin -----
  let dragKey = null;
  function clearDrop() { box.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); }
  function reorder(fromKey, toKey, after) {
    const keys = dock.items.map((i) => i.key);
    const pinnedSet = new Set(dock.items.filter((i) => i.pinned).map((i) => i.key));
    const pinnedCount = pinnedSet.size;
    const from = keys.indexOf(fromKey);
    keys.splice(from, 1);
    let to = keys.indexOf(toKey) + (after ? 1 : 0);
    if (pinnedSet.has(fromKey)) to = Math.min(to, pinnedCount - 1);   // pinned apps stay in the pinned group
    else if (to <= pinnedCount - (from < pinnedCount ? 1 : 0)) pinnedSet.add(fromKey); // dropped among pinned: pin it
    keys.splice(to, 0, fromKey);
    if (api.dockReorder) api.dockReorder(keys.filter((k) => pinnedSet.has(k)));
  }

  // ----- Tooltips -----
  const tip = $('tip');
  function showTip(el, text) {
    if (previewKey) return;
    const r = el.getBoundingClientRect();
    const n = Number(el.dataset.count || 0);
    tip.textContent = text || (el.dataset.name + (n > 1 ? ` · ${n} windows` : ''));
    if (isVertical()) { tip.style.top = (r.top + r.height / 2) + 'px'; tip.style.left = position === 'left' ? '' : ''; }
    else { tip.style.left = (r.left + r.width / 2) + 'px'; tip.style.top = ''; }
    tip.classList.add('show');
  }
  function hideTip() { tip.classList.remove('show'); }

  // ----- Live window previews -----
  const pv = $('preview');
  let previewKey = null, previewTimer = null, previewHideTimer = null;
  function schedulePreview(el) {
    clearTimeout(previewHideTimer);
    if (!S.showPreviews || !api.previews || !el.dataset.running || dragKey) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => showPreview(el), previewKey ? 80 : 450);
  }
  function cancelPreview() { clearTimeout(previewTimer); previewHideTimer = setTimeout(() => hidePreview(), 250); }
  pv.addEventListener('mouseenter', () => clearTimeout(previewHideTimer));
  pv.addEventListener('mouseleave', () => { previewHideTimer = setTimeout(() => hidePreview(), 250); });
  async function showPreview(el) {
    const key = el.dataset.key;
    const list = await api.previews(key);
    if (!list || !list.length || !el.isConnected) return;
    previewKey = key; updateBusy(); hideTip();
    pv.textContent = '';
    for (const w of list) {
      const card = document.createElement('div'); card.className = 'pcard' + (w.active ? ' active' : '');
      const head = document.createElement('div'); head.className = 'phead';
      const t = document.createElement('span'); t.className = 'ptitle'; t.textContent = w.title; head.appendChild(t);
      const x = document.createElement('button'); x.className = 'pclose'; x.setAttribute('aria-label', 'Close ' + w.title); x.textContent = '✕';
      x.addEventListener('click', (e) => { e.stopPropagation(); api.closeWindow(w.hwnd); card.remove(); if (!pv.children.length) hidePreview(true); });
      head.appendChild(x);
      card.appendChild(head);
      const shot = document.createElement(w.thumb ? 'img' : 'div'); shot.className = 'pshot';
      if (w.thumb) { shot.src = w.thumb; shot.alt = ''; } else shot.textContent = w.minimized ? 'Minimised' : 'No preview';
      card.appendChild(shot);
      card.addEventListener('click', () => { api.activateWindow(w.hwnd); hidePreview(true); });
      card.addEventListener('auxclick', (e) => { if (e.button === 1) { api.closeWindow(w.hwnd); card.remove(); if (!pv.children.length) hidePreview(true); } });
      pv.appendChild(card);
    }
    pv.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    if (isVertical()) {
      const ph = pv.offsetHeight;
      pv.style.top = Math.max(12, Math.min(window.innerHeight - ph - 12, r.top + r.height / 2 - ph / 2)) + 'px';
      if (position === 'left') pv.style.left = ''; else pv.style.left = 'auto';
    } else {
      const pw = pv.offsetWidth;
      pv.style.top = '';
      pv.style.left = Math.max(12, Math.min(window.innerWidth - pw - 12, r.left + r.width / 2 - pw / 2)) + 'px';
    }
  }
  function hidePreview(now) {
    clearTimeout(previewTimer); clearTimeout(previewHideTimer);
    if (!previewKey && !now) return;
    previewKey = null; pv.classList.add('hidden'); updateBusy();
  }

  // ----- Tray icons -----
  let showTray = false, trayIcons = [], trayPopOpen = false;
  const TRAY_INLINE = 6;
  if (api.onTray) api.onTray((list) => { trayIcons = Array.isArray(list) ? list : []; renderTray(); });
  function trayButton(t) {
    const b = document.createElement('button');
    b.className = 'tray-icon';
    b.setAttribute('aria-label', t.tip || 'Tray icon');
    if (t.icon) { const img = document.createElement('img'); img.src = t.icon; img.alt = ''; b.appendChild(img); }
    else { const ph = document.createElement('span'); ph.className = 'ph'; b.appendChild(ph); }
    b.addEventListener('click', () => api.trayClick && api.trayClick(t.key, 'left'));
    b.addEventListener('dblclick', () => api.trayClick && api.trayClick(t.key, 'double'));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); hideTip(); if (api.trayClick) api.trayClick(t.key, 'right'); });
    b.addEventListener('mouseenter', () => { if (t.tip) showTip(b, t.tip.split('\n')[0]); });
    b.addEventListener('mouseleave', hideTip);
    return b;
  }
  function renderTray() {
    const box2 = $('tray'), pop = $('trayPop');
    box2.textContent = ''; pop.textContent = '';
    const list = showTray ? trayIcons : [];
    const inline = isVertical() ? 3 : TRAY_INLINE;
    list.slice(0, inline).forEach((t) => box2.appendChild(trayButton(t)));
    list.slice(inline).forEach((t) => pop.appendChild(trayButton(t)));
    $('trayMore').hidden = list.length <= inline;
    if (list.length <= inline) closeTrayPop();
    fitDock();
  }
  function closeTrayPop() { if (!trayPopOpen) return; trayPopOpen = false; $('trayPop').classList.add('hidden'); updateBusy(); }
  $('trayMore').addEventListener('click', () => {
    if (trayPopOpen) { closeTrayPop(); return; }
    closePop();
    trayPopOpen = true;
    const pop = $('trayPop'), r = $('trayMore').getBoundingClientRect();
    pop.classList.remove('hidden');
    if (isVertical()) { pop.style.top = Math.max(12, r.top + r.height / 2 - pop.offsetHeight / 2) + 'px'; pop.style.bottom = ''; }
    else {
      pop.style.left = Math.max(12, Math.min(window.innerWidth - pop.offsetWidth - 12, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
      if (position === 'top') { pop.style.top = '84px'; pop.style.bottom = ''; } else { pop.style.bottom = '84px'; pop.style.top = ''; }
    }
    updateBusy();
  });

  // ----- Now playing -----
  let showMedia = false, mediaNow = null;
  if (api.onMedia) api.onMedia((m) => { mediaNow = m; renderMedia(); });
  function setArt(el, url) { el.style.backgroundImage = url ? `url("${url.replace(/"/g, '')}")` : ''; }
  function renderMedia() {
    const m = showMedia ? mediaNow : null;
    const pill = $('mediaPill');
    pill.hidden = !m;
    if (m) {
      $('pillTitle').textContent = m.title || 'Playing';
      $('pillArtist').textContent = m.artist || '';
      setArt($('pillArt'), m.art);
      pill.classList.toggle('playing', !!m.playing);
      pill.setAttribute('aria-label', `Now playing: ${m.title}${m.artist ? ' by ' + m.artist : ''}`);
    }
    $('ccTitle').textContent = m ? (m.title || 'Playing') : 'Nothing playing';
    $('ccArtist').textContent = m ? (m.artist || '') : 'Play something to see it here';
    setArt($('ccArt'), m && m.art);
    $('mediaCard').classList.toggle('playing', !!(m && m.playing));
    fitDock();
  }
  $('mediaPill').addEventListener('click', () => toggleCentre(true));
  $('mediaPill').addEventListener('auxclick', (e) => { if (e.button === 1) api.keys('playpause'); });

  // ----- Pop-ups next to the left capsule (profiles, clipboard) -----
  let openPop = null;
  function openPopup(id) {
    if (openPop === id) { closePop(); return; }
    closePop(); toggleCentre(false); closeTrayPop();
    openPop = id;
    const pop = $(id);
    pop.classList.remove('hidden');
    if (isVertical()) {
      const btn = id === 'clipPop' ? $('clipBtn') : $('profilesBtn');
      const r = btn.getBoundingClientRect();
      pop.style.top = Math.max(12, Math.min(window.innerHeight - pop.offsetHeight - 12, r.top - 20)) + 'px';
    } else pop.style.top = '';
    updateBusy();
  }
  function closePop() { if (!openPop) return; $(openPop).classList.add('hidden'); openPop = null; updateBusy(); }

  // ----- Workspace profiles -----
  let profiles = [];
  if (api.onProfiles) api.onProfiles((list) => { profiles = Array.isArray(list) ? list : []; renderProfiles(); });
  function renderProfiles() {
    const box2 = $('profileList'); box2.textContent = '';
    if (!profiles.length) {
      const e = document.createElement('div'); e.className = 'empty';
      e.textContent = 'No profiles yet. Open the apps you use together, then choose Manage → Save current apps.';
      box2.appendChild(e); return;
    }
    for (const p of profiles) {
      const b = document.createElement('button'); b.className = 'pitem';
      const i = document.createElement('span'); i.className = 'pi'; i.textContent = (p.name || '?').charAt(0).toUpperCase();
      const t = document.createElement('span'); t.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0';
      const n = document.createElement('span'); n.className = 'pn'; n.textContent = p.name;
      const sub = document.createElement('span'); sub.className = 'ps';
      sub.textContent = p.apps.slice(0, 4).map((a) => a.name).join(', ') + (p.apps.length > 4 ? ` +${p.apps.length - 4}` : '') + (p.minimizeOthers ? ' · hides other apps' : '');
      t.append(n, sub); b.append(i, t);
      b.addEventListener('click', () => { closePop(); if (api.profileActivate) api.profileActivate(p.id); });
      box2.appendChild(b);
    }
  }
  $('profilesBtn').addEventListener('click', () => openPopup('profilePop'));
  $('profilesManage').addEventListener('click', () => { closePop(); if (api.openSettings) api.openSettings(); });
  renderProfiles();

  // ----- Clipboard history -----
  let clipItems = [];
  if (api.onClips) api.onClips((list) => { clipItems = Array.isArray(list) ? list : []; renderClips(); });
  if (api.onClipOpen) api.onClipOpen(() => openPopup('clipPop'));
  const svgPin = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M5 1.5h4l-.5 4 2.5 2H3l2.5-2Z M7 7.5v5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  const svgDel = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  function renderClips() {
    const box2 = $('clipList'); box2.textContent = '';
    if (!clipItems.length) {
      const e = document.createElement('div'); e.className = 'empty';
      e.textContent = 'Things you copy appear here. Click one to paste it. Passwords copied from password managers are skipped.';
      box2.appendChild(e); return;
    }
    for (const c of clipItems) {
      const row = document.createElement('div'); row.className = 'citem' + (c.pinned ? ' pinned' : ''); row.setAttribute('role', 'button'); row.tabIndex = 0;
      if (c.kind === 'image') { const img = document.createElement('img'); img.className = 'cimg'; img.src = c.image; img.alt = 'Copied picture'; row.appendChild(img); }
      else { const t = document.createElement('div'); t.className = 'ctext'; t.textContent = c.text; row.appendChild(t); }
      const act = document.createElement('div'); act.className = 'cact';
      if (c.kind === 'text') {
        const pin = document.createElement('button'); pin.className = 'cbtn cpin'; pin.innerHTML = svgPin; pin.setAttribute('aria-label', c.pinned ? 'Unpin' : 'Pin');
        pin.addEventListener('click', (e) => { e.stopPropagation(); api.clipPin(c.id, !c.pinned); });
        act.appendChild(pin);
      }
      const del = document.createElement('button'); del.className = 'cbtn'; del.innerHTML = svgDel; del.setAttribute('aria-label', 'Remove');
      del.addEventListener('click', (e) => { e.stopPropagation(); api.clipRemove(c.id); });
      act.appendChild(del);
      row.appendChild(act);
      row.addEventListener('click', () => { closePop(); api.clipPaste(c.id); });
      box2.appendChild(row);
    }
  }
  $('clipBtn').addEventListener('click', () => openPopup('clipPop'));
  $('clipClear').addEventListener('click', () => api.clipClear && api.clipClear());
  renderClips();

  // ----- Volume mixer (in the control centre) -----
  let mixerTimer = null, mixerDragging = null;
  const pct = (v) => Math.round(Math.max(0, Math.min(1, v)) * 100);
  function startMixer() { if (!api.mixerList || mixerTimer) return; refreshMixer(); mixerTimer = setInterval(refreshMixer, 1000); }
  function stopMixer() { clearInterval(mixerTimer); mixerTimer = null; }
  async function refreshMixer() {
    let r = null;
    try { r = await api.mixerList(); } catch (e) { r = null; }
    const ok = r && Array.isArray(r.apps);
    $('mixerFallback').hidden = !!ok;
    $('mixerApps').hidden = !ok;
    document.querySelector('#mixer .master').style.display = ok ? '' : 'none';
    if (!ok) return;
    if (mixerDragging !== 'master') { $('masterVol').value = pct(r.master); }
    $('masterVal').textContent = pct(r.master) + '%';
    $('masterMute').classList.toggle('muted', !!r.masterMute);
    $('masterMute').dataset.muted = r.masterMute ? '1' : '';
    const box2 = $('mixerApps');
    const keep = new Map([...box2.children].map((el) => [el.dataset.pid, el]));
    const apps = r.apps.filter((a) => !a.system || r.apps.length < 8).sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name));
    apps.forEach((a, i) => {
      const key = String(a.pid);
      let row = keep.get(key);
      if (!row) {
        row = document.createElement('div'); row.className = 'mrow'; row.dataset.pid = key;
        const mute = document.createElement('button'); mute.className = 'mmute';
        mute.innerHTML = '<svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 7h2.5L9 4v10l-3.5-3H3Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path class="wave" d="M12 6.5a3.5 3.5 0 0 1 0 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
        mute.addEventListener('click', () => api.mixerMute(a.pid, !mute.classList.contains('muted')));
        const icon = document.createElement('span'); icon.className = 'mi';
        const name = document.createElement('span'); name.className = 'mname';
        const range = document.createElement('input'); range.type = 'range'; range.min = 0; range.max = 100; range.step = 1;
        range.addEventListener('pointerdown', () => { mixerDragging = key; });
        range.addEventListener('pointerup', () => { mixerDragging = null; });
        range.addEventListener('input', () => { api.mixerVolume(a.pid, range.value / 100); row.querySelector('.mval').textContent = range.value + '%'; });
        const val = document.createElement('span'); val.className = 'mval';
        const peak = document.createElement('span'); peak.className = 'mpeak';
        row.append(mute, icon, name, range, val, peak);
      }
      keep.delete(key);
      const mute = row.querySelector('.mmute');
      mute.classList.toggle('muted', !!a.mute);
      mute.setAttribute('aria-label', (a.mute ? 'Unmute ' : 'Mute ') + a.name);
      const iconEl = row.children[1];
      if (a.icon && iconEl.tagName !== 'IMG') { const img = document.createElement('img'); img.src = a.icon; img.alt = ''; row.replaceChild(img, iconEl); }
      row.querySelector('.mname').textContent = a.name;
      const range = row.querySelector('input');
      range.setAttribute('aria-label', a.name + ' volume');
      if (mixerDragging !== key) range.value = pct(a.volume);
      row.querySelector('.mval').textContent = (mixerDragging === key ? range.value : pct(a.volume)) + '%';
      row.querySelector('.mpeak').style.width = Math.round(Math.min(1, a.peak * 1.6) * 60) + 'px';
      if (box2.children[i] !== row) box2.insertBefore(row, box2.children[i] || null);
    });
    keep.forEach((el) => el.remove());
    if (!apps.length) { const e = document.createElement('div'); e.className = 'empty'; e.dataset.pid = 'none'; e.textContent = 'No apps are playing sound.'; box2.appendChild(e); }
  }
  $('masterVol').addEventListener('pointerdown', () => { mixerDragging = 'master'; });
  $('masterVol').addEventListener('pointerup', () => { mixerDragging = null; });
  $('masterVol').addEventListener('input', () => { if (api.mixerMaster) api.mixerMaster($('masterVol').value / 100); $('masterVal').textContent = $('masterVol').value + '%'; });
  $('masterMute').addEventListener('click', () => { if (api.mixerMasterMute) api.mixerMasterMute(!$('masterMute').dataset.muted); });

  // ----- Updates -----
  if (api.onUpdate) api.onUpdate((u) => {
    const ready = u && u.status === 'ready';
    $('updateDot').hidden = !ready;
    $('updateBanner').hidden = !ready;
    if (ready) $('updateText').textContent = `Nocturne ${u.version} is ready`;
  });
  $('updateBanner').addEventListener('click', () => api.updateInstall && api.updateInstall());

  // ----- Buttons -----
  $('launcher').addEventListener('click', () => api.launcherClick());
  $('launcher').addEventListener('contextmenu', (e) => { e.preventDefault(); closeTrayPop(); api.launcherMenu(); });
  $('searchBtn').addEventListener('click', () => api.openPalette());
  document.querySelectorAll('[data-keys]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.keys;
    if (['quicksettings', 'notifications', 'taskview', 'desktop'].includes(k)) toggleCentre(false);
    api.keys(k);
  }));
  document.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => { toggleCentre(false); api.openSettingsPage(b.dataset.page); }));
  document.querySelectorAll('[data-cmd]').forEach((b) => b.addEventListener('click', () => { toggleCentre(false); api.command(b.dataset.cmd); }));
  $('openSettings').addEventListener('click', () => { toggleCentre(false); if (api.openSettings) api.openSettings(); });

  // Scroll over the clock area for volume, middle-click to mute
  $('right').addEventListener('wheel', (e) => { e.preventDefault(); if (api.clockWheel) api.clockWheel(e.deltaY > 0 ? 1 : -1); }, { passive: false });
  $('right').addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  $('right').addEventListener('auxclick', (e) => { if (e.button === 1) api.keys('mute'); });

  // ----- Control centre -----
  function toggleCentre(force) {
    centreOpen = typeof force === 'boolean' ? force : !centreOpen;
    if (centreOpen) { closePop(); closeTrayPop(); startMixer(); } else stopMixer();
    $('centre').classList.toggle('hidden', !centreOpen);
    $('clock').classList.toggle('open', centreOpen);
    $('clock').setAttribute('aria-expanded', String(centreOpen));
    if (!centreOpen) setIgnore(true);
    updateBusy();
  }
  $('clock').addEventListener('click', () => toggleCentre());
  api.onForegroundChanged(() => { if (centreOpen) toggleCentre(false); closeTrayPop(); closePop(); });

  // ----- Clock and stats -----
  const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
  const dateFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const longFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  function clock() {
    const d = new Date();
    $('time').textContent = timeFmt.format(d);
    $('date').textContent = dateFmt.format(d);
    $('ccDate').textContent = longFmt.format(d);
    $('ccTime').textContent = timeFmt.format(d);
  }
  clock(); setInterval(clock, 1000);
  api.onStats((s) => { $('cpu').textContent = s.cpu + '%'; $('ram').textContent = s.ram + '%'; });
  if (window.nocturne && window.nocturne.barReady) requestAnimationFrame(() => requestAnimationFrame(() => window.nocturne.barReady()));

  // ----- Browser preview (no Electron) -----
  function mockApi() {
    const noop = () => {};
    const on = (data) => (fn) => setTimeout(() => fn(data), 50);
    const count = Number((location.hash.match(/apps=(\d+)/) || [])[1] || 6);
    const names = ['File Explorer', 'Edge', 'Chrome', 'Notepad', 'Claude', 'Discord', 'Steam', 'Spotify', 'Blender', 'Terminal', 'Photos', 'Mail', 'Calendar', 'VS Code', 'OBS', 'Figma', 'Slack', 'Word', 'Excel', 'Teams', 'Riot', 'Medal', 'NVIDIA', 'Notion', 'Obsidian', 'Firefox', 'GIMP', 'VLC', 'Zoom', 'Paint'];
    const items = names.slice(0, count).map((name, i) => ({ key: 'k' + i, name, path: '', pinned: i < 4, running: i !== 3, active: i === 4, title: i === 4 ? 'Nocturne – design canvas' : '', count: i === 1 ? 2 : (i === 3 ? 0 : 1), flashing: i === 5 }));
    return {
      onSettings: on({ accent: '#9B8CFF', barColor: '#000000', barOpacity: 0.5, textColor: '#F2F2F2', radius: 20, showStats: true, paletteShortcut: 'Control+Space', iconSize: 32, magnify: true, showPreviews: true }),
      onDock: on({ items }), onIcons: noop, onStats: on({ cpu: 12, ram: 41 }), onForegroundChanged: noop, onTucked: noop,
      onLayout: on({ position: (location.hash.match(/pos=(\w+)/) || [])[1] || 'bottom', primary: !location.hash.includes('secondary'), showTray: true, showMedia: true }),
      onTray: on(Array.from({ length: Number((location.hash.match(/tray=(\d+)/) || [])[1] || 4) }, (_, i) => ({ key: 't' + i, tip: 'Tray app ' + (i + 1), icon: '' }))),
      onMedia: on(location.hash.includes('nomedia') ? null : { playing: true, title: 'Midnight City', artist: 'M83', art: '' }), trayClick: noop,
      onUpdate: on({ status: location.hash.includes('update') ? 'ready' : 'none', version: '0.4.1' }),
      onProfiles: on([{ id: 'a', name: 'Work', apps: [{ name: 'Edge' }, { name: 'Notion' }, { name: 'Slack' }], minimizeOthers: false }, { id: 'b', name: 'Gaming', apps: [{ name: 'Steam' }, { name: 'Discord' }], minimizeOthers: true }]),
      onClips: on([{ id: '1', kind: 'text', text: 'Pinned: my address for forms', pinned: true }, { id: '2', kind: 'text', text: 'https://github.com/realLRZ/Nocturne' }, { id: '3', kind: 'text', text: 'const BAR_DEPTH = 640;\nconst SIDE_DEPTH = 480;' }]),
      onClipOpen: noop, clipPaste: noop, clipPin: noop, clipRemove: noop, clipClear: noop, profileActivate: noop, openSettings: noop,
      mixerList: async () => ({ master: 0.62, masterMute: false, apps: [{ pid: 1, name: 'Spotify', volume: 0.8, mute: false, peak: 0.5, active: true }, { pid: 2, name: 'Discord', volume: 0.45, mute: false, peak: 0.2, active: true }, { pid: 3, name: 'Chrome', volume: 1, mute: true, peak: 0, active: false }, { pid: 4, name: 'System sounds', volume: 1, mute: false, peak: 0, active: false, system: true }] }),
      mixerVolume: noop, mixerMute: noop, mixerMaster: noop, mixerMasterMute: noop,
      setIgnoreMouse: noop, dockClick: noop, dockMenu: noop, launcherClick: noop, launcherMenu: noop,
      openPalette: noop, keys: noop, command: noop, openSettingsPage: noop,
    };
  }
  if (!window.nocturne && location.hash.includes('open')) setTimeout(() => toggleCentre(true), 100);
})();
