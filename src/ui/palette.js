'use strict';
(function () {
  const api = window.nocturne;
  const q = document.getElementById('q');
  const list = document.getElementById('list');
  let data = { apps: [], windows: [], settings: [], commands: [] };
  let results = [];
  let sel = 0;
  const iconCache = {};
  let renderToken = 0;

  api.onSettings((s) => { if (s.accent) document.documentElement.style.setProperty('--accent', s.accent); });
  api.onPaletteData((d) => { data = d; q.value = ''; sel = 0; update(); setTimeout(() => q.focus(), 10); });

  function score(text, query) {
    const t = text.toLowerCase();
    if (!query) return 1;
    if (t === query) return 100;
    if (t.startsWith(query)) return 80 - t.length / 100;
    const words = t.split(/[\s\-_.()]+/);
    if (words.some((w) => w.startsWith(query))) return 60 - t.length / 100;
    const initials = words.map((w) => w[0] || '').join('');
    if (initials.startsWith(query)) return 50;
    const at = t.indexOf(query);
    if (at >= 0) return 40 - at / 10;
    let i = 0;
    for (const ch of t) if (ch === query[i]) i++;
    return i === query.length ? 15 - t.length / 100 : 0;
  }

  async function update() {
    const query = q.value.trim().toLowerCase();
    const token = ++renderToken;
    const groups = [];
    const calcValue = query ? await api.calc(query) : null;
    if (token !== renderToken) return;
    if (calcValue !== null && calcValue !== undefined) groups.push(['MATHS', [{ type: 'calc', title: `= ${calcValue}`, sub: 'Press Enter to copy', value: calcValue }]]);
    const pick = (arr, n) => arr.map((x) => [x, score(x.title, query)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([x]) => x);
    if (!query) {
      groups.push(['OPEN WINDOWS', data.windows.slice(0, 6)]);
      groups.push(['COMMANDS', data.commands.slice(0, 4)]);
    } else {
      groups.push(['APPS', pick(data.apps, 6)]);
      groups.push(['WINDOWS', pick(data.windows, 4)]);
      groups.push(['SETTINGS', pick(data.settings, 3)]);
      groups.push(['COMMANDS', pick(data.commands, 3)]);
      groups.push(['WEB', [{ type: 'web', title: `Search the web for “${q.value.trim()}”`, sub: 'Opens your browser', query: q.value.trim() }]]);
    }
    results = [];
    list.textContent = '';
    for (const [label, items] of groups) {
      if (!items.length) continue;
      const g = document.createElement('div'); g.className = 'group'; g.textContent = label; list.appendChild(g);
      for (const it of items) {
        const idx = results.length; results.push(it);
        const b = document.createElement('button');
        b.className = 'item'; b.setAttribute('role', 'option'); b.dataset.idx = idx;
        const ico = document.createElement('span'); ico.className = 'ico';
        if (it.path && iconCache[it.path]) { const img = document.createElement('img'); img.src = iconCache[it.path]; img.alt = ''; ico.appendChild(img); }
        else ico.textContent = it.type === 'calc' ? '=' : it.type === 'web' ? '↗' : it.type === 'setting' ? '⚙' : it.type === 'command' ? '›' : (it.title || '?').charAt(0).toUpperCase();
        const txt = document.createElement('span'); txt.className = 'txt';
        const t = document.createElement('span'); t.className = 't'; t.textContent = it.title;
        const s = document.createElement('span'); s.className = 's'; s.textContent = it.sub || '';
        txt.append(t, s);
        b.append(ico, txt);
        b.addEventListener('mousemove', () => { if (sel !== idx) { sel = idx; mark(); } });
        b.addEventListener('click', () => run(idx));
        list.appendChild(b);
      }
    }
    if (!results.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'No matches'; list.appendChild(e); }
    sel = Math.min(sel, Math.max(0, results.length - 1));
    mark();
    const need = results.filter((r) => r.path && !(r.path in iconCache)).map((r) => r.path);
    if (need.length) {
      need.forEach((p) => { iconCache[p] = ''; });
      const got = await api.icons(need);
      Object.assign(iconCache, got);
      if (token === renderToken && Object.values(got).some(Boolean)) update();
    }
  }

  function mark() {
    list.querySelectorAll('.item').forEach((b) => {
      const on = Number(b.dataset.idx) === sel;
      b.classList.toggle('sel', on);
      b.setAttribute('aria-selected', String(on));
      if (on) b.scrollIntoView({ block: 'nearest' });
    });
  }

  function run(i) { const it = results[i]; if (it) api.runPaletteItem(it); }

  document.addEventListener('mousedown', (e) => { if (!e.target.closest('.box')) api.hidePalette(); });
  q.addEventListener('input', () => { sel = 0; update(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(results.length - 1, sel + 1); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); api.hidePalette(); }
  });
})();
