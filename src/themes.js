'use strict';
// Built-in themes and theme files. A theme file is a small JSON file (*.nocturne-theme) that people
// can share; only the keys listed in THEME_KEYS are read from it.

const THEME_KEYS = ['barColor', 'barOpacity', 'accent', 'textColor', 'radius', 'iconSize', 'magnify'];

const BUILT_IN = [
  { name: 'Nocturne', barColor: '#000000', barOpacity: 0.5, accent: '#9B8CFF', textColor: '#F2F2F2', radius: 20 },
  { name: 'Graphite', barColor: '#232323', barOpacity: 0.94, accent: '#9B8CFF', textColor: '#EDEDED', radius: 20 },
  { name: 'Midnight', barColor: '#0B1020', barOpacity: 0.7, accent: '#6FB7FF', textColor: '#E8EEFF', radius: 20 },
  { name: 'Ember', barColor: '#1A1210', barOpacity: 0.75, accent: '#F2B266', textColor: '#F5ECE6', radius: 18 },
  { name: 'Moss', barColor: '#0F1712', barOpacity: 0.75, accent: '#7FD1A8', textColor: '#E9F3EC', radius: 18 },
  { name: 'Square', barColor: '#000000', barOpacity: 0.65, accent: '#FF7A90', textColor: '#F2F2F2', radius: 6 },
];

const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const VALID = {
  barColor: isHex, accent: isHex, textColor: isHex,
  barOpacity: (v) => typeof v === 'number' && v >= 0.2 && v <= 1,
  radius: (v) => Number.isInteger(v) && v >= 0 && v <= 30,
  iconSize: (v) => Number.isInteger(v) && v >= 24 && v <= 44,
  magnify: (v) => typeof v === 'boolean',
};

// Keep only known, valid keys from a theme someone shared
function cleanTheme(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const t = { name: typeof raw.name === 'string' ? raw.name.slice(0, 40) : 'Imported theme' };
  let n = 0;
  for (const k of THEME_KEYS) if (k in raw && VALID[k](raw[k])) { t[k] = raw[k]; n++; }
  return n ? t : null;
}

function themeFromSettings(s, name) {
  const t = { name: name || 'My theme', format: 'nocturne-theme', version: 1 };
  for (const k of THEME_KEYS) if (k in s) t[k] = s[k];
  return t;
}

module.exports = { BUILT_IN, THEME_KEYS, cleanTheme, themeFromSettings, VALID };
