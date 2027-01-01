// Enable Tab character insertion in textarea
const inputArea = document.getElementById('inputArea');
inputArea.addEventListener('keydown', function(e) {
  if (e.key === 'Tab') {
    e.preventDefault();
    const start = this.selectionStart;
    const end = this.selectionEnd;
    this.value = this.value.substring(0, start) + '\t' + this.value.substring(end);
    this.selectionStart = this.selectionEnd = start + 1;
  }
});

let processedData = [];
const downloadBtn = document.getElementById('downloadBtn');
const printBtn = document.getElementById('printBtn');

inputArea.addEventListener('input', () => {
  downloadBtn.disabled = true;
  printBtn.disabled = true;
});

function generateUsername(fullName) {
  const sanitized = fullName.replace(/[^a-zA-Z0-9. ]+/g, '');
  const parts = sanitized.trim().split(/\s+/);
  if (parts.length === 0) return "user";
  const initials = parts.slice(0, -1).map(p => p[0].toUpperCase()).join("_");
  const last = parts[parts.length - 1];
  const lastCap = last.charAt(0).toUpperCase() + last.slice(1).toLowerCase();
  return (initials ? initials + "_" : "") + lastCap;
}

function processInput() {
  const rows = inputArea.value.trim().split(/\n/);
  processedData = [];
  const tbody = document.querySelector("#previewTable tbody");
  tbody.innerHTML = "";
  const seenUsernames = new Set();
  rows.forEach(row => {
    const parts = row.trim().split(/\s{2,}|\t+/);
    const name = parts[0];
    const position = parts.slice(1).join(' ');
    if (!name || !position) return;
    let username = generateUsername(name);
    const original = username;
    let counter = 1;
    while (seenUsernames.has(username)) {
      username = `${original}${counter}`;
      counter++;
    }
    seenUsernames.add(username);
    const password = makePassword(7);
    processedData.push({ name, position, username, password });
    const tr = document.createElement("tr");
    tr.className = (username !== original) ? "duplicate" : "";
    tr.innerHTML = `<td>${name}</td><td>${position}</td><td>${username}</td>`;
    tbody.appendChild(tr);
  });
  document.getElementById("previewTable").style.display = "table";
  downloadBtn.disabled = false;
  printBtn.disabled = false;
}

function quote(str) { return `"${str}"`; }

function formatDateAMPM(date) {
  const d = date.getDate().toString().padStart(2, '0');
  const m = (date.getMonth()+1).toString().padStart(2, '0');
  const y = date.getFullYear();
  let h = date.getHours();
  const min = date.getMinutes().toString().padStart(2, '0');
  const ap = h >= 12 ? 'PM':'AM';
  h = h % 12 || 12;
  return `${d}/${m}/${y} ${h.toString().padStart(2,'0')}:${min}${ap}`;
}

function downloadCSV() {
  if (!processedData.length) return;
  const now = new Date();
  const dateStr = formatDateAMPM(now);
  const dateCode = now.toISOString().split('T')[0];
  const fileName = `crew_accounts_${dateCode}.csv`;
  const header = ["Enabled","User ID","Password","Access Code","Plan","Valid From","To","Share",
    "Billing ID","Zones","Description","Creator","Date","Daily Limit",
    "Limit logins to the selected days and time","Daily Start Time","Daily End Time",
    "Device Restriction","Restricted MAC Address"];
  const lines = [header.map(quote).join(',')];
  processedData.forEach(({name,position,username,password}) => {
    const row = ["yes",username,password,'',"VTG starlink time based 30 GB plan",dateStr,'','', '',"2",position,'admin',dateStr,'off','','00:00:00','00:00:00','off',''];
    lines.push(row.map(quote).join(','));
  });
  const blob = new Blob([lines.join('\r\n')], {type:'text/csv;charset=utf-8;'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = fileName; a.click(); URL.revokeObjectURL(a.href);
}

function buildPrintSheet() {
  const sheet = document.getElementById("printSheet");
  sheet.innerHTML = "";
  processedData.forEach(({position,username,password}) => {
    const slip = document.createElement("div");
    slip.className = "slip";
    slip.innerHTML = `
      <div><span class="label">Username:</span> ${username}</div>
      <div><span class="label">Password:</span> ${password}</div>
      <div><span class="label">Position:</span> ${position}</div>`;
    sheet.appendChild(slip);
  });
}

function printCredentials() {
  if (!processedData.length) return;
  buildPrintSheet();
  window.print();
}

function makePassword(len) {
  const cs = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  return Array.from({length:len},()=>cs[Math.floor(Math.random()*cs.length)]).join('');
}
