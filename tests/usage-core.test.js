// Run from the project folder with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/usage-core.js');

const HEADER = '"Logged In","Login Duration","Authentication Type","User ID","MAC Address","IP Address","VLAN","Download","Upload","Download Packets","Upload Packets"';
const row = (login, o = {}) => [login, o.duration ?? '60', o.auth ?? 'fixed_duration', o.user ?? 'T_User 1',
  o.mac ?? '02:00:00:00:00:01', '10.0.0.1', '84 (starlink_access)', o.down ?? '1000', o.up ?? '500', '1', '1']
  .map(v => `"${v}"`).join(',');
const file = (...rows) => [HEADER, ...rows].join('\n') + '\n';
const at = s => { const t = C.parseLogDate(s); assert.notEqual(t, null, s); return t; };
const rolling = (log, days, extra) => C.resolvePeriod({ mode: 'days', days, reference: 'latest', ...extra }, log);

test('dates are day first', () => {
  assert.equal(C.parseLogDate('04/12/2026 09:24AM'), Date.UTC(2026, 11, 4, 9, 24));
  assert.equal(C.formatDateTime(at('04/12/2026 09:24AM')), '04/12/2026 09:24AM');
});

test('12AM is midnight and 12PM is noon', () => {
  assert.equal(at('01/01/2027 12:00AM'), Date.UTC(2027, 0, 1, 0, 0));
  assert.equal(at('01/01/2027 12:59AM'), Date.UTC(2027, 0, 1, 0, 59));
  assert.equal(at('01/01/2027 12:00PM'), Date.UTC(2027, 0, 1, 12, 0));
  assert.equal(at('01/01/2027 01:00PM'), Date.UTC(2027, 0, 1, 13, 0));
  assert.equal(at('01/01/2027 11:59PM'), Date.UTC(2027, 0, 1, 23, 59));
  ['12:00AM', '12:00PM', '11:59PM', '01:05AM'].forEach(t =>
    assert.equal(C.formatDateTime(at(`01/01/2027 ${t}`)), `01/01/2027 ${t}`));
});

test('impossible or differently formatted dates are rejected', () => {
  ['31/02/2026 09:00AM', '29/02/2026 09:00AM', '12/25/2026 09:00AM', '00/01/2026 09:00AM', '01/01/2026 00:10AM',
    '01/01/2026 13:00PM', '01/01/2026 09:60AM', '01/01/2026 09:00', '2026-01-01 09:00AM', '1/1/2026 9:00AM', '']
    .forEach(s => assert.equal(C.parseLogDate(s), null, s));
  assert.notEqual(C.parseLogDate('29/02/2028 09:00AM'), null);
});

test('parser copes with BOM, CRLF, blank lines, quotes and commas', () => {
  const text = '\uFEFF' + HEADER + '\r\n\r\n' + row('01/01/2027 05:35AM', { user: 'O""Neil, J 1' }) + '\r\n   \r\n';
  const log = C.importLog(text);
  assert.equal(log.sessions.length, 1);
  assert.equal(log.sessions[0].user, 'O"Neil, J 1');
  assert.equal(log.errors.length, 0);
  assert.deepEqual(C.parseCsv('a,b\n"x\ny",2\nz,3').map(r => [r.line, r.cells]),
    [[1, ['a', 'b']], [2, ['x\ny', '2']], [4, ['z', '3']]]);
});

test('columns are found by name, in any order', () => {
  const log = C.importLog('Upload,user id,MAC Address,Download,Login Duration,Logged In\n5,Bob 1,AA,7,60,01/01/2027 05:35AM');
  const s = log.sessions[0];
  assert.deepEqual([s.user, s.download, s.upload, s.duration], ['Bob 1', 7, 5, 60]);
});

test('files that are not session logs are refused', () => {
  assert.throws(() => C.importLog(''), /empty/);
  assert.throws(() => C.importLog('Name,Download\na,1'), /Missing columns: Logged In, Login Duration, User ID, MAC Address, Upload/);
});

