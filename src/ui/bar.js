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
    setTimeout(() => { renderStatus(); renderWeatherChip(); renderDesks(); renderBell(); }, 0);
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
    // Centre the dock on the screen when it fits; otherwise centre it in the free space between the side capsules
    const dk = $('dock');
    let centred, gap, gapMid;
    if (vert) {
      const H = window.innerHeight, a = L.bottom + 16, b = R.top - 16;
      centred = Math.floor(2 * Math.min(H / 2 - a, b - H / 2)); gap = b - a; gapMid = (a + b) / 2;
      dk.style.maxWidth = ''; dk.style.left = '';
    } else {
      const W = window.innerWidth, a = L.right + 16, b = R.left - 16;
      centred = Math.floor(2 * Math.min(W / 2 - a, b - W / 2)); gap = b - a; gapMid = (a + b) / 2;
      dk.style.maxHeight = ''; dk.style.top = '';
    }
    const n = dock.items.length + stackDirs.length + (stackDirs.length ? 1 : 0);
    const hasLabel = !vert && dock.items.some((i) => i.active && (i.title || i.name));
    const need = (sz, label) => n * (sz + 12) + Math.max(0, n - 1) * 4 + 16 + (label ? 180 : 0);
    let size = Math.max(24, Math.min(44, S.iconSize || 32));
    let label = hasLabel;
    const useCentre = centred >= need(size, false);
    const avail = Math.max(useCentre ? 140 : 100, useCentre ? centred : gap);
    if (vert) { dk.style.top = useCentre ? '' : gapMid + 'px'; dk.style.maxHeight = avail + 'px'; }
    else { dk.style.left = useCentre ? '' : gapMid + 'px'; dk.style.maxWidth = avail + 'px'; }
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
    const inline = isVertical() ? 2 : TRAY_INLINE;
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
  const ANCHORS = { profilePop: 'profilesBtn', clipPop: 'clipBtn', startPop: 'launcher', calPop: 'clock', notifPop: 'bellBtn', netPop: 'netBtn', btPop: 'btBtn', batPop: 'batBtn', weatherPop: 'weatherChip' };
  function openPopup(id, anchor) {
    if (openPop === id) { closePop(); return false; }
    closePop(); toggleCentre(false); closeTrayPop();
    openPop = id;
    const pop = $(id);
    const btn = anchor || $(ANCHORS[id]);
    pop.classList.remove('hidden');
    pop.style.top = ''; pop.style.left = ''; pop.style.bottom = ''; pop.style.right = '';
    if (btn) {
      const r = btn.getBoundingClientRect();
      if (isVertical()) {
        const right = pop.classList.contains('rpop');
        if (!right || id === 'notifPop' || id === 'calPop' || id === 'weatherPop') {
          pop.style.top = Math.max(12, Math.min(window.innerHeight - pop.offsetHeight - 12, r.top - 20)) + 'px';
          pop.style.bottom = 'auto';
        }
      } else if (id === 'stackPop') {
        pop.style.left = Math.max(12, Math.min(window.innerWidth - pop.offsetWidth - 12, r.left + r.width / 2 - pop.offsetWidth / 2)) + 'px';
      }
    }
    if (btn) btn.classList.add('open');
    updateBusy();
    return true;
  }
  function closePop() {
    if (!openPop) return;
    $(openPop).classList.add('hidden');
    const b = $(ANCHORS[openPop]); if (b) b.classList.remove('open');
    document.querySelectorAll('.stack.open').forEach((x) => x.classList.remove('open'));
    if (openPop === 'startPop') { $('powerMenu').hidden = true; showStartView('home'); }
    openPop = null; updateBusy();
  }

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


  // ===== 0.5 features =====
  const esc = (t) => String(t == null ? '' : t);
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = esc(text); return e; };
  const ago = (ms) => {
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'Just now'; if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    const d = Math.round(h / 24); return d === 1 ? 'Yesterday' : d + ' days ago';
  };
  const iconCache = {};
  async function withIcons(paths) {
    const need = paths.filter((p) => p && !(p in iconCache));
    if (need.length && api.icons) { try { Object.assign(iconCache, await api.icons(need)); } catch (e) { /* ignore */ } need.forEach((p) => { if (!(p in iconCache)) iconCache[p] = ''; }); }
  }
  function iconEl(p, name) {
    const src = iconCache[p];
    if (src) { const i = document.createElement('img'); i.src = src; i.alt = ''; i.draggable = false; return i; }
    return mk('span', 'fallback', (name || '?').trim().charAt(0).toUpperCase());
  }
  function openPanel(id) {
    if (!openPopup(id)) return;
    if (id === 'netPop') loadNetworks();
    else if (id === 'btPop') loadBluetooth();
    else if (id === 'batPop') renderBattery();
    else if (id === 'weatherPop') renderWeather();
    else if (id === 'notifPop') { renderNotifs(); if (api.notifRefresh) api.notifRefresh(); }
  }

  // ----- Status icons: network, Bluetooth, battery -----
  const SVG = {
    wifi: (lvl) => `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M1.8 6.8a10.5 10.5 0 0 1 14.4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="${lvl >= 3 ? 1 : 0.3}"/><path d="M4.3 9.6a6.8 6.8 0 0 1 9.4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="${lvl >= 2 ? 1 : 0.3}"/><path d="M6.8 12.3a3.2 3.2 0 0 1 4.4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="${lvl >= 1 ? 1 : 0.3}"/><circle cx="9" cy="14.8" r="1.2" fill="currentColor"/></svg>`,
    wifiOff: '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M1.8 6.8a10.5 10.5 0 0 1 14.4 0M4.3 9.6a6.8 6.8 0 0 1 9.4 0M6.8 12.3a3.2 3.2 0 0 1 4.4 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".35"/><path d="M3 2.5l12 13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    ethernet: '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x="3" y="3" width="12" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 12v3M9 12v3M12 12v3M6 6.5h6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    globeOff: '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".5"/><path d="M3 3l12 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    bt: '<svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true"><path d="M5 5.5l8 7-4 3.5v-14l4 3.5-8 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bat: (pct, charging) => `<svg width="24" height="14" viewBox="0 0 24 14" aria-hidden="true"><rect x="1" y="1.5" width="19" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="21" y="5" width="2" height="4" rx="1" fill="currentColor"/><rect x="3" y="3.5" width="${Math.max(1, Math.round(15 * (pct || 0) / 100))}" height="7" rx="1.5" fill="${pct <= 15 && !charging ? '#FF7A90' : 'currentColor'}"/>${charging ? '<path d="M11.5 2.5 8 7.5h3l-1.5 4 4-5.5h-3l1-3.5Z" fill="#111" stroke="#111" stroke-width=".4"/>' : ''}</svg>`,
  };
  let status = { net: null, power: null, radios: null };
  if (api.onStatus) api.onStatus((st) => { status = st || status; renderStatus(); if (openPop === 'batPop') renderBattery(); });
  function renderStatus() {
    const show = S.showStatus !== false;
    $('status').style.display = show ? '' : 'none';
    const net = status.net, rad = status.radios || {};
    let html = SVG.globeOff, label = 'No internet connection';
    if (net && net.kind === 'wifi') { const lvl = net.signal == null ? 3 : net.signal > 66 ? 3 : net.signal > 33 ? 2 : 1; html = SVG.wifi(lvl); label = `Wi-Fi: ${net.ssid}${net.signal != null ? ', ' + net.signal + '% signal' : ''}`; }
    else if (net && net.kind === 'ethernet') { html = SVG.ethernet; label = 'Wired connection'; }
    else if (rad.wifi === false) { html = SVG.wifiOff; label = 'Wi-Fi is off'; }
    $('netIcon').innerHTML = html; $('netBtn').setAttribute('aria-label', label); $('netBtn').dataset.tip = label;
    $('btBtn').hidden = rad.bluetooth === null || rad.bluetooth === undefined;
    $('btIcon').innerHTML = SVG.bt; $('btBtn').classList.toggle('off', rad.bluetooth === false);
    const bl = rad.bluetooth ? 'Bluetooth is on' : 'Bluetooth is off';
    $('btBtn').setAttribute('aria-label', bl); $('btBtn').dataset.tip = bl;
    const p = status.power;
    $('batBtn').hidden = !(p && p.battery);
    if (p && p.battery) {
      $('batIcon').innerHTML = SVG.bat(p.percent, p.charging || p.pluggedIn);
      $('batPct').textContent = p.percent + '%';
      const t = `Battery ${p.percent}%${p.charging ? ', charging' : p.pluggedIn ? ', plugged in' : ''}`;
      $('batBtn').setAttribute('aria-label', t); $('batBtn').dataset.tip = t;
    }
    fitDock();
  }
  ['netBtn', 'btBtn', 'batBtn', 'weatherChip'].forEach((id) => {
    $(id).addEventListener('mouseenter', () => { if ($(id).dataset.tip && !openPop) showTip($(id), $(id).dataset.tip); });
    $(id).addEventListener('mouseleave', hideTip);
  });
  $('netBtn').addEventListener('click', () => { hideTip(); openPanel('netPop'); });
  $('btBtn').addEventListener('click', () => { hideTip(); openPanel('btPop'); });
  $('batBtn').addEventListener('click', () => { hideTip(); openPanel('batPop'); });

  function setSwitch(el, on, enabled = true) { el.setAttribute('aria-checked', String(!!on)); el.disabled = !enabled; }
  async function loadNetworks() {
    const st = api.statusGet ? await api.statusGet().catch(() => null) : null;
    if (st) status = st;
    const net = status.net, rad = status.radios || {};
    setSwitch($('wifiSwitch'), rad.wifi !== false, rad.wifi !== null && rad.wifi !== undefined);
    const now = $('netNow'); now.textContent = '';
    if (net && net.kind === 'ethernet') { now.append('Connected by cable', mk('b', '', ' · Ethernet')); }
    else if (net && net.kind === 'wifi') { now.append('Connected to ', mk('b', '', net.ssid)); }
    else now.textContent = rad.wifi === false ? 'Wi-Fi is off.' : 'Not connected.';
    const list = $('netList'); list.textContent = '';
    if (rad.wifi === false || (net && !net.hasWifi && net.kind !== 'wifi')) return;
    list.appendChild(mk('div', 'empty small', 'Looking for networks…'));
    const nets = api.netList ? await api.netList().catch(() => []) : [];
    if (openPop !== 'netPop') return;
    list.textContent = '';
    if (!nets.length) { list.appendChild(mk('div', 'empty small', 'No Wi-Fi networks found.')); return; }
    for (const n of nets) {
      const row = mk('div', 'nrow' + (n.current ? ' current' : ''));
      const lvl = n.signal == null ? 2 : n.signal > 66 ? 3 : n.signal > 33 ? 2 : 1;
      const ic = mk('span'); ic.innerHTML = SVG.wifi(lvl);
      row.append(ic, mk('span', 'nn', n.ssid + (n.secure ? '' : ' (open)')));
      if (n.current) {
        row.appendChild(mk('span', 'ns', 'Connected'));
        const b = mk('button', 'mini', 'Disconnect'); b.addEventListener('click', () => { api.netDisconnect(); setTimeout(loadNetworks, 1800); }); row.appendChild(b);
      } else {
        const b = mk('button', 'mini', n.saved ? 'Connect' : 'Join…');
        b.addEventListener('click', async () => {
          b.textContent = 'Connecting…'; b.disabled = true;
          const ok = await api.netConnect(n.ssid);
          if (!ok) closePop(); else setTimeout(loadNetworks, 2500);
        });
        row.appendChild(b);
      }
      list.appendChild(row);
    }
  }
  $('wifiSwitch').addEventListener('click', async () => {
    const on = $('wifiSwitch').getAttribute('aria-checked') !== 'true';
    setSwitch($('wifiSwitch'), on, false);
    const r = api.radioSet ? await api.radioSet('wifi', on) : null;
    if (!r || !r.ok) { setSwitch($('wifiSwitch'), !on, true); if (api.openUri) api.openUri('ms-settings:network-wifi'); return; }
    setTimeout(loadNetworks, 2500);
  });
  async function loadBluetooth() {
    const st = api.statusGet ? await api.statusGet().catch(() => null) : null;
    if (st) status = st;
    const rad = status.radios || {};
    setSwitch($('btSwitch'), !!rad.bluetooth, rad.bluetooth !== null && rad.bluetooth !== undefined);
    const list = $('btList'); list.textContent = '';
    if (!rad.bluetooth) { list.appendChild(mk('div', 'empty small', rad.bluetooth === false ? 'Bluetooth is off.' : 'Checking Bluetooth…')); if (rad.bluetooth === false) return; }
    const devs = api.btDevices ? await api.btDevices().catch(() => null) : null;
    if (openPop !== 'btPop') return;
    list.textContent = '';
    if (!devs) { list.appendChild(mk('div', 'empty small', 'Couldn’t read your Bluetooth devices. Use Bluetooth settings instead.')); return; }
    if (!devs.length) { list.appendChild(mk('div', 'empty small', 'No paired devices yet. Choose “Add a device” to pair one.')); return; }
    for (const d of devs) {
      const row = mk('button', 'nrow' + (d.connected ? ' current' : ''));
      const ic = mk('span'); ic.innerHTML = SVG.bt;
      row.append(ic, mk('span', 'nn', d.name), mk('span', 'ns', d.connected ? 'Connected' : 'Paired'));
      row.addEventListener('click', () => { closePop(); api.openUri('ms-settings:bluetooth'); });
      list.appendChild(row);
    }
  }
  $('btSwitch').addEventListener('click', async () => {
    const on = $('btSwitch').getAttribute('aria-checked') !== 'true';
    setSwitch($('btSwitch'), on, false);
    const r = api.radioSet ? await api.radioSet('bluetooth', on) : null;
    if (!r || !r.ok) { setSwitch($('btSwitch'), !on, true); if (api.openUri) api.openUri('ms-settings:bluetooth'); return; }
    status.radios = { ...(status.radios || {}), bluetooth: on }; renderStatus();
    setTimeout(loadBluetooth, 1500);
  });
  function renderBattery() {
    const p = status.power;
    if (!p || !p.battery) { $('batBig').textContent = '–'; $('batInfo').textContent = 'No battery found.'; return; }
    $('batBig').textContent = p.percent + '%';
    $('batFill').style.width = p.percent + '%';
    $('batFill').parentElement.classList.toggle('low', p.percent <= 15 && !p.pluggedIn);
    const lines = [];
    lines.push(p.charging ? 'Charging' : p.pluggedIn ? 'Plugged in' : 'On battery');
    if (!p.pluggedIn && p.secondsLeft) { const h = Math.floor(p.secondsLeft / 3600), m = Math.round((p.secondsLeft % 3600) / 60); lines.push(`About ${h ? h + ' h ' : ''}${m} min left`); }
    if (p.saver) lines.push('Battery saver is on');
    $('batInfo').textContent = lines.join(' · ');
  }

  // ----- Notifications -----
  let notifState = { mode: 'nocturne', items: [] };
  if (api.onNotifs) api.onNotifs((n) => { notifState = n || notifState; renderBell(); if (openPop === 'notifPop') renderNotifs(); });
  function renderBell() {
    const n = notifState.mode === 'nocturne' ? notifState.items.length : 0;
    $('bellBadge').hidden = !n;
    $('bellBadge').textContent = n > 9 ? '9+' : String(n);
    $('bellBtn').setAttribute('aria-label', n ? `Notifications, ${n} new` : 'Notifications');
  }
  function renderNotifs() {
    const box = $('notifList'); box.textContent = '';
    $('notifClear').hidden = !notifState.items.length;
    if (notifState.mode === 'unavailable') { box.appendChild(mk('div', 'empty', 'Nocturne can’t read your notifications on this PC. Use Windows notification centre below.')); return; }
    if (!notifState.items.length) { box.appendChild(mk('div', 'empty', 'No new notifications.')); return; }
    let lastApp = null;
    for (const n of notifState.items) {
      if (n.app !== lastApp) { lastApp = n.app; box.appendChild(mk('div', 'n-group', n.app)); }
      const card = mk('div', 'n-card');
      card.appendChild(mk('div', 'nt', n.title || n.app));
      if (n.body) card.appendChild(mk('div', 'nb', n.body));
      if (n.time) card.appendChild(mk('div', 'nw', ago(n.time)));
      const x = mk('button', 'nx'); x.setAttribute('aria-label', 'Dismiss'); x.innerHTML = svgDel;
      x.addEventListener('click', (e) => { e.stopPropagation(); card.remove(); notifState.items = notifState.items.filter((i) => i.id !== n.id); renderBell(); api.notifDismiss(n.id); });
      card.appendChild(x);
      box.appendChild(card);
    }
  }
  $('bellBtn').addEventListener('click', () => {
    if (S.bellOpens === 'windows' || notifState.mode === 'windows') { closePop(); toggleCentre(false); api.keys('notifications'); return; }
    openPanel('notifPop');
  });
  $('notifClear').addEventListener('click', () => { notifState.items = []; renderBell(); renderNotifs(); api.notifClear(); });
  $('notifWindows').addEventListener('click', () => { closePop(); api.keys('notifications'); });

  // ----- Calendar -----
  let calMonth = monthStart(new Date()), selDay = null, events = { linked: false, items: [] }, eventsAt = 0;
  function monthStart(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  if (api.onEvents) api.onEvents((e) => { events = e || events; eventsAt = Date.now(); if (openPop === 'calPop') renderCal(); });
  const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
  const evTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
  const evDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  function eventDays() {
    const set = new Set();
    for (const ev of events.items || []) {
      const s0 = new Date(ev.start), e0 = new Date(Math.max(ev.start, ev.end - 1));
      for (let d = new Date(s0.getFullYear(), s0.getMonth(), s0.getDate()); d <= e0 && set.size < 2000; d.setDate(d.getDate() + 1)) set.add(dayKey(d));
    }
    return set;
  }
  function renderCal() {
    $('calMonth').textContent = monthFmt.format(calMonth);
    const grid = $('calGrid'); grid.textContent = '';
    ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].forEach((d) => grid.appendChild(mk('span', 'dow', d)));
    const today = new Date(), has = eventDays();
    const first = new Date(calMonth); const offset = (first.getDay() + 6) % 7;
    const start = new Date(first); start.setDate(1 - offset);
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      if (i >= 35 && d.getMonth() !== calMonth.getMonth()) break;
      const b = mk('button', 'cal-day', d.getDate());
      if (d.getMonth() !== calMonth.getMonth()) b.classList.add('other');
      if (sameDay(d, today)) b.classList.add('today');
      if (selDay && sameDay(d, selDay)) b.classList.add('sel');
      if (has.has(dayKey(d))) b.classList.add('has');
      b.setAttribute('aria-label', evDay.format(d));
      b.addEventListener('click', () => { selDay = d; if (d.getMonth() !== calMonth.getMonth()) calMonth = monthStart(d); renderCal(); });
      grid.appendChild(b);
    }
    renderAgenda();
  }
  function renderAgenda() {
    const list = $('agendaList'); list.textContent = '';
    const now = Date.now();
    let items, title;
    if (selDay) {
      const a = new Date(selDay.getFullYear(), selDay.getMonth(), selDay.getDate()).getTime(), b = a + 86400000;
      items = (events.items || []).filter((e) => e.start < b && e.end > a);
      title = sameDay(selDay, new Date()) ? 'Today' : evDay.format(selDay);
    } else {
      items = (events.items || []).filter((e) => e.end > now).slice(0, 8);
      title = 'Upcoming';
    }
    $('agendaTitle').textContent = title;
    if (!events.linked) {
      const e = mk('div', 'empty small', 'Add a calendar link in Nocturne settings to see your events here.');
      const b = mk('button', 'link', 'Add calendar'); b.addEventListener('click', () => { closePop(); api.openSettings(); });
      list.append(e, b); return;
    }
    if (events.error && !(events.items || []).length) { list.appendChild(mk('div', 'empty small', 'Couldn’t load your calendar. Check the link in settings.')); return; }
    if (!items.length) { list.appendChild(mk('div', 'empty small', selDay ? 'Nothing on this day.' : 'Nothing coming up.')); return; }
    let lastLabel = '';
    for (const ev of items) {
      const row = mk('div', 'ev'); row.appendChild(mk('span', 'bar'));
      const t = mk('div');
      const label = selDay ? '' : (sameDay(new Date(ev.start), new Date()) ? 'Today' : evDay.format(new Date(ev.start)));
      if (label && label !== lastLabel) { lastLabel = label; t.appendChild(mk('div', 'ed', label)); }
      t.appendChild(mk('div', 'et', ev.title));
      t.appendChild(mk('div', 'es', (ev.allDay ? 'All day' : `${evTime.format(new Date(ev.start))} – ${evTime.format(new Date(ev.end))}`) + (ev.location ? ' · ' + ev.location : '')));
      row.appendChild(t); list.appendChild(row);
    }
  }
  $('calPrev').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCal(); });
  $('calNext').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCal(); });
  $('calTodayBtn').addEventListener('click', () => { calMonth = monthStart(new Date()); selDay = null; renderCal(); });
  $('calGrid').addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + (e.deltaY > 0 ? 1 : -1), 1); renderCal(); }, { passive: false });
  $('calPop').addEventListener('wheel', (e) => e.stopPropagation());

  // ----- Weather -----
  const WSVG = {
    clear: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="#F6C453"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="#F6C453" stroke-width="1.8" stroke-linecap="round"/></svg>',
    night: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" fill="#C9C2FF"/></svg>',
    partly: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="9" r="3.6" fill="#F6C453"/><path d="M9 2.5v1.6M2.5 9h1.6M4.4 4.4l1.1 1.1M13.6 4.4l-1.1 1.1" stroke="#F6C453" stroke-width="1.6" stroke-linecap="round"/><path d="M8 19.5h9.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 8 19.5Z" fill="#D8DCE3"/></svg>',
    cloudy: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 19h10.5a4 4 0 0 0 .4-8 5.6 5.6 0 0 0-10.8 1.4A3.3 3.3 0 0 0 7 19Z" fill="#C3C8D1"/></svg>',
    fog: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16M3 13h18M5 17h14" stroke="#C3C8D1" stroke-width="1.8" stroke-linecap="round"/></svg>',
    drizzle: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14.5h10.5a3.6 3.6 0 0 0 .4-7.2 5.2 5.2 0 0 0-10 1.3A3 3 0 0 0 7 14.5Z" fill="#C3C8D1"/><path d="M9 17.5l-.5 1.5M13 17.5l-.5 1.5M17 17.5l-.5 1.5" stroke="#7FB8FF" stroke-width="1.6" stroke-linecap="round"/></svg>',
    rain: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 13.5h10.5a3.6 3.6 0 0 0 .4-7.2 5.2 5.2 0 0 0-10 1.3A3 3 0 0 0 7 13.5Z" fill="#AEB5C0"/><path d="M8.5 16l-1 3M12.5 16l-1 3M16.5 16l-1 3" stroke="#7FB8FF" stroke-width="1.8" stroke-linecap="round"/></svg>',
    snow: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 13.5h10.5a3.6 3.6 0 0 0 .4-7.2 5.2 5.2 0 0 0-10 1.3A3 3 0 0 0 7 13.5Z" fill="#C3C8D1"/><circle cx="8.5" cy="17.5" r="1.1" fill="#fff"/><circle cx="12.5" cy="19" r="1.1" fill="#fff"/><circle cx="16.5" cy="17.5" r="1.1" fill="#fff"/></svg>',
    thunder: '<svg width="ZZ" height="ZZ" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 13.5h10.5a3.6 3.6 0 0 0 .4-7.2 5.2 5.2 0 0 0-10 1.3A3 3 0 0 0 7 13.5Z" fill="#9AA1AD"/><path d="M12.5 13 10 17.5h2.5L11.5 21l4-5.5h-2.5l1-2.5Z" fill="#F6C453"/></svg>',
  };
  const wIcon = (name, size, night) => (WSVG[night && name === 'clear' ? 'night' : name] || WSVG.cloudy).replace(/ZZ/g, String(size));
  let weatherNow = null;
  if (api.onWeather) api.onWeather((w) => { weatherNow = w; renderWeatherChip(); if (openPop === 'weatherPop') renderWeather(); });
  function renderWeatherChip() {
    const chip = $('weatherChip');
    if (!weatherNow || S.showWeather === false) { chip.hidden = true; fitDock(); return; }
    chip.hidden = false;
    const d = weatherNow.data;
    chip.classList.toggle('setup', !weatherNow.place);
    if (!weatherNow.place) { $('weatherIcon').innerHTML = wIcon('partly', 20); $('weatherTemp').textContent = 'Weather'; chip.dataset.tip = 'Set your place for the weather'; }
    else if (d && d.current.temp !== null) {
      $('weatherIcon').innerHTML = wIcon(d.current.icon, 20, !d.current.isDay);
      $('weatherTemp').textContent = Math.round(d.current.temp) + '°';
      chip.dataset.tip = `${weatherNow.place.name}: ${d.current.label}, ${Math.round(d.current.temp)}°`;
    } else { $('weatherIcon').innerHTML = wIcon('cloudy', 20); $('weatherTemp').textContent = '–'; chip.dataset.tip = 'Weather unavailable right now'; }
    chip.setAttribute('aria-label', chip.dataset.tip);
    fitDock();
  }
  $('weatherChip').addEventListener('click', () => { hideTip(); if (weatherNow && !weatherNow.place) { closePop(); api.openSettings(); return; } openPanel('weatherPop'); });
  $('wChange').addEventListener('click', () => { closePop(); api.openSettings(); });
  const hourFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit' });
  const wdFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
  function renderWeather() {
    const body = $('wBody'); body.textContent = '';
    const w = weatherNow;
    $('wPlace').textContent = w && w.place ? w.place.name : 'Weather';
    if (!w || !w.data) { body.appendChild(mk('div', 'empty', w && w.error ? 'Couldn’t get the weather right now. Nocturne will try again shortly.' : 'Loading the weather…')); return; }
    const d = w.data, u = d.units === 'f' ? '°F' : '°C', wind = 'mph';
    const now = mk('div', 'w-now');
    const ic = mk('span'); ic.innerHTML = wIcon(d.current.icon, 56, !d.current.isDay);
    const txt = mk('div');
    txt.append(mk('div', 'big', Math.round(d.current.temp) + '°'));
    const side = mk('div');
    side.append(mk('div', 'lbl', d.current.label), mk('div', 'sub', `Feels like ${Math.round(d.current.feels)}° · ${d.current.humidity}% humidity · ${Math.round(d.current.wind)} ${wind} wind`));
    now.append(ic, txt, side);
    body.appendChild(now);
    const hours = mk('div', 'w-hours');
    d.hours.slice(0, 8).forEach((h, i) => {
      const c = mk('div');
      c.appendChild(mk('span', 'h', i === 0 ? 'Now' : hourFmt.format(new Date(h.time))));
      const hi = mk('span'); hi.innerHTML = wIcon(h.icon, 22); c.appendChild(hi);
      c.appendChild(mk('span', '', Math.round(h.temp) + '°'));
      c.appendChild(mk('span', 'r', h.rain ? h.rain + '%' : ''));
      hours.appendChild(c);
    });
    body.appendChild(hours);
    const days = mk('div', 'w-days');
    d.days.forEach((day, i) => {
      const r = mk('div', 'w-day');
      r.appendChild(mk('span', '', i === 0 ? 'Today' : wdFmt.format(new Date(day.date + 'T12:00'))));
      const di = mk('span'); di.innerHTML = wIcon(day.icon, 20); r.appendChild(di);
      r.appendChild(mk('span', 'r', day.rain ? day.rain + '% rain' : ''));
      r.appendChild(mk('span', 'lo', Math.round(day.min) + '°'));
      r.appendChild(mk('span', 'hi', Math.round(day.max) + '°'));
      days.appendChild(r);
    });
    body.appendChild(days);
    body.appendChild(mk('div', 'w-note', `In ${u} · Weather data by Open-Meteo`));
  }

  // ----- Virtual desktops -----
  let deskState = null;
  if (api.onDesktops) api.onDesktops((d) => { deskState = d; renderDesks(); });
  function renderDesks() {
    const d = deskState, mode = S.desktopSwitcher || 'auto';
    const show = !!d && mode !== 'off' && (mode === 'always' || d.desktops.length > 1);
    $('desks').hidden = !show;
    const box = $('deskDots'); box.textContent = '';
    if (!show) { fitDock(); return; }
    d.desktops.forEach((dk, i) => {
      const b = mk('button', 'desk-dot' + (i === d.current ? ' current' : ''));
      b.appendChild(mk('i'));
      b.setAttribute('aria-label', dk.name + (i === d.current ? ' (current)' : ''));
      b.addEventListener('click', () => { if (i !== d.current) api.desktopSwitch(i); });
      b.addEventListener('mouseenter', () => showTip(b, dk.name));
      b.addEventListener('mouseleave', hideTip);
      box.appendChild(b);
    });
    fitDock();
  }
  $('deskAdd').addEventListener('click', () => api.desktopNew && api.desktopNew());
  $('deskAdd').addEventListener('mouseenter', () => showTip($('deskAdd'), 'New desktop'));
  $('deskAdd').addEventListener('mouseleave', hideTip);
  $('desks').addEventListener('wheel', (e) => {
    if (!deskState) return;
    e.preventDefault(); e.stopPropagation();
    const i = deskState.current + (e.deltaY > 0 ? 1 : -1);
    if (i >= 0 && i < deskState.desktops.length) api.desktopSwitch(i);
  }, { passive: false });

  // ----- Folder stacks -----
  var stackDirs = [], stackOpenDir = null;   // var: fitDock may run before this line
  const folderSvg = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 9a3 3 0 0 1 3-3h6.2l3 3H26a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" fill="var(--accent)" opacity=".9"/><path d="M3 13h26v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" fill="var(--accent)"/><path d="M16 15v7M12.8 19l3.2 3.2 3.2-3.2" fill="none" stroke="#111" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity=".7"/></svg>';
  const folderSvgPlain = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 9a3 3 0 0 1 3-3h6.2l3 3H26a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" fill="var(--accent)" opacity=".9"/><path d="M3 13h26v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" fill="var(--accent)"/></svg>';
  if (api.onStacks) api.onStacks((list) => { stackDirs = Array.isArray(list) ? list : []; renderStacks(); });
  function renderStacks() {
    const box = $('stacks'); box.textContent = '';
    for (const st of stackDirs) {
      const b = mk('button', 'stack');
      b.innerHTML = /downloads$/i.test(st.path) ? folderSvg : folderSvgPlain;
      b.setAttribute('aria-label', st.name + ' folder');
      b.addEventListener('click', () => { hideTip(); openStack(st, b); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); hideTip(); closePop(); api.stackMenu(st.path); });
      b.addEventListener('mouseenter', () => { if (openPop !== 'stackPop') showTip(b, st.name); });
      b.addEventListener('mouseleave', hideTip);
      box.appendChild(b);
    }
    fitDock();
  }
  async function openStack(st, btn) {
    if (openPop === 'stackPop' && stackOpenDir === st.path) { closePop(); return; }
    stackOpenDir = st.path;
    $('stackName').textContent = st.name;
    const grid = $('stackGrid'); grid.textContent = '';
    grid.appendChild(mk('div', 'empty small', 'Loading…'));
    if (openPop === 'stackPop') closePop();
    openPopup('stackPop', btn); btn.classList.add('open');
    const r = await api.stackFiles(st.path).catch(() => null);
    if (openPop !== 'stackPop' || stackOpenDir !== st.path) return;
    grid.textContent = '';
    if (!r || r.error) { grid.appendChild(mk('div', 'empty small', 'Couldn’t open this folder.')); return; }
    if (!r.files.length) { grid.appendChild(mk('div', 'empty small', 'This folder is empty.')); return; }
    for (const f of r.files.slice(0, 16)) {
      const t = mk('button', 's-file'); t.draggable = true;
      if (f.icon) { const i = document.createElement('img'); i.src = f.icon; i.alt = ''; i.draggable = false; t.appendChild(i); } else t.appendChild(mk('span', 'ph'));
      t.appendChild(mk('span', '', f.name));
      t.title = f.name;
      t.addEventListener('click', () => { closePop(); api.stackOpen(f.path); });
      t.addEventListener('dragstart', (e) => { e.preventDefault(); api.stackDrag(f.path, f.icon); });
      grid.appendChild(t);
    }
    // Position again now that the grid has its final size
    const rr = btn.getBoundingClientRect(), pop = $('stackPop');
    if (!isVertical()) pop.style.left = Math.max(12, Math.min(window.innerWidth - pop.offsetWidth - 12, rr.left + rr.width / 2 - pop.offsetWidth / 2)) + 'px';
  }
  $('stackOpenFolder').addEventListener('click', () => { const d = stackOpenDir; closePop(); if (d) api.stackOpen(d); });

  // ----- Start panel -----
  let startInfo = null;
  function showStartView(v) { $('startHome').classList.toggle('hidden-view', v !== 'home'); $('startAll').classList.toggle('hidden-view', v !== 'all'); }
  async function loadStart() {
    showStartView('home');
    $('powerMenu').hidden = true;
    const data = await api.startData().catch(() => null);
    if (!data || openPop !== 'startPop') return;
    startInfo = data;
    $('startUser').textContent = data.user || 'You';
    $('startAvatar').textContent = (data.user || '?').charAt(0).toUpperCase();
    await withIcons([...data.pinned.map((a) => a.path), ...data.recent.map((r) => r.path)]);
    renderStartHome();
  }
  function appTile(a) {
    const b = mk('button', 's-app');
    b.append(iconEl(a.path, a.title), mk('span', '', a.title));
    b.title = a.title;
    b.addEventListener('click', () => { closePop(); api.startLaunch(a.path); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); api.startAppMenu(a.path); });
    return b;
  }
  function renderStartHome() {
    const d = startInfo; if (!d) return;
    const grid = $('startPinned'); grid.textContent = '';
    if (!d.pinned.length) grid.appendChild(mk('div', 'empty small', 'Right-click an app in All apps to pin it here.'));
    d.pinned.slice(0, 18).forEach((a) => grid.appendChild(appTile(a)));
    const rec = $('startRecent'); rec.textContent = '';
    if (!d.recent.length) rec.appendChild(mk('div', 'empty small', 'Files you open will show up here.'));
    for (const r of d.recent.slice(0, 6)) {
      const row = mk('button', 's-row');
      row.append(iconEl(r.path, r.name), mk('span', 'rn', r.name), mk('span', 'rt', ago(r.time)));
      row.title = r.path;
      row.addEventListener('click', () => { closePop(); api.startLaunch(r.path); });
      rec.appendChild(row);
    }
  }
  async function renderStartAll() {
    const d = startInfo; if (!d) return;
    const list = $('startAllList'); list.textContent = '';
    let letter = '';
    const rows = [];
    for (const a of d.apps) {
      const L = /[a-z]/i.test(a.title.charAt(0)) ? a.title.charAt(0).toUpperCase() : '#';
      if (L !== letter) { letter = L; list.appendChild(mk('div', 's-letter', L)); }
      const row = mk('button', 's-row');
      row.dataset.path = a.path;
      row.append(mk('span', 'fallback', a.title.charAt(0).toUpperCase()), mk('span', 'rn', a.title));
      row.addEventListener('click', () => { closePop(); api.startLaunch(a.path); });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); api.startAppMenu(a.path); });
      list.appendChild(row); rows.push(row);
    }
    // Icons arrive in batches so the list appears straight away
    for (let i = 0; i < rows.length; i += 40) {
      const batch = rows.slice(i, i + 40);
      await withIcons(batch.map((r) => r.dataset.path));
      if (openPop !== 'startPop') return;
      batch.forEach((r) => { const src = iconCache[r.dataset.path]; if (src) r.replaceChild(iconEl(r.dataset.path, ''), r.firstChild); });
    }
  }
  $('startAllBtn').addEventListener('click', () => { showStartView('all'); renderStartAll(); });
  $('startBackBtn').addEventListener('click', () => showStartView('home'));
  $('startSearch').addEventListener('click', () => { closePop(); api.openPalette(); });
  $('startWin').addEventListener('click', () => { closePop(); api.windowsStart ? api.windowsStart() : api.launcherClick(); });
  $('powerBtn').addEventListener('click', () => { const m = $('powerMenu'); m.hidden = !m.hidden; $('powerBtn').setAttribute('aria-expanded', String(!m.hidden)); });
  document.querySelectorAll('[data-power]').forEach((b) => b.addEventListener('click', () => { closePop(); api.startPower(b.dataset.power); }));
  if (api.onStartRefresh) api.onStartRefresh(() => { if (openPop === 'startPop') api.startData().then((d) => { startInfo = d; return withIcons(d.pinned.map((a) => a.path)); }).then(renderStartHome).catch(() => {}); });

  // ----- Updates -----
  if (api.onUpdate) api.onUpdate((u) => {
    const ready = u && u.status === 'ready';
    $('updateDot').hidden = !ready;
    $('updateBanner').hidden = !ready;
    if (ready) $('updateText').textContent = `Nocturne ${u.version} is ready`;
  });
  $('updateBanner').addEventListener('click', () => api.updateInstall && api.updateInstall());

  // ----- Buttons -----
  $('launcher').addEventListener('click', () => {
    if (S.launcherOpens === 'windows' || !api.startData) { closePop(); api.launcherClick(); return; }
    if (openPopup('startPop')) loadStart();
  });
  $('launcher').addEventListener('contextmenu', (e) => { e.preventDefault(); closeTrayPop(); api.launcherMenu(); });
  $('searchBtn').addEventListener('click', () => api.openPalette());
  document.querySelectorAll('[data-keys]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.keys;
    if (['quicksettings', 'notifications', 'taskview', 'desktop'].includes(k)) toggleCentre(false);
    api.keys(k);
  }));
  document.querySelectorAll('[data-panel]').forEach((b) => b.addEventListener('click', () => { toggleCentre(false); openPanel(b.dataset.panel); }));
  document.querySelectorAll('[data-uri]').forEach((b) => b.addEventListener('click', () => { closePop(); if (api.openUri) api.openUri(b.dataset.uri); }));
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
    $('ccBtn').classList.toggle('open', centreOpen);
    $('ccBtn').setAttribute('aria-expanded', String(centreOpen));
    if (S.clockOpens === 'centre') $('clock').classList.toggle('open', centreOpen);
    if (!centreOpen) setIgnore(true);
    updateBusy();
  }
  $('clock').addEventListener('click', () => {
    if (S.clockOpens === 'centre') { toggleCentre(); return; }
    if (openPopup('calPop')) { calMonth = monthStart(new Date()); selDay = null; renderCal(); if (api.eventsRefresh && Date.now() - eventsAt > 5 * 60 * 1000) api.eventsRefresh(); }
  });
  $('ccBtn').addEventListener('click', () => toggleCentre());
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
    $('calToday').textContent = longFmt.format(d);
    $('calTime').textContent = timeFmt.format(d);
    if (d.getDate() !== lastDay) { lastDay = d.getDate(); if (openPop === 'calPop') renderCal(); }
  }
  let lastDay = new Date().getDate();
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
      // 0.5 previews
      onStatus: on({ net: { kind: 'wifi', ssid: 'VM0420113', signal: 78, hasWifi: true }, power: location.hash.includes('battery') ? { battery: true, percent: 64, charging: false, pluggedIn: false, saver: false, secondsLeft: 11400 } : { battery: false }, radios: { wifi: true, bluetooth: true } }),
      statusGet: async () => ({ net: { kind: 'wifi', ssid: 'VM0420113', signal: 78, hasWifi: true }, power: { battery: true, percent: 64, charging: false, pluggedIn: false, saver: false, secondsLeft: 11400 }, radios: { wifi: true, bluetooth: true } }),
      netList: async () => [{ ssid: 'VM0420113', signal: 78, secure: true, saved: true, current: true }, { ssid: 'BT-Hub6-XQ2C', signal: 61, secure: true, saved: false }, { ssid: 'SKY4F21A', signal: 40, secure: true, saved: false }, { ssid: 'BTWi-fi', signal: 30, secure: false, saved: false }],
      btDevices: async () => [{ name: 'WH-1000XM5', connected: true }, { name: 'Xbox Wireless Controller', connected: false }, { name: 'MX Master 3S', connected: true }],
      radioSet: async () => ({ ok: true }), netConnect: async () => true, netDisconnect: noop, openUri: noop,
      onNotifs: on({ mode: 'nocturne', items: [
        { id: '1', app: 'Discord', title: 'Jamie', body: 'are you on tonight? we need one more for ranked', time: Date.now() - 4 * 60000 },
        { id: '2', app: 'Discord', title: 'Kai', body: 'sent the clip in #highlights', time: Date.now() - 26 * 60000 },
        { id: '3', app: 'Microsoft Edge', title: 'Your download is complete', body: 'Nocturne-0.4.1-windows-x64.zip', time: Date.now() - 52 * 60000 },
        { id: '4', app: 'Windows Security', title: 'Virus & threat protection', body: 'No action needed. The last scan found no threats.', time: Date.now() - 3 * 3600000 },
      ] }),
      notifDismiss: noop, notifClear: noop, notifRefresh: noop,
      onWeather: on(location.hash.includes('noweather') ? { place: null } : { place: { name: 'London', lat: 51.51, lon: -0.13 }, data: (() => {
        const t0 = new Date(); t0.setMinutes(0, 0, 0);
        const icons = ['rain', 'rain', 'cloudy', 'cloudy', 'partly', 'cloudy', 'drizzle', 'rain'];
        return { units: 'c', current: { temp: 8.4, feels: 5.2, humidity: 84, wind: 14, isDay: false, label: 'Light rain', icon: 'rain' },
          hours: icons.map((ic, i) => ({ time: new Date(t0.getTime() + i * 3600000).toISOString(), temp: 8 - i * 0.4, rain: ic === 'rain' ? 70 : ic === 'drizzle' ? 40 : 10, icon: ic })),
          days: ['rain', 'partly', 'cloudy', 'clear', 'rain', 'snow'].map((ic, i) => { const d = new Date(); d.setDate(d.getDate() + i); return { date: d.toISOString().slice(0, 10), icon: ic, min: 3 + (i % 3), max: 9 + (i % 4), rain: ic === 'rain' ? 80 : ic === 'snow' ? 60 : 10 }; }) };
      })() }),
      onEvents: on({ linked: true, items: (() => { const d = (dd, h, m) => { const x = new Date(); x.setDate(x.getDate() + dd); x.setHours(h, m, 0, 0); return x.getTime(); };
        return [{ title: 'Morning stand-up', location: 'Teams', start: d(0, 9, 30), end: d(0, 9, 45) }, { title: 'Gym', start: d(0, 18, 30), end: d(0, 19, 30) },
          { title: 'Team catch-up', start: d(1, 10, 0), end: d(1, 10, 30) }, { title: 'Bin day', allDay: true, start: d(3, 0, 0), end: d(4, 0, 0) }, { title: 'Dentist', location: 'High Street', start: d(6, 14, 15), end: d(6, 15, 0) }]; })() }),
      eventsRefresh: noop, weatherRefresh: noop,
      onDesktops: on({ desktops: [{ name: 'Desktop 1' }, { name: 'Gaming' }, { name: 'Work' }], current: 1 }), desktopSwitch: noop, desktopNew: noop,
      onStacks: on([{ path: 'C:\\Users\\alex\\Downloads', name: 'Downloads' }]), stackMenu: noop, stackOpen: noop, stackDrag: noop,
      stackFiles: async () => ({ files: ['Nocturne-0.4.1-windows-x64.zip', 'invoice-december.pdf', 'holiday-photo.jpg', 'setup.exe', 'notes.txt', 'track.mp3', 'design-v2.png', 'report.docx'].map((n) => ({ path: n, name: n, icon: '' })) }),
      startData: async () => ({ user: 'alex', pinned: ['File Explorer', 'Microsoft Edge', 'Google Chrome', 'Settings', 'Spotify', 'Discord', 'Steam', 'Notepad', 'Calculator', 'Photos', 'Terminal', 'Blender'].map((t) => ({ title: t, path: t })),
        recent: [['Nocturne notes.docx', 12], ['Budget 2026.xlsx', 80], ['wallpaper.png', 200], ['cv-final.pdf', 1500], ['script.txt', 3000], ['song idea.mp3', 9000]].map(([n, m]) => ({ name: n, path: n, time: Date.now() - m * 60000 })),
        apps: ['Blender', 'Calculator', 'Claude', 'Discord', 'File Explorer', 'Google Chrome', 'Microsoft Edge', 'Notepad', 'OBS Studio', 'Paint', 'Photos', 'Settings', 'Spotify', 'Steam', 'Terminal', 'Visual Studio Code'].map((t) => ({ title: t, path: t })) }),
      startLaunch: noop, startAppMenu: noop, startPower: noop, windowsStart: noop, icons: async () => ({}),
    };
  }
  if (!window.nocturne) {
    const m = (location.hash.match(/show=(\w+)/) || [])[1];
    setTimeout(() => {
      if (location.hash.includes('open')) toggleCentre(true);
      if (m === 'start') $('launcher').click();
      else if (m === 'cal') $('clock').click();
      else if (m === 'stack') { const b = document.querySelector('.stack'); if (b) b.click(); }
      else if (m) openPanel(m + 'Pop');
    }, 300);
  }
})();
