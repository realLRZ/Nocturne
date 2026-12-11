'use strict';
// Upcoming events from an iCal (.ics) link, such as Google Calendar's "secret address in iCal format"
// or an Outlook "published calendar" link. Handles all-day events and common repeating events.

function unfold(text) { return String(text || '').replace(/\r\n/g, '\n').replace(/\n[ \t]/g, ''); }
function unescape(v) { return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim(); }

// "DTSTART;TZID=Europe/London:20261211T090000" -> { date, allDay }
function parseDate(params, value) {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined || /VALUE=DATE(?!-)/.test(params)) return { date: new Date(+y, +mo - 1, +d), allDay: true };
  // Times with a time zone name are shown as written, which is right when the calendar is in your own zone
  const date = z ? new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0))) : new Date(+y, +mo - 1, +d, +h, +mi, +(s || 0));
  return { date, allDay: false };
}

function parseEvents(text) {
  const events = [];
  let cur = null;
  for (const line of unfold(text).split('\n')) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur && cur.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const head = line.slice(0, i), value = line.slice(i + 1);
    const [name, ...params] = head.split(';');
    const p = params.join(';');
    switch (name.toUpperCase()) {
      case 'SUMMARY': cur.title = unescape(value).slice(0, 160); break;
      case 'LOCATION': cur.location = unescape(value).slice(0, 160); break;
      case 'UID': cur.uid = value.trim(); break;
      case 'STATUS': cur.status = value.trim().toUpperCase(); break;
      case 'DTSTART': { const d = parseDate(p, value); if (d) { cur.start = d.date; cur.allDay = d.allDay; } break; }
      case 'DTEND': { const d = parseDate(p, value); if (d) cur.end = d.date; break; }
      case 'RRULE': cur.rrule = value.trim(); break;
      case 'RECURRENCE-ID': { const d = parseDate(p, value); if (d) cur.recurrenceId = d.date; break; }
      case 'EXDATE': for (const v of value.split(',')) { const d = parseDate(p, v); if (d) cur.exdates.push(d.date.getTime()); } break;
      default: break;
    }
  }
  return events.filter((e) => e.status !== 'CANCELLED');
}

const DAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
function rule(r) {
  const o = {};
  for (const part of String(r || '').split(';')) { const [k, v] = part.split('='); if (k && v) o[k.toUpperCase()] = v; }
  return o;
}

// Every start time of an event between from and to (at most 200 per event)
function occurrences(ev, from, to) {
  const dur = ev.end ? ev.end - ev.start : (ev.allDay ? 86400000 : 3600000);
  const out = [];
  const push = (d) => { if (d.getTime() + dur > from.getTime() && d < to && !ev.exdates.includes(d.getTime())) out.push(new Date(d)); };
  if (!ev.rrule) { push(ev.start); return out.map((s) => ({ start: s, end: new Date(s.getTime() + dur) })); }
  const r = rule(ev.rrule);
  const freq = r.FREQ, interval = Math.max(1, parseInt(r.INTERVAL || '1', 10) || 1);
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const until = r.UNTIL ? (parseDate('', r.UNTIL) || {}).date : null;
  const byDay = r.BYDAY ? r.BYDAY.split(',').map((d) => DAYS[d.slice(-2)]).filter((d) => d !== undefined) : null;
  let n = 0, guard = 0;
  const end = until && until < to ? until : to;
  const step = (d, k) => {
    const x = new Date(d);
    if (freq === 'DAILY') x.setDate(x.getDate() + k);
    else if (freq === 'WEEKLY') x.setDate(x.getDate() + 7 * k);
    else if (freq === 'MONTHLY') x.setMonth(x.getMonth() + k);
    else if (freq === 'YEARLY') x.setFullYear(x.getFullYear() + k);
    return x;
  };
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) { push(ev.start); return out.map((s) => ({ start: s, end: new Date(s.getTime() + dur) })); }
  for (let base = new Date(ev.start); base <= end && n < count && guard < 5000; base = step(base, interval), guard++) {
    if (freq === 'WEEKLY' && byDay && byDay.length) {
      const weekStart = new Date(base); weekStart.setDate(base.getDate() - base.getDay());
      for (const wd of byDay.slice().sort()) {
        const d = new Date(weekStart); d.setDate(weekStart.getDate() + wd);
        d.setHours(ev.start.getHours(), ev.start.getMinutes(), ev.start.getSeconds(), 0);
        if (d < ev.start || d > end || n >= count) continue;
        n++; push(d);
      }
    } else { n++; push(base); }
    if (out.length >= 200) break;
  }
  return out.map((s) => ({ start: s, end: new Date(s.getTime() + dur) }));
}

function upcoming(text, from = new Date(), days = 45) {
  const to = new Date(from.getTime() + days * 86400000);
  const events = parseEvents(text);
  const moved = new Set(events.filter((e) => e.recurrenceId && e.uid).map((e) => e.uid + '|' + e.recurrenceId.getTime()));
  const list = [];
  for (const ev of events) {
    for (const o of occurrences(ev, from, to)) {
      if (!ev.recurrenceId && ev.uid && moved.has(ev.uid + '|' + o.start.getTime())) continue;   // this one was moved
      list.push({ title: ev.title || 'Busy', location: ev.location || '', allDay: !!ev.allDay, start: o.start.getTime(), end: o.end.getTime() });
    }
  }
  return list.sort((a, b) => a.start - b.start).slice(0, 150);
}

const validIcalUrl = (u) => {
  if (typeof u !== 'string' || u.length > 1000) return false;
  if (u === '') return true;
  try { const x = new URL(u.replace(/^webcal:/i, 'https:')); return x.protocol === 'https:'; } catch (e) { return false; }
};

module.exports = { parseEvents, occurrences, upcoming, validIcalUrl };