test('invalid rows are reported with their line number, not counted as zero', () => {
  const log = C.importLog(file(
    row('01/01/2027 05:35AM'),
    row('32/01/2027 05:35AM'),
    row('01/01/2027 05:35AM', { down: 'abc' }),
    row('01/01/2027 05:35AM', { up: '' }),
    row('01/01/2027 05:35AM', { down: '-5' }),
    row('01/01/2027 05:35AM', { down: '1.5' }),
    row('01/01/2027 05:35AM', { user: '' }),
    '"01/01/2027 05:35AM","60"',
    '"01/01/2027 05:35AM","60'));
  assert.equal(log.sessions.length, 1);
  assert.deepEqual(log.errors.map(e => e.line), [3, 4, 5, 6, 7, 8, 9, 10]);
  assert.match(log.errors[0].reason, /32\/01\/2027/);
  assert.match(log.errors[7].reason, /never closed/);
});

test('a bad duration or missing MAC keeps the usage and warns', () => {
  const log = C.importLog(file(row('01/01/2027 05:35AM', { duration: 'x' }), row('01/01/2027 06:35AM', { mac: '', duration: '30' })));
  const s = C.summarise(log.sessions, { days: 1 });
  assert.deepEqual([s.total, s.combinedTime, s.averageTime, s.devices, log.warnings.length], [3000, 30, 30, 1, 2]);
});

test('identical rows are counted and flagged', () => {
  const log = C.importLog(file(row('01/01/2027 05:35AM'), row('01/01/2027 05:35AM')));
  assert.deepEqual([log.sessions.length, log.duplicates], [2, 1]);
});

test('importing the same file again gives the same totals', () => {
  const text = file(row('01/01/2027 05:35AM'));
  C.importLog(text);
  assert.equal(C.totals(C.importLog(text).sessions).total, 1500);
});

test('rolling period includes both boundaries', () => {
  const log = C.importLog(file(row('04/12/2026 05:34AM'), row('04/12/2026 05:35AM'), row('01/01/2027 05:35AM')));
  const p = rolling(log, 28);
  assert.equal(C.formatDateTime(p.start), '04/12/2026 05:35AM');
  assert.equal(C.inPeriod(log.sessions, p).length, 2);
  assert.equal(C.dailySeries(C.inPeriod(log.sessions, p), p, log).length, 29);
});

test('reference date can be now or chosen', () => {
  const log = C.importLog(file(row('01/01/2027 05:35AM')));
  const t = at('03/01/2027 05:35AM');
  assert.equal(rolling(log, 7, { reference: 'now', now: t }).end, t);
  assert.equal(rolling(log, 7, { reference: 'manual', manualEnd: t }).end, t);
  assert.match(rolling(log, 7, { reference: 'manual', manualEnd: null }).error, /Choose/);
});

test('custom range covers whole days, and all data spans the file', () => {
  const log = C.importLog(file(row('01/01/2027 12:00AM'), row('02/01/2027 11:59PM'), row('03/01/2027 12:00AM')));
  const range = C.resolvePeriod({ mode: 'range', start: C.parseInputDate('2027-01-01'), end: C.parseInputDate('2027-01-02') }, log);
  assert.equal(range.days, 2);
  assert.equal(C.inPeriod(log.sessions, range).length, 2);
  assert.ok(C.dailySeries([], range, log).every(d => !d.partial));
  const all = C.resolvePeriod({ mode: 'all' }, log);
  assert.equal(all.days, 3);
  assert.equal(C.inPeriod(log.sessions, all).length, 3);
});

test('invalid periods give an error', () => {
  const log = C.importLog(file(row('01/01/2027 05:35AM')));
  [0, -1, 1.5, NaN, 99999].forEach(d => assert.ok(rolling(log, d).error, String(d)));
  assert.ok(C.resolvePeriod({ mode: 'range', start: 2 * C.DAY, end: C.DAY }, log).error);
  assert.ok(C.resolvePeriod({ mode: 'range', start: null, end: C.DAY }, log).error);
});

test('units are decimal', () => {
  const cases = [[0, '0 B'], [999, '999 B'], [1000, '1.00 KB'], [1e6, '1.00 MB'], [999999999, '1.00 GB'],
    [1e9, '1.00 GB'], [1e12, '1.00 TB'], [12216366527, '12.22 GB'], [12216366527 / 28, '436.30 MB'], [-2e9, '-2.00 GB']];
  cases.forEach(([n, text]) => assert.equal(C.formatBytes(n), text));
});

