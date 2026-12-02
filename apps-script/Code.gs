// ===== Monster Farm backend (Google Apps Script bound to sheet "Pure_Life") =====
// Setup (one time):
// 1) Open sheet Pure_Life -> Extensions -> Apps Script, paste this whole code over the old one
// 2) Set SECRET below to your own secret
// 3) Deploy -> New deployment -> Web app -> Execute as: Me, Who has access: Anyone -> Deploy
// 4) Copy the Web app URL into monster-farm.html as API_URL
// 5) Run setupSheets() once from the Run menu to create the headers

const SECRET = 'CHANGE_ME';
const PROJECT_SHEET = 'Project';
const MONSTERS = 'Monsters';
const IDEAS = 'Ideas';
const HISTORY = 'History';
const EGGS = 'Eggs';
const PHASE_NAMES = ['EGG', 'BABY', 'CHILD', 'ADULT'];
const MAX_PHASE = PHASE_NAMES.length - 1;
const MON_HEADERS = ['Code', 'Name', 'Type', 'Species', 'IconFileId', 'Outfit', 'Color', 'Phase', 'Note', 'Url', 'Logo'];
const IDEA_HEADERS = ['ID', 'Name', 'Type', 'Note', 'Created', 'Status', 'Color'];
const HIST_HEADERS = ['Time', 'Code', 'Action', 'From', 'To', 'Note'];
const EGG_HEADERS = ['ID', 'Name', 'Type', 'Note', 'Color', 'Status', 'Created', 'Updated'];
const LOGO_FOLDER = 'Monster Farm Logos';   // logos live in Drive; the sheet keeps only the file id

function setupSheets() {
  const ss = SpreadsheetApp.getActive();
  [[MONSTERS, MON_HEADERS], [IDEAS, IDEA_HEADERS], [HISTORY, HIST_HEADERS], [EGGS, EGG_HEADERS]].forEach(([name, headers]) => {
    let sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  });
}

function doGet(e) {
  return json_(readAll_());
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    if (body.token !== SECRET) return json_({ ok: false, error: 'bad token' });
    let result;
    switch (body.action) {
      case 'setPhase':   result = setPhase_(body); break;
      case 'setStyle':   result = setStyle_(body); break;
      case 'setUrl':     result = setStyle_(body); break;
      case 'addIdea':    result = addIdea_(body); break;
      case 'updateIdea': result = updateIdea_(body); break;
      case 'hatchIdea':  result = hatchIdea_(body); break;
      case 'addMonster': result = addMonster_(body); break;
      case 'deleteMonster': result = deleteMonster_(body); break;
      case 'deleteIdea': result = deleteIdea_(body); break;
      case 'syncEggs':   result = syncEggs_(body); break;
      default: return json_({ ok: false, error: 'unknown action' });
    }
    return json_(Object.assign({ ok: true }, result, readAll_()));
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- Read all data ----------
function readAll_() {
  const ss = SpreadsheetApp.getActive();
  const proj = ss.getSheetByName(PROJECT_SHEET).getDataRange().getValues();
  const projects = [];
  proj.slice(3).forEach(r => {           // rows from 4 down are project data
    const code = String(r[1] || '').trim();
    if (!code) return;
    projects.push({ no: r[0], code, name: String(r[2] || ''), type: String(r[4] || ''), desc: String(r[6] || ''), birthday: fmtDate_(r[7]) });
  });
  return { projects, monsters: rows_(MONSTERS, MON_HEADERS), ideas: rows_(IDEAS, IDEA_HEADERS), history: rows_(HISTORY, HIST_HEADERS).slice(-50),
    eggs: rows_(EGGS, EGG_HEADERS) };   // "eggs" tells the page this server can sync eggs
}

function rows_(name, headers) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).getValues()
    .filter(r => r.join('') !== '')
    .map(r => { const o = {}; headers.forEach((h, i) => o[h] = r[i]); return o; });
}

// ---------- Write data ----------
function upsertMonster_(code, patch) {
  const sh = SpreadsheetApp.getActive().getSheetByName(MONSTERS);
  const data = sh.getDataRange().getValues();
  let row = -1;
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === code) { row = i + 1; break; }
  if (row < 0) { row = sh.getLastRow() + 1; sh.getRange(row, 1).setValue(code); }
  const cur = sh.getRange(row, 1, 1, MON_HEADERS.length).getValues()[0];
  const obj = {}; MON_HEADERS.forEach((h, i) => obj[h] = cur[i]);
  Object.assign(obj, patch);
  sh.getRange(row, 1, 1, MON_HEADERS.length).setValues([MON_HEADERS.map(h => obj[h] === undefined ? '' : obj[h])]);
  return obj;
}

function log_(code, action, from, to, note) {
  SpreadsheetApp.getActive().getSheetByName(HISTORY)
    .appendRow([new Date(), code, action, from || '', to || '', note || '']);
}

