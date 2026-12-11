'use strict';
// Tests for the 0.5 parsers: calendar links, netsh output, notification payloads, desktops, weather.
const assert = require('assert');
const ical = require('../src/ical');
const network = require('../src/network');
const notifs = require('../src/notifications');
const desktops = require('../src/desktops');
const weather = require('../src/weather');

// ---- iCal ----
const ics = [
  'BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Dentist\\, check-up', 'LOCATION:High St', 'DTSTART:20261214T141500', 'DTEND:20261214T150000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:b', 'SUMMARY:Bin day', 'DTSTART;VALUE=DATE:20261217', 'DTEND;VALUE=DATE:20261218', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:c', 'SUMMARY:Gym', 'DTSTART:20261201T183000', 'DTEND:20261201T193000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,TH', 'EXDATE:20261215T183000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:d', 'SUMMARY:Long title that is folded', ' over two lines', 'DTSTART:20261212T090000Z', 'DTEND:20261212T093000Z', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:e', 'SUMMARY:Cancelled', 'STATUS:CANCELLED', 'DTSTART:20261213T090000', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:c', 'RECURRENCE-ID:20261217T183000', 'SUMMARY:Gym (moved)', 'DTSTART:20261217T200000', 'DTEND:20261217T210000', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');
const list = ical.upcoming(ics, new Date(2026, 11, 11), 14);
const titles = list.map((e) => e.title);
assert.ok(titles.includes('Dentist, check-up'), 'escaped comma');
assert.ok(titles.includes('Long title that is foldedover two lines'), 'folded line');
assert.ok(!titles.includes('Cancelled'), 'cancelled events dropped');
const bin = list.find((e) => e.title === 'Bin day');
assert.ok(bin.allDay && new Date(bin.start).getDate() === 17, 'all-day event');
const gyms = list.filter((e) => e.title === 'Gym').map((e) => new Date(e.start).getDate());
// Tue/Thu from the 11th to the 25th: 15 (excluded), 17 (moved), 22, 24
assert.deepStrictEqual(gyms, [22, 24], 'weekly with BYDAY, EXDATE and a moved one: ' + gyms);
assert.ok(titles.includes('Gym (moved)'), 'moved occurrence shown');
assert.ok(list.every((a, i) => i === 0 || list[i - 1].start <= a.start), 'sorted');
const daily = ical.upcoming('BEGIN:VEVENT\nSUMMARY:Pill\nDTSTART:20261201T080000\nRRULE:FREQ=DAILY;COUNT=12\nEND:VEVENT', new Date(2026, 11, 10), 30);
assert.strictEqual(daily.length, 3, 'daily with COUNT stops (10th, 11th, 12th)');
assert.ok(ical.validIcalUrl('https://calendar.google.com/calendar/ical/x/basic.ics'));
assert.ok(ical.validIcalUrl('webcal://example.com/a.ics'));
assert.ok(ical.validIcalUrl(''));
assert.ok(!ical.validIcalUrl('http://example.com/a.ics'), 'plain http refused');
assert.ok(!ical.validIcalUrl('file:///C:/x.ics'));

// ---- netsh ----
const iface = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    Description            : Intel(R) Wi-Fi 6E AX211 160MHz
    GUID                   : 0ad0
    Physical address       : aa:bb:cc:dd:ee:ff
    State                  : connected
    SSID                   : Home Network
    AP BSSID               : 11:22:33:44:55:66
    Network type           : Infrastructure
    Radio type             : 802.11ax
    Signal                 : 86%
    Profile                : Home Network

    Hosted network status  : Not available
`;
const i1 = network.parseInterfaces(iface);
assert.strictEqual(i1.ssid, 'Home Network');
assert.strictEqual(i1.signal, 86);
assert.ok(i1.connected);
const i2 = network.parseInterfaces('There is 1 interface on the system:\n\n    Name                   : Wi-Fi\n    State                  : disconnected\n');
assert.ok(!i2.connected);
assert.strictEqual(network.parseInterfaces('The Wireless AutoConfig Service (wlansvc) is not running.'), null);
const nets = network.parseNetworks(`
Interface name : Wi-Fi
There are 3 networks currently visible.

SSID 1 : Home Network
    Network type            : Infrastructure
    Authentication          : WPA2-Personal
    Encryption              : CCMP
    BSSID 1                 : 11:22:33:44:55:66
         Signal             : 86%
    BSSID 2                 : 11:22:33:44:55:67
         Signal             : 91%

