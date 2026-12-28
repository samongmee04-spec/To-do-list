// ===== To Do List -> Google Sheet sync (Google Apps Script bound to the sheet "To Do List – sync") =====
// The app (index.html, Firebase sync window -> "ส่งงานที่ค้างเข้า Google Sheet") POSTs the list of
// unfinished tasks here every time tasks change. This script overwrites the "Tasks" tab with it.
//
// Setup (one time):
// 1) Open the sheet -> Extensions -> Apps Script, paste this whole file over the old code, Save.
// 2) Deploy -> New deployment -> type Web app -> Execute as: Me, Who has access: Anyone -> Deploy.
//    (Allow the permissions Google asks for.)
// 3) Copy the Web app URL (ends with /exec) and the key in tab "Info" cell B1 into the app.
// The key lives only in the sheet (Info!B1), never in this public file. Run setup() if a tab is missing.

const TASKS_SHEET = 'Tasks';
const INFO_SHEET = 'Info';
const HEADERS = ['ID', 'Task', 'List', 'Status', 'Date', 'Since', 'OverdueDays', 'Due', 'SyncedAt'];

function setup() {
  const ss = SpreadsheetApp.getActive();
  const tasks = ss.getSheetByName(TASKS_SHEET) || ss.insertSheet(TASKS_SHEET);
  tasks.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  tasks.setFrozenRows(1);
  const info = ss.getSheetByName(INFO_SHEET) || ss.insertSheet(INFO_SHEET);
  info.getRange('A1:A4').setValues([['key'], ['lastSync'], ['taskCount'], ['appToday']]);
  if (!String(info.getRange('B1').getValue()).trim()) {
    info.getRange('B1').setValue(Utilities.getUuid().replace(/-/g, ''));
  }
}

function doGet() {
  return json_({ ok: true, service: 'todo-sheet-sync' });   // never returns task data
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const ss = SpreadsheetApp.getActive();
    const info = ss.getSheetByName(INFO_SHEET);
    const key = info ? String(info.getRange('B1').getValue()).trim() : '';
    if (!key || body.key !== key) return json_({ ok: false, error: 'รหัส (key) ไม่ถูกต้อง' });
    if (!Array.isArray(body.tasks)) return json_({ ok: false, error: 'ไม่มีรายการงาน' });

    const syncedAt = Utilities.formatDate(new Date(), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ss");
    const rows = body.tasks.slice(0, 2000).map(t => [
      txt_(t.id), txt_(t.text), txt_(t.list), txt_(t.status), txt_(t.date), txt_(t.since),
      Number(t.overdueDays) || 0, txt_(t.due), syncedAt
    ]);

    const sh = ss.getSheetByName(TASKS_SHEET) || ss.insertSheet(TASKS_SHEET);
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, HEADERS.length).clearContent();
    if (rows.length) {
      const range = sh.getRange(2, 1, rows.length, HEADERS.length);
      range.setNumberFormat('@');                       // keep dates/ids as plain text
      sh.getRange(2, 7, rows.length, 1).setNumberFormat('0');
      range.setValues(rows);
    }
    info.getRange('B2:B4').setValues([[syncedAt], [rows.length], [txt_(body.today)]]);
    return json_({ ok: true, count: rows.length, syncedAt: syncedAt });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

// Plain text only; a leading = + - @ would otherwise be read as a formula.
function txt_(v) {
  const s = String(v == null ? '' : v).slice(0, 2000);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