test('usage groups by user ID across devices and sessions', () => {
  const log = C.importLog(file(
    row('01/01/2027 05:00AM', { user: 'A 1', mac: 'AA', down: '10', up: '1' }),
    row('01/01/2027 06:00AM', { user: 'A 1', mac: 'bb', down: '20', up: '2' }),
    row('02/01/2027 06:00AM', { user: 'A 1', mac: 'BB', down: '5', up: '5' }),
    row('02/01/2027 07:00AM', { user: 'A 2', mac: 'AA', down: '100', up: '0' })));
  const p = C.resolvePeriod({ mode: 'all' }, log);
  const [a, b] = C.byAccount(log, p, C.buildAccounts(log, []));
  assert.deepEqual([a.name, a.total, a.sessions, a.devices, a.dailyAverage], ['A 1', 43, 3, 2, 21.5]);
  assert.deepEqual([b.name, b.total], ['A 2', 100]);
  assert.deepEqual(C.byDevice(log.sessions.filter(s => s.user === 'A 1')).map(d => [d.mac, d.total]), [['BB', 32], ['AA', 11]]);
  const s = C.summarise(log.sessions, p);
  assert.deepEqual([s.total, s.highest.total, s.lowest.total, s.activeDays], [143, 110, 33, 2]);
});

test('a user with no sessions in the period is still listed, as zero', () => {
  const log = C.importLog(file(row('01/01/2027 05:00AM', { user: 'Old' }), row('20/01/2027 05:00AM', { user: 'New' })));
  const old = C.byAccount(log, rolling(log, 1), C.buildAccounts(log, [])).find(u => u.name === 'Old');
  assert.deepEqual([old.total, old.sessions, old.first], [0, 0, null]);
});

test('a session crossing midnight belongs to its login date', () => {
  const log = C.importLog(file(row('01/01/2027 11:50PM', { duration: '7200' }), row('03/01/2027 01:00AM')));
  const p = C.resolvePeriod({ mode: 'all' }, log);
  assert.deepEqual(C.dailySeries(log.sessions, p, log).map(d => [d.total, d.cumulative, d.covered]),
    [[1500, 1500, true], [0, 1500, true], [1500, 3000, true]]);
});

test('dates outside the log are marked as not covered', () => {
  const log = C.importLog(file(row('10/01/2027 05:00AM'), row('12/01/2027 05:00AM')));
  const series = C.dailySeries(log.sessions, rolling(log, 7, { reference: 'manual', manualEnd: at('14/01/2027 05:00AM') }), log);
  assert.deepEqual(series.filter(d => d.covered).map(d => C.formatDate(d.day)), ['10/01/2027', '11/01/2027', '12/01/2027']);
});

test('zero usage does not divide by zero', () => {
  const log = C.importLog(file(row('01/01/2027 05:00AM', { down: '0', up: '0' })));
  const s = C.summarise(log.sessions, rolling(log, 28));
  assert.deepEqual([s.total, s.downloadPercent, s.uploadPercent, s.dailyAverage, s.activeDays], [0, null, null, 0, 1]);
  const a = C.accountAllowance(log, { members: ['T_User 1'], days: 28, allowanceBytes: 1e9, now: at('02/01/2027 05:00AM') });
  assert.deepEqual([a.consumed, a.average, a.projected, a.percentUsed], [0, 0, 0, 0]);
});

test('an export with only headers is valid but empty', () => {
  const log = C.importLog(HEADER + '\n');
  assert.deepEqual([log.sessions.length, log.rowCount, log.first], [0, 0, null]);
  assert.ok(rolling(log, 28).error);
  assert.ok(C.resolvePeriod({ mode: 'all' }, log).error);
});

// ---------- Account allowance ----------

const allowanceLog = () => C.importLog(file(
  row('01/12/2026 08:00AM', { user: 'Other' }),
  row('05/12/2026 08:00AM', { down: '4000', up: '0' }),
  row('10/12/2026 08:00AM', { down: '6000', up: '0' }),
  row('15/12/2026 08:00AM', { user: 'Other' })));
const allowance = (log, o) => C.accountAllowance(log, { members: ['T_User 1'], days: 28, allowanceBytes: null, now: at('16/12/2026 08:00PM'), ...o });