function setPhase_(b) {
  const cur = findMonster_(b.code);
  const phase = Math.max(0, Math.min(MAX_PHASE, Number(b.phase)));
  upsertMonster_(b.code, { Phase: phase, Note: b.note !== undefined ? b.note : (cur ? cur.Note : '') });
  log_(b.code, 'phase', cur ? cur.Phase : '', phase, b.note || '');
  return {};
}

function setStyle_(b) {
  const patch = {};
  ['Outfit', 'Color', 'IconFileId', 'Species', 'Url', 'Note', 'Logo'].forEach(k => {
    const key = k.charAt(0).toLowerCase() + k.slice(1);
    if (b[key] !== undefined) patch[k] = b[key];
  });
  if (patch.Logo !== undefined) {
    const cur = findMonster_(b.code);
    const old = cur ? String(cur.Logo || '') : '';
    patch.Logo = saveLogo_(b.code, patch.Logo);
    if (old && old !== patch.Logo) trashLogo_(old);
  }
  if (b.type !== undefined && String(b.type).trim() !== '') {
    patch.Type = String(b.type).trim();
    setProjectType_(b.code, patch.Type);   // zone on the farm comes from the Project tab (column E)
  }
  upsertMonster_(b.code, patch);
  log_(b.code, 'style', '', '', Object.keys(patch).join(','));
  return {};
}

// Change a monster's zone = its Type in the Project tab (column E)
function setProjectType_(code, type) {
  const proj = SpreadsheetApp.getActive().getSheetByName(PROJECT_SHEET);
  const data = proj.getDataRange().getValues();
  for (let i = 3; i < data.length; i++) {
    if (String(data[i][1]).trim() === code) { proj.getRange(i + 1, 5).setValue(type); return; }
  }
}

function findMonster_(code) {
  return rows_(MONSTERS, MON_HEADERS).find(m => String(m.Code) === code);
}

function addIdea_(b) {
  const id = 'I' + Date.now();
  SpreadsheetApp.getActive().getSheetByName(IDEAS)
    .appendRow([id, b.name || '', b.type || 'App', b.note || '', new Date(), 'egg', b.color || '#f2f2f2']);
  log_(id, 'idea', '', 'egg', b.name || '');
  return { id };
}

function updateIdea_(b) {
  const sh = SpreadsheetApp.getActive().getSheetByName(IDEAS);
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === b.id) {
      if (b.name !== undefined) sh.getRange(i + 1, 2).setValue(b.name);
      if (b.type !== undefined) sh.getRange(i + 1, 3).setValue(b.type);
      if (b.note !== undefined) sh.getRange(i + 1, 4).setValue(b.note);
      if (b.color !== undefined) sh.getRange(i + 1, 7).setValue(b.color);
      return {};
    }
  }
  throw new Error('Egg not found ' + b.id);
}

// Hatch egg = create a new project code, add a row in the Project tab, set phase to Baby
function hatchIdea_(b) {
  const ss = SpreadsheetApp.getActive();
  const ideas = ss.getSheetByName(IDEAS);
  const data = ideas.getDataRange().getValues();
  let idx = -1;
  for (let i = 1; i < data.length; i++) if (String(data[i][0]) === b.id) { idx = i; break; }
  if (idx < 0) throw new Error('Egg not found ' + b.id);
  const idea = data[idx];

  const proj = ss.getSheetByName(PROJECT_SHEET);
  const no = nextNo_(proj);
  const code = 'P' + no;
  proj.appendRow([no, code, idea[1], '', idea[2], '', idea[3], new Date()]);
  ideas.getRange(idx + 1, 6).setValue('hatched ' + code);
  upsertMonster_(code, { Name: idea[1], Type: idea[2], Phase: 1, Note: idea[3] });
  log_(code, 'hatch', 'egg', 'Baby', b.id);
  return { code };
}

// Next project number = largest existing P-number + 1 (safe after rows were deleted)
function nextNo_(proj) {
  let max = 0;
  proj.getRange('B4:B').getValues().forEach(r => {
    const n = parseInt(String(r[0]).replace(/^P/i, ''), 10);
    if (!isNaN(n) && n > max) max = n;
  });
  return max + 1;
}

// Create a new monster: a row in Project (name, type, birthday) + a row in Monsters (phase EGG)
function addMonster_(b) {
  const ss = SpreadsheetApp.getActive();
  const proj = ss.getSheetByName(PROJECT_SHEET);
  const no = nextNo_(proj);
  const code = 'P' + no;
  const birthday = b.birthday ? new Date(b.birthday) : '';
  proj.appendRow([no, code, b.name || code, '', b.type || 'App', '', '', birthday]);
  upsertMonster_(code, { Name: b.name || code, Type: b.type || 'App', Species: b.species || '',
    Color: b.color || '', Phase: 0, Note: b.note || '', Url: b.url || '', Logo: saveLogo_(code, b.logo || '') });
  log_(code, 'new', '', 'EGG', b.name || '');
  return { code };
}

