'use strict';
// Weather from Open-Meteo (free, no account or key). The place is chosen in Nocturne's settings.

const CODES = {
  0: ['Clear', 'clear'], 1: ['Mostly clear', 'partly'], 2: ['Partly cloudy', 'partly'], 3: ['Cloudy', 'cloudy'],
  45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'],
  51: ['Light drizzle', 'drizzle'], 53: ['Drizzle', 'drizzle'], 55: ['Heavy drizzle', 'drizzle'], 56: ['Freezing drizzle', 'drizzle'], 57: ['Freezing drizzle', 'drizzle'],
  61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 66: ['Freezing rain', 'rain'], 67: ['Freezing rain', 'rain'],
  71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
  80: ['Light showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy showers', 'rain'], 85: ['Snow showers', 'snow'], 86: ['Heavy snow showers', 'snow'],
  95: ['Thunderstorm', 'thunder'], 96: ['Thunderstorm with hail', 'thunder'], 99: ['Thunderstorm with hail', 'thunder'],
};
const describe = (code) => { const c = CODES[code] || ['Unknown', 'cloudy']; return { label: c[0], icon: c[1] }; };

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const validCoord = (lat, lon) => num(lat) !== null && num(lon) !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

async function getJson(net, url) {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Nocturne taskbar' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

async function geocode(net, query) {
  const q = String(query || '').trim().slice(0, 80);
  if (q.length < 2) return [];
  const j = await getJson(net, 'https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=' + encodeURIComponent(q));
  return (j.results || []).filter((r) => validCoord(r.latitude, r.longitude)).map((r) => ({
    name: String(r.name || '').slice(0, 60),
    detail: [r.admin1, r.country].filter(Boolean).join(', ').slice(0, 80),
    lat: Math.round(r.latitude * 1e4) / 1e4, lon: Math.round(r.longitude * 1e4) / 1e4,
  }));
}

function shape(j, units) {
  const cur = j.current || {}, h = j.hourly || {}, d = j.daily || {};
  const now = Date.now();
  const curHour = String(cur.time || '').slice(0, 13);   // the place's own local time, e.g. 2026-12-11T17
  const hours = [];
  (h.time || []).forEach((t, i) => {
    if (hours.length < 12 && (!curHour || String(t).slice(0, 13) >= curHour)) hours.push({ time: t, temp: num(h.temperature_2m[i]), rain: num(h.precipitation_probability && h.precipitation_probability[i]), ...describe(h.weather_code[i]) });
  });
  const days = (d.time || []).slice(0, 6).map((t, i) => ({ date: t, max: num(d.temperature_2m_max[i]), min: num(d.temperature_2m_min[i]), rain: num(d.precipitation_probability_max && d.precipitation_probability_max[i]), ...describe(d.weather_code[i]) }));
  return {
    units, at: now,
    current: { temp: num(cur.temperature_2m), feels: num(cur.apparent_temperature), humidity: num(cur.relative_humidity_2m), wind: num(cur.wind_speed_10m), isDay: cur.is_day !== 0, ...describe(cur.weather_code) },
    hours, days,
    sunrise: d.sunrise ? d.sunrise[0] : null, sunset: d.sunset ? d.sunset[0] : null,
  };
}

async function forecast(net, lat, lon, units) {
  if (!validCoord(lat, lon)) throw new Error('No place set');
  const u = units === 'f' ? '&temperature_unit=fahrenheit&wind_speed_unit=mph' : '&wind_speed_unit=mph';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=6${u}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day'
    + '&hourly=temperature_2m,weather_code,precipitation_probability'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset';
  return shape(await getJson(net, url), units === 'f' ? 'f' : 'c');
}

module.exports = { geocode, forecast, describe, shape, validCoord };