test('allowance runs from the first login to expiry', () => {
  const a = allowance(allowanceLog(), { allowanceBytes: 20000 });
  assert.equal(C.formatDateTime(a.activation), '05/12/2026 08:00AM');
  assert.equal(C.formatDateTime(a.expiry), '02/01/2027 08:00AM');
  assert.equal(a.daysRemaining, 16.5);
  assert.equal(a.average, 1000);              // 10,000 over the 10 days to the end of the log
  assert.equal(a.projected, 28000);
  assert.deepEqual([a.remaining, a.percentUsed, a.expired, a.overridden], [10000, 50, false, false]);
});

test('allowance without a data limit still gives dates and projection', () => {
  const a = allowance(allowanceLog());
  assert.deepEqual([a.allowance, a.remaining, a.percentUsed, a.projected], [null, null, null, 28000]);
});

test('activation override, earlier and later than the first login', () => {
  const early = allowance(allowanceLog(), { override: at('25/11/2026 08:00AM') });
  assert.deepEqual([early.overridden, early.beforeLog, early.consumed, early.average], [true, true, 10000, 500]);
  const late = allowance(allowanceLog(), { override: at('06/12/2026 08:00AM') });
  assert.deepEqual([late.consumed, late.sessionsBefore, late.beforeLog], [6000, 1, false]);
  const future = allowance(allowanceLog(), { override: at('20/12/2026 08:00AM') });
  assert.deepEqual([future.consumed, future.afterLog, future.projected], [0, true, 0]);
});

test('expired account ignores later sessions and projects nothing further', () => {
  const a = allowance(allowanceLog(), { days: 2, allowanceBytes: 1000 });
  assert.deepEqual([a.expired, a.daysRemaining, a.consumed, a.sessionsAfter, a.projected, a.remaining], [true, 0, 4000, 1, 4000, -3000]);
});

test('less than a day of usage is averaged as one day', () => {
  const log = C.importLog(file(row('01/01/2027 08:00AM'), row('01/01/2027 09:00AM')));
  assert.equal(allowance(log).average, 3000);
});

test('28 days is only assumed when every session is fixed_duration', () => {
  const days = (...auths) => C.defaultDays(C.importLog(file(...auths.map(auth => row('01/01/2027 08:00AM', { auth })))).sessions);
  assert.equal(days('fixed_duration', 'Fixed_Duration'), 28);
  assert.equal(days('unlimited'), null);
  assert.equal(days('fixed_duration', 'unlimited'), null);
  assert.equal(days(''), null);
});

test('no expiry still counts usage from activation, with nothing to project', () => {
  const a = allowance(allowanceLog(), { days: null, allowanceBytes: 20000 });
  assert.deepEqual([a.expiry, a.daysRemaining, a.expired, a.projected], [null, null, false, null]);
  assert.deepEqual([a.consumed, a.average, a.remaining, a.sessionsAfter], [10000, 1000, 10000, 0]);
});

// ---------- Shared accounts ----------

const sharedLog = () => C.importLog(file(
  row('05/12/2026 08:00AM', { user: 'Chris 2', mac: 'AA', down: '10', up: '1' }),
  row('06/12/2026 08:00AM', { user: 'Chris 1', mac: 'AA', down: '20', up: '2' }),
  row('07/12/2026 08:00AM', { user: 'Chris 1', mac: 'BB', down: '30', up: '3' }),
  row('07/12/2026 09:00AM', { user: 'Bob', mac: 'CC', down: '100', up: '0' })));

test('shared accounts are suggested from a space and a number', () => {
  const groups = (...users) => C.suggestGroups(C.importLog(file(...users.map(user => row('01/01/2027 08:00AM', { user })))))
    .map(g => [g.name, g.members]);
  assert.deepEqual(groups('Chris 2', 'Chris 1', 'Chris 10', 'Bob'), [['Chris', ['Chris 1', 'Chris 2', 'Chris 10']]]);
  assert.deepEqual(groups('Chris', 'Chris 1'), [['Chris', ['Chris', 'Chris 1']]]);
  assert.deepEqual(groups('B_Dylan', 'B_Dylan1', 'B_Dylan2'), [], 'generated duplicate usernames have no space');
  assert.deepEqual(groups('T_User 1'), [], 'one login on its own is not a group');
  // "Chris 1" must not be both a login of Chris and the parent of "Chris 1 1".
  assert.deepEqual(groups('Chris 1', 'Chris 2', 'Chris 1 1', 'Chris 1 2'),
    [['Chris', ['Chris 1', 'Chris 2']], ['Chris 1', ['Chris 1 1', 'Chris 1 2']]]);
});