SSID 2 : Cafe
    Authentication          : Open
    BSSID 1                 : 22:22:33:44:55:66
         Signal             : 40%

SSID 3 :
    Authentication          : WPA2-Personal
`);
assert.deepStrictEqual(nets.map((n) => n.ssid), ['Home Network', 'Cafe'], 'hidden networks dropped, strongest first');
assert.strictEqual(nets[0].signal, 91, 'best BSSID signal');
assert.strictEqual(nets[1].secure, false, 'open network');
assert.deepStrictEqual(network.parseProfiles('User profiles\n-------------\n    All User Profile     : Home Network\n    All User Profile     : Phone hotspot\n'), ['Home Network', 'Phone hotspot']);

// ---- Notifications ----
const toast = '<toast launch="x"><visual><binding template="ToastGeneric"><text>Jamie</text><text>are you on &amp; ready? &#x1F44B;</text><text placement="attribution">via Discord</text></binding></visual></toast>';
const t = notifs.parseToast(Buffer.from(toast));
assert.strictEqual(t.title, 'Jamie');
assert.strictEqual(t.body, 'are you on & ready? 👋');
assert.deepStrictEqual(notifs.parseToast(new Uint8Array(Buffer.from('<toast><visual><binding><text><![CDATA[Hi <b>]]></text></binding></visual></toast>'))), { title: 'Hi <b>', body: '' });
assert.strictEqual(notifs.appName('com.squirrel.Discord.Discord'), 'Discord');
assert.strictEqual(notifs.appName('Microsoft.Windows.SecHealthUI_cw5n1h2txyewy!SecHealthUI'), 'Windows Security');
assert.strictEqual(notifs.appName('Contoso.PhotoEditor_abc!App'), 'Photo Editor');
assert.strictEqual(notifs.appName('C:\\Program Files\\Thing\\Thing.exe'), 'Thing');
const ft = 134100000000000000n; // a FILETIME in 2025
const ms = notifs.filetimeToMs(ft);
assert.ok(ms > Date.UTC(2025, 0, 1) && ms < Date.UTC(2026, 0, 1), 'FILETIME converts: ' + new Date(ms).toISOString());
assert.strictEqual(notifs.read(), null, 'read() is null off Windows');

// ---- Desktops ----
const g = Buffer.from('33221100554477668899aabbccddeeff', 'hex');
assert.strictEqual(desktops.guid(g), '{00112233-4455-6677-8899-AABBCCDDEEFF}');
assert.strictEqual(desktops.guids(Buffer.concat([g, g])).length, 2);
const reg = new Map([
  [desktops.BASE + '|VirtualDesktopIDs', Buffer.concat([g, Buffer.from('00000000000000000000000000000001', 'hex')])],
  [desktops.BASE + '|CurrentVirtualDesktop', Buffer.from('00000000000000000000000000000001', 'hex')],
  [desktops.BASE + '\\Desktops\\{00112233-4455-6677-8899-AABBCCDDEEFF}|Name', 'Work'],
]);
const fakeWin = { available: true, regBinary: (k, v) => reg.get(k + '|' + v) || null, regString: (k, v) => reg.get(k + '|' + v) || null, sessionId: () => 1 };
const d = desktops.read(fakeWin);
assert.deepStrictEqual(d.desktops.map((x) => x.name), ['Work', 'Desktop 2']);
assert.strictEqual(d.current, 1);
assert.deepStrictEqual(desktops.read({ available: true, regBinary: () => null, regString: () => null, sessionId: () => null }).desktops.length, 1, 'no list: one desktop');

// ---- Weather ----
assert.deepStrictEqual(weather.describe(63), { label: 'Rain', icon: 'rain' });
assert.deepStrictEqual(weather.describe(1234), { label: 'Unknown', icon: 'cloudy' });
assert.ok(weather.validCoord(51.4, -3.2) && !weather.validCoord(91, 0) && !weather.validCoord('1', 2));
const sh = weather.shape({ current: { time: '2026-12-11T17:15', temperature_2m: 8, weather_code: 0, is_day: 0 }, hourly: { time: ['2026-12-11T16:00', '2026-12-11T17:00'], temperature_2m: [9, 8], weather_code: [0, 0] }, daily: { time: ['2026-12-11'], temperature_2m_max: [10], temperature_2m_min: [4], weather_code: [3] } }, 'c');
assert.strictEqual(sh.hours.length, 1, 'past hours skipped');
assert.strictEqual(sh.current.isDay, false);

console.log('0.5 tests passed');
