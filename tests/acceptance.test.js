// Checks the supplied 340-session IG4 export against independently verified figures.
// The export is private, so it is kept in the git-ignored "example logs" folder, and
// these tests are skipped on a computer that does not have it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../js/usage-core.js');

const folder = path.join(__dirname, '..', 'example logs');
const log = (fs.existsSync(folder) ? fs.readdirSync(folder) : [])
  .filter(name => /\.csv$/i.test(name))
  .map(name => { try { return C.importLog(fs.readFileSync(path.join(folder, name), 'utf8')); } catch { return null; } })
  .find(l => l && l.sessions.length === 340 && C.userIds(l).join() === 'Chris 1,Chris 2');
const options = { skip: !log && 'the supplied export is not in "example logs"' };

const period = () => C.resolvePeriod({ mode: 'days', days: 28, reference: 'latest' }, log);

test('the export imports cleanly', options, () => {
  assert.deepEqual([log.errors.length, log.warnings.length, log.duplicates, log.durationSuspect], [0, 0, 0, false]);
});

test('Chris 1 and Chris 2 combine into the verified parent account', options, () => {
  const groups = C.suggestGroups(log);
  assert.deepEqual(groups, [{ name: 'Chris', members: ['Chris 1', 'Chris 2'] }]);
  const accounts = C.buildAccounts(log, groups);
  assert.equal(accounts.length, 1);

  const s = C.summarise(C.inPeriod(C.sessionsOf(log, accounts[0].members), period()), period());
  assert.deepEqual([s.sessions, s.download, s.upload, s.total], [340, 19317286614, 2663793821, 21981080435]);
  assert.deepEqual([C.formatBytes(s.total), C.formatBytes(s.dailyAverage)], ['21.98 GB', '785.04 MB']);
  assert.equal(s.devices, 3);
  assert.equal(C.formatDateTime(s.first), '08/12/2026 09:40AM');
  assert.equal(C.formatDateTime(s.last), '01/01/2027 06:41PM');
});

test('each login identity keeps its own verified totals', options, () => {
  const [chris] = C.byAccount(log, period(), C.buildAccounts(log, C.suggestGroups(log)));
  assert.deepEqual(chris.logins.map(l => [l.name, l.sessions, l.total]),
    [['Chris 1', 331, 20812864947], ['Chris 2', 9, 1168215488]]);
  assert.equal(chris.logins[0].total + chris.logins[1].total, chris.total);
});

test('the unlimited account gets no expiry until a duration is entered', options, () => {
  const members = ['Chris 1', 'Chris 2'];
  assert.equal(C.defaultDays(C.sessionsOf(log, members)), null);
  const a = C.accountAllowance(log, { members, days: 28, allowanceBytes: null, now: log.last });
  assert.equal(C.formatDateTime(a.activation), '08/12/2026 09:40AM');
  assert.equal(C.formatDateTime(a.expiry), '05/01/2027 09:40AM');
});