test('suggestions change nothing until confirmed', () => {
  assert.deepEqual(C.buildAccounts(sharedLog(), []).map(a => [a.name, a.shared]), [['Bob', false], ['Chris 1', false], ['Chris 2', false]]);
});

test('confirmed groups combine usage without double-counting', () => {
  const log = sharedLog();
  const p = C.resolvePeriod({ mode: 'all' }, log);
  const rows = C.byAccount(log, p, C.buildAccounts(log, C.suggestGroups(log)));
  assert.deepEqual(rows.map(r => [r.name, r.total, r.sessions, r.devices]), [['Bob', 100, 1, 1], ['Chris', 66, 3, 2]]);
  assert.deepEqual(rows[1].logins.map(r => [r.name, r.total, r.devices]), [['Chris 1', 55, 2], ['Chris 2', 11, 1]]);
  assert.equal(rows.reduce((n, r) => n + r.total, 0), C.totals(log.sessions).total);
  assert.deepEqual(C.byDevice(C.sessionsOf(log, ['Chris 1', 'Chris 2'])).map(d => [d.mac, d.total, d.users]),
    [['AA', 33, ['Chris 1', 'Chris 2']], ['BB', 33, ['Chris 1']]]);
  assert.deepEqual(C.userIds(log), ['Bob', 'Chris 1', 'Chris 2'], 'original IDs are kept');
});

test('a shared account activates at the earliest login of any identity', () => {
  const a = C.accountAllowance(sharedLog(), { members: ['Chris 1', 'Chris 2'], days: 28, allowanceBytes: null, now: at('08/12/2026 08:00AM') });
  assert.equal(C.formatDateTime(a.activation), '05/12/2026 08:00AM');
  assert.equal(C.formatDateTime(a.expiry), '02/01/2027 08:00AM');
  assert.equal(a.consumed, 66);
});

// ---------- Export ----------

test('summary CSV keeps the allowance the same whatever the analysis period', () => {
  const log = allowanceLog();
  const columns = days => {
    const rows = C.parseCsv(C.buildSummaryCsv(log, rolling(log, days),
      [{ parent: 'T_User 1', members: ['T_User 1'], allowance: allowance(log, { allowanceBytes: 20000 }) }]));
    assert.equal(rows[0].cells.length, rows[1].cells.length);
    return Object.fromEntries(rows[0].cells.map((h, i) => [h, rows[1].cells[i]]));
  };
  const short = columns(7);
  const long = columns(90);
  assert.equal(short['Total (bytes)'], '6000');
  assert.equal(long['Total (bytes)'], '10000');
  ['Account Activation', 'Account Expiry', 'Allowance Used %', 'Allowance Consumed (GB)', 'Projected At Expiry (GB, estimate)']
    .forEach(k => assert.equal(short[k], long[k], k));
  assert.equal(short['Account Activation'], '05/12/2026 08:00AM');
});

test('summary CSV escapes quotes and disarms formulas', () => {
  const log = C.importLog(file(row('01/01/2027 08:00AM', { user: '=HYPERLINK(""x"")' })));
  const csv = C.buildSummaryCsv(log, rolling(log, 1), [{ parent: C.userIds(log)[0], members: C.userIds(log), allowance: null }]);
  assert.equal(C.parseCsv(csv)[1].cells[0], "'=HYPERLINK(\"x\")");
});

test('overlapping sessions on one device flag the duration unit', () => {
  const rows = d => Array.from({ length: 9 }, (_, i) => row(`01/01/2027 0${i + 1}:00AM`, { duration: d }));
  assert.equal(C.importLog(file(...rows('600'))).durationSuspect, false);
  assert.equal(C.importLog(file(...rows('36000'))).durationSuspect, true);
});
