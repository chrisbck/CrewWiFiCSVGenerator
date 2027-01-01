// Usage Analyser calculations: CSV parsing, dates, filtering, totals and export text.
// Nothing here touches the page, so the tests can run it directly in Node.
//
// Every date is a "wall clock" number: the milliseconds Date.UTC() gives for the
// date and time exactly as IG4 printed it. It is only ever read back with getUTC*
// methods, so the browser's timezone and daylight saving never shift a session.
const UsageCore = (function () {
  const MINUTE = 60 * 1000;
  const DAY = 24 * 60 * MINUTE;
  const MAX_DAYS = 3660;
  const STANDARD_DAYS = 28;   // assumed for accounts IG4 marks as fixed_duration

  const COLUMNS = {
    login: 'Logged In',
    duration: 'Login Duration',
    user: 'User ID',
    mac: 'MAC Address',
    download: 'Download',
    upload: 'Upload'
  };

  // ---------- CSV ----------

  // Returns [{ line, cells }], skipping empty lines. `line` is the line in the file.
  function parseCsv(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = [];
    let cells = [];
    let cell = '';
    let inQuotes = false;
    let sawQuote = false;
    let line = 1;
    let rowLine = 1;

    const endRow = () => {
      if (cells.length || cell.trim() || sawQuote) {
        cells.push(cell);
        rows.push({ line: rowLine, cells });
      }
      cells = [];
      cell = '';
      sawQuote = false;
    };

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') inQuotes = false;
        else {
          if (c === '\n') line++;
          cell += c;
        }
      } else if (c === '"' && !cell.trim()) {
        cell = '';
        inQuotes = true;
        sawQuote = true;
      } else if (c === ',') {
        cells.push(cell);
        cell = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        endRow();
        line++;
        rowLine = line;
      } else cell += c;
    }
    const unclosed = inQuotes;
    endRow();
    if (unclosed) rows[rows.length - 1].unclosed = true;
    return rows;
  }

  // ---------- Dates ----------

  function makeDate(y, m, d, h, min) {
    const t = Date.UTC(y, m - 1, d, h, min);
    const check = new Date(t);
    // Date.UTC rolls 31/02 over into March, so confirm the parts survived.
    if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
    return t;
  }

  // DD/MM/YYYY hh:mmAM/PM. Returns null unless it is a real date in that exact format.
  function parseLogDate(text) {
    const m = /^(\d{2})\/(\d{2})\/(20\d{2}) (\d{2}):(\d{2})(AM|PM)$/i.exec(text.trim());
    if (!m) return null;
    const [day, month, year, hour, minute] = m.slice(1, 6).map(Number);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    return makeDate(year, month, day, (hour % 12) + (m[6].toUpperCase() === 'PM' ? 12 : 0), minute);
  }

  // Value of a <input type="date"> or "datetime-local". Returns null if blank or invalid.
  function parseInputDate(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(text || '');
    if (!m) return null;
    const [y, mo, d, h, min] = m.slice(1, 6).map(v => Number(v || 0));
    return makeDate(y, mo, d, h, min);
  }

  const pad = n => String(n).padStart(2, '0');

  function toInputDateTime(t) { return new Date(t).toISOString().slice(0, 16); }

  function formatDate(t) {
    const d = new Date(t);
    return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  }

  function formatDateTime(t) {
    const d = new Date(t);
    const h = d.getUTCHours();
    return `${formatDate(t)} ${pad(h % 12 || 12)}:${pad(d.getUTCMinutes())}${h >= 12 ? 'PM' : 'AM'}`;
  }

  // This computer's clock, as a wall clock number comparable with the log.
  function wallClock(date) {
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes());
  }

  const startOfDay = t => Math.floor(t / DAY) * DAY;

  // ---------- Import ----------

  function parseWhole(text) {
    const s = text.trim();
    const n = Number(s);
    return /^\d+$/.test(s) && Number.isSafeInteger(n) ? n : null;
  }

  // Throws if the file is not a session log. Bad rows are listed in `errors` and left out.
  function importLog(text) {
    const rows = parseCsv(text);
    if (!rows.length) throw new Error('The file is empty.');

    const header = rows[0].cells.map(c => c.trim().toLowerCase());
    const index = {};
    const missing = [];
    Object.keys(COLUMNS).forEach(key => {
      index[key] = header.indexOf(COLUMNS[key].toLowerCase());
      if (index[key] < 0) missing.push(COLUMNS[key]);
    });
    if (missing.length) {
      throw new Error(`This does not look like an IG4 session log. Missing columns: ${missing.join(', ')}.`);
    }
    const authIndex = header.indexOf('authentication type');

    const sessions = [];
    const errors = [];
    const warnings = [];
    const seen = new Set();
    let duplicates = 0;

    rows.slice(1).forEach(({ line, cells, unclosed }) => {
      if (unclosed) {
        errors.push({ line, reason: 'Quoted value is never closed' });
        return;
      }
      if (cells.length !== header.length) {
        errors.push({ line, reason: `Expected ${header.length} columns but found ${cells.length}` });
        return;
      }
      const value = key => cells[index[key]].trim();
      const time = parseLogDate(value('login'));
      const user = value('user');
      const download = parseWhole(value('download'));
      const upload = parseWhole(value('upload'));

      const problems = [];
      if (time === null) problems.push(`Invalid Logged In date "${value('login')}"`);
      if (!user) problems.push('Missing User ID');
      if (download === null) problems.push(`Invalid Download value "${value('download')}"`);
      if (upload === null) problems.push(`Invalid Upload value "${value('upload')}"`);
      if (problems.length) {
        errors.push({ line, reason: problems.join('; ') });
        return;
      }

      const duration = parseWhole(value('duration'));
      if (duration === null) {
        warnings.push({ line, reason: `Invalid Login Duration "${value('duration')}": usage counted, session time left out` });
      }
      const mac = value('mac').toUpperCase();
      if (!mac) warnings.push({ line, reason: 'Missing MAC Address: usage counted, device unknown' });

      const key = JSON.stringify(cells);
      if (seen.has(key)) duplicates++;
      seen.add(key);

      sessions.push({
        time, user, mac, duration, download, upload,
        auth: authIndex < 0 ? '' : cells[authIndex].trim()
      });
    });

    sessions.sort((a, b) => a.time - b.time);
    return {
      sessions, errors, warnings, duplicates,
      rowCount: rows.length - 1,
      first: sessions.length ? sessions[0].time : null,
      last: sessions.length ? sessions[sessions.length - 1].time : null,
      durationSuspect: durationLooksWrong(sessions)
    };
  }

  // One device cannot start a session while its previous one is still running, so
  // frequent overlaps mean the durations are probably not in seconds.
  function durationLooksWrong(sessions) {
    const previous = new Map();
    let pairs = 0;
    let overlaps = 0;
    sessions.forEach(s => {
      if (!s.mac || s.duration === null) return;
      const end = previous.get(s.mac);
      if (end !== undefined) {
        pairs++;
        if (end - s.time > MINUTE) overlaps++;
      }
      previous.set(s.mac, s.time + s.duration * 1000);
    });
    return overlaps >= 3 && overlaps / pairs > 0.1;
  }

  // ---------- Analysis period ----------

  // options: { mode: 'days' | 'all' | 'range', days, start, end, reference: 'latest' | 'now' | 'manual', manualEnd, now }
  // Returns { start, end, days }, with both ends included, or { error }.
  function resolvePeriod(options, log) {
    if (options.mode === 'all') {
      if (log.first === null) return { error: 'The file contains no valid sessions.' };
      return { start: log.first, end: log.last, days: calendarDays(log.first, log.last) };
    }
    if (options.mode === 'range') {
      if (options.start === null || options.end === null) return { error: 'Choose both a start and an end date.' };
      if (options.end < options.start) return { error: 'The start date must not be after the end date.' };
      const days = calendarDays(options.start, options.end);
      if (days > MAX_DAYS) return { error: `Choose a range of at most ${MAX_DAYS} days.` };
      return { start: startOfDay(options.start), end: startOfDay(options.end) + DAY - 1, days };
    }
    if (!validDays(options.days)) return { error: `Enter a whole number of days from 1 to ${MAX_DAYS}.` };
    const end = { latest: log.last, now: options.now, manual: options.manualEnd }[options.reference];
    if (end === null || end === undefined) {
      return { error: options.reference === 'manual' ? 'Choose an end date and time.' : 'The file contains no valid sessions.' };
    }
    return { start: end - options.days * DAY, end, days: options.days };
  }

  function validDays(n) { return Number.isInteger(n) && n >= 1 && n <= MAX_DAYS; }

  function calendarDays(a, b) { return (startOfDay(b) - startOfDay(a)) / DAY + 1; }

  function inPeriod(sessions, period) {
    return sessions.filter(s => s.time >= period.start && s.time <= period.end);
  }

  // ---------- Totals ----------

  function totals(sessions) {
    const t = { download: 0, upload: 0, total: 0, sessions: sessions.length, devices: 0, first: null, last: null };
    const macs = new Set();
    sessions.forEach(s => {
      t.download += s.download;
      t.upload += s.upload;
      if (s.mac) macs.add(s.mac);
      if (t.first === null || s.time < t.first) t.first = s.time;
      if (t.last === null || s.time > t.last) t.last = s.time;
    });
    t.total = t.download + t.upload;
    t.devices = macs.size;
    return t;
  }

  // `sessions` must already be limited to the period.
  function summarise(sessions, period) {
    const t = totals(sessions);
    const perDay = new Map();
    sessions.forEach(s => {
      const day = startOfDay(s.time);
      perDay.set(day, (perDay.get(day) || 0) + s.download + s.upload);
    });
    let highest = null;
    let lowest = null;
    Array.from(perDay.keys()).sort((a, b) => a - b).forEach(day => {
      const total = perDay.get(day);
      if (!highest || total > highest.total) highest = { day, total };
      if (!lowest || total < lowest.total) lowest = { day, total };
    });

    const durations = sessions.map(s => s.duration).filter(d => d !== null);
    const combined = durations.reduce((a, b) => a + b, 0);
    return Object.assign(t, {
      downloadPercent: t.total ? t.download / t.total * 100 : null,
      uploadPercent: t.total ? t.upload / t.total * 100 : null,
      dailyAverage: t.total / period.days,
      activeDays: perDay.size,
      activeDayAverage: perDay.size ? t.total / perDay.size : null,
      highest, lowest,
      combinedTime: combined,
      averageTime: durations.length ? combined / durations.length : null,
      longestTime: durations.length ? durations.reduce((a, b) => Math.max(a, b)) : null
    });
  }

  // One entry per calendar date in the period. `covered` is false for dates outside
  // the whole file's first and last login, where there is no data rather than no usage.
  function dailySeries(sessions, period, log) {
    const days = [];
    const byDay = new Map();
    const lastDay = startOfDay(period.end);
    for (let day = startOfDay(period.start); day <= lastDay; day += DAY) {
      const entry = {
        day, download: 0, upload: 0, total: 0, sessions: 0, cumulative: 0,
        covered: log.first !== null && day >= startOfDay(log.first) && day <= startOfDay(log.last),
        partial: day < period.start || day + DAY - MINUTE > period.end
      };
      days.push(entry);
      byDay.set(day, entry);
    }
    sessions.forEach(s => {
      const entry = byDay.get(startOfDay(s.time));
      entry.download += s.download;
      entry.upload += s.upload;
      entry.total += s.download + s.upload;
      entry.sessions++;
    });
    let running = 0;
    days.forEach(d => { running += d.total; d.cumulative = running; });
    return days;
  }

  function groupBy(sessions, key) {
    const groups = new Map();
    sessions.forEach(s => {
      if (!groups.has(s[key])) groups.set(s[key], []);
      groups.get(s[key]).push(s);
    });
    return groups;
  }

  function userIds(log) {
    return Array.from(new Set(log.sessions.map(s => s.user)))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  // ---------- Shared accounts ----------

  // IG4 gives each login of a shared account its own User ID: "Chris 1", "Chris 2".
  // These are only suggestions, as unrelated accounts can be numbered too ("Cabin 1").
  // An ID is never in two groups. Returns [{ name, members }].
  function suggestGroups(log) {
    const ids = userIds(log);
    const groups = new Map();
    ids.forEach(id => {
      const m = /^(.*\S)\s+\d+$/.exec(id);
      if (!m) return;
      if (!groups.has(m[1])) groups.set(m[1], []);
      groups.get(m[1]).push(id);
    });
    // "Chris" itself joins "Chris 1", unless it is a numbered login of something else.
    ids.forEach(id => {
      if (groups.has(id) && !/\s\d+$/.test(id)) groups.get(id).unshift(id);
    });
    return Array.from(groups, ([name, members]) => ({ name, members })).filter(g => g.members.length > 1);
  }

  // Every User ID appears in exactly one account, so adding accounts up never double-counts.
  // `groups` are the confirmed ones. Returns [{ key, name, members, shared }].
  function buildAccounts(log, groups) {
    const grouped = new Set(groups.flatMap(g => g.members));
    return groups.map(g => ({ key: 'group:' + g.name, name: g.name, members: g.members, shared: true }))
      .concat(userIds(log).filter(id => !grouped.has(id))
        .map(id => ({ key: 'user:' + id, name: id, members: [id], shared: false })))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  function sessionsOf(log, members) {
    const wanted = new Set(members);
    return log.sessions.filter(s => wanted.has(s.user));
  }

  // One row per account, with a `logins` row for each User ID of a shared account.
  // Includes accounts with no sessions in the period, as zero.
  function byAccount(log, period, accounts) {
    const groups = groupBy(inPeriod(log.sessions, period), 'user');
    const usage = (key, name, members) => {
      const t = totals(members.flatMap(id => groups.get(id) || []));
      return Object.assign(t, { key, name, dailyAverage: t.total / period.days });
    };
    return accounts.map(a => Object.assign(usage(a.key, a.name, a.members), {
      logins: a.shared ? a.members.map(id => usage('user:' + id, id, [id])) : []
    }));
  }

  function byDevice(sessions) {
    return Array.from(groupBy(sessions, 'mac'), ([mac, list]) =>
      Object.assign(totals(list), { mac, users: Array.from(new Set(list.map(s => s.user))).sort() }))
      .sort((a, b) => b.total - a.total);
  }

  // ---------- Account allowance ----------

  function authTypes(sessions) {
    return Array.from(new Set(sessions.map(s => s.auth.toLowerCase()))).sort();
  }

  // Duration to assume until the operator sets one: none, unless IG4 marks every
  // session fixed_duration. null means no expiry.
  function defaultDays(sessions) {
    return sessions.length && authTypes(sessions).every(t => t === 'fixed_duration') ? STANDARD_DAYS : null;
  }

  // Independent of the analysis period. A shared account has several `members`, and activates
  // at the earliest login of any of them.
  // options: { members, days (null for no expiry), allowanceBytes (or null), override (or null), now }
  function accountAllowance(log, options) {
    const sessions = sessionsOf(log, options.members);
    if (!sessions.length) return null;
    const { days } = options;
    const overridden = options.override !== null && options.override !== undefined;
    const earliest = sessions[0].time;
    const activation = overridden ? options.override : earliest;
    const expiry = days === null ? null : activation + days * DAY;
    const lastCounted = expiry === null ? Infinity : expiry;
    const counted = totals(sessions.filter(s => s.time >= activation && s.time <= lastCounted));
    const consumed = counted.total;

    // Average up to the end of the log, not today, or an old export would understate it.
    const asOf = Math.max(activation, Math.min(log.last, lastCounted));
    const average = consumed / Math.max(1, (asOf - activation) / DAY);
    const allowance = options.allowanceBytes === undefined ? null : options.allowanceBytes;

    return {
      days, activation, overridden, earliest, expiry, consumed, asOf, average,
      projected: expiry === null ? null : consumed + average * (expiry - asOf) / DAY,
      expired: expiry !== null && options.now >= expiry,
      daysRemaining: expiry === null ? null : Math.max(0, (expiry - options.now) / DAY),
      allowance,
      remaining: allowance === null ? null : allowance - consumed,
      percentUsed: allowance ? consumed / allowance * 100 : null,
      sessionsBefore: sessions.filter(s => s.time < activation).length,
      sessionsAfter: sessions.filter(s => s.time > lastCounted).length,
      beforeLog: activation < log.first,
      afterLog: activation > log.last,
      authTypes: authTypes(sessions)
    };
  }

  // ---------- Display ----------

  const UNITS = [['TB', 1e12], ['GB', 1e9], ['MB', 1e6], ['KB', 1e3]];

  function formatBytes(bytes) {
    const sign = bytes < 0 ? '-' : '';
    const n = Math.abs(bytes);
    // Compare the rounded value, so 999,999,999 reads 1.00 GB and not 1000.00 MB.
    const unit = n >= 1000 && UNITS.find(([, size]) => Math.round(n / size * 100) / 100 >= 1);
    return unit ? `${sign}${(n / unit[1]).toFixed(2)} ${unit[0]}` : `${sign}${Math.round(n)} B`;
  }

  function formatDuration(seconds) {
    const s = Math.round(seconds);
    if (s < 60) return `${s}s`;
    const d = Math.floor(s / 86400);
    const h = Math.floor(s % 86400 / 3600);
    const m = Math.floor(s % 3600 / 60);
    return [d && `${d}d`, (d || h) && `${h}h`, `${m}m`].filter(Boolean).join(' ');
  }

  function formatPercent(p) { return p === null ? '-' : `${p.toFixed(1)}%`; }

  // ---------- Export ----------

  function csvCell(value) {
    let s = value === null || value === undefined ? '' : String(value);
    // A leading quote mark stops spreadsheets running text from the log as a formula.
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  }

  // rows: [{ parent, members, allowance }], where allowance comes from accountAllowance(), or
  // is null to leave those columns blank. Rows must not overlap, so the columns can be added up.
  function buildSummaryCsv(log, period, rows) {
    const gb = b => b === null ? '' : (b / 1e9).toFixed(2);
    const date = t => t === null ? '' : formatDateTime(t);
    const header = ['Parent Account', 'Login Identities', 'Period Start', 'Period End', 'Days In Period',
      'Download (bytes)', 'Upload (bytes)', 'Total (bytes)', 'Download (GB)', 'Upload (GB)', 'Total (GB)',
      'Download %', 'Upload %', 'Daily Average (MB)', 'Average Per Active Day (MB)',
      'Sessions', 'Active Days', 'Devices (MAC Addresses)', 'Combined Session Time (assumed seconds)',
      'First Login In Period', 'Last Login In Period', 'First Recorded Login', 'Last Recorded Login',
      'Account Activation', 'Activation Source', 'Account Duration (days)', 'Account Expiry', 'Days Remaining',
      'Allowance (GB)', 'Allowance Consumed (GB)', 'Allowance Remaining (GB)', 'Allowance Used %',
      'Allowance Daily Average (MB)', 'Projected At Expiry (GB, estimate)'];
    const lines = [header];
    rows.forEach(({ parent, members, allowance: a }) => {
      const all = sessionsOf(log, members);
      const s = summarise(inPeriod(all, period), period);
      const recorded = totals(all);
      const mb = b => b === null ? '' : (b / 1e6).toFixed(2);
      const pc = p => p === null ? '' : p.toFixed(2);
      lines.push([parent, members.join('; '), date(period.start), date(period.end), period.days,
        s.download, s.upload, s.total, gb(s.download), gb(s.upload), gb(s.total),
        pc(s.downloadPercent), pc(s.uploadPercent), mb(s.dailyAverage), mb(s.activeDayAverage),
        s.sessions, s.activeDays, s.devices, s.combinedTime,
        date(s.first), date(s.last), date(recorded.first), date(recorded.last)
      ].concat(a ? [date(a.activation), a.overridden ? 'Manual override' : 'Earliest login in log',
        a.days === null ? 'No expiry' : a.days, date(a.expiry), a.daysRemaining === null ? '' : a.daysRemaining.toFixed(1),
        gb(a.allowance), gb(a.consumed), a.remaining === null ? '' : Number(gb(a.remaining)), pc(a.percentUsed),
        mb(a.average), gb(a.projected)] : Array(11).fill('')));
    });
    return '\uFEFF' + lines.map(l => l.map(csvCell).join(',')).join('\r\n');
  }

  return {
    DAY, MAX_DAYS, STANDARD_DAYS, parseCsv, parseLogDate, parseInputDate, toInputDateTime, formatDate, formatDateTime,
    wallClock, startOfDay, importLog, resolvePeriod, validDays, inPeriod, totals, summarise, dailySeries,
    userIds, suggestGroups, buildAccounts, sessionsOf, byAccount, byDevice, defaultDays, accountAllowance, formatBytes, formatDuration, formatPercent, buildSummaryCsv
  };
})();

if (typeof module !== 'undefined') module.exports = UsageCore;
