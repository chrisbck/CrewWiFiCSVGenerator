// Usage Analyser page: import, controls, results, export and the printed report.
// The imported log lives only in `state`, so it is gone when the page closes.
const UsageUI = (function () {
  const C = UsageCore;
  const $ = id => document.getElementById(id);
  const ALL = 'all';

  const state = {
    log: null,
    fileName: '',
    accounts: [],             // from UsageCore.buildAccounts
    selected: null,           // null for All Users, 'group:<name>' or 'user:<User ID>'
    groupChoices: new Map(),  // suggested group name -> { grouped, members } as decided by the operator
    settings: new Map(),      // account key -> see settingsFor()
    sort: { key: 'total', descending: true }
  };
  let importCount = 0;

  // Builds an element. Children are added as text, so log values are never treated as HTML.
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    Object.assign(el, props);
    el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
    return el;
  }

  const now = () => C.wallClock(new Date());
  const dateTime = t => t === null ? '-' : C.formatDateTime(t);
  const count = n => n.toLocaleString('en-GB');
  const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
  const bytesNote = b => `${count(b)} bytes`;

  function card(name, value, note) {
    return h('div', { className: 'card' },
      h('div', { className: 'name' }, name),
      h('div', { className: 'value' }, value),
      note && h('div', { className: 'note' }, note));
  }

  function notice(...children) { return h('div', { className: 'notice' }, ...children); }

  function showError(id, message) {
    $(id).textContent = message || '';
    $(id).hidden = !message;
  }

  // columns: [{ title, value(row), className, key }]. onSort makes the headings clickable.
  function table(columns, rows, onSort) {
    const head = columns.map(c => {
      const th = h('th', { className: c.className || '', scope: 'col' });
      if (!onSort) { th.append(c.title); return th; }
      const active = state.sort.key === c.key;
      th.setAttribute('aria-sort', active ? (state.sort.descending ? 'descending' : 'ascending') : 'none');
      const button = h('button', { type: 'button', onclick: () => onSort(c.key) },
        c.title + (active ? (state.sort.descending ? ' ▼' : ' ▲') : ''));
      button.dataset.key = c.key;
      th.append(button);
      return th;
    });
    return h('table', {},
      h('thead', {}, h('tr', {}, head)),
      h('tbody', {}, rows.map(r => h('tr', {}, columns.map(c => h('td', { className: c.className || '' }, c.value(r)))))));
  }

  const num = (title, key, value) => ({ title, key, value, className: 'num' });
  const date = (title, key, value) => ({ title, key, value, className: 'date' });

  // ---------- Import ----------

  function loadFiles(files) {
    if (!files.length) return;
    if (files.length > 1) {
      showError('importError', 'Please load one CSV file at a time.');
      return;
    }
    const file = files[0];
    const id = ++importCount;
    file.text().then(text => {
      if (id !== importCount) return;   // a newer import or a Clear has happened since
      const log = C.importLog(text);
      state.log = log;
      state.fileName = file.name;
      showError('importError', '');
      renderImportInfo();
      updateAccounts();
    }).catch(err => {
      if (id !== importCount) return;
      showError('importError', `Could not import "${file.name}". ${err.message}` +
        (state.log ? ` Still showing "${state.fileName}".` : ''));
    });
  }

  // ---------- Shared accounts ----------

  // Whether a suggestion is 'grouped', 'separate' or still 'undecided'. A login the operator
  // hasn't seen in the group before reopens the question.
  function groupStatus(group) {
    const choice = state.groupChoices.get(group.name);
    if (!choice || !group.members.every(id => choice.members.includes(id))) return 'undecided';
    return choice.grouped ? 'grouped' : 'separate';
  }

  function updateAccounts() {
    const groups = C.suggestGroups(state.log).filter(g => groupStatus(g) === 'grouped');
    state.accounts = C.buildAccounts(state.log, groups);
    const options = [h('option', { value: ALL }, `All Users (${plural(state.accounts.length, 'account')})`)];
    // Keys are prefixed, so an account called "all" can't clash with All Users.
    state.accounts.forEach(a => {
      options.push(h('option', { value: a.key }, a.shared ? `${a.name} (shared, ${a.members.length} logins)` : a.name));
      if (a.shared) a.members.forEach(id => options.push(h('option', { value: 'user:' + id }, `\u00a0\u00a0\u00a0${id}`)));
    });
    $('userSelect').replaceChildren(...options);
    const known = options.some(o => o.value === state.selected);
    select(state.accounts.length === 1 && !known ? state.accounts[0].key : known ? state.selected : null);
  }

  function renderShared() {
    const groups = C.suggestGroups(state.log);
    $('sharedSection').hidden = !groups.length;
    $('sharedGroups').replaceChildren(...groups.map((group, i) => {
      const status = groupStatus(group);
      const ids = group.members.join(', ');
      const choose = (label, grouped) => h('button', {
        type: 'button',
        onclick: () => {
          state.groupChoices.set(group.name, { grouped, members: group.members });
          updateAccounts();
          $('sharedGroups').children[i].querySelector('button').focus();
        }
      }, label);
      return h('div', { className: status === 'undecided' ? 'notice file-row' : 'file-row' },
        h('span', {}, h('strong', {}, group.name), {
          undecided: `: possible shared account (${ids}). Counted separately until you confirm.`,
          grouped: `: grouped as one shared account (${ids})`,
          separate: `: kept as separate accounts (${ids})`
        }[status]),
        status !== 'grouped' && choose('Group as one account', true),
        status !== 'separate' && choose(status === 'grouped' ? 'Ungroup' : 'Keep separate', false));
    }));
  }

  function issueList(title, issues) {
    if (!issues.length) return null;
    const shown = issues.slice(0, 200);
    return h('details', { className: 'notice' },
      h('summary', {}, title),
      h('ul', {}, shown.map(i => h('li', {}, `Line ${i.line}: ${i.reason}`)),
        issues.length > shown.length && h('li', {}, `...and ${count(issues.length - shown.length)} more`)));
  }

  function renderImportInfo() {
    const { log } = state;
    const allBadDates = log.errors.length > 0 && !log.sessions.length &&
      log.errors.every(e => e.reason.includes('Logged In date'));
    $('importInfo').replaceChildren(...[
      h('div', { className: 'file-row' },
        h('span', {}, h('strong', {}, state.fileName), `: ${plural(log.sessions.length, 'session')} imported, ${plural(C.userIds(log).length, 'User ID')}`),
        h('button', { type: 'button', onclick: clear }, 'Clear')),
      !log.rowCount && notice('This export has no sessions in it.'),
      allBadDates && notice('No dates could be read. If the file was opened and saved in Excel, the dates may have been reformatted. Export it again from IG4 and load it without opening it first.'),
      issueList(`${plural(log.errors.length, 'row')} left out because of invalid values`, log.errors),
      issueList(`${plural(log.warnings.length, 'row')} imported with warnings`, log.warnings),
      log.duplicates > 0 && notice(`${plural(log.duplicates, 'row')} exactly repeat another row. They are counted, so check the export if that is unexpected.`),
      log.durationSuspect && notice('Many sessions on the same device overlap when Login Duration is read as seconds. The unit may be different, so do not rely on the session times.')
    ].filter(Boolean));
  }

  function clear() {
    importCount++;
    state.log = null;
    state.fileName = '';
    state.accounts = [];
    state.selected = null;
    state.groupChoices.clear();
    state.settings.clear();
    state.sort = { key: 'total', descending: true };
    $('usageContent').querySelectorAll('input').forEach(i => { i.value = i.defaultValue; });
    $('periodSelect').value = '28';
    $('referenceSelect').value = 'latest';
    $('durationMode').value = 'auto';
    ['importInfo', 'sharedGroups', 'userSelect', 'usageResults', 'usersTable', 'allowanceResults', 'usageReport', 'periodText']
      .forEach(id => $(id).replaceChildren());
    showError('importError', '');
    refresh();
  }

  // ---------- Controls ----------

  function readNumber(id) {
    const text = $(id).value.trim();
    return text === '' ? NaN : Number(text);
  }

  function readPeriod() {
    const choice = $('periodSelect').value;
    return C.resolvePeriod({
      mode: choice === 'all' || choice === 'range' ? choice : 'days',
      days: choice === 'custom' ? readNumber('customDays') : Number(choice),
      start: C.parseInputDate($('rangeStart').value),
      end: C.parseInputDate($('rangeEnd').value),
      reference: $('referenceSelect').value,
      manualEnd: C.parseInputDate($('manualEnd').value),
      now: now()
    }, state.log);
  }

  // ---------- Account settings ----------

  // duration: 'auto', 'none' or 'days'. The entries are kept as typed, so that a mistake
  // is still reported after switching to another account and back.
  function settingsFor(account) {
    return state.settings.get(account.key) || { duration: 'auto', days: '28', gb: '', override: '' };
  }

  function saveSettings() {
    const { account } = selection();
    state.settings.set(account.key, {
      duration: $('durationMode').value,
      days: $('accountDays').value,
      gb: $('allowanceGb').validity.badInput ? 'invalid' : $('allowanceGb').value,
      override: $('activationOverride').value
    });
    renderAllowance();
  }

  // Shows the saved settings. Not done while the operator is typing in them.
  function syncSettings() {
    const { account } = selection();
    if (!account) return;
    const s = settingsFor(account);
    $('durationMode').value = s.duration;
    $('accountDays').value = s.days;
    $('allowanceGb').value = s.gb;
    $('activationOverride').value = s.override;
  }

  // The allowance figures for an account, or { error }.
  function allowanceOf(account) {
    const s = settingsFor(account);
    const sessions = C.sessionsOf(state.log, account.members);
    const typedDays = s.days.trim() === '' ? NaN : Number(s.days);
    const gb = s.gb.trim() === '' ? null : Number(s.gb);
    if (s.duration === 'days' && !C.validDays(typedDays)) return { error: `Enter an account duration from 1 to ${C.MAX_DAYS} whole days.` };
    if (gb !== null && !(gb > 0 && Number.isFinite(gb))) return { error: 'Enter a data allowance above 0 GB, or leave it blank for no allowance.' };
    const a = C.accountAllowance(state.log, {
      members: account.members,
      days: { auto: C.defaultDays(sessions), none: null, days: typedDays }[s.duration],
      allowanceBytes: gb === null ? null : gb * 1e9,
      override: C.parseInputDate(s.override),
      now: now()
    });
    return Object.assign(a, { automatic: s.duration === 'auto' });
  }

  function updateControls() {
    const choice = $('periodSelect').value;
    const rolling = choice !== 'all' && choice !== 'range';
    $('customDaysField').hidden = choice !== 'custom';
    $('rangeStartField').hidden = $('rangeEndField').hidden = choice !== 'range';
    $('referenceSelect').disabled = !rolling;
    $('manualEndField').hidden = !rolling || $('referenceSelect').value !== 'manual';
    // Start custom dates from the log's own dates rather than blank.
    if (state.log.first !== null) {
      if (choice === 'range' && !$('rangeStart').value && !$('rangeEnd').value) {
        $('rangeStart').value = C.toInputDateTime(state.log.first).slice(0, 10);
        $('rangeEnd').value = C.toInputDateTime(state.log.last).slice(0, 10);
      }
      if ($('referenceSelect').value === 'manual' && !$('manualEnd').value) {
        $('manualEnd').value = C.toInputDateTime(state.log.last);
      }
    }
  }

  function select(key) {
    state.selected = key;
    $('userSelect').value = key === null ? ALL : key;
    refresh();
  }

  // What is being viewed: { name, members, account, login }. `account` is null for All
  // Users. `login` is true when viewing one User ID of a shared account.
  function selection() {
    if (state.selected === null) return { name: 'All Users', members: C.userIds(state.log), account: null, login: false };
    const whole = state.accounts.find(a => a.key === state.selected);
    if (whole) return { name: whole.name, members: whole.members, account: whole, login: false };
    const id = state.selected.slice('user:'.length);
    return { name: id, members: [id], account: state.accounts.find(a => a.members.includes(id)), login: true };
  }

  // ---------- Results ----------

  const periodLabel = p => `${C.formatDateTime(p.start)} to ${C.formatDateTime(p.end)} (${plural(p.days, 'day')})`;

  function selectedSessions() {
    return C.sessionsOf(state.log, selection().members);
  }

  function summaryCards(s) {
    const recorded = C.totals(selectedSessions());
    const day = d => d ? C.formatBytes(d.total) : '-';
    return h('div', { className: 'cards' },
      card('Total data consumed', C.formatBytes(s.total), bytesNote(s.total)),
      card('Downloaded', C.formatBytes(s.download), bytesNote(s.download)),
      card('Uploaded', C.formatBytes(s.upload), bytesNote(s.upload)),
      card('Download / upload split', s.total ? `${C.formatPercent(s.downloadPercent)} / ${C.formatPercent(s.uploadPercent)}` : '-'),
      card('Average daily consumption', C.formatBytes(s.dailyAverage), 'Across every day in the period'),
      card('Average per active day', s.activeDayAverage === null ? '-' : C.formatBytes(s.activeDayAverage)),
      card('Highest daily consumption', day(s.highest), s.highest && C.formatDate(s.highest.day)),
      card('Lowest active day', day(s.lowest), s.lowest && C.formatDate(s.lowest.day)),
      card('Sessions', count(s.sessions)),
      card('Active days', count(s.activeDays)),
      card('Unique devices', count(s.devices), 'Counted by MAC address'),
      card('Combined session time', C.formatDuration(s.combinedTime), 'Assuming seconds. Devices online together each count.'),
      card('Average session', s.averageTime === null ? '-' : C.formatDuration(s.averageTime), 'Assuming seconds'),
      card('Longest session', s.longestTime === null ? '-' : C.formatDuration(s.longestTime), 'Assuming seconds'),
      card('First session in period', dateTime(s.first)),
      card('Last session in period', dateTime(s.last)),
      card('First recorded login', dateTime(recorded.first), 'In the whole file, any date'),
      card('Last recorded login', dateTime(recorded.last), 'In the whole file, any date'));
  }

  function coverageNotice(period) {
    const { log } = state;
    if (log.first === null) return null;
    if (period.end < log.first || period.start > log.last) return notice('This period is entirely outside the dates in the log.');
    const start = C.startOfDay(period.start) < C.startOfDay(log.first);
    const end = C.startOfDay(period.end) > C.startOfDay(log.last);
    return (start || end) ? notice(`The log only covers ${C.formatDateTime(log.first)} to ${C.formatDateTime(log.last)}, which is less than this period. The average daily consumption may be understated.`) : null;
  }

  function charts(s, series) {
    return [
      h('h2', {}, 'Daily data consumption'), UsageCharts.daily(series),
      h('h2', {}, 'Cumulative usage'), UsageCharts.cumulative(series),
      h('h2', {}, 'Download and upload'), UsageCharts.split(s)
    ];
  }

  function dailyTable(series) {
    return table([
      date('Date', '', d => C.formatDate(d.day) + (d.partial ? ' (part day)' : '')),
      num('Download', '', d => d.covered ? C.formatBytes(d.download) : 'No data'),
      num('Upload', '', d => d.covered ? C.formatBytes(d.upload) : 'No data'),
      num('Total', '', d => d.covered ? C.formatBytes(d.total) : 'No data'),
      num('Running total', '', d => d.covered ? C.formatBytes(d.cumulative) : 'No data'),
      num('Sessions', '', d => d.covered ? count(d.sessions) : 'No data')
    ], series);
  }

  function deviceTable(sessions) {
    return [
      h('p', { className: 'hint' }, 'Several MAC addresses do not always mean several devices: phones and laptops can use randomised addresses.'),
      h('div', { className: 'table-scroll' }, table([
        { title: 'MAC Address', value: d => d.mac || '(unknown)' },
        selection().members.length > 1 && { title: 'Used by', value: d => d.users.join(', ') },
        num('Download', '', d => C.formatBytes(d.download)),
        num('Upload', '', d => C.formatBytes(d.upload)),
        num('Total Usage', '', d => C.formatBytes(d.total)),
        num('Sessions', '', d => count(d.sessions)),
        date('First Seen', '', d => dateTime(d.first)),
        date('Last Seen', '', d => dateTime(d.last))
      ].filter(Boolean), C.byDevice(sessions)))
    ];
  }

  const viewTitle = view => view.login ? `${view.name} (login of shared account ${view.account.name})`
    : view.account && view.account.shared ? `${view.name} (shared account: ${view.members.join(', ')})` : view.name;

  const link = (key, name) => h('button', { type: 'button', className: 'link', onclick: () => select(key) }, name);

  const userColumns = (links, title = 'Account / User ID') => [
    { title, key: 'name', value: r => [r.isLogin && '\u00a0\u00a0\u21b3 ', links ? link(r.key, r.name) : r.name, r.logins && r.logins.length > 0 && ' (shared)'].filter(Boolean) },
    num('Download', 'download', r => C.formatBytes(r.download)),
    num('Upload', 'upload', r => C.formatBytes(r.upload)),
    num('Total Usage', 'total', r => C.formatBytes(r.total)),
    num('Daily Average', 'dailyAverage', r => C.formatBytes(r.dailyAverage)),
    num('Sessions', 'sessions', r => count(r.sessions)),
    num('Devices', 'devices', r => count(r.devices)),
    date('First Login', 'first', r => dateTime(r.first)),
    date('Last Login', 'last', r => dateTime(r.last))
  ];

  function sortedUsers(period) {
    const { key, descending } = state.sort;
    const compare = (a, b) => key === 'name'
      ? a.name.localeCompare(b.name, undefined, { numeric: true })
      : (a[key] ?? -Infinity) - (b[key] ?? -Infinity) || 0;
    const order = (a, b) => descending ? compare(b, a) : compare(a, b);
    const rows = C.byAccount(state.log, period, state.accounts).sort(order);
    rows.forEach(r => r.logins.sort(order));
    return rows;
  }

  // Lists the logins of a shared account beneath it, as a breakdown of its figures.
  const accountRows = rows => rows.flatMap(r => [r, ...r.logins.map(l => Object.assign(l, { isLogin: true }))]);

  function renderUsers(period) {
    const search = $('userSearch').value.trim().toLowerCase();
    const rows = sortedUsers(period).filter(r => [r, ...r.logins].some(x => x.name.toLowerCase().includes(search)));
    $('usersTable').replaceChildren(...(rows.length ? [
      table(userColumns(true), accountRows(rows), key => {
        state.sort = { key, descending: state.sort.key === key ? !state.sort.descending : key !== 'name' };
        renderUsers(period);
        $('usersTable').querySelector(`button[data-key="${key}"]`).focus();
      }),
      rows.some(r => r.logins.length) && h('p', { className: 'hint' }, 'Indented rows are the logins of the shared account above them. Their usage is already included in its figures.')
    ].filter(Boolean) : [h('p', {}, 'No matching accounts.')]));
  }

  // Breakdown by User ID, when viewing a whole shared account.
  function loginSection(view, period, links) {
    if (view.login || !view.account || !view.account.shared) return [];
    const [row] = C.byAccount(state.log, period, [view.account]);
    return [
      h('h2', {}, 'Usage by login identity'),
      h('div', { className: 'table-scroll' }, table(userColumns(links, 'User ID'), row.logins)),
      h('p', { className: 'hint' }, 'One device can appear under several logins, so the device counts may add up to more than the account total.')
    ];
  }

  // ---------- Account allowance ----------

  const expiryText = a => a.expiry === null ? 'No expiry' : dateTime(a.expiry);
  const daysLeft = a => a.expiry === null ? '-' : a.expired ? 'Expired' : a.daysRemaining.toFixed(1);
  const remainingText = a => a.remaining === null ? '-' :
    a.remaining < 0 ? `Over by ${C.formatBytes(-a.remaining)}` : C.formatBytes(a.remaining);

  const authText = a => a.authTypes.map(t => t ? `"${t}"` : 'blank').join(' and ');

  function expiryNote(a) {
    if (!a.automatic) return a.expiry === null ? 'Set by you' : `${plural(a.days, 'day')}, set by you`;
    return a.expiry === null ? `Automatic: IG4 type is ${authText(a)}` : `Assumes ${a.days} days, as IG4 type is ${authText(a)}`;
  }

  function allowancePanel(account) {
    const a = allowanceOf(account);
    if (a.error) return [];
    const bar = a.allowance !== null && h('div', { className: a.remaining < 0 ? 'progress over' : 'progress' });
    if (bar) {
      const fill = h('div', {});
      fill.style.width = `${Math.min(100, a.percentUsed)}%`;
      bar.append(fill);
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', `${C.formatPercent(a.percentUsed)} of the allowance consumed`);
    }
    return [
      h('div', { className: 'cards' },
        card('Account activation', dateTime(a.activation), a.overridden ? 'Manual override' : account.shared ? `Provisional: earliest login in this log by any of ${account.members.length} logins` : 'Provisional: earliest login in this log'),
        card('Calculated expiry', expiryText(a), expiryNote(a)),
        a.expiry !== null && card('Days remaining', daysLeft(a), "From this computer's clock"),
        card('Data consumed', C.formatBytes(a.consumed), `Recorded up to ${dateTime(a.asOf)}`),
        a.allowance !== null && card('Data remaining', remainingText(a), `Allowance ${C.formatBytes(a.allowance)}`),
        a.allowance !== null && card('Allowance consumed', C.formatPercent(a.percentUsed)),
        card('Average daily usage', C.formatBytes(a.average), 'Since activation'),
        a.expiry !== null && card('Projected at expiry (estimate)', C.formatBytes(a.projected), 'If usage continues at the average rate')),
      bar,
      a.afterLog && notice('The activation date is after the last login in this log, so no usage can be counted.'),
      a.beforeLog && notice('The activation date is before this log starts. Earlier usage is missing, so the consumed, average and projected figures may be too low.'),
      a.sessionsBefore > 0 && notice(`${plural(a.sessionsBefore, 'session')} before the activation date not counted.`),
      a.sessionsAfter > 0 && notice(`${plural(a.sessionsAfter, 'session')} after the calculated expiry not counted. The account may have been renewed, or have a different duration.`),
      a.expiry !== null && a.authTypes.includes('unlimited') && notice('IG4 marks this account as "unlimited". The expiry shown comes only from the duration you entered.'),
      !a.overridden && h('p', { className: 'hint' }, 'If the log does not go back to the original login, enter the real activation date as an override.')
    ].filter(Boolean);
  }

  function allowanceTable(links) {
    const rows = state.accounts.map(account => ({ account, a: allowanceOf(account) }));
    const cell = f => ({ a }) => a.error ? '-' : f(a);
    return [
      h('div', { className: 'table-scroll' }, table([
        { title: 'Account', value: ({ account }) => [links ? link(account.key, account.name) : account.name, account.shared && ' (shared)'].filter(Boolean) },
        date('Activation', '', ({ a }) => a.error ? 'Check settings' : dateTime(a.activation) + (a.overridden ? ' (override)' : '')),
        date('Expiry', '', cell(expiryText)),
        num('Days Remaining', '', cell(daysLeft)),
        num('Consumed', '', cell(a => C.formatBytes(a.consumed))),
        num('Allowance', '', cell(a => a.allowance === null ? 'None' : C.formatBytes(a.allowance))),
        num('Remaining', '', cell(remainingText)),
        num('Used', '', cell(a => C.formatPercent(a.percentUsed))),
        num('Daily Average', '', cell(a => C.formatBytes(a.average))),
        num('Projected at Expiry (estimate)', '', cell(a => a.projected === null ? '-' : C.formatBytes(a.projected)))
      ], rows)),
      links && h('p', { className: 'hint' }, 'Open an account to set its duration, data allowance or activation date.')
    ].filter(Boolean);
  }

  function allowanceContent(view, links) {
    return view.account ? allowancePanel(view.account) : allowanceTable(links);
  }

  function renderAllowance() {
    const view = selection();
    const { account } = view;
    $('allowanceSection').hidden = !state.log.sessions.length;
    $('accountSettings').hidden = !account;
    $('allowanceFor').hidden = !view.login;
    $('allowanceFor').textContent = view.login
      ? `${view.name} is a login of the shared account ${account.name}. The settings and figures below are for the whole account.` : '';
    if (account) {
      const auto = C.defaultDays(C.sessionsOf(state.log, account.members));
      $('durationMode').options[0].textContent = `Automatic (${auto === null ? 'no expiry' : `${auto} days`})`;
      $('accountDaysField').hidden = $('durationMode').value !== 'days';
      $('overrideReset').disabled = !$('activationOverride').value;
    }
    showError('allowanceError', account && allowanceOf(account).error);
    $('allowanceResults').replaceChildren(...(state.log.sessions.length ? allowanceContent(view, true) : []));
  }

  // ---------- Rendering ----------

  function refresh() {
    $('usageContent').hidden = !state.log;
    if (!state.log) return;
    updateControls();
    syncSettings();
    renderShared();
    renderResults();
    renderAllowance();
  }

  function renderResults() {
    const period = readPeriod();
    const ok = !period.error;
    showError('periodError', period.error);
    const view = selection();
    $('periodText').textContent = ok ? `Analysing ${viewTitle(view)}: ${periodLabel(period)}` : '';
    $('usersSection').hidden = !ok || view.account !== null || !state.log.sessions.length;
    $('exportUsageBtn').disabled = $('printUsageBtn').disabled = !ok || !state.log.sessions.length;
    if (!ok) { $('usageResults').replaceChildren(); return; }

    const openDetails = new Set(Array.from($('usageResults').querySelectorAll('details[open]'), d => d.dataset.name));
    const details = (name, title, ...children) => {
      const el = h('details', { open: openDetails.has(name) }, h('summary', {}, title), ...children);
      el.dataset.name = name;
      return el;
    };
    const sessions = C.inPeriod(selectedSessions(), period);
    const summary = C.summarise(sessions, period);
    const series = C.dailySeries(sessions, period, state.log);
    $('usageResults').replaceChildren(...[
      coverageNotice(period),
      !sessions.length && notice('No sessions in this period.'),
      summaryCards(summary),
      ...charts(summary, series),
      details('daily', 'Daily figures', h('div', { className: 'table-scroll' }, dailyTable(series))),
      ...loginSection(view, period, true),
      view.account !== null && details('devices', `Usage by device (${count(summary.devices)})`, ...deviceTable(sessions))
    ].filter(Boolean));
    if (view.account === null) renderUsers(period);
  }

  // ---------- Export and print ----------

  function exportCsv() {
    const period = readPeriod();
    if (period.error) return;
    const view = selection();
    const row = account => {
      const allowance = allowanceOf(account);
      return { parent: account.name, members: account.members, allowance: allowance.error ? null : allowance };
    };
    // One row per account, so the columns can be added up. The allowance belongs to the
    // whole account, so it is left blank when exporting a single login.
    const csv = C.buildSummaryCsv(state.log, period,
      view.login ? [{ parent: view.account.name, members: view.members, allowance: null }]
        : view.account ? [row(view.account)] : state.accounts.map(row));
    const who = view.account ? view.name.replace(/[^a-zA-Z0-9_.-]+/g, '_') : 'all_users';
    const day = t => C.toInputDateTime(t).slice(0, 10);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = `usage_${who}_${day(period.start)}_to_${day(period.end)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function buildReport() {
    const report = $('usageReport');
    const period = state.log && readPeriod();
    if (!period || period.error) {
      report.replaceChildren(h('p', {}, 'No usage report to print. Load a session log and choose a valid period first.'));
      return;
    }
    const sessions = C.inPeriod(selectedSessions(), period);
    const summary = C.summarise(sessions, period);
    const view = selection();
    report.replaceChildren(...[
      h('h1', {}, `Wi-Fi usage report: ${viewTitle(view)}`),
      h('div', {}, `Period: ${periodLabel(period)}`),
      h('div', {}, `Source: ${state.fileName}. Printed ${C.formatDateTime(now())}.`),
      coverageNotice(period),
      summaryCards(summary),
      ...charts(summary, C.dailySeries(sessions, period, state.log)),
      ...(view.account === null
        ? [h('h2', {}, 'Usage by account'), table(userColumns(false), accountRows(sortedUsers(period)))]
        : [...loginSection(view, period, false), h('h2', {}, 'Usage by device'), ...deviceTable(sessions)]),
      ...(!state.log.sessions.length ? [] : [
        h('h2', {}, view.login ? `Account allowance (shared account ${view.account.name})` : 'Account allowance'),
        ...allowanceContent(view, false)])
    ].filter(Boolean));
  }

  // ---------- Events ----------

  const dropZone = $('dropZone');
  const usageActive = () => document.body.classList.contains('tab-usage');

  $('browseBtn').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', e => {
    loadFiles(Array.from(e.target.files));
    e.target.value = '';   // so that choosing the same file again still imports it
  });
  // Handled on the whole window, so a near miss doesn't make the browser open the file.
  window.addEventListener('dragover', e => {
    if (!usageActive()) return;
    e.preventDefault();
    dropZone.classList.toggle('over', dropZone.contains(e.target));
  });
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) dropZone.classList.remove('over'); });
  window.addEventListener('drop', e => {
    if (!usageActive()) return;
    e.preventDefault();
    dropZone.classList.remove('over');
    if (dropZone.contains(e.target)) loadFiles(Array.from(e.dataTransfer.files));
  });

  $('userSelect').addEventListener('change', e => select(e.target.value === ALL ? null : e.target.value));
  ['periodSelect', 'referenceSelect', 'customDays', 'rangeStart', 'rangeEnd', 'manualEnd'].forEach(id =>
    $(id).addEventListener('input', () => {
      if (id === 'periodSelect' || id === 'referenceSelect') updateControls();
      renderResults();
    }));
  $('userSearch').addEventListener('input', () => renderUsers(readPeriod()));
  ['durationMode', 'accountDays', 'allowanceGb', 'activationOverride'].forEach(id => $(id).addEventListener('input', saveSettings));
  $('overrideReset').addEventListener('click', () => {
    $('activationOverride').value = '';
    saveSettings();
  });
  $('exportUsageBtn').addEventListener('click', exportCsv);
  $('printUsageBtn').addEventListener('click', () => window.print());
  window.addEventListener('beforeprint', () => { if (usageActive()) buildReport(); });
  window.addEventListener('afterprint', () => $('usageReport').replaceChildren());

  return { refresh };
})();