// Delete a monster: remove its Project row and its Monsters row
function deleteMonster_(b) {
  const ss = SpreadsheetApp.getActive();
  const proj = ss.getSheetByName(PROJECT_SHEET);
  const pdata = proj.getDataRange().getValues();
  for (let i = 3; i < pdata.length; i++) {
    if (String(pdata[i][1]).trim() === b.code) { proj.deleteRow(i + 1); break; }
  }
  const mon = ss.getSheetByName(MONSTERS);
  const mdata = mon.getDataRange().getValues();
  for (let i = 1; i < mdata.length; i++) {
    if (String(mdata[i][0]) === b.code) { mon.deleteRow(i + 1); break; }
  }
  log_(b.code, 'delete', '', '', '');
  return {};
}

// Delete one egg (idea) row
function deleteIdea_(b) {
  const sh = SpreadsheetApp.getActive().getSheetByName(IDEAS);
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === b.id) { sh.deleteRow(i + 1); return {}; }
  }
  throw new Error('Egg not found ' + b.id);
}

// Run ONCE by hand from the Run menu to remove every egg (Ideas rows)
function clearAllIdeas() {
  const sh = SpreadsheetApp.getActive().getSheetByName(IDEAS);
  if (sh.getLastRow() > 1) sh.deleteRows(2, sh.getLastRow() - 1);
}

// ---------- Eggs (synced between devices) ----------
function eggSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(EGGS);
  if (!sh) {
    sh = ss.insertSheet(EGGS);
    sh.getRange(1, 1, 1, EGG_HEADERS.length).setValues([EGG_HEADERS]);
    sh.setFrozenRows(1);
    sh.getRange('A:H').setNumberFormat('@');   // keep ids and dates as plain text
  }
  return sh;
}
// body.save = [{ID, Name, Type, Note, Color, Status, Created}, ...] (add or update by ID)
// body.del  = ['E123', ...] (ids to remove)
function syncEggs_(b) {
  const sh = eggSheet_();
  const now = new Date().toISOString();
  const data = sh.getDataRange().getValues();
  const rowOf = {};
  for (let i = 1; i < data.length; i++) if (String(data[i][0])) rowOf[String(data[i][0])] = i + 1;
  (b.save || []).forEach(e => {
    const id = String(e.ID || '').trim();
    if (!id) return;
    const row = [id, e.Name || '', e.Type || 'App', e.Note || '', e.Color || '#f2f2f2',
      e.Status || 'egg', e.Created || now, now].map(String);
    if (rowOf[id]) sh.getRange(rowOf[id], 1, 1, EGG_HEADERS.length).setValues([row]);
    else { sh.appendRow(row); rowOf[id] = sh.getLastRow(); }
  });
  const del = (b.del || []).map(String);
  if (del.length) {
    const cur = sh.getDataRange().getValues();
    for (let i = cur.length - 1; i >= 1; i--) if (del.indexOf(String(cur[i][0])) >= 0) sh.deleteRow(i + 1);
  }
  return {};
}

// ---------- Logos in Drive ----------
function logoFolder_() {
  const it = DriveApp.getFoldersByName(LOGO_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(LOGO_FOLDER);
}
// dataUrl "data:image/...;base64,..." -> new Drive file (shared as view-only link); returns the file id.
// Anything that is not a data URL is already a file id and is returned unchanged.
function saveLogo_(code, value) {
  const m = /^data:(image\/[a-z+]+);base64,(.*)$/i.exec(String(value || ''));
  if (!m) return String(value || '');
  try {
    const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], code + '-logo.png');
    const file = logoFolder_().createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return file.getId();
  } catch (e) {
    // No Drive permission: keep the small image in the sheet cell instead (cell limit 50,000 chars)
    return String(value).length < 50000 ? String(value) : '';
  }
}
function trashLogo_(id) {
  try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {}
}
// Run ONCE by hand: moves logos that are still stored inside the sheet into Drive
function migrateLogos() {
  const sh = SpreadsheetApp.getActive().getSheetByName(MONSTERS);
  const data = sh.getDataRange().getValues();
  const col = MON_HEADERS.indexOf('Logo') + 1;
  for (let i = 1; i < data.length; i++) {
    const v = String(data[i][col - 1] || '');
    if (v.indexOf('data:') === 0) sh.getRange(i + 1, col).setValue(saveLogo_(String(data[i][0]), v));
  }
}

function fmtDate_(v) {
  return v instanceof Date ? Utilities.formatDate(v, 'Asia/Bangkok', 'dd/MM/yyyy') : String(v || '');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
