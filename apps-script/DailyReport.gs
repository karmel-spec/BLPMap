/**
 * BLP Store Map — Daily Report emailer (machine-independent).
 *
 * Runs entirely in Google's cloud on a time trigger as
 * info@brighamlarsonpianos.com. Fetches the live data the Store Map app
 * already serves at blpstoremap.netlify.app and emails the daily report.
 *
 * ONE-TIME SETUP (~3 minutes, matches the Piano Log bridge pattern):
 *   1. script.google.com signed in as info@brighamlarsonpianos.com
 *      -> New project, name it "Store Map Daily Report".
 *   2. Paste this whole file over Code.gs. Save.
 *   3. Run the function `setup` once (Run > setup). Authorize when asked
 *      (it needs: send email as you, fetch external URLs).
 *   4. Done. It emails info@ weekdays at ~6 AM Mountain, forever,
 *      no computer required. Run `sendDailyReport` any time for a manual send.
 */

// first statement in the file (Walter 10/7, slow-bridge diagnosis): fn=hb reports
// how long module evaluation took from here (secrets + App Settings reads)
var BOOT_T = Date.now();
var REQ_T0 = 0;   // set when doGet/doPost start; json_ stamps every reply with ms (handler) + boot
var APP_URL = 'https://blpstoremap.netlify.app';
var REPORT_TO = 'info@brighamlarsonpianos.com';
var PIANO_LOG_ID = '1ZunbPKygpQlcXfTyPowDHdUE9spJ3uV1XA4iX1eoKRc';
/* ===================== SECRETS LIVE IN SCRIPT PROPERTIES =====================
 * NOT in this file (Walter 9/17). They used to be placeholder constants that
 * every paste overwrote and a human had to restore by hand — missed on two
 * consecutive deploys on 9/17, which put PASTE_ICS_URL_HERE into production
 * (moving calendar dead) and made PASTE_PIN_HERE a working team PIN.
 * Script Properties are attached to the project and a code paste cannot touch
 * them, so there is nothing left to forget.
 * Set them at Project Settings → Script properties:
 *     BRIDGE_SECRET   server-to-server auth (optional)
 *     TEAM_PIN        what BLP team members type to move pianos
 *     MOVING_ICS      the moving calendar's SECRET iCal address
 * The ping reports `secrets` so a missing one is visible in one request
 * instead of surfacing days later as "the moving calendar is broken". */
var SCRIPT_SECRETS_ = (function () {
  try { return PropertiesService.getScriptProperties().getProperties() || {}; }
  catch (e) { return {}; }      // one fetch per execution, not one per key
})();
function secret_(key) {
  var v = SCRIPT_SECRETS_[key];
  v = (v === null || v === undefined) ? '' : String(v).trim();
  return /^PASTE_.*_HERE$/.test(v) ? '' : v;   // an old placeholder counts as unset
}
/* 'NOT SET: …' for the ping. BRIDGE_SECRET is optional — server-to-server
 * callers can use the PIN — so it is reported but never called a problem. */
function secretsState_() {
  var missing = [];
  if (!TEAM_PIN) missing.push('TEAM_PIN');
  if (!MOVING_ICS) missing.push('MOVING_ICS');
  if (missing.length) return 'NOT SET: ' + missing.join(', ');
  return BRIDGE_SECRET ? 'ok' : 'ok (BRIDGE_SECRET unset — optional)';
}
var BRIDGE_SECRET = secret_('BRIDGE_SECRET');
var BRIDGE_REV = '2026-12-30.1';   // bump with every change — the ping reports it so a paste-deploy can be verified
var TEAM_PIN = secret_('TEAM_PIN');
var PHOTOS_ROOT_ID = '1KB-L5dzcGSAC5Q2y40JQorkaxXfY3AiJ';  // per-piano photo folders live under here
var PHOTO_LOG_TAB = 'PHOTO LOG';           // per-upload record (feeds client-update drafts)
var MOVING_ICS = secret_('MOVING_ICS');
var TUNING_CAL = 'korbangreenhalgh.blp@gmail.com';  // 09-Korban Greenhalgh
// master record of every tuning in the store — every request lands here
// in addition to the assigned technician's own calendar
var MASTER_TUNING_CAL = 'blp.matthewputnam@gmail.com';   // "03-In Store Tuning"
// every calendar scanned for scheduled/past tunings (old master kept for history)
var TUNING_CALS = [TUNING_CAL, MASTER_TUNING_CAL, 'pianotuning.blp@gmail.com'];
var TECH_WORK_START = 8, TECH_WORK_END = 16;   // non-Korban techs: 8am-4pm gap search
// the tuning-request dropdown (Brigham-approved list, Korban default).
// Calendar id doubles as the invite email.
var TUNING_TECHS = [
  {id: TUNING_CAL, name: 'Korban Greenhalgh'},
  {id: 'curtisbiggs.blp@gmail.com', name: 'Curtis Biggs'},
  {id: 'jakepulver.blp@gmail.com', name: 'Jake Pulver'},
  {id: 'mckinlylopp.blp@gmail.com', name: 'McKinly Lopp'},
  {id: 'matthewwessman.blp@gmail.com', name: 'Matthew Wessman'},
];
// OAuth web client for "Sign in with Google" in the map app — used only to
// verify who made a change for the activity log. Client IDs are public.
var GOOGLE_CLIENT_ID = '110628682621-v65mkaoanv87sp75ggdfcrglfr7bkr8p.apps.googleusercontent.com';
// personal-gmail team accounts allowed to write without the PIN when
// signed in with Google (BLP domain + .blp@gmail.com accounts always are)
var TEAM_EMAILS = ['brighamlarson@gmail.com'];
// showroom repairs: master record calendar + who can be assigned
var SERVICE_CAL = 'qualitycontrol.blp@gmail.com';   // 20-QC & Showroom repairs
// in-store move requests batch into one Monday-7am event on the moving cal
var MOVING_CAL = 'pianomoving.blp@gmail.com';
var MOVE_EVENT_TITLE = 'In-store moves — Store Map requests';
// price workflow: who gets "please set a price" requests, and who gets the
// Price Tag Maker link whenever a price is added or changed
var PRICE_REQUEST_TO = 'brigham@brighamlarsonpianos.com';
var TAG_ALERT_TO = 'info@brighamlarsonpianos.com';
// Curtis Harper work orders spreadsheet — "Requested" tab gets new rows
var CURTIS_SHEET_ID = '1DxvDQ9WlhxXfiZaKGpdJLOOPNMBfVA9PsHGuLe55pmc';
var CURTIS_TAB = 'Requested';
// Admin requests: who can be picked, where Monday-batch requests collect,
// and where the Monday-8am digest goes
var ADMINS = [
  {name: 'Melissa', email: 'melissa@brighamlarsonpianos.com'},
  {name: 'Brigham', email: 'brigham@brighamlarsonpianos.com'},
  {name: 'Karmel', email: 'karmel@brighamlarsonpianos.com'},
  {name: 'Alisa', email: 'alisa@brighamlarsonpianos.com'},
  {name: 'Walter', email: 'walter@brighamlarsonpianos.com'},
];
var ADMIN_NOTES_TAB = 'WALK AROUND ADMIN NOTES';
var ADMIN_DIGEST_TO = 'info@brighamlarsonpianos.com';
var TUNING_SLOTS = [8, 9.5];               // Korban's weekday starts: 8:00 + 9:30 (Denver)
var TUNING_MINUTES = 90;                   // block length, matches Korban's bookings
var KNOWN_AREAS = ['showroom', 'pre-sale showroom', 'third floor', 'storage',
  'shop', 'vestibule', 'wing room', 'holding room', 'attic', 'sold floor',
  'rebuilding line', 'refinishing', 'back shop', 'middle shop', 'basement',
  'warehouse', 'rental', 'rented', 'out for delivery', 'customer'];

/* ---------- Piano Log → Supabase read mirror (10/7) ----------
 * The Store Map and the Piano Log app read a Supabase copy of this sheet
 * (blpsalesapp pianolog-sync, every 3 min + after every app write). An
 * onChange trigger on the spreadsheet asks for a sync the moment staff edit
 * a cell, so a hand edit shows in both apps within seconds instead of ~3 min.
 * Install once: POST {action:'setupsync', pin|secret} to the bridge (or run
 * setupPianoLogSyncTrigger_ in the editor). setup() leaves it alone.
 * The sync endpoint is key-gated; the key is the apps' shared access key. */
var SYNC_URL = 'https://blpsalesapp.netlify.app/.netlify/functions/pianolog-sync-background';
var SYNC_HANDLER = 'onPianoLogChange';
function onPianoLogChange(e) {
  try {
    // the trigger fires on every edit, sort, insert — the mirror only needs a
    // kick once per ~20 s; the sync itself skips when one is already running
    var cache = CacheService.getScriptCache();
    if (cache.get('plsync')) return;
    cache.put('plsync', '1', 20);
    var key = PropertiesService.getScriptProperties().getProperty('APP_ACCESS_KEY') || 'pianoman';
    UrlFetchApp.fetch(SYNC_URL + '?key=' + encodeURIComponent(key) + '&source=sheet-change',
      {method: 'post', muteHttpExceptions: true, payload: ''});
  } catch (err) { /* the 3-min cron covers it */ }
}
function setupPianoLogSyncTrigger_() {
  var have = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === SYNC_HANDLER; });
  if (have.length) return {ok: true, installed: false, already: have.length};
  ScriptApp.newTrigger(SYNC_HANDLER).forSpreadsheet(PIANO_LOG_ID).onChange().create();
  return {ok: true, installed: true};
}

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sendDailyReport').timeBased()
    .everyDays(1).atHour(6).inTimezone('America/Denver').create();
  sendDailyReport();   // send one now to confirm everything works
}

function sendDailyReport() {
  var now = new Date();
  var dow = Number(Utilities.formatDate(now, 'America/Denver', 'u')); // 1=Mon..7=Sun
  if (dow > 5 && !isManualRun_()) return;  // weekdays only on the trigger

  var data = JSON.parse(UrlFetchApp.fetch(APP_URL + '/api/data').getContentText());
  var slotsDoc = JSON.parse(UrlFetchApp.fetch(APP_URL + '/data/slots.json').getContentText());
  var r = buildReport_(data, slotsDoc);
  var subject = 'Store Map Daily Report — ' + r.unplaced.length + ' unplaced, '
    + r.dups.length + ' duplicate spots, ' + r.moves.length + ' moves today';
  MailApp.sendEmail({
    to: REPORT_TO,
    subject: subject,
    htmlBody: reportHtml_(r),
    body: 'Total pianos: ' + r.total + '\nUnplaced: ' + r.unplaced.length
      + '\nDuplicate slots: ' + r.dups.length + '\nMoves today: ' + r.moves.length,
    name: 'BLP Store Map',
  });
}

/**
 * Web-app bridge: lets the Store Map app look up / update a piano's
 * "Location / Status" (column U) in the Piano Log. Deploy as Web app
 * (execute as me, access: anyone); Netlify keeps the URL + secret in
 * env vars and proxies /api/move here — the secret never reaches browsers.
 *
 * POST JSON: {secret, serial, action: 'lookup'|'move', newLocation?, row?}
 */
/**
 * Public read endpoint: GET ?fn=events returns the next two weeks of
 * moving-calendar events as JSON. The SECRET iCal address never leaves
 * this script — Netlify's /api/data fetches events from here, so no
 * env vars or credentials are needed anywhere else.
 */
/* 📈 request log (Walter 10/16, slow Planner at 8 AM): the last ~250 web
 * requests and trigger runs with their handler time, kept in CacheService
 * for 6 h — fn=reqlog&key=pianoman lists them. Written on every json_
 * reply and by the morning brief / standup runs, so the next slow window
 * shows what was holding Google's execution slots. */
var REQ_NAME = '';
function reqlogAdd_(name, ms) {
  try {
    var c = CacheService.getScriptCache();
    var L = []; try { L = JSON.parse(c.get('reqlog') || '[]'); } catch (eJ) { L = []; }
    L.push([Utilities.formatDate(new Date(), 'America/Denver', 'HH:mm:ss'), String(name || '?').slice(0, 40), Math.round(ms || 0)]);
    if (L.length > 250) L = L.slice(-250);
    c.put('reqlog', JSON.stringify(L), 21600);
  } catch (eL) { /* diagnostics only */ }
}
function doGet(e) {
  REQ_T0 = Date.now();
  REQ_NAME = 'GET ' + String((e && e.parameter && e.parameter.fn) || '?');
  if (e && e.parameter && e.parameter.fn === 'reqlog') {
    var rk = String(e.parameter.key || '');
    if (rk !== TEAM_PIN && rk.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    var RL = []; try { RL = JSON.parse(CacheService.getScriptCache().get('reqlog') || '[]'); } catch (eR) {}
    return ContentService.createTextOutput(JSON.stringify({ok: true, log: RL})).setMimeType(ContentService.MimeType.JSON);
  }
  if (e && e.parameter && e.parameter.fn === 'hb') {
    // heartbeat: boot = ms evaluating this file before the handler ran; ms = the
    // handler; sheetMs (with &sheet=1) = one Piano Log read. Wall time minus
    // boot and ms is time spent queued / starting at Google.
    var hb0 = Date.now();
    var hb = {ok: true, rev: BRIDGE_REV, boot: hb0 - BOOT_T};
    if (e.parameter.sheet === '1') {
      var hs0 = Date.now();
      try { pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID)).getRange(2, 3).getValue(); hb.sheetMs = Date.now() - hs0; }
      catch (eH) { hb.sheetErr = String(eH).slice(0, 80); }
    }
    hb.ms = Date.now() - hb0;
    return json_(hb);
  }
  if (e && e.parameter && e.parameter.fn === 'events') {
    try { return json_({events: fetchEvents_()}); }
    catch (err) { return json_({error: String(err), events: []}); }
  }
  // TEMP trigger-repair routes (8/27) — key-gated; remove once triggers are
  // healthy. whoami says which account web-app executions run as.
  if (e && e.parameter && e.parameter.fn === 'whoami' && e.parameter.key === TEAM_PIN) {
    try { return json_({ok: true, effective: Session.getEffectiveUser().getEmail()}); }
    catch (err) { return json_({error: String(err)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'fixtriggers' && e.parameter.key === TEAM_PIN) {
    try { return json_(fixTriggers_(String(e.parameter.mode || ''))); }
    catch (err) { return json_({error: String(err)}); }
  }
  // late-clock nudge: dry-run preview by default; &send=1 (key-gated)
  // actually fires the sweep — for a manual evening run
  if (e && e.parameter && e.parameter.fn === 'movernudge') {
    try {
      var doSendM = e.parameter.send === '1' && e.parameter.key === TEAM_PIN;
      return json_(moverMorningNudge(doSendM ? null : {dry: true}));
    } catch (err) { return json_({error: String(err)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'latesweep') {
    try {
      var doSend = e.parameter.send === '1' && e.parameter.key === TEAM_PIN;
      return json_(lateClockNudge(doSend ? null : {dry: true}));
    } catch (err) { return json_({error: String(err)}); }
  }
  // Former Friday-report chaser: reports are now due Thursday, so the Friday
  // sweep is retired (Karmel 2026-09-20). Keep the endpoint as a safe no-op
  // for old bookmarks / test links.
  if (e && e.parameter && e.parameter.fn === 'fridaysweep') {
    return json_({ok: true, disabled: true, reason: 'Friday report sweep retired; weekly tech reports are due Thursday.'});
  }
  // PHOTO LOG rows for one piano — feeds the 13-shot photo wizard (which
  // shots exist, and the Before file ids for After-mode ghost matching)
  if (e && e.parameter && e.parameter.fn === 'shots') {
    try { return json_(shotRows_(e.parameter.serial)); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  // Tech photo folder for one piano — the Store Map's Media section links here
  if (e && e.parameter && e.parameter.fn === 'mediaaudit') {
    var mkey = String(e.parameter.key || '');
    if (mkey !== TEAM_PIN && mkey.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try { return json_(mediaAudit_(e.parameter.limit)); }
    catch (err) { return json_({error: String(err)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'editqueue') {
    if (String(e.parameter.key || '') !== 'pianoman' && e.parameter.key !== TEAM_PIN) return json_({error: 'unauthorized'});
    try { return json_(editQueue_(e.parameter.hours, e.parameter.retry === '1')); } catch (errQ) { return json_({error: String(errQ)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'agreementfolder') {
    // which AGREEMENTS folder a client name lands on — folder names only
    var ak = String(e.parameter.key || '');
    if (ak !== TEAM_PIN && ak.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try { return json_(clientFolders_([String(e.parameter.q || '')], '')); }
    catch (errA) { return json_({error: String(errA).slice(0, 200)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'techfolder') {
    // the same 6-hour / 30-day folder memory the photo uploads use (Mark 11/9,
    // 110926hales74: the card's Tech photos link took 8–11 s every time)
    try {
      var tg0 = photoTarget_({serial: String(e.parameter.serial || ''), row: e.parameter.row, kind: 'tech'});
      if (tg0.error) return json_({error: tg0.error, url: ''});
      return json_({url: tg0.folder ? tg0.folder.getUrl() : '', name: tg0.folder ? tg0.folder.getName() : '', cached: !!tg0.cached});
    } catch (err) { return json_({error: String(err), url: ''}); }
  }
  // Work clock: all OPEN sessions + today's closed minutes per tech.
  // Feeds the card chip, the My Day dock and the Shop Board live tiles.
  if (e && e.parameter && e.parameter.fn === 'taskboard') {
    try { return json_(taskBoardRows_()); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'requests') {
    // &app=CRM → only that app's requests (each app's 💡 admin panel, 10/29)
    try { return json_(requestsList_(e.parameter.app)); }
    catch (err) { return json_({error: String(err), requests: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'history') {
    try { return json_(pianoHistory_(e.parameter.serial, e.parameter.row)); }
    catch (err) { return json_({error: String(err), loc: [], cab: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'briefs') {
    try { return json_(briefLog_()); }
    catch (err) { return json_({error: String(err), briefs: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'timeclock') {
    try { return json_(timeClockState_()); }
    catch (err) { return json_({error: String(err), open: []}); }
  }
  // where is everyone today — off / field / partial, for the Shop Board tiles
  if (e && e.parameter && e.parameter.fn === 'whereis') {
    try { return json_({ok: true, who: whereIs_()}); }
    catch (err) { return json_({error: String(err), who: {}}); }
  }
  // daily shop-state snapshots + trigger for the Management-15% trends
  if (e && e.parameter && e.parameter.fn === 'scorelog') {
    try { return json_(scoreLogRows_()); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'scoresnap') {
    try { return json_(scorecardSnapshot_()); }
    catch (err) { return json_({error: String(err)}); }
  }
  // mini-QC records (phase-advance pass/fix) for the Manager Scorecard
  if (e && e.parameter && e.parameter.fn === 'qclog') {
    try { return json_(qcLogRows_(Number(e.parameter.days) || 120)); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  // Work clock history rows for the Job Costing report (?days=90)
  if (e && e.parameter && e.parameter.fn === 'timelog') {
    try { return json_(timeLogRows_(Number(e.parameter.days) || 90)); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'specialties') {
    try { return json_(specialtiesRows_()); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'spotlight') {
    try { return json_(spotlightData_()); }
    catch (err) { return json_({error: String(err), pairs: [], questions: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'calskillhist') {
    try { return json_(calSkillHist_()); }
    catch (err) { return json_({error: String(err), techs: {}}); }
  }
  if (e && e.parameter && e.parameter.fn === 'appupdates') {
    try { return json_(appUpdatesRows_()); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  // Notes are private. doGet has no headers, so the same Google ID token other
  // calls put in the POST body arrives here as ?idToken= and is checked with
  // verifyGoogle_. No token, or a token that fails, returns every row with
  // the note blank. The shop briefing calls timeOffRows_() with no argument
  // and still receives notes.
  // SCOPE NOTES from a saved copy of the Piano Log (Mark 10/30): the bottleneck
  // answers job overwrote 21 cards' Scope Notes; Mark copied the 9:46 AM
  // version from the sheet's history. Read-only — never writes to the copy.
  //   ?fn=scopesnap&key=<pin>&copy=<copy's spreadsheet id>[&serials=a,b,c]
  //   (not `sid=` — Google's web-app front door answers 400 Page Not Found to that name)
  if (e && e.parameter && e.parameter.fn === 'scopesnap') {
    var ssK = String(e.parameter.key || '');
    if (ssK !== TEAM_PIN && ssK.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try {
      var ssId = String(e.parameter.copy || '').trim();
      if (!ssId) return json_({error: 'copy (the copy\'s spreadsheet id) required'});
      var ssCopy = SpreadsheetApp.openById(ssId);
      var ssSh = pianoSheet_(ssCopy);
      var ssHdr = ssSh.getRange(2, 1, 1, ssSh.getLastColumn()).getValues()[0];
      var ssCol = {};
      for (var hc = 0; hc < ssHdr.length; hc++) ssCol[String(ssHdr[hc] || '').trim().toUpperCase()] = hc;
      if (ssCol['SCOPE NOTES'] == null) return json_({error: 'no SCOPE NOTES column on that sheet', sheet: ssSh.getName()});
      var want = String(e.parameter.serials || '').split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean);
      var ssVals = ssSh.getRange(3, 1, Math.max(1, ssSh.getLastRow() - 2), ssSh.getLastColumn()).getValues();
      var ssOut = [];
      for (var vr = 0; vr < ssVals.length; vr++) {
        var row = ssVals[vr];
        var sn = String(row[2] || '').trim();          // serial = column C, summary = column D (as findPiano_)
        var sc = String(row[ssCol['SCOPE NOTES']] || '').trim();
        if (want.length ? want.indexOf(sn.toUpperCase()) < 0 : !sc) continue;
        ssOut.push({row: vr + 3, serial: sn, summary: String(row[3] || '').trim(), scopeNotes: sc});
        if (ssOut.length >= 400) break;
      }
      return json_({ok: true, copy: ssCopy.getName(), sheet: ssSh.getName(), rows: ssOut});
    } catch (eS) { return json_({error: String(eS && eS.message || eS)}); }
  }
  // Scheduling Rules with their SHEET row numbers (Mark 10/30 rules cleanup):
  // the CSV export drops blank rows, so row numbers from it don't match the
  // replaceRow / deleteRow guards. ?fn=schedrules&key=<pin>
  if (e && e.parameter && e.parameter.fn === 'schedrules') {
    var srK = String(e.parameter.key || '');
    if (srK !== TEAM_PIN && srK.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try {
      var srSh = schedRulesSheet_();
      var srLast = srSh.getLastRow();
      var srVals = srLast >= 2 ? srSh.getRange(2, 1, srLast - 1, 3).getValues() : [];
      var srOut = [];
      for (var sri = 0; sri < srVals.length; sri++) {
        var srRule = String(srVals[sri][1] || '').trim();
        srOut.push({row: sri + 2, when: String(srVals[sri][0] || ''), rule: srRule, by: String(srVals[sri][2] || ''), blank: !srRule});
      }
      return json_({ok: true, rows: srOut});
    } catch (eR) { return json_({error: String(eR && eR.message || eR)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'timeoffrows') {
    try { return json_(timeOffRows_(verifyGoogle_(e.parameter.idToken))); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  // Shop Board roster overrides (Roster tab of the report sheet) — served
  // here because the Shop Reports Bridge deployment is owner-locked
  if (e && e.parameter && e.parameter.fn === 'shoproster') {
    try { return json_(shopRosterList_()); }
    catch (err) { return json_({error: String(err), roster: []}); }
  }
  // Rerunnable: link-share all archived brief docs (managers get access)
  if (e && e.parameter && e.parameter.fn === 'sharebriefs') {
    try { return json_(shareAllBriefs_()); }
    catch (err) { return json_({error: String(err)}); }
  }
  // Clock-fix requests (team asks admin/managers to adjust a punch)
  if (e && e.parameter && e.parameter.fn === 'clockfixes') {
    try { return json_(clockFixRows_()); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  // Payroll day-clock: state for the dashboard button, rows for the report
  if (e && e.parameter && e.parameter.fn === 'payroll') {
    try { return json_(payrollState_()); }
    catch (err) { return json_({error: String(err), open: [], today: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'payrollrows') {
    try { return json_(payrollRows_(Number(e.parameter.days) || 95)); }
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  // Paperwork scans (QC checklists etc.) for one piano — filed by year in
  // one Drive folder, named "Make Serial"; matched by serial substring
  if (e && e.parameter && e.parameter.fn === 'paperwork') {
    try { return json_(paperworkScan_(e.parameter.serial)); }
    catch (err) { return json_({error: String(err), files: []}); }
  }
  // Calendar read for the cloud scheduling routine (Brigham 9/11): the cloud
  // agent has no Google login, so it reads tech / tuning / QC / moving
  // calendars through here. Key-gated; read-only; 60-day window max.
  // 👀 the shop brief rendered, nothing sent (Walter 10/14) — key-gated like calevents
  // ⏰ piano clock reminder (Mark 10/21) — the sales app's cron calls this every 15 min
  // 💰 payment milestone sweep — ?dry=1 lists what would be emailed (Mark 10/23)
  if (e && e.parameter && e.parameter.fn === 'paymilestonesweep') {
    var pmk = String(e.parameter.key || '');
    if (pmk !== TEAM_PIN && pmk.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try { return json_(payMilestoneSweep_(e.parameter.dry !== '0')); }   // live only with dry=0
    catch (errPm) { return json_({error: String(errPm)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'pianonudge') {
    var pnk = String(e.parameter.key || '');
    if (pnk !== TEAM_PIN && pnk.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try { return json_(pianoNudge_({date: e.parameter.date || '', dry: e.parameter.dry === '1', headsupPreview: e.parameter.headsup === '1' && e.parameter.dry === '1', midPreview: e.parameter.mid === '1' && e.parameter.dry === '1'})); }
    catch (errPn) { return json_({error: String(errPn)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'shopbriefpreview') {
    var pkey = String(e.parameter.key || '');
    if (pkey !== TEAM_PIN && pkey.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try { return HtmlService.createHtmlOutput(shopManagerHtml_(buildShopManagerReport_(0))).setTitle('Shop brief preview'); }
    catch (errP) { return json_({error: String(errP)}); }
  }
  // the admin morning brief, built now, nothing sent (Mark 11/20)
  if (e && e.parameter && e.parameter.fn === 'adminbriefpreview') {
    var apk = String(e.parameter.key || '');
    if (apk !== TEAM_PIN && apk.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try { return HtmlService.createHtmlOutput(adminBriefHtml_(buildShopManagerReport_(0))).setTitle('Admin brief preview'); }
    catch (errA) { return json_({error: String(errA)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'calevents') {
    var ckey = String(e.parameter.key || '');
    if (ckey !== TEAM_PIN && ckey.toLowerCase() !== 'pianoman') return json_({error: 'unauthorized'});
    try {
      var cid = String(e.parameter.cal || '');
      // cal=<tech name> reads the Tech Calendars tab (10/26, read-only checks of what Approve wrote)
      // first-name fallback like Approve's (12/16: the tab row became "Alex Martin", so the
      // Planner's field-calendar read of "Alex" failed and it never saw his appointments)
      if (cid && cid.indexOf('@') < 0) { var cmap = techCalMap_(), ck = cid.toLowerCase().trim(), cf = ck.split(/\s+/)[0];
        cid = cmap[ck] || cmap[cf] || (function () { var hk = Object.keys(cmap).filter(function (k) { return k.split(/\s+/)[0] === cf; })[0]; return hk ? cmap[hk] : ''; })();
        if (!cid) return json_({error: 'no calendar on the Tech Calendars tab for ' + e.parameter.cal}); }
      var cfrom = new Date(String(e.parameter.from || '')), cto = new Date(String(e.parameter.to || ''));
      if (!cid || isNaN(cfrom) || isNaN(cto) || cto - cfrom > 60 * 86400000) return json_({error: 'cal, from, to (≤60 days) required'});
      var ccal = CalendarApp.getCalendarById(cid);
      if (!ccal) return json_({error: 'calendar not found or not shared with the bridge account', cal: cid});
      var cev = ccal.getEvents(cfrom, cto).slice(0, 400).map(function (ev) {
        return {title: ev.getTitle(), start: ev.getStartTime().toISOString(), end: ev.getEndTime().toISOString(),
          allDay: ev.isAllDayEvent(), location: String(ev.getLocation() || '').slice(0, 120),
          description: String(ev.getDescription() || '').slice(0, e.parameter.full ? 4000 : 300),   // full=1: whole text (Walter 10/19)
          guests: e.parameter.full ? (function () { try { return ev.getGuestList().map(function (g) { return String(g.getEmail() || '').toLowerCase(); }); } catch (eG) { return []; } })() : undefined,   // full=1: guest emails (10/23, Approve dry checks)
          // full=1: when the event was made / last changed and by whom (Mark 11/2: telling
          // a hand-typed tuning from one Approve wrote, and which came first)
          created: e.parameter.full ? (function () { try { return ev.getDateCreated().toISOString(); } catch (eC) { return ''; } })() : undefined,
          updated: e.parameter.full ? (function () { try { return ev.getLastUpdated().toISOString(); } catch (eU) { return ''; } })() : undefined,
          creator: e.parameter.full ? (function () { try { return (ev.getCreators() || []).join(', '); } catch (eW) { return ''; } })() : undefined};
      });
      return json_({ok: true, cal: cid, name: ccal.getName(), events: cev});
    } catch (errC) { return json_({error: String(errC).slice(0, 200)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'schedulecheck') {
    try { return json_(scheduleCheck_({})); }
    catch (err) { return json_({error: String(err), techs: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'proposalhistory') {
    if (String(e.parameter.key || '') !== 'pianoman' && e.parameter.key !== TEAM_PIN) return json_({error: 'unauthorized'});
    return json_(proposalHistory_());
  }
  if (e && e.parameter && e.parameter.fn === 'proposal') {
    try { return json_(latestProposal_()); }
    catch (err) { return json_({error: String(err)}); }
  }
  if (e && e.parameter && e.parameter.fn === 'tunings') {
    try { return json_(tunings_()); }
    catch (err) { return json_({error: String(err), upcoming: [], past: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'activity') {
    try { return json_(activity_(e.parameter.since)); }   // since=YYYY-MM-DD: rows back to that day (10/26, read-only)
    catch (err) { return json_({error: String(err), rows: []}); }
  }
  if (e && e.parameter && e.parameter.fn === 'techs') {
    try { return json_(techs_()); }
    catch (err) { return json_({error: String(err), techs: []}); }
  }
  // enc: a deploy pasted through a non-UTF-8 clipboard (pbcopy without
  // LANG set, 9/6 + 9/9) turns every emoji/dash/arrow in this file into
  // Mac Roman garble — the team's texts read "‚Üí" for →. The app compares
  // this literal to detect a bad paste.
  // rev: bump on every change so a deploy can be confirmed from the ping
  // drive: photo uploads need the Drive scope on the deploying account — Doris
  // 9/10 saw "No accounts with permission to call DriveApp.Folder.createFile";
  // the ping now says whether Drive is authorized so it can be checked after
  // a re-authorization/redeploy without uploading a photo
  var drive = 'ok';
  try { DriveApp.getFolderById(PHOTOS_ROOT_ID).getName(); } catch (eD) { drive = String(eD && eD.message || eD).slice(0, 120); }
  return json_({ok: true, service: 'BLP Store Map bridge', enc: '→ — 🛠', rev: BRIDGE_REV,
                drive: drive, secrets: secretsState_()});
}

/**
 * Tuning feature — scans every calendar in TUNING_CALS (Korban's and the
 * pianotuning.blp account, both shared with this script's owner).
 * ?fn=tunings returns compact upcoming/past event lists (only events whose
 * titles contain a 5+ digit run, i.e. a serial) so the map can color
 * scheduled pianos and show "last tuned". 30-min cache.
 */
/* Serial tags in a tuning event's title (Walter 10/14): short serials like
 * Conover 4329 never matched — only 5+-digit runs did, because a bare
 * 3–4-digit number is usually a year, size or model. A short serial counts
 * when the title marks it as one: "#4329" (how Request → Tuning writes it)
 * or the make in front of it ("Conover 4329", Korban's format). Letter-and-
 * digit serials (IJRIG0092) count as whole tokens. Same rule in app.js
 * (tuneTagKeys) and netlify/functions/data.mjs. */
function tuneTagKeys_(title) {
  var s = String(title || ''), keys = {}, m;
  var re1 = /#\s*([A-Za-z0-9-]{2,})/g;
  while ((m = re1.exec(s))) keys['#' + m[1].toLowerCase()] = 1;
  var re2 = /\b([A-Za-z0-9-]*[A-Za-z][A-Za-z0-9-]*\d[A-Za-z0-9-]*|[A-Za-z0-9-]*\d[A-Za-z0-9-]*[A-Za-z][A-Za-z0-9-]*)\b/g;
  while ((m = re2.exec(s))) if (m[1].length >= 5) keys[m[1].toLowerCase()] = 1;
  var re3 = /\d{3,4}(?![\dA-Za-z])/g;
  while ((m = re3.exec(s))) {
    if (m.index > 0 && /[A-Za-z0-9]/.test(s.charAt(m.index - 1))) continue;   // part of a longer token
    var words = s.slice(Math.max(0, m.index - 30), m.index).match(/[A-Za-z][A-Za-z'&-]*/g) || [];
    for (var w = 0; w < words.length; w++) keys[words[w].toLowerCase() + ' ' + m[0]] = 1;
  }
  return Object.keys(keys);
}
function pianoTuneKeys_(p) {
  var sn = String((p && p.serial) || '').trim(), low = sn.toLowerCase(), keys = ['#' + low];
  if (/[A-Za-z]/.test(sn) && /\d/.test(sn) && sn.length >= 5) keys.push(low);
  var mk = String((p && p.make) || '').trim().split(/\s+/)[0].replace(/[^A-Za-z'&-]/g, '').toLowerCase();
  if (mk && /^\d{3,4}$/.test(sn)) keys.push(mk + ' ' + sn);
  return keys;
}
/* newest past tuning date for a piano: 5+-digit run, else its serial tags */
function lastTunedFor_(t, p) {
  var dig = String((p && p.serial) || '').replace(/\D/g, '');
  var best = (dig.length >= 5 && t.lastBySerial && t.lastBySerial[dig]) || null;
  var tags = t.lastByTag || {}, keys = pianoTuneKeys_(p);
  for (var i = 0; i < keys.length; i++) if (tags[keys[i]] && (!best || tags[keys[i]] > best)) best = tags[keys[i]];
  return best;
}
function tuningTitleIsFor_(title, p) {
  var t = String(title || '').toUpperCase(), sn = String((p && p.serial) || '').trim().toUpperCase(), dig = sn.replace(/\D/g, '');
  if (sn.length >= 5 && t.indexOf(sn) !== -1) return true;
  if (dig.length >= 5 && t.indexOf(dig) !== -1) return true;
  var tk = tuneTagKeys_(title), pk = pianoTuneKeys_(p);
  for (var i = 0; i < pk.length; i++) if (tk.indexOf(pk[i]) !== -1) return true;
  return false;
}
function tunings_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('tunings3');
  if (hit) return JSON.parse(hit);
  var tz = 'America/Denver';
  var now = new Date();
  var past = [], upcoming = [], seenCal = 0;
  // every booking is written to the tech's calendar AND the master one, so the
  // same appointment came back twice (Walter 10/7). Drop a copy that another
  // calendar already gave us; two identical events on ONE calendar are a real
  // double booking and both stay listed.
  var seenOn = {};   // date|time|serial digits -> index of the calendar it came from
  var lastByTag = {};   // serial tag (#4329 · conover 4329 · ijrig0092) -> newest past date
  var lastBy = {};   // digit-run -> newest past tuning date, over the FULL
                     // 540-day window (past[] itself is capped at 800 rows,
                     // which silently hid tunings older than ~10 months)
  for (var c = 0; c < TUNING_CALS.length; c++) {
    var cal = calById_(TUNING_CALS[c]);
    if (!cal) continue;
    seenCal++;
    var evs = cal.getEvents(new Date(now.getTime() - 540 * 86400000),
                            new Date(now.getTime() + 60 * 86400000));
    for (var i = 0; i < evs.length; i++) {
      var t = evs[i].getTitle() || '';
      // only piano-ish events: a 5+-digit serial, or a marked short one (#4329 · Conover 4329)
      if (!/\d{5,}/.test(t) && !tuneTagKeys_(t).length) continue;
      var st = evs[i].getStartTime();
      var rec = [Utilities.formatDate(st, tz, 'yyyy-MM-dd'),
                 Utilities.formatDate(st, tz, 'HH:mm'),
                 t.slice(0, 70)];
      var dk = rec[0] + '|' + rec[1] + '|' + (t.match(/\d{5,}/g) || []).join(',');
      if (dk in seenOn && seenOn[dk] !== c) continue;
      seenOn[dk] = c;
      if (st < now) {
        past.push(rec);
        var runs = t.match(/\d{5,}/g) || [];
        for (var r2 = 0; r2 < runs.length; r2++) {
          if (!lastBy[runs[r2]] || rec[0] > lastBy[runs[r2]]) lastBy[runs[r2]] = rec[0];
        }
        var tags = tuneTagKeys_(t);
        for (var r3 = 0; r3 < tags.length; r3++) {
          if (!lastByTag[tags[r3]] || rec[0] > lastByTag[tags[r3]]) lastByTag[tags[r3]] = rec[0];
        }
      } else { upcoming.push(rec); }
    }
  }
  if (!seenCal) return {error: 'no tuning calendar shared with ' + 'the bridge account (brigham@)', upcoming: [], past: []};
  var bySt = function (a, b) { return (a[0] + a[1]) < (b[0] + b[1]) ? -1 : 1; };
  past.sort(bySt); upcoming.sort(bySt);
  var out = {upcoming: upcoming, past: past.slice(-800), lastBySerial: lastBy, lastByTag: lastByTag};
  try { cache.put('tunings3', JSON.stringify(out), 1800); } catch (ig) {}
  return out;
}

/**
 * Schedule a tuning request. Korban gets his fixed weekday slots (8am/10am,
 * skipping NO KORBAN days); any other technician gets the first open
 * 90-minute gap in their 8am-4pm weekday working hours. Every booking is
 * written to BOTH the technician's calendar and the master tuning calendar
 * (the store's permanent record — it's also how "last tuned" updates once
 * the date passes). req: {serial, row?, techId?, techName?, repairs?,
 * notes?, dryrun?} — dryrun computes the slot without creating events.
 */
/* Korban's SHOP-WORK tunings are titled by the phase (Mark 12/3):
 * "1886 Conover Bros. Upright 4329 - 1st Tuning" — the summary up to its first
 * " / ", the serial, and 1st / 2nd / Chip Tuning (plain "Tuning" when the card is
 * in no tuning phase). Showroom tunings keep "Tuning: <summary> #<serial>".
 * Every title reader handles both forms: tuningTitleIsFor_ / tuneKey_ (serial
 * after the make, no "#"), the Store Map's calTitlePianos and Korban's clock-out
 * check (which reads the phase after " - "), the Shop App's weekly-report check. */
var TUNE_PHASE_RE_ = /^(chip|1st|2nd) tuning$/i;
function tunePhaseOf_(sh, row) {
  try {
    var hdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
    for (var c = 0; c < hdr.length; c++) {
      if (String(hdr[c] || '').trim().toUpperCase() === 'CURRENT PHASE') return String(sh.getRange(row, c + 1).getValue() || '').trim();
    }
  } catch (e) {}
  return '';
}
function shopTuneTitle_(summary, serial, phase) {
  var ph = String(phase || '').trim();
  var label = TUNE_PHASE_RE_.test(ph) ? ph.charAt(0).toUpperCase() + ph.slice(1).replace(/tuning$/i, 'Tuning') : 'Tuning';
  var head = String(summary || 'piano').split(' / ')[0].replace(/\s+/g, ' ').trim();
  return head + ' ' + serial + ' - ' + label;
}
function scheduleTuning_(req) {
  var tz = 'America/Denver';
  var techId = String(req.techId || TUNING_CAL).trim();
  var master = calById_(MASTER_TUNING_CAL);
  if (!master) return {error: 'the master tuning calendar is not shared with ' + 'the bridge account (brigham@)'};
  // availability is read from the technician's own calendar; if theirs
  // isn't shared with this account yet, the master calendar stands in
  var techCal = calById_(techId);
  var searchCal = techCal || master;
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var techName = String(req.techName || (techCal ? techCal.getName() : techId))
    .replace(/^\d+\s*-\s*/, '').trim();
  var title = 'Tuning: ' + (found.summary || 'piano') + ' #' + req.serial;
  // one tuning per piano at a time (Walter 10/2): if this serial already has
  // an upcoming Tuning event on the master calendar, hand that back instead
  // of booking a second slot (a retried request double-booked 76197 on 10/1).
  // force:true skips the check (a deliberate second tuning).
  if (!req.force && !req.dryrun) {
    try {
      // any tuning that names this piano, in any title format (Walter 10/16):
      // the search used '#<serial>' — the Store Map's own format — so Approve's
      // "Young Chang G077818 - Tuning" (no '#') was missed and Matthew's 10/12
      // request booked G077818 a second time, Fri 10/16
      var xMake = String(found.summary || '').replace(/^\s*(circa\s+)?\d{4}s?\s+/i, '').split(/\s+/)[0];
      var xP = {serial: String(req.serial), make: xMake};
      var exist = master.getEvents(new Date(), new Date(Date.now() + 42 * 86400000), {search: String(req.serial)});
      var hit = null;
      for (var xe = 0; xe < exist.length; xe++) {
        var xt = exist[xe].getTitle();
        if (/tun(e|ing)/i.test(xt) && tuningTitleIsFor_(xt, xP) && (!hit || exist[xe].getStartTime() < hit.getStartTime())) hit = exist[xe];
      }
      if (hit) {
        var hs = hit.getStartTime(), hm = /—\s*([^—]+)$/.exec(hit.getTitle());
        return {ok: true, scheduled: true, already: true, tech: hm ? hm[1].trim() : techName,
                date: Utilities.formatDate(hs, tz, 'EEE, MMM d'), iso: Utilities.formatDate(hs, tz, 'yyyy-MM-dd'),
                hhmm: Utilities.formatDate(hs, tz, 'HH:mm'), time: Utilities.formatDate(hs, tz, 'h:mm a'),
                summary: found.summary, title: title};
      }
    } catch (eX) { /* calendar read hiccup — book as before */ }
  }
  // Korban: showroom pianos → his 8:00 (Fri 8:45) slot; shopwork → 9:30 (Fri 10:15),
  // Thu/Fri 9:30 only for a 1st Tuning (DHRT finished) until 6 PM the day before (Mark 11/12, 12/3)
  // a piano in a sale phase is a showroom piano whatever its section (spec pianos
  // For Sale in CURRENT SHOPWORK (SPEC) — Baldwin 37230, M&H 19407; Mark 11/12)
  var SALE_PH = /^(for sale|sale pending|sold|delivered|post sale qc)$/i;
  // a 1st / 2nd Tuning after shop work is shopwork whatever the section — BLP-owned and
  // consignment pianos after a refurb (Mark 11/13, Baldwin 167698)
  var kOpt = {shopwork: /^(1st|2nd) tuning$/i.test(String(req.phase || '').trim())
    || (!!req.shopwork && !SALE_PH.test(String(req.phase || '').trim())), phase: String(req.phase || ''),
    rush: !!rushCell_(sh, found.row)};
  var slot = techId === TUNING_CAL ? korbanSlot_(searchCal, tz, kOpt) : openGap_(searchCal, tz, techName);
  // Korban's shop-work tuning: "<piano> <serial> - 1st Tuning" (Mark 12/3)
  var shopTitle = '';
  if (techId === TUNING_CAL && kOpt.shopwork) {
    var tph = TUNE_PHASE_RE_.test(String(req.phase || '').trim()) ? String(req.phase).trim() : tunePhaseOf_(sh, found.row);
    shopTitle = shopTuneTitle_(found.summary, req.serial, tph);
    title = shopTitle;
  }
  if (!slot) return {error: 'no open slot found on ' + techName + "'s calendar in the next 6 weeks"};
  var desc = 'Requested via BLP Store Map ('
    + Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a') + ')'
    + '\nAssigned to: ' + techName;
  if (req.repairs && String(req.repairs).trim()) {
    desc += '\n\nRepair requests:\n' + String(req.repairs).trim();
  }
  if (req.notes && String(req.notes).trim()) {
    desc += '\n\nNotes:\n' + String(req.notes).trim();
  }
  desc += '\n\nPiano Log: https://pianologapp.netlify.app/#piano=' +
    encodeURIComponent(req.serial);
  if (!req.dryrun) {
    // the master tuning calendar is the record: the event is created THERE
    // first, and the technician is invited to it (it lands on their own
    // calendar as an invitation)
    // the map spot number rides in the event's location/address field
    master.createEvent(shopTitle || (title + ' — ' + techName), slot.start, slot.end,
      {description: desc, location: String(found.location || ''),
       guests: techId, sendInvites: true});
    try { CacheService.getScriptCache().remove('tunings3'); } catch (ig) {}
  }
  return {ok: true, scheduled: true, dryrun: !!req.dryrun, tech: techName,
          slotKind: techId === TUNING_CAL ? (kOpt.shopwork ? 'shopwork' : 'showroom') : '',
          date: Utilities.formatDate(slot.start, tz, 'EEE, MMM d'),
          iso: Utilities.formatDate(slot.start, tz, 'yyyy-MM-dd'),
          hhmm: Utilities.formatDate(slot.start, tz, 'HH:mm'),
          time: Utilities.formatDate(slot.start, tz, 'h:mm a'),
          summary: found.summary, title: title};
}

/* A moved tuning's location follows the piano's map spot (Mark 11/24: the
 * Yamaha U1A 4359798 kept "119" after its tuning moved to 12/7 — the map had
 * it at 134, and 119 is the Hailun HU5P's spot). The spot is the Piano Log's
 * column U, read once per run. Only a short spot label is replaced — never a
 * long location like a customer address — and a piano that isn't in the
 * store (Coming Soon, Rented, Sold) leaves the location alone. */
var tuneSpots_ = null;
function tuneSpotOf_(serial) {
  var want = String(serial || '').trim().toLowerCase();
  if (!want) return '';
  if (!tuneSpots_) {
    tuneSpots_ = {};
    try {
      var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
      var v = sh.getRange(1, 2, sh.getLastRow(), 20).getValues();   // B (owner) … U (spot)
      for (var i = 0; i < v.length; i++) {
        var ser = String(v[i][1] || '').trim().toLowerCase();
        if (String(v[i][0] || '').trim().toUpperCase() === 'SOLD' && !ser) break;
        if (ser && !(ser in tuneSpots_)) tuneSpots_[ser] = String(v[i][19] || '').trim();
      }
    } catch (eS) {}
  }
  return tuneSpots_[want] || '';
}
function tuneLocSync_(ev, serial) {
  try {
    var spot = tuneSpotOf_(serial);
    if (!spot || /^(coming soon|rented|sold)/i.test(spot)) return '';
    var cur = String(ev.getLocation() || '').trim();
    if (cur === spot || cur.length > 30) return '';
    ev.setLocation(spot);
    return (cur || '(none)') + ' → ' + spot;
  } catch (eL) { return ''; }
}

/* Put a tuning at an exact time on the in-store tuning calendar (Mark 11/23 —
 * Brigham's Hailun priority bumps pre-booked tunings to set slots). Owners and
 * shop managers only. {serial, start, end (ISO), from?: yyyy-MM-dd}: an upcoming
 * tuning event that names the serial (on `from` when given) is MOVED — title,
 * guests and notes kept; with none, a new "Tuning: <summary> #<serial> — Korban
 * Greenhalgh" event is made with Korban invited and the map spot as location.
 * Refuses when another tuning already sits on that start time. */
function placeTuning_(req, who) {
  if (!timelogAdmin_(req._g)) return {error: 'Only owners and the shop managers can place tunings (Google sign-in required).'};
  var tz = 'America/Denver';
  var serial = String(req.serial || '').trim();
  var s = new Date(String(req.start || '')), e = new Date(String(req.end || ''));
  if (!serial || isNaN(s) || isNaN(e) || e <= s) return {error: 'serial, start and end required'};
  var master = calById_(MASTER_TUNING_CAL);
  if (!master) return {error: 'no access to the in-store tuning calendar'};
  // already there (a retried or replayed request) — nothing to do
  var here = master.getEvents(s, new Date(s.getTime() + 60000)).filter(function (ev) {
    return /tun(e|ing)/i.test(ev.getTitle()) && ev.getTitle().indexOf(serial) >= 0 && Math.abs(ev.getStartTime() - s) < 60000;
  });
  if (here.length) return {ok: true, already: true, title: here[0].getTitle(), now: Utilities.formatDate(s, tz, 'EEE M/d h:mm a'),
                           spotFixed: tuneLocSync_(here[0], serial)};
  var clash = master.getEvents(s, new Date(s.getTime() + 60000)).filter(function (ev) {
    return !ev.isAllDayEvent() && /tun(e|ing)/i.test(ev.getTitle()) && ev.getTitle().indexOf(serial) < 0
      && Math.abs(ev.getStartTime() - s) < 60000;
  });
  if (clash.length) return {error: 'that slot already has ' + clash[0].getTitle()};
  var from = String(req.from || '').trim();
  var evs = master.getEvents(new Date(), new Date(Date.now() + 90 * 86400000), {search: serial}).filter(function (ev) {
    return /tun(e|ing)/i.test(ev.getTitle()) && ev.getTitle().indexOf(serial) >= 0
      && (!from || Utilities.formatDate(ev.getStartTime(), tz, 'yyyy-MM-dd') === from);
  });
  var when = Utilities.formatDate(s, tz, 'EEE M/d h:mm a');
  if (evs.length) {
    var ev = evs[0], was = Utilities.formatDate(ev.getStartTime(), tz, 'EEE M/d h:mm a');
    ev.setTime(s, e);
    var spotFixed = tuneLocSync_(ev, serial);
    try { CacheService.getScriptCache().remove('tunings3'); } catch (ig) {}
    logAct_(who, 'Tuning moved', ev.getTitle(), was + ' → ' + when + (spotFixed ? ' · spot ' + spotFixed : '') + (req.why ? ' — ' + String(req.why).slice(0, 120) : ''));
    return {ok: true, moved: true, title: ev.getTitle(), was: was, now: when, spotFixed: spotFixed};
  }
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, serial, req.row);
  if (found.error) return found;
  var pph = tunePhaseOf_(sh, found.row);
  var title = TUNE_PHASE_RE_.test(pph) ? shopTuneTitle_(found.summary, serial, pph)
    : 'Tuning: ' + (found.summary || 'piano') + ' #' + serial + ' — Korban Greenhalgh';
  master.createEvent(title, s, e, {description: 'Placed by ' + String(who || '').replace(/\s*<.*$/, '') + ' via the Store Map'
      + (req.why ? ' — ' + String(req.why).slice(0, 200) : ''),
    location: String(found.location || ''), guests: TUNING_CAL, sendInvites: true});
  try { CacheService.getScriptCache().remove('tunings3'); } catch (ig) {}
  logAct_(who, 'Tuning placed', found.summary || serial, when + (req.why ? ' — ' + String(req.why).slice(0, 120) : ''));
  return {ok: true, created: true, title: title, now: when, location: String(found.location || '')};
}
/* cancel upcoming tuning events for a serial across the tuning calendars
   (master, legacy master, Korban's own) — {serial, dryrun?, date?}
   date (yyyy-MM-dd, Denver) limits it to that day's event — to drop ONE of
   two bookings (Walter 10/2). */
function deleteTuning_(req) {
  var serial = String(req.serial || '').trim();
  if (!serial) return {error: 'serial required'};
  var onlyDay = String(req.date || '').trim();
  var cals = [MASTER_TUNING_CAL, 'pianotuning.blp@gmail.com', TUNING_CAL];
  var now = new Date();
  var horizon = new Date(now.getTime() + 90 * 86400000);
  var removed = [];
  for (var i = 0; i < cals.length; i++) {
    var cal = calById_(cals[i]);
    if (!cal) continue;
    var evs = cal.getEvents(now, horizon, {search: serial});
    for (var k = 0; k < evs.length; k++) {
      var t = evs[k].getTitle();
      // "Tuning: …" or the shop-work title "<piano> <serial> - 1st/2nd/Chip Tuning"
      // (since 12/3 — Mark 12/16: cancelling 55383's 2nd Tuning found nothing)
      // …and Approve's "<piano> - 12/29 Pre-Delivery Tuning" / "- Rental Tuning" / "- Tuning" (Mark 12/26)
      if (!(t.indexOf('Tuning') === 0 || /\s-\s*(1st|2nd|chip) tuning\s*$/i.test(t) || /\s-\s[^-]*\btuning\s*$/i.test(t)) || t.indexOf(serial) < 0) continue;
      if (onlyDay && Utilities.formatDate(evs[k].getStartTime(), 'America/Denver', 'yyyy-MM-dd') !== onlyDay) continue;
      removed.push({cal: cals[i], title: t,
        start: Utilities.formatDate(evs[k].getStartTime(), 'America/Denver', 'EEE MMM d h:mm a'),
        desc: evs[k].getDescription()});
      if (!req.dryrun) { try { evs[k].deleteEvent(); } catch (ig) {} }
    }
  }
  if (!req.dryrun && removed.length) { try { CacheService.getScriptCache().remove('tunings3'); } catch (ig) {} }
  return {ok: true, dryrun: !!req.dryrun, removed: removed};
}

/* Korban's two tuning slots (Mark 11/12/2026):
 *   FIRST  (8:00; Fridays 8:45) = showroom — Store Map requests for showroom pianos
 *   SECOND (9:30; Fridays 10:15) = a SHOPWORK piano's 1st or 2nd tuning
 * Thursday and Friday SECOND slots are held for pianos that finish DHRT that
 * week (phase 1st Tuning). Each is released to showroom tunings at 6:00 PM the
 * day before — Thursday's on Wednesday, Friday's on Thursday (Mark 12/3; both
 * went Wednesday before) — heldReleased_ / fillHeldTunings_. A DHRT mini-QC
 * that passes books the 1st Tuning itself (setphase). Chip tunings belong to the DHRT
 * technician, never Korban's slots. Fridays start later for shop tidying 8:15. */
var TUNING_SLOTS_FRI = [8.75, 10.25];
function korbanSlotTimes_(dow) { return dow === 5 ? TUNING_SLOTS_FRI : TUNING_SLOTS; }
function slotStart_(y, h) {
  var hh = Math.floor(h), mm = Math.round((h % 1) * 60);
  return new Date(y + 'T' + ('0' + hh).slice(-2) + ':' + ('0' + mm).slice(-2) + ':00');
}
// has 6:00 PM of the day before y (a Thu/Fri date) passed? Thursday's slot is
// released Wednesday 6 PM, Friday's Thursday 6 PM (Mark 12/3)
function heldReleased_(y, tz, now) {
  var d = new Date(y + 'T12:00:00');
  var wy = Utilities.formatDate(new Date(d.getTime() - 86400000), tz, 'yyyy-MM-dd');
  return (now || new Date()) >= new Date(wy + 'T18:00:00');
}
// which slot indexes a request may take that day
function korbanSlotIdx_(opt, y, dow, tz, now) {
  // 🚀 a rush piano takes his next open slot of either kind, held ones too (Mark 12/15)
  if (opt && opt.rush) return [0, 1];
  var held = dow >= 4 && !heldReleased_(y, tz, now);
  if (!opt || !opt.shopwork) return held ? [0] : (dow >= 4 ? [0, 1] : [0]);
  if (held && !/^1st tuning$/i.test(String(opt.phase || '').trim())) return [];
  return [1];
}
// Korban off that day: a "NO KORBAN" event, or the all-day "Korban out" an
// approved whole-day time-off request puts on his calendar (Mark 12/16: Christmas
// Eve is an ordinary open day — his tunings stop only if he asks for it off).
// A partial day ("Korban out 2:00–3:30 PM") is a timed event the clash check sees.
function korbanOffEvent_(ev) {
  var t = String(ev.getTitle() || '');
  return /NO KORBAN/i.test(t) || (ev.isAllDayEvent() && /^korban\b.*\bout\b/i.test(t));
}
// 🏬 SHOP CLOSED, every year (Mark 12/16): Thanksgiving (4th Thursday of
// November), Christmas Day, New Year's Day. Nobody is scheduled — Approve,
// tuning bookings, ASAP service and the Planner treat every tech as off,
// whatever their calendar says. Christmas Eve / New Year's Eve stay open
// (time off and calendar markers still apply). y = 'yyyy-MM-dd' (Denver) → label or ''
function shopClosed_(y) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(y || ''));
  if (!m) return '';
  var mo = Number(m[2]), da = Number(m[3]);
  if (mo === 12 && da === 25) return 'Christmas Day';
  if (mo === 1 && da === 1) return "New Year's Day";
  if (mo === 11 && da >= 22 && da <= 28 && new Date(Date.UTC(Number(m[1]), 10, da)).getUTCDay() === 4) return 'Thanksgiving';
  return '';
}
// Korban's fixed tuning slots, skipping conflicts and any day carrying a
// "NO KORBAN" event; opt {shopwork, phase} picks the slot (rules above)
function korbanSlot_(cal, tz, opt) {
  for (var d = 1; d <= 42; d++) {
    var day = new Date(Date.now() + d * 86400000);
    var dow = Number(Utilities.formatDate(day, tz, 'u'));
    if (dow > 5) continue;
    var y = Utilities.formatDate(day, tz, 'yyyy-MM-dd');
    if (shopClosed_(y)) continue;   // 🏬 Thanksgiving / Christmas Day / New Year's Day
    var idx = korbanSlotIdx_(opt, y, dow, tz);
    if (!idx.length) continue;
    var dayEvents = cal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59'));
    var blocked = dayEvents.some(korbanOffEvent_);
    if (blocked) continue;
    var times = korbanSlotTimes_(dow);
    for (var si = 0; si < idx.length; si++) {
      var start = slotStart_(y, times[idx[si]]);
      var end = new Date(start.getTime() + TUNING_MINUTES * 60000);
      var clash = dayEvents.some(function (ev) {
        return !ev.isAllDayEvent() && ev.getStartTime() < end && ev.getEndTime() > start;
      });
      if (!clash) return {start: start, end: end};
    }
  }
  return null;
}

/* 6 PM the day before (Mark 11/12; split 12/3): Thursday 9:30 and Friday 10:15
 * are held for pianos finishing DHRT. Wednesday 6 PM releases Thursday's slot,
 * Thursday 6 PM releases Friday's. A slot still open then goes to showroom tunings:
 * first the next showroom tunings already booked from Store Map requests
 * (Matthew's walkthrough) on a later date move up, earliest first; then the
 * Tuning Queue (Showroom Tuning Check "Needs tuning", unbooked). Anything left
 * stays open, and a Store Map showroom request can take it from now on. Runs from lateClockNudge on
 * Wednesdays and Thursdays; action 'fillheldtunings' {dryrun, force} runs it by hand
 * (force = whichever of this week's two slots is already past its release time). */
function fillHeldTunings_(req) {
  req = req || {};
  var tz = 'America/Denver', now = new Date();
  var dow = Number(Utilities.formatDate(now, tz, 'u'));
  if (!req.force && !((dow === 3 || dow === 4) && Number(Utilities.formatDate(now, tz, 'H')) >= 18))
    return {ok: true, skipped: 'only Wednesday or Thursday after 6 PM (force:true to run anyway)'};
  // the rule's name in event notes and the log
  var ruleDay = dow === 4 ? 'Thursday' : 'Wednesday';
  var master = calById_(MASTER_TUNING_CAL);
  var kcal = calById_(TUNING_CAL) || master;
  if (!master) return {error: 'the master tuning calendar is not reachable'};
  var slots = [];
  [4, 5].forEach(function (td) {
    var y = Utilities.formatDate(new Date(now.getTime() + ((td - dow + 7) % 7) * 86400000), tz, 'yyyy-MM-dd');
    // only a slot whose own release time has passed (Wednesday evening: Thursday's only)
    var start = slotStart_(y, korbanSlotTimes_(td)[1]);
    if (!heldReleased_(y, tz, now) || start <= now) return;   // not released yet, or already under way
    var evs = kcal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59'));
    var end = new Date(start.getTime() + TUNING_MINUTES * 60000);
    var s = {date: y, time: Utilities.formatDate(start, tz, 'h:mm a'), start: start, end: end};
    if (shopClosed_(y)) s.skipped = 'shop closed (' + shopClosed_(y) + ')';
    else if (evs.some(korbanOffEvent_)) s.skipped = 'Korban off that day';
    else {
      var hit = evs.filter(function (ev) { return !ev.isAllDayEvent() && ev.getStartTime() < end && ev.getEndTime() > start; })[0];
      if (hit) s.taken = hit.getTitle();
    }
    slots.push(s);
  });
  var open = slots.filter(function (s) { return !s.skipped && !s.taken; });
  var booked = [], moved = [], queueLen = null, qErr = '';
  if (open.length) {
    // the data feed: piano sections (showroom vs shopwork) + the Tuning Queue
    var dj = null;
    for (var tries = 0; tries < 2 && !dj; tries++) {
      try {
        var resp = UrlFetchApp.fetch('https://blpstoremap.netlify.app/api/data?scope=active&fresh=1', {muteHttpExceptions: true});
        var dd = JSON.parse(resp.getContentText());
        if (dd.tuningQueuePending && tries === 0) { Utilities.sleep(30000); continue; }
        dj = dd;
      } catch (eQ) { qErr = String(eQ).slice(0, 120); if (tries === 0) Utilities.sleep(5000); }
    }
    var secBy = {};
    // showroom = not in a shopwork section, or in a sale phase (For Sale spec pianos)
    ((dj && dj.pianos) || []).forEach(function (p) { if (p.serial) secBy[String(p.serial).trim().toUpperCase()] =
      /^(for sale|sale pending|sold|delivered|post sale qc)$/i.test(String(p.phase || '').trim()) ? 'SALE' : String(p.section || ''); });
    // (1) Matthew's walkthrough requests: the next showroom tunings already booked
    // through Store Map requests on a LATER date move up into the open slot,
    // earliest first. Delivery / concert tunings keep their timing; shopwork
    // pianos and anything not from a Store Map request are left alone.
    var later = [];
    if (dj && dj.pianos) {
      try {
        later = master.getEvents(open[0].start, new Date(now.getTime() + 42 * 86400000)).filter(function (ev) {
          var t = ev.getTitle() || '', d = ev.getDescription() || '';
          var m = /#\s*([A-Za-z0-9-]+)\s*—\s*Korban/i.exec(t);
          if (!/^Tuning:/.test(t) || !m || !/Requested via BLP Store Map/i.test(d)) return false;
          if (/deliver|concert|recital|moving|pick ?up/i.test(t + ' ' + d)) return false;
          var sec = secBy[m[1].toUpperCase()];
          return sec != null && !/SHOPWORK/i.test(sec);
        }).sort(function (a, b) { return a.getStartTime() - b.getStartTime(); });
      } catch (eL) { qErr = qErr || ('calendar read: ' + String(eL).slice(0, 100)); }
      // 🎹 2nd Tunings next (Mark 12/16, Steinway B 189150): a shop piano's 2nd
      // Tuning booked on a LATER date ("<piano> <serial> - 2nd Tuning", booked
      // when it leaves QC & Assembly) moves up into the released slot ahead of
      // the showroom tunings, earliest first; rush pianos still go before it
      try {
        var t2 = master.getEvents(open[0].start, new Date(now.getTime() + 42 * 86400000)).filter(function (ev) {
          var t = ev.getTitle() || '', d = ev.getDescription() || '';
          return /\s-\s*2nd tuning\s*$/i.test(t) && !/deliver|concert|recital|moving|pick ?up/i.test(t + ' ' + d);
        }).sort(function (a, b) { return a.getStartTime() - b.getStartTime(); });
        if (t2.length) {
          var t2Seen = {};
          t2.forEach(function (ev) { t2Seen[ev.getId()] = 1; });
          later = t2.concat(later.filter(function (ev) { return !t2Seen[ev.getId()]; }));
        }
      } catch (eT2) { qErr = qErr || ('2nd tuning read: ' + String(eT2).slice(0, 100)); }
      // 🚀 a rush piano's later tuning (any kind, shop work too) moves up first,
      // oldest rush first (Mark 12/15); deliveries and concerts keep their timing
      try {
        var rushSer = [];
        dj.pianos.forEach(function (p) { if (p.serial && rushActive_(p)) rushSer.push({sn: String(p.serial).trim(), at: String(p.rush).slice(0, 10)}); });
        rushSer.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
        if (rushSer.length) {
          var rushOf = function (t) {
            for (var ri = 0; ri < rushSer.length; ri++) {
              var esc = rushSer[ri].sn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              if (new RegExp('(^|[^A-Za-z0-9])' + esc + '([^A-Za-z0-9]|$)', 'i').test(t)) return ri;
            }
            return -1;
          };
          var rl = master.getEvents(open[0].start, new Date(now.getTime() + 42 * 86400000)).filter(function (ev) {
            var t = ev.getTitle() || '', d = ev.getDescription() || '';
            // "… - 12/29 Rental Tuning" keeps its timing like a delivery (Mark 12/26: the
            // "Delivery <date>" note that used to protect it is gone from the title format)
            if (!/tun(e|ing)/i.test(t) || /deliver|rental\s+tun|concert|recital|moving|pick ?up/i.test(t + ' ' + d)) return false;
            return rushOf(t) >= 0;
          }).sort(function (a, b) { return (rushOf(a.getTitle()) - rushOf(b.getTitle())) || (a.getStartTime() - b.getStartTime()); });
          var rSeen = {};
          rl.forEach(function (ev) { rSeen[ev.getId()] = 1; });
          later = rl.concat(later.filter(function (ev) { return !rSeen[ev.getId()]; }));
        }
      } catch (eRu) { qErr = qErr || ('rush read: ' + String(eRu).slice(0, 100)); }
    }
    var rest = [];
    for (var i = 0; i < open.length; i++) {
      var s2 = open[i];
      var mv = null;
      while (later.length && !mv) { var c0 = later.shift(); if (c0.getStartTime() > s2.start) mv = c0; }
      if (!mv) { rest.push(s2); continue; }
      var was = Utilities.formatDate(mv.getStartTime(), tz, 'EEE, MMM d') + ' ' + Utilities.formatDate(mv.getStartTime(), tz, 'h:mm a');
      if (!req.dryrun) {
        mv.setTime(s2.start, s2.end);
        var mvSer = /#\s*([A-Za-z0-9-]+)\s*—\s*Korban/i.exec(mv.getTitle() || '');
        if (mvSer) tuneLocSync_(mv, mvSer[1]);
        try { mv.setDescription((mv.getDescription() || '') + '\n\nMoved up from ' + was + ' by the ' + ruleDay + ' 6 PM rule — no piano finished DHRT for this held slot (Mark 11/12).'); } catch (eS) {}
      }
      moved.push({date: s2.date, time: s2.time, title: mv.getTitle(), was: was});
    }
    // (2) still open: the Tuning Queue (Showroom Tuning Check "Needs tuning", unbooked)
    var queue = (dj && dj.tuningQueue) ? dj.tuningQueue.slice() : [];
    queueLen = dj && dj.tuningQueue ? dj.tuningQueue.length : null;
    for (var k = 0; k < rest.length && queue.length; k++) {
      var q = null;
      while (queue.length && !q) {
        var c = queue.shift();
        try {   // still unbooked? (the feed is up to a minute old)
          var xP = {serial: String(c.serial), make: String(c.piano || '').replace(/^\s*(circa\s+)?\d{4}s?\s+/i, '').split(/\s+/)[0]};
          var ex = master.getEvents(now, new Date(now.getTime() + 42 * 86400000), {search: String(c.serial)});
          var dup = ex.some(function (ev) { var t = ev.getTitle(); return /tun(e|ing)/i.test(t) && tuningTitleIsFor_(t, xP); });
          if (!dup) q = c;
        } catch (eD) { q = c; }
      }
      if (!q) break;
      var s3 = rest[k];
      var title = 'Tuning: ' + (q.piano || 'piano') + ' #' + q.serial + ' — Korban Greenhalgh';
      var desc = 'Booked by the ' + ruleDay + ' 6 PM rule: no piano finished DHRT for this held slot, so it went to the next showroom tuning on the Tuning Queue (Mark 11/12)'
        + '\nAssigned to: Korban Greenhalgh'
        + (q.asap ? '\n⚡ Marked ASAP on the Showroom Tuning Check' : '')
        + (q.note ? '\n\nShowroom Tuning Check note:\n' + q.note : '')
        + '\n\nPiano Log: https://pianologapp.netlify.app/#piano=' + encodeURIComponent(q.serial);
      if (!req.dryrun) {
        master.createEvent(title, s3.start, s3.end, {description: desc, location: String(q.spot || ''), guests: TUNING_CAL, sendInvites: true});
      }
      booked.push({date: s3.date, time: s3.time, serial: q.serial, piano: q.piano, spot: q.spot || ''});
    }
    if ((booked.length || moved.length) && !req.dryrun) {
      try { CacheService.getScriptCache().remove('tunings3'); } catch (ig) {}
      moved.forEach(function (m2) { logAct_('Store Map (' + ruleDay + ' 6 PM tuning rule)', 'Tuning moved up', m2.title.replace(/^Tuning:\s*/, '').replace(/\s*—.*$/, ''), m2.was + ' → ' + m2.date + ' ' + m2.time + ' (held DHRT slot released)'); });
      booked.forEach(function (b) { logAct_('Store Map (' + ruleDay + ' 6 PM tuning rule)', 'Tuning scheduled', b.piano || b.serial, b.date + ' ' + b.time + ' — held DHRT slot released to the Tuning Queue'); });
    }
  }
  return {ok: true, dryrun: !!req.dryrun, queueLength: queueLen, queueError: qErr || undefined,
    slots: slots.map(function (s) { return {date: s.date, time: s.time, taken: s.taken || '', skipped: s.skipped || ''}; }),
    moved: moved, booked: booked, leftOpen: open.length - booked.length - moved.length};
}

// any other technician: first open gap (minutes long, default 90) in
// weekday working hours (8am-4pm, starts on the half hour); days with an
// all-day NO/OFF/VACATION event are skipped
function openGap_(cal, tz, techName, minutes, isOffDay) {
  minutes = minutes || TUNING_MINUTES;
  for (var d = 1; d <= 42; d++) {
    var day = new Date(Date.now() + d * 86400000);
    var dow = Number(Utilities.formatDate(day, tz, 'u'));
    if (dow > 5) continue;
    var y = Utilities.formatDate(day, tz, 'yyyy-MM-dd');
    if (isOffDay && isOffDay(y)) continue;
    if (shopClosed_(y)) continue;   // 🏬 Thanksgiving / Christmas Day / New Year's Day
    var dayEvents = cal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59'));
    var off = dayEvents.some(function (ev) {
      var t = ev.getTitle() || '';
      return (ev.isAllDayEvent() && /\b(no |off|vacation|pto|out)\b/i.test(t))
        || new RegExp('NO ' + techName.split(' ')[0], 'i').test(t);
    });
    if (off) continue;
    for (var h = TECH_WORK_START; h + minutes / 60 <= TECH_WORK_END; h += 0.5) {
      var hh = Math.floor(h), mm = h % 1 ? '30' : '00';
      var start = new Date(y + 'T' + ('0' + hh).slice(-2) + ':' + mm + ':00');
      var end = new Date(start.getTime() + minutes * 60000);
      var clash = dayEvents.some(function (ev) {
        return !ev.isAllDayEvent() && ev.getStartTime() < end && ev.getEndTime() > start;
      });
      if (!clash) return {start: start, end: end};
    }
  }
  return null;
}

/**
 * Technician list for the tuning-request form — the fixed Brigham-approved
 * roster in TUNING_TECHS (Korban first as the default).
 */
function techs_() {
  return {techs: TUNING_TECHS.map(function (t) {
    return {id: t.id, name: t.name, isDefault: t.id === TUNING_CAL};
  })};
}

/**
 * Add a brand-new piano to the Piano Log from the map's "+" button.
 * Inserts a row just above the SOLD divider with owner/serial/summary/
 * year/make/model/size/category, location (the clicked spot), today's
 * arrival date, and phase "New Arrival - Admin". If the serial already
 * exists, returns {duplicate:true} with the existing piano's row/summary/
 * location so the app can offer "move it here instead". dryrun supported.
 */
function addPiano_(req) {
  var serial = String(req.serial || '').trim();
  if (!serial) return {error: 'serial required'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var last = sh.getLastRow();
  var serials = sh.getRange(1, 3, last, 1).getValues();
  var owners = sh.getRange(1, 2, last, 1).getValues();
  var soldRow = last + 1;
  for (var i = 0; i < last; i++) {
    if (String(owners[i][0] || '').trim().toUpperCase() === 'SOLD'
        && !String(serials[i][0] || '').trim()) { soldRow = i + 1; break; }
  }
  for (var r = 1; r < soldRow; r++) {
    if (String(serials[r - 1][0] || '').trim().toLowerCase() === serial.toLowerCase()) {
      return {duplicate: true, row: r,
              summary: String(sh.getRange(r, 4).getValue() || ''),
              location: String(sh.getRange(r, 21).getValue() || '')};
    }
  }
  var summary = [req.year, req.make, req.model].filter(function (x) { return x; })
    .join(' ').trim() || ('Piano SN ' + serial);
  // Melissa 9/1 (request 090126terry11): a piano added from the app lands at
  // the end of the NEW / QUESTIONS section — where admins look for arrivals —
  // instead of just above the SOLD divider. Falls back to above-SOLD only
  // when that banner is missing from the log.
  var slot = newQuestionsSlot_(sh, owners, serials, soldRow);
  if (req.dryrun) return {ok: true, added: false, dryrun: true, soldRow: soldRow, row: slot.row, section: slot.section, summary: summary};
  var row = slot.row;
  sh.insertRowBefore(row);
  sh.getRange(row, 2).setValue(String(req.owner || 'BLP'));                 // B owner
  sh.getRange(row, 3).setValue(serial);                                     // C serial
  sh.getRange(row, 4).setValue(summary);                                    // D summary
  if (req.year) sh.getRange(row, 5).setValue(String(req.year));             // E
  if (req.make) sh.getRange(row, 6).setValue(String(req.make));             // F
  if (req.model) sh.getRange(row, 7).setValue(String(req.model));           // G
  if (req.size) sh.getRange(row, 8).setValue(String(req.size));             // H
  if (req.category) sh.getRange(row, 10).setValue(String(req.category));    // J
  sh.getRange(row, phaseCol_(sh)).setValue('New Arrival - Admin');
  if (req.location) sh.getRange(row, 21).setValue(String(req.location).trim());  // U
  sh.getRange(row, 22).setValue(
    Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yyyy'));        // V arrival
  var bumped = req.location ? bumpOthers_(sh, req.location, row) : [];
  // TEMP ENTRY (Brigham 8/27): a non-admin team member added this piano —
  // it maps and works immediately but carries a Pending marker until an
  // admin approves it (surfaced in the admin morning brief).
  if (req.temp) {
    try {
      var lastC = sh.getLastColumn();
      var hdr2 = sh.getRange(2, 1, 1, lastC).getValues()[0];
      var tcol = -1;
      for (var c2 = 0; c2 < hdr2.length; c2++) {
        if (String(hdr2[c2] || '').trim().toUpperCase() === 'TEMP ENTRY') { tcol = c2 + 1; break; }
      }
      if (tcol < 0) { sh.getRange(2, lastC + 1).setValue('TEMP ENTRY'); tcol = lastC + 1; }
      var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
      sh.getRange(row, tcol).setValue('Pending · ' + String(req.tempBy || 'team') + ' · ' + stamp);
    } catch (eT) {}
    // a Drive folder now so photos have somewhere to land from day one
    try {
      var folder = DriveApp.getFolderById(PHOTOS_ROOT_ID)
        .createFolder((summary + ' ' + serial).slice(0, 90));
      // MAIN FOLDER by header (was fixed column 69 — that is OPTIONS since the 11/6 column inserts)
      var mfHdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
      for (var mfc = 0; mfc < mfHdr.length; mfc++) {
        if (String(mfHdr[mfc] || '').trim().toUpperCase() === 'MAIN FOLDER') { sh.getRange(row, mfc + 1).setValue(folder.getUrl()); break; }
      }
    } catch (eF) {}
  }
  return {ok: true, added: true, row: row, section: slot.section, summary: summary,
          location: String(req.location || '').trim(), bumped: bumped};
}
/* Where a new piano row goes: the row right after the last piano of the
 * NEW / QUESTIONS section (so it inherits a piano row's formatting, not the
 * banner's). The section ends at the next banner — a one-line ALL-CAPS owner
 * label with no serial, the same rule the map's data feed uses — or at SOLD. */
function newQuestionsSlot_(sh, owners, serials, soldRow) {
  var hdr = -1, i;
  for (i = 0; i < soldRow - 1 && i < owners.length; i++) {
    var b = String(owners[i][0] || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (!String(serials[i][0] || '').trim() && b === 'NEW / QUESTIONS') { hdr = i + 1; break; }
  }
  if (hdr < 0) return {row: soldRow, section: ''};
  for (var r = hdr + 1; r < soldRow && r <= owners.length; r++) {
    var o = String(owners[r - 1][0] || '').trim();
    var sn = String(serials[r - 1][0] || '').trim();
    var banner = !sn && o && o.indexOf('\n') < 0 && o.length < 60 && /[A-Z]/.test(o) && !/[a-z]/.test(o);
    if (banner) return {row: r, section: 'NEW / QUESTIONS'};
  }
  return {row: soldRow, section: 'NEW / QUESTIONS'};
}
/* Approve or reject a TEMP ENTRY (owners/Melissa/managers, Google-verified).
 * Approve clears the marker; reject marks the row duplicate + clears it. */
function tempResolve_(req, who) {
  if (!(payrollAdmin_(req._g) || timelogAdmin_(req._g)))
    return {error: 'Only owners, Melissa, or the managers can approve temp entries (Google sign-in required).'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var lastC = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, lastC).getValues()[0];
  var tcol = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'TEMP ENTRY') { tcol = c + 1; break; }
  }
  if (tcol > 0) sh.getRange(found.row, tcol).setValue('');
  if (req.approve) {
    logAct_(who, 'Temp entry approved', found.summary || req.serial, 'now a normal Piano Log row');
    return {ok: true, approved: true, row: found.row, summary: found.summary};
  }
  var md = markDuplicate_(req);
  logAct_(who, 'Temp entry rejected', found.summary || req.serial, 'marked duplicate');
  return {ok: true, approved: false, rejected: true, row: found.row,
          summary: found.summary, duplicate: md};
}

/**
 * One piano per numbered spot: when `spot` is (re)assigned to keepRow,
 * every other piano row claiming that spot is sent to the attic holding
 * zone ("Attic — bumped from N") to await correct reassignment.
 */
function bumpOthers_(sh, spot, keepRow) {
  spot = String(spot || '').trim();
  if (!/^\d+[a-zA-Z]?$/.test(spot)) return [];   // only numbered map spots
  var last = sh.getLastRow();
  var serials = sh.getRange(1, 3, last, 1).getValues();
  var owners = sh.getRange(1, 2, last, 1).getValues();
  var soldRow = last + 1;
  for (var i = 0; i < last; i++) {
    if (String(owners[i][0] || '').trim().toUpperCase() === 'SOLD'
        && !String(serials[i][0] || '').trim()) { soldRow = i + 1; break; }
  }
  var locs = sh.getRange(1, 21, soldRow - 1, 1).getValues();
  var bumped = [];
  for (var r = 1; r < soldRow; r++) {
    if (r === keepRow) continue;
    if (String(locs[r - 1][0] || '').trim().toLowerCase() !== spot.toLowerCase()) continue;
    if (!String(serials[r - 1][0] || '').trim()
        && !String(sh.getRange(r, 4).getValue() || '').trim()) continue;   // not a piano row
    sh.getRange(r, 21).setValue('Attic — bumped from ' + spot);
    bumped.push({row: r, summary: String(sh.getRange(r, 4).getValue() || ''),
                 serial: String(serials[r - 1][0] || '').trim()});
  }
  return bumped;
}

function findPiano_(sh, serial, rowOverride) {
  var last = sh.getLastRow();
  var serials = sh.getRange(1, 3, last, 1).getValues();
  var owners = sh.getRange(1, 2, last, 1).getValues();
  var soldRow = last + 1;
  for (var i = 0; i < last; i++) {
    if (String(owners[i][0] || '').trim().toUpperCase() === 'SOLD'
        && !String(serials[i][0] || '').trim()) { soldRow = i + 1; break; }
  }
  var want = String(serial || '').trim().toLowerCase();
  if (!want) return {error: 'serial required'};
  var matches = [];
  for (var r = 1; r < soldRow; r++) {
    if (String(serials[r - 1][0] || '').trim().toLowerCase() === want) matches.push(r);
  }
  if (!matches.length) return {error: 'serial not found above the SOLD section'};
  // The app's row number comes from a CSV snapshot up to ~2.5 min old; a row
  // inserted, deleted or re-sorted above it meanwhile makes it point at a
  // DIFFERENT piano (Curtis 9/7, request 090726biggs03: clocked in on the
  // Steinway 55038, the Time Log said "1907 Lester"). Honor the override only
  // when that row really holds this serial; otherwise resolve by serial.
  var row = null;
  var ro = Number(rowOverride);
  if (ro >= 1 && ro <= last && String(serials[ro - 1][0] || '').trim().toLowerCase() === want) row = ro;
  if (!row) row = matches[0];
  return {row: row,
          summary: String(sh.getRange(row, 4).getValue() || ''),
          location: String(sh.getRange(row, 21).getValue() || '')};
}

/* Moving-calendar events, cached (Walter 10/7): downloading the movers' ICS
 * took 15–34 s of bridge time on EVERY call, and the map's data feed asks on
 * every cache miss of every server instance — those long calls were holding
 * the bridge's execution slots while everything else waited in line.
 * Fresh copy for 15 min; a 6-hour copy is served while another call is already
 * refreshing, or when the download fails. Calendar edits show within ~15 min. */
function fetchEvents_() {
  var c = CacheService.getScriptCache();
  var hit = c.get('mvEv5');
  if (hit) { try { return JSON.parse(hit); } catch (eH) {} }
  var stale = c.get('mvEvStale');
  if (stale && c.get('mvEvBusy')) { try { return JSON.parse(stale); } catch (eS) {} }
  c.put('mvEvBusy', '1', 90);
  try {
    var ev = fetchEventsLive_();
    var str = JSON.stringify(ev);
    // 15 min fresh (was 5, Walter 10/16): each refresh held a slot 16–18 s
    if (str.length < 95000) { c.put('mvEv5', str, 900); c.put('mvEvStale', str, 21600); }
    return ev;
  } catch (err) {
    if (stale) { try { return JSON.parse(stale); } catch (eP) {} }
    throw err;
  } finally { try { c.remove('mvEvBusy'); } catch (eR) {} }
}
function fetchEventsLive_() {
  var tz = 'America/Denver';
  var text = UrlFetchApp.fetch(MOVING_ICS).getContentText().replace(/\r?\n[ \t]/g, '');
  var todayStr = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var today = new Date(todayStr + 'T12:00:00Z');
  var lo = new Date(today.getTime() - 86400000);
  var hi = new Date(today.getTime() + 14 * 86400000);
  var events = [];
  var blocks = text.split('BEGIN:VEVENT').slice(1);
  for (var b = 0; b < blocks.length; b++) {
    var body = blocks[b].split('END:VEVENT')[0];
    var props = {};
    var lines = body.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var idx = lines[i].indexOf(':');
      if (idx < 0) continue;
      props[lines[i].slice(0, idx).split(';')[0].toUpperCase()] =
        lines[i].slice(idx + 1).replace(/\s+$/, '');
    }
    var m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/.exec(props.DTSTART || '');
    if (!m) continue;
    var day, hhmm = m[4] ? m[4] + ':' + m[5] : null;
    if (hhmm && m[7] === 'Z') {
      var utc = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
      day = Utilities.formatDate(utc, tz, 'yyyy-MM-dd');
      hhmm = Utilities.formatDate(utc, tz, 'HH:mm');
    } else {
      day = m[1] + '-' + m[2] + '-' + m[3];
    }
    var dd = new Date(day + 'T12:00:00Z');
    if (dd < lo || dd > hi) continue;
    var raw = (props.SUMMARY || '').replace(/\\,/g, ',');
    var clean = raw.replace(/^\s*x\s+/i, '').replace(/^\s+|\s+$/g, '');
    var up = clean.toUpperCase();
    if (up === 'OFF' || up === 'NO MOVES' || up === '') continue;
    events.push({
      date: day, time: hhmm, summary: clean,
      done: /^\s*x\s/i.test(raw),
      // the whole note, tags stripped: the 10/28 'In store' move list ran past
      // the old 400-char cut, so later pianos never showed SCHEDULED (Mark 10/27)
      description: (props.DESCRIPTION || '').replace(/\\n/g, ' ')
        .replace(/\\,/g, ',').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
        .replace(/^\s+|\s+$/g, '').slice(0, 4000),
    });
  }
  events.sort(function (a, b) {
    return (a.date + (a.time || '99')) < (b.date + (b.time || '99')) ? -1 : 1;
  });
  return events;
}

function doPost(e) {
  var t0 = Date.now();   // clock replies report how long the bridge took (ms)
  REQ_T0 = t0;
  try {
    var req = JSON.parse(e.postData.contents);
    REQ_NAME = 'POST ' + String(req.action || req.fn || '?');
    // three ways in: the team PIN, the server-to-server secret, or a
    // verified Google sign-in from a BLP account (no PIN needed once
    // signed into the map)
    var g = verifyGoogle_(req.idToken);
    var gOk = g && g.email && (/@brighamlarsonpianos\.com$/i.test(g.email)
      || /\.blp@gmail\.com$/i.test(g.email)
      || TEAM_EMAILS.indexOf(g.email.toLowerCase()) >= 0);
    // the shop apps' shared password doubles as a team PIN here so the
    // Shop Manager's bridge calls (App Requests etc.) work for
    // password-gate users too — same team, same trust level
    // !!TEAM_PIN / !!BRIDGE_SECRET: an UNSET secret is empty, and without these
    // guards a caller posting pin:'' or secret:'' would match it and be let in
    var pinOk = (!!TEAM_PIN && req.pin === TEAM_PIN)
      || String(req.pin || '').trim().toLowerCase() === 'pianoman';
    var secretOk = !!BRIDGE_SECRET && req.secret === BRIDGE_SECRET;
    if (!secretOk && !pinOk && !gOk) {
      return json_({error: 'unauthorized'});
    }
    req._g = g || null;   // verified Google identity for permission-gated actions
    var who = g ? ((g.name || g.email) + (g.email ? ' <' + g.email + '>' : ''))
                : who_(req);
    if (req.action === 'deltune') {
      var dt = deleteTuning_(req);
      if (!dt.dryrun && dt.removed && dt.removed.length) {
        logAct_(who, 'Tuning cancelled', req.serial, dt.removed.map(function (r) { return r.start; }).join('; '));
      }
      return json_(dt);
    }
    if (req.action === 'fillheldtunings') return json_(fillHeldTunings_(req));
    if (req.action === 'placetuning') return json_(placeTuning_(req, who));   // Mark 11/23
    if (req.action === 'setlastwork') return json_(setLastWork_(req, who));   // 112126terry20
    if (req.action === 'tune') {
      var t = scheduleTuning_(req);
      if (t.scheduled && !t.already && !t.dryrun) logAct_(who, 'Tuning scheduled', t.summary || req.serial,
        (t.date || '') + ' ' + (t.time || ''));
      return json_(t);
    }
    if (req.action === 'setphase') {
      var ph = setPhase_(req);
      if (ph.noop || ph.stale) return json_(ph);   // queued re-send that changes nothing
      if (ph.ok) logAct_(who, 'Phase change', ph.summary || req.serial,
        (ph.previous || '(none)') + ' → ' + (ph.phase || '(none)')
        + (ph.plateHold ? ' (asked for Restringing — plate still ' + ph.plateHold + ')' : ''));
      if (ph.ok && ph.movedToSold) logAct_(who, 'Moved to SOLD section', ph.summary || req.serial,
        'delivered — row relocated below the SOLD divider, off the map');
      if (ph.ok && ph.autoCompleted) logAct_(who, 'Phases auto-completed',
        ph.summary || req.serial, 'For Sale — all shop phases marked done');
      if (ph.ok) {
        var told = exitPrepNotify_(req, ph);
        if (told) { ph.exitPrepTexted = told; logAct_(who, 'Exit Prep handoff texted', ph.summary || req.serial, told); }
      }
      // No client email (Mark 11/23) when the change was made by the Planner's AI
      // (bottleneck answers / Planner notes — 29908 was moved out of Refinishing
      // on an answer about hardware and its owner got a "refinishing done" draft),
      // or when the piano only went into a waiting / parking state: leaving a
      // phase to wait on Curtis Harper, a customer or anyone else is not that
      // phase being finished (211935 left Refinishing to wait on its plate).
      var ouSkip = /\((bottleneck answers|planner notes)\)/i.test(String(who || '') + ' ' + String((req.user && req.user.name) || '')) ? 'skipped (made by the Planner AI)'
        : /^(waiting on |paused$|in queue$)/i.test(String(ph.phase || '')) ? 'skipped (moved to a waiting state: ' + ph.phase + ')' : '';
      if (ouSkip && ph.ok) ph.ownerUpdate = ouSkip;
      if (ph.ok && ph.row && String(ph.previous || '') !== String(ph.phase || '') && !ouSkip) {
        // owner update (10/28): the portal decides whether this change gets an email
        try {
          var ofs = ownerFacts_(pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID)), ph.row);
          var prevPh = String(ph.previous || '');
          var ou = ownerUpdate_('phase_changed', {serial: String(req.serial || ''), summary: ofs.summary || ph.summary, owner: ofs.owner, clientReports: ofs.clientReports,
            prev: prevPh, phase: String(ph.phase || ''), miniQcPassed: !!req.miniQcPassed, manager: String(req.qcManager || ''),
            note: String(req.qcNote || ''), by: who, photos: prevPh ? phasePhotos_(String(req.serial || ''), prevPh) : []});
          ph.ownerUpdate = ou;
          if (/^queued/.test(ou)) logAct_(who, 'Owner update drafted', ph.summary || req.serial, prevPh + ' → ' + ph.phase + ' (' + ou + ')');
        } catch (eO) {}
      }
      // 🎹 mini-QC passed into 1st Tuning → the tuning books itself (Mark 12/3): a
      // piano goes in Korban's queue only once its DHRT mini-QC has passed, and
      // then takes his next open SECOND slot — the held Thursday / Friday one
      // while it is still open. scheduleTuning_ hands back an existing tuning for
      // the serial instead of booking again, so a repeated pass cannot double-book.
      if (ph.ok && req.miniQcPassed && /^1st tuning$/i.test(String(ph.phase || '').trim())
          && String(ph.previous || '') !== String(ph.phase || '')) {
        try {
          var at = scheduleTuning_({serial: req.serial, row: ph.row, phase: '1st Tuning', shopwork: true,
            notes: 'Booked automatically when the ' + (String(ph.previous || '').trim() || 'phase') + ' mini-QC passed'
              + (req.qcManager ? ' (' + String(req.qcManager) + ')' : '') + '.'});
          ph.autoTuning = at.error ? ('not booked: ' + at.error) : ((at.already ? 'already booked ' : 'booked ') + (at.date || '') + ' ' + (at.time || ''));
          if (at.scheduled && !at.already) logAct_('Store Map (mini-QC passed)', 'Tuning scheduled', at.summary || req.serial,
            (at.date || '') + ' ' + (at.time || '') + ' — 1st Tuning, booked when the ' + (String(ph.previous || '').trim() || 'phase') + ' mini-QC passed');
        } catch (eAT) { ph.autoTuning = 'not booked: ' + String(eAT).slice(0, 120); }
      }
      return json_(ph);
    }
    if (req.action === 'fixtabs') return json_(fixTabs_());
    if (req.action === 'setupsync') return json_(setupPianoLogSyncTrigger_());   // read mirror (10/7): install the onChange trigger
    if (req.action === 'migratephases') {
      var mg = migratePhases_();
      if (mg.changed) logAct_(who, 'Phase migration', 'all pianos',
        mg.changed + ' cells: ' + JSON.stringify(mg.counts).slice(0, 300));
      return json_(mg);
    }
    if (req.action === 'setmedia') {
      var md = setMedia_(req, who);
      if (md.ok && md.detail) logAct_(who, 'Media done', md.summary || req.serial, md.detail);
      return json_(md);
    }
    if (req.action === 'addpiano') {
      if (req.temp) req.tempBy = who;
      var ap = addPiano_(req);
      if (ap.added) logAct_(who, req.temp ? 'Temp piano added' : 'Added piano',
        ap.summary || req.serial,
        'new row ' + ap.row + ' at spot ' + (req.location || '(none)')
        + (req.temp ? ' — awaiting admin approval' : ''));
      return json_(ap);
    }
    if (req.action === 'tempresolve') {
      return json_(tempResolve_(req, who));
    }
    if (req.action === 'service') {
      var sv = req.asap ? scheduleServiceAsap_(req) : scheduleService_(req);
      if (sv.combined && !sv.dryrun) logAct_(who, 'Service combined', sv.summary || req.serial,
        (sv.tech || '') + ' · ' + (sv.date || '') + ' ' + (sv.time || '') + ' · +' + sv.added + ' min → ' + sv.minutes + ' min'
        + (sv.extended ? '' : ' (time not extended — no room)'));
      else if (sv.scheduled && !sv.dryrun) logAct_(who, req.asap ? 'ASAP service scheduled' : 'Service scheduled',
        sv.summary || req.serial,
        (sv.tech || '') + ' · ' + (sv.date || '') + ' ' + (sv.time || '') + ' · ' + (req.minutes || 60) + ' min');
      return json_(sv);
    }
    if (req.action === 'delseries') {
      // remove ONE recurring series from a tech's calendar: tech + title + the
      // date/time of one occurrence must match exactly one event (Mark 10/19:
      // the old Monday 7 AM exterior check, replaced by the Tuesday 2:30 one)
      var dls = delSeries_(req);
      if (dls.ok && !dls.dryrun) logAct_(who, 'Recurring event removed', dls.tech, dls.title + ' · series from ' + dls.when);
      return json_(dls);
    }
    if (req.action === 'addrecurring') {
      // standing weekly event straight on a tech's own calendar (Mark 10/19:
      // Korban's Monday vacuum maintenance) — not through the tuning calendar
      // or the weekly plan
      var arc = addRecurring_(req);
      if (arc.ok && !arc.dryrun) logAct_(who, 'Recurring event added', arc.tech, arc.title + ' · ' + arc.when);
      return json_(arc);
    }
    if (req.action === 'xmasblocks') {
      // 🎄 "Merry Christmas, <name>!" on every tech calendar that lacks one (Mark 12/16)
      var xb = xmasBlocks_(req);
      if (xb.ok && !xb.dryrun && xb.added.length) logAct_(who, 'Christmas blocks added', '', xb.date + (xb.recur ? ' (yearly)' : '') + ': ' + xb.added.join(', '));
      if (xb.ok && !xb.dryrun && xb.madeYearly.length) logAct_(who, 'Christmas blocks made yearly', '', xb.madeYearly.join(', '));
      return json_(xb);
    }
    if (req.action === 'setcaldescs') {
      // rewrite applied events' notes to the 10/26 calendar-note rule (Mark) —
      // each item changes only if the event's note is still exactly `expect`
      var sd = setCalDescs_(req);
      if (sd.ok && !sd.dryrun && sd.updated) logAct_(who, 'Calendar notes cleaned', '', sd.updated + ' event(s)');
      return json_(sd);
    }
    if (req.action === 'refreshbuffing') {
      // rewrite this week's Hardware Buffing Queue events from the live
      // buffing list (Mark 10/19: the applied text carried a serial typo,
      // 21135 for 211935, straight from the Planner)
      var rb = refreshBuffing_(req);
      if (rb.ok && !rb.dryrun && rb.updated) logAct_(who, 'Buffing block text refreshed', 'Korban', rb.updated + ' event(s), week of ' + rb.weekStart);
      return json_(rb);
    }
    if (req.action === 'moveevent') {
      // move ONE calendar event (Walter 10/16): cal + serial + date + time pin
      // it down; newDate/newTime (duration kept) and/or newTitle. For hand-made
      // events the Planner must match, e.g. the Kimball 85614 QC moved to Thursday
      var mve = moveEvent_(req);
      if (mve.ok && !mve.dryrun) logAct_(who, 'Calendar event moved', req.serial, mve.before + ' → ' + mve.after);
      return json_(mve);
    }
    if (req.action === 'bookqc') {
      // one QC at a set time on the QC calendar, the tech invited quietly
      // (Mark 12/26: Curtis's Hailun V87179 pre-delivery QC after Korban's tuning)
      var bq = bookQc_(req);
      if (bq.ok && !bq.dryrun) logAct_(who, 'QC booked', req.serial, bq.title + ' · ' + bq.when + ' · ' + bq.tech);
      return json_(bq);
    }
    if (req.action === 'delservice') {
      // remove ONE service appointment from the QC calendar (Walter 10/16):
      // serial + date + time pin it down, so a duplicate can be merged away
      var dsv = deleteService_(req);
      if (dsv.removed && !dsv.dryrun) logAct_(who, 'Service appointment removed', req.serial, dsv.title + ' · ' + dsv.when);
      return json_(dsv);
    }
    if (req.action === 'maintenance') {
      // 🛠 building maintenance (Melissa 111126terry18, Mark 11/11): Korban,
      // at the start of his next Hardware Buffing Queue block
      var bm = scheduleMaintenance_(req, who);
      if (bm.scheduled && !bm.dryrun) logAct_(who, 'Building maintenance requested', bm.room || 'building',
        'Korban · ' + bm.date + ' ' + bm.time + '–' + bm.endTime + ' · ' + String(req.task || '').slice(0, 120)
        + (bm.buffingNow ? ' · buffing block now starts ' + bm.buffingNow : ''));
      return json_(bm);
    }
    if (req.action === 'cleaning') {
      // 🧹 cleaning request (Walter 9/28): Myrrhanda, two hours, next working day
      var cl = scheduleCleaning_(req, who);
      if (cl.scheduled && !cl.dryrun) logAct_(who, 'Cleaning scheduled', cl.summary || req.serial,
        'Myrrhanda · ' + cl.date + ' ' + cl.time + '–' + cl.endTime
        + (cl.moved && cl.moved.length ? ' · moved 2 h later: ' + cl.moved.join('; ') : ''));
      return json_(cl);
    }
    if (req.action === 'undeliver') {
      return json_(undeliver_(req, who));
    }
    if (req.action === 'movereq') {
      var mv = requestMove_(req, who);
      if (mv.scheduled && !mv.dryrun) logAct_(who, 'Move requested', mv.summary || req.serial,
        'Monday ' + (mv.date || '') + (req.newSpot ? ' → spot ' + req.newSpot : ''));
      return json_(mv);
    }
    if (req.action === 'setprice') {
      var prEmail = String((req.user && req.user.email) || '').toLowerCase();
      if (PQ_ADMINS.indexOf(prEmail) < 0) {
        return json_({error: 'Only admins/owners can change sale prices (Google sign-in required).'});
      }
      var pr = setPrice_(req, who);
      if (pr.ok) logAct_(who, 'Price set', pr.summary || req.serial,
        (pr.previous || '(none)') + ' → ' + pr.price);
      return json_(pr);
    }
    if (req.action === 'requestprice') {
      var rq = requestPrice_(req, who);
      if (rq.ok) logAct_(who, 'Price requested', rq.summary || req.serial,
        'email sent to ' + PRICE_REQUEST_TO);
      return json_(rq);
    }
    if (req.action === 'emailpdf') {
      // send a handout PDF by email (Walter 10/7) — PDFs only, ≤10 MB, and only
      // to a fixed list of store addresses, so the PIN can't mail anyone else
      var EMAIL_PDF_TO = ['karmel@brighamlarsonpianos.com', 'brigham@brighamlarsonpianos.com', 'shop@brighamlarsonpianos.com', 'markhales.blp@gmail.com'];
      if (String(req.pin || '').toLowerCase() !== 'pianoman' && req.pin !== TEAM_PIN) return json_({error: 'unauthorized'});
      var pto = String(req.to || '').trim().toLowerCase();
      if (EMAIL_PDF_TO.indexOf(pto) < 0) return json_({error: 'recipient not allowed'});
      var pb = String(req.b64 || '');
      if (!pb || pb.length > 14000000) return json_({error: 'missing or too-large PDF'});
      var bytes = Utilities.base64Decode(pb);
      var head = String.fromCharCode.apply(null, bytes.slice(0, 5));
      if (head !== '%PDF-') return json_({error: 'not a PDF'});
      var pname = String(req.filename || 'handout.pdf').replace(/[^\w .-]/g, '').slice(0, 80) || 'handout.pdf';
      MailApp.sendEmail({to: pto, subject: String(req.subject || pname).slice(0, 150),
        body: String(req.body || '').slice(0, 4000), name: 'BLP Store Map',
        attachments: [Utilities.newBlob(bytes, 'application/pdf', pname)]});
      logAct_(who, 'Handout emailed', pname, 'to ' + pto);
      return json_({ok: true, sent: true, to: pto, filename: pname, bytes: bytes.length});
    }
    if (req.action === 'curtismove') {   // one-time fix, 10/7 — key-gated like the other admin fixes
      if (String(req.pin || '').toLowerCase() !== 'pianoman' && req.pin !== TEAM_PIN) return json_({error: 'unauthorized'});
      var cm = curtisMoveStranded_(!!req.dryrun);
      if (!req.dryrun && cm.moved && cm.moved.length) logAct_(who, 'Curtis sheet tidy', cm.moved.length + ' rows',
        cm.moved.map(function (m) { return m.piano + ' → ' + m.to; }).join('; ').slice(0, 300));
      return json_(cm);
    }
    if (req.action === 'curtis') {
      var ch = curtisRequest_(req, who);
      if (ch.ok && !ch.dryrun) logAct_(who, 'Curtis Harper request', ch.summary || req.serial,
        (req.ctype || 'Other') + (req.notes ? ' — ' + String(req.notes).slice(0, 150) : ''));
      return json_(ch);
    }
    if (req.action === 'adminreq') {
      var ar = adminRequest_(req, who);
      if (ar.ok) logAct_(who, 'Admin request', ar.summary || req.serial,
        'to ' + (req.adminName || 'admin') + ' · ' + (req.when === 'monday' ? 'Monday batch' : 'sent now')
        + (req.notes ? ' — ' + String(req.notes).slice(0, 120) : ''));
      return json_(ar);
    }
    if (req.action === 'setupadmindigest') return json_(setupAdminDigest_());
    if (req.action === 'setdone') {
      var dn = setDone_(req);
      if (dn.ok) logAct_(who, 'Phases-done change', dn.summary || req.serial,
        (dn.previous || '(none)') + ' → ' + (dn.done || '(none)'));
      return json_(dn);
    }
    if (req.action === 'teamreq') {
      var tr = teamRequest_(req, who);
      if (tr.ok && !tr.dryrun) logAct_(who, String(req.kind || 'Team') + ' request', tr.summary || req.serial,
        String(req.notes || '').slice(0, 200));
      return json_(tr);
    }
    if (req.action === 'setsnooze') {
      var sz = setSnooze_(req);
      if (sz.ok) logAct_(who, 'Waiting check-back set', sz.summary || req.serial,
        sz.checkBack || '(cleared)');
      return json_(sz);
    }
    if (req.action === 'markduplicate') {
      var mdp = markDuplicate_(req);
      if (mdp.ok) logAct_(who, 'Marked duplicate', mdp.summary || req.serial,
        'row ' + mdp.row + (req.realRef ? ' — real one: ' + req.realRef : '') +
        ' — reversible: remove "(DUPLICATE)" from Owner in the Piano Log');
      return json_(mdp);
    }
    if (req.action === 'unmarkduplicate') {
      var umd = unmarkDuplicate_(req);
      if (umd.ok) logAct_(who, 'Restored from duplicate', umd.summary || req.serial, 'row ' + umd.row);
      return json_(umd);
    }
    if (req.action === 'settype') {
      var sty = setTypeOverride_(req);
      if (sty.ok) logAct_(who, 'Icon type set', sty.summary || req.serial,
        (sty.previous || '(auto)') + ' → ' + (sty.type || '(auto)'));
      return json_(sty);
    }
    if (req.action === 'tagsnapshot') {
      var tsn = setTagSnapshot_(req);
      if (tsn.ok) logAct_(who, 'Shop tag printed', tsn.summary || req.serial, 'tag snapshot saved');
      return json_(tsn);
    }
    if (req.action === 'setkeys') {
      var sks = setKeyService_(req);
      if (sks.ok) logAct_(who, 'Key service', sks.summary || req.serial, sks.keys || '(cleared)');
      return json_(sks);
    }
    if (req.action === 'prequeuemark') {
      var pqm = preQueueMark_(req);
      if (pqm.ok && !pqm.already) logAct_(who, 'Marked PRE-QUEUE', pqm.summary || req.serial, 'deposit pending — no work approved');
      return json_(pqm);
    }
    if (req.action === 'prequeueapprove') {
      var pqa = preQueueApprove_(req);
      if (pqa.ok) logAct_(who, 'Queue APPROVED (deposit in)', pqa.summary || req.serial, pqa.status);
      return json_(pqa);
    }
    if (req.action === 'briefdoc') {
      try { return json_(briefDocOnly_(Number(req.day) || 0)); }   // day: 0=today, 3=Monday from Friday
      catch (e2) { return json_({error: String(e2).slice(0, 300)}); }
    }
    if (req.action === 'qcremove') {
      // remove ONE mistaken QC Log row (Mark 11/18: Knabe 42129, 11/12 — "Needs fixes"
      // was picked moving it from 1st Tuning to Refinishing; no tuning was inspected).
      // Exact match on serial + phase + result + Denver date, only when exactly one row
      // matches; dryrun shows it. The removed row is copied into the ACTIVITY LOG.
      if (String(req.pin || '').toLowerCase() !== 'pianoman' && req.pin !== TEAM_PIN) return json_({error: 'unauthorized'});
      var qsh = qcLogSheet_(), qlast = qsh.getLastRow();
      var qv = qlast >= 2 ? qsh.getRange(2, 1, qlast - 1, 6).getValues() : [];
      var qhits = [];
      for (var qi = 0; qi < qv.length; qi++) {
        var qd = qv[qi][0] ? Utilities.formatDate(new Date(qv[qi][0]), 'America/Denver', 'yyyy-MM-dd') : '';
        if (String(qv[qi][1]).trim() === String(req.serial || '').trim() && String(qv[qi][2]).trim() === String(req.phase || '').trim()
            && String(qv[qi][3]).trim() === String(req.result || '').trim() && qd === String(req.date || '')) qhits.push({row: qi + 2, v: qv[qi]});
      }
      if (qhits.length !== 1) return json_({error: 'expected exactly one matching row, found ' + qhits.length, rows: qhits.map(function (h) { return h.row; })});
      var qrow = qhits[0], qdesc = [String(qrow.v[0]), qrow.v[1], qrow.v[2], qrow.v[3], qrow.v[4], qrow.v[5]].join(' | ');
      if (req.dryrun) return json_({ok: true, dryrun: true, row: qrow.row, would_remove: qdesc});
      qsh.deleteRow(qrow.row);
      logAct_(who, 'QC Log row removed', String(req.serial), qdesc.slice(0, 300) + (req.why ? ' — ' + String(req.why).slice(0, 120) : ''));
      return json_({ok: true, removed: qdesc, row: qrow.row});
    }
    if (req.action === 'miniqc') {
      var mq = miniQc_(req, who);
      if (mq.ok) logAct_(who, 'Mini-QC ' + (mq.result === 'pass' ? 'PASS ✅' : 'NEEDS FIXES 🔧'), mq.serial, mq.phase + (req.note ? ' — ' + String(req.note).slice(0, 80) : ''));
      return json_(mq);
    }
    if (req.action === 'docreplace') {
      var dr = docReplace_(req);
      if (dr.ok) logAct_(who, 'Doc updated in place', dr.name, 'https://docs.google.com/document/d/' + dr.id);
      return json_(dr);
    }
    if (req.action === 'sendbrief') {
      // once per 15 minutes (Mark 12/1): building + mailing takes ~30 s, past
      // the app's 25 s timeout, and every retry sent the whole brief again —
      // the 12/1 catch-up went out 5× (shop) / 4× (admin). A repeat inside the
      // window is refused, whoever or whatever sends it.
      var sbc = CacheService.getScriptCache(), sbPrev = null;
      try { sbPrev = sbc.get('sendbriefAt'); } catch (eSc) {}
      if (sbPrev) return json_({error: 'a brief was already sent at ' + sbPrev + ' — not sending it again', already: true});
      try { sbc.put('sendbriefAt', Utilities.formatDate(new Date(), 'America/Denver', 'h:mm a'), 900); } catch (eSp) {}
      var sb = sendShopManagerReportTo_(SHOPMGR_TO);
      logAct_(who, 'Shop brief sent manually', 'briefing', sb.doc || '');
      return json_(sb);
    }
    if (req.action === 'suggest') {
      var sg = addRequest_(req);
      if (sg.ok) logAct_(who, 'App request', sg.id, String(req.type || '') + ': ' + String(req.text || '').slice(0, 90));
      // 📖 handbook suggestions (Karmel 9/8) are Brigham's to approve — text
      // him so they don't wait for someone to open the dashboard
      if (sg.ok && String(req.type || '') === 'handbook') {
        try {
          notifyTeam_(['Brigham'], '📖 Handbook suggestion ' + sg.id + ' — ' + (clockTech_(req) || who) + ': '
            + String(req.text || '').slice(0, 160)
            + ' (review in Store Map → Admin → App Requests → Handbook suggestions)');
        } catch (eH) { /* text best-effort */ }
      }
      // 💡 every other Store Map request → a quick-summary text to Karmel
      // (Mark 10/22): the first sentence (or ~150 characters) of the request,
      // who filed it, the type and the id. Owners skip quiet hours.
      // "Claude Test" requests (wiring checks) stay silent, same as their Live text
      if (sg.ok && String(req.type || '') !== 'handbook' && !/^claude test/i.test(String(clockTech_(req) || who || ''))) {
        try {
          var sgWho = String(clockTech_(req) || who || 'Someone').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '').trim();
          var sgTxt = String(req.text || '').replace(/\s+/g, ' ').trim();
          var sgFirst = (sgTxt.match(/^.{20,200}?[.!?](?=\s|$)/) || [])[0];
          var sgSum = sgFirst || (sgTxt.length > 150 ? sgTxt.slice(0, 150).replace(/\s+\S*$/, '') + '…' : sgTxt);
          var sgIcon = {bug: '🐛', edit: '✏️', idea: '💡'}[String(req.type || '')] || '💡';
          notifyTeam_(['Karmel'], sgIcon + ' ' + (sg.app || 'Store Map') + ' ' + String(req.type || 'idea') + ' from ' + sgWho + ': ' + sgSum
            + (sg.screenshots && sg.screenshots.length > 1 ? ' 📎×' + sg.screenshots.length : sg.screenshot ? ' 📎' : '') + ' (' + sg.id + ')');
        } catch (eK) { /* text best-effort */ }
      }
      return json_(sg);
    }
    if (req.action === 'taskcard') {
      return json_(taskCard_(req, who));
    }
    if (req.action === 'soldsweep') return json_(soldSweep_(req));
    if (req.action === 'touchupsfirst') return json_(touchupsFirst_(!!req.dryrun));
    // fills the Requests tab's App column (K) from each row's Context — idempotent
    if (req.action === 'requestsbackfill') return json_(backfillRequestApps_());
    if (req.action === 'requeststatus') {
      var rs = setRequestStatus_(req);
      if (rs.ok) logAct_(who, 'App request ' + rs.status, rs.id, rs.text);
      return json_(rs);
    }
    // per-tech dashboard: PRs, piano history, anniversary — from the Time Log
    // ⚙️ Settings page (Brigham 9/4) — all gated by settingsAdmin_
    // 🌅 morning-brief trigger check (Mark 12/1 — no brief and no scorecard
    // snapshot that morning: morningBriefs never started). Lists this
    // project's triggers owned by the bridge account; with fix:true and no
    // morningBriefs trigger, installs the ~7:45 one (nothing else touched).
    if (req.action === 'briefstrigger') {
      if (!settingsAdmin_(req._g)) return json_({error: 'Owners, Melissa and Mark only.'});
      var tl0 = ScriptApp.getProjectTriggers().map(function (t) {
        var src = ''; try { src = String(t.getEventType()); } catch (eT) {}
        return t.getHandlerFunction() + (src ? ' (' + src + ')' : '');
      });
      var hasMB = tl0.some(function (x) { return x.indexOf('morningBriefs') === 0; });
      if (req.fix && !hasMB) {
        ScriptApp.newTrigger('morningBriefs').timeBased()
          .everyDays(1).atHour(7).nearMinute(45).inTimezone('America/Denver').create();
        logAct_(who, 'Morning brief trigger reinstalled', 'briefing', 'was missing');
      }
      return json_({ok: true, morningBriefs: hasMB, installed: !!(req.fix && !hasMB), triggers: tl0, count: tl0.length});
    }
    if (req.action === 'settingsdump') {
      if (!settingsAdmin_(req._g)) return json_({error: 'Settings are for owners, Melissa and Mark only.'});
      var sd = permData_();
      var st = {};
      appSetting_('quiet_start', '');   // prime memo
      for (var sk in SETTINGS_MEMO) st[sk] = SETTINGS_MEMO[sk];
      var asn = [];
      for (var ae in sd.assign) asn.push({email: ae, name: sd.assign[ae].name, role: sd.assign[ae].role,
        plus: sd.assign[ae].plus, minus: sd.assign[ae].minus});
      return json_({ok: true, settings: st, roles: sd.roles, assignments: asn});
    }
    if (req.action === 'appsetting') {
      if (!settingsAdmin_(req._g)) return json_({error: 'Settings are for owners, Melissa and Mark only.'});
      var sKey = String(req.key || '').trim(), sVal = String(req.value == null ? '' : req.value).trim();
      if (!sKey || sKey.length > 60) return json_({error: 'bad key'});
      var sSh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I').getSheetByName('App Settings');
      var sVals = sSh.getDataRange().getValues();
      var sRow = -1;
      for (var si = 1; si < sVals.length; si++) if (String(sVals[si][0]).trim() === sKey) { sRow = si + 1; break; }
      if (sRow < 0) { sRow = sVals.length + 1; sSh.getRange(sRow, 1).setValue(sKey); }
      sSh.getRange(sRow, 2).setValue(sVal.slice(0, 500));
      logAct_(who, 'Setting changed', sKey, sVal.slice(0, 120) || '(cleared)');
      SETTINGS_MEMO = null;
      return json_({ok: true, key: sKey, value: sVal});
    }
    if (req.action === 'briefnote') {
      if (!settingsAdmin_(req._g)) return json_({error: 'Settings are for owners, Melissa and Mark only.'});
      var bSh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I').getSheetByName('Brief Notes');
      if (!bSh) return json_({error: 'no Brief Notes tab'});
      bSh.appendRow([String(req.date || ''), String(req.note || '').slice(0, 600), who.replace(/<[^>]*>/g, '').trim()]);
      logAct_(who, 'Standup note added', String(req.date || ''), String(req.note || '').slice(0, 100));
      return json_({ok: true});
    }
    if (req.action === 'roleset') {
      if (!settingsAdmin_(req._g)) return json_({error: 'Settings are for owners, Melissa and Mark only.'});
      var rEmail = String(req.email || '').trim().toLowerCase();
      var rRole = String(req.role || '').trim().toLowerCase();
      if (!rEmail || rEmail.indexOf('@') < 0) return json_({error: 'bad email'});
      var isOwnerReq = OWNER_EMAILS.indexOf(String((req._g && req._g.email) || '').toLowerCase()) >= 0;
      // nobody but an owner touches an owner row, assigns the owner role,
      // or edits their own row (no self-promotion)
      if (!isOwnerReq) {
        if (OWNER_EMAILS.indexOf(rEmail) >= 0 || rRole === 'owner') return json_({error: 'Only an owner can change owner access.'});
        if (rEmail === String((req._g && req._g.email) || '').toLowerCase()) return json_({error: 'You can\u2019t change your own permissions.'});
      }
      var aSh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I').getSheetByName('Role Assignments');
      var aVals = aSh.getDataRange().getValues();
      var aRow = -1;
      for (var ai = 1; ai < aVals.length; ai++) if (String(aVals[ai][0]).trim().toLowerCase() === rEmail) { aRow = ai + 1; break; }
      if (req.remove) {
        if (aRow > 0) aSh.deleteRow(aRow);
        logAct_(who, 'Role removed', rEmail, '');
        PERM_MEMO = null;
        return json_({ok: true, removed: true});
      }
      if (aRow < 0) { aRow = aVals.length + 1; }
      aSh.getRange(aRow, 1, 1, 5).setValues([[rEmail, String(req.name || ''), rRole,
        String(req.plus || ''), String(req.minus || '')]]);
      logAct_(who, 'Role set', rEmail, rRole + (req.plus ? ' +' + req.plus : '') + (req.minus ? ' -' + req.minus : ''));
      PERM_MEMO = null;
      return json_({ok: true});
    }
    if (req.action === 'roledef') {
      var isOwn2 = OWNER_EMAILS.indexOf(String((req._g && req._g.email) || '').toLowerCase()) >= 0;
      if (!isOwn2) return json_({error: 'Only owners can edit what a ROLE can do.'});
      var dRole = String(req.role || '').trim().toLowerCase();
      if (!dRole || dRole === 'owner') return json_({error: 'bad role'});
      var dSh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I').getSheetByName('Roles');
      var dVals = dSh.getDataRange().getValues();
      var dRow = -1;
      for (var di = 1; di < dVals.length; di++) if (String(dVals[di][0]).trim().toLowerCase() === dRole) { dRow = di + 1; break; }
      if (dRow < 0) { dRow = dVals.length + 1; dSh.getRange(dRow, 1).setValue(dRole); }
      dSh.getRange(dRow, 2).setValue(String(req.perms || ''));
      logAct_(who, 'Role definition changed', dRole, String(req.perms || '').slice(0, 150));
      PERM_MEMO = null;
      return json_({ok: true});
    }
    if (req.action === 'specset') {
      // 🪜 Specialties ladder/matrix edits (Brigham 9/4): level changes and
      // ladder re-ranks. Managers/owners only.
      if (!timelogAdmin_(req._g) && !payrollAdmin_(req._g)) {
        return json_({error: 'Managers and owners only.'});
      }
      try { return json_(specSet_(req, who)); }
      catch (eSP) { return json_({error: String(eSP).slice(0, 200)}); }
    }
    if (req.action === 'specseed') {
      if (!settingsAdmin_(req._g) && req.pin !== 'pianoman' && req.pin !== TEAM_PIN) {
        return json_({error: 'not allowed'});
      }
      try { return json_(specSeed_(req, who)); }
      catch (eSS) { return json_({error: String(eSS).slice(0, 200)}); }
    }
    if (req.action === 'clstepmedia') {
      // 🎬 per-step training media (Brigham 9/4): attach a training video
      // (YouTube link OR uploaded file) and/or a photo to one Phase
      // Checklists step. Managers/owners only.
      if (!timelogAdmin_(req._g) && !payrollAdmin_(req._g)) {
        return json_({error: 'Managers and owners only.'});
      }
      try { return json_(clStepMedia_(req, who)); }
      catch (eCM) { return json_({error: String(eCM).slice(0, 200)}); }
    }
    if (req.action === 'seqadd') {
      // 🧠 sequence recommendation approved (Brigham 9/4): append the job
      // to the tech's row on the scheduling sheet's Sequence tab. Managers
      // and owners only — the Scheduling dashboard is already gated the
      // same way, this is the server-side lock.
      if (!timelogAdmin_(req._g) && !payrollAdmin_(req._g)) {
        return json_({error: 'Managers and owners only.'});
      }
      try { return json_(seqAdd_(String(req.tech || ''), String(req.entry || ''), who)); }
      catch (eSQ) { return json_({error: String(eSQ).slice(0, 200)}); }
    }
    if (req.action === 'contractsync') {
      try { return json_(contractSync_(!!req.refresh)); }
      catch (eCS) { return json_({error: String(eCS).slice(0, 200)}); }
    }
    if (req.action === 'contracts') {
      // 📜 owner's form selections + the client's signed-contracts folder
      // (Brigham 9/4; Melissa 11/8). OWNERS + LEAD ADMIN ONLY — the response
      // row also holds payment details; those columns are NEVER read or
      // returned here.
      if (!contractViewer_(req._g)) return json_({error: 'Contracts are for owners and the lead admin only.'});
      try { return json_(ownerContracts_(req)); }
      catch (eOC) { return json_({error: String(eOC).slice(0, 200)}); }
    }
    if (req.action === 'wonscope') return json_(wonScope_(req));
    if (req.action === 'setscopenote') {
      // 🧾 Scope of Work special instructions (Brigham 9/4): saved to a
      // header-created SCOPE NOTES col AND copied into the general notes
      var snSh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
      var snF = findPiano_(snSh, req.serial, req.row);
      if (snF.error) return json_(snF);
      // 4000, not 500 (10/21): the 📜 contract block alone ran past 500, and
      // the map read only the first 500 — a save then wrote the cut-down text
      // back over the full cell
      var snVal = String(req.value == null ? '' : req.value).trim().slice(0, 4000);
      var snLast = snSh.getLastColumn();
      var snHdr = snSh.getRange(2, 1, 1, snLast).getValues()[0];
      var snCol = -1;
      for (var snC = 0; snC < snHdr.length; snC++) {
        if (String(snHdr[snC] || '').trim().toUpperCase() === 'SCOPE NOTES') { snCol = snC + 1; break; }
      }
      if (snCol < 0) { snSh.getRange(2, snLast + 1).setValue('SCOPE NOTES'); snCol = snLast + 1; }
      snSh.getRange(snF.row, snCol).setValue(snVal);
      // only the hand-typed part goes into 📝 Notes — the pinned 📜 contract
      // and 🏆 sales-handoff lines ride along in the value on every save
      var snTyped = snVal.split('\n').filter(function (l) { return !/^\s*(📜|🏆)/.test(l); }).join(' ').trim();
      if (snTyped) addPianoNote_(snSh, snF.row, who, '🧾 scope: ' + snTyped);
      logAct_(who, 'Scope of Work note', snF.summary || req.serial, snVal || '(cleared)');
      return json_({ok: true, scopeNotes: snVal});
    }
    if (req.action === 'phoneset') {
      if (!settingsAdmin_(req._g)) return json_({error: 'Settings are for owners, Melissa and Mark only.'});
      var pName = String(req.name || '').trim(), pNum = String(req.phone || '').trim();
      if (!pName) return json_({error: 'name required'});
      var pSh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I').getSheetByName('Tech Phones');
      var pVals = pSh.getDataRange().getValues();
      var pRow = -1;
      for (var pi = 1; pi < pVals.length; pi++) {
        if (String(pVals[pi][0] || '').trim().toLowerCase() === pName.toLowerCase()) { pRow = pi + 1; break; }
      }
      if (pRow < 0) pRow = pVals.length + 1;
      pSh.getRange(pRow, 1).setValue(pName);
      pSh.getRange(pRow, 2).setValue(pNum);
      logAct_(who, 'Phone ' + (pNum ? 'set' : 'cleared'), pName, pNum);
      return json_({ok: true});
    }
    if (req.action === 'techdash') {
      return json_(techDash_(String((req.user && req.user.name) || req.name || '')));
    }
    // compact standup digest for the 7:50AM text (Netlify holds Twilio)
    if (req.action === 'briefsms') {
      return json_(briefSms_());
    }
    // team phone list for the share sheet — POST-only so the numbers sit
    // behind the same PIN / Google auth as every other write
    if (req.action === 'phones') {
      return json_(teamPhones_());
    }
    if (req.action === 'cardtext') return json_(cardText_(req, who));
    if (req.action === 'clockin') {
      var cin = clockIn_(req);
      return json_(timed_(cin, t0));
    }
    if (req.action === 'clockout') {
      var cout = clockOut_(req);
      return json_(timed_(cout, t0));
    }
    if (req.action === 'dayin') {
      return json_(timed_(dayIn_(req), t0));
    }
    if (req.action === 'dayout') {
      return json_(timed_(dayOut_(req), t0));
    }
    if (req.action === 'adjustclock') {
      var adj = adjustClock_(req);
      if (adj.ok) logAct_(who, 'Clock adjusted', adj.piano || adj.tech || '',
        (req.clock === 'pay' ? 'payroll' : 'piano') + (req.add ? ' session added' : ' row ' + req.row) +
        ' → ' + String(req.start || '').slice(0, 16) + ' – ' + String(req.end || '').slice(0, 16));
      if (adj.ok && adj.pianoTrimmed && adj.pianoTrimmed.length) logAct_(who, 'Piano clock trimmed to day clock-out', adj.tech || '',
        adj.pianoTrimmed.map(function (t) { return (t.piano || t.serial) + ' ' + t.phase + ' (was ' + t.was + ')'; }).join('; ').slice(0, 300));
      return json_(adj);
    }
    if (req.action === 'voidclock') {
      var vd = voidClock_(req);
      if (vd.ok && !vd.already) logAct_(who, vd.voided ? 'Clock punch voided' : 'Clock void undone',
        vd.piano || vd.tech || '', (req.clock === 'pay' ? 'payroll' : 'piano') + ' row ' + req.row +
        (vd.voided ? (String(req.reason || '') ? ' \u2014 ' + String(req.reason).slice(0, 80) : '') : ' \u2014 restored'));
      return json_(vd);
    }
    if (req.action === 'clockfix') {
      var cfx = clockFixRequest_(req, who);
      if (cfx.ok) logAct_(who, 'Clock fix requested', req.serial || '(day clock)', String(req.note || '').slice(0, 120));
      return json_(cfx);
    }
    if (req.action === 'resolveclockfix') {
      return json_(resolveClockFix_(req, who));
    }
    if (req.action === 'clockfixtype') {
      return json_(setClockFixType_(req, who));
    }
    if (req.action === 'editclockfix') {
      return json_(editClockFix_(req, who));
    }
    if (req.action === 'setpaperwork') {
      var spw = setPaperwork_(req);
      if (spw.ok) logAct_(who, 'Paperwork', spw.summary || req.serial,
        req.kind + (req.url ? ' attached' : ' removed'));
      return json_(spw);
    }
    if (req.action === 'restoreproposal') {
      var rp = restoreProposal_(req);
      if (rp.ok) logAct_(who, 'Proposal restored', rp.week || '(week)',
        'history row ' + rp.from_row + ' → store, replacing ' + rp.replaced);
      return json_(rp);
    }
    if (req.action === 'saveproposal') {
      var svp = saveProposal_(req);
      if (svp.ok) logAct_(who, 'Schedule proposal saved', svp.week, 'awaiting review in Shop Manager');
      return json_(svp);
    }
    if (req.action === 'applyschedule') {
      var aps = applySchedule_(req);
      if (aps.ok) logAct_(who, 'Schedule APPLIED to tech calendars', aps.week,
        aps.results.map(function (r) {
          return r.tech + ':' + (r.events != null ? r.events : (r.skipped || r.error))
            + (r.offDays ? ' (skipped ' + r.offDays.map(function (o) { return o.day; }).join(', ') + ' — off on calendar)' : '');
        }).join(', '));
      return json_(aps);
    }
    // correct the date on one ACTIVITY LOG line (Mark 11/20: Meister 128210's
    // DHRT → Refinishing was recorded the day he changed the card, weeks late)
    if (req.action === 'phasefix') return json_(phaseFix_(req, who));   // Mark 12/4 (Lester 39753)
    if (req.action === 'setrush') return json_(setRush_(req, who));   // 🚀 rush fee (Mark 12/15, Steinway 37055)
    if (req.action === 'actlogdate') {
      return json_(actLogDate_(req, who));
    }
    if (req.action === 'schedrule') {
      var srl = addSchedRule_(req, who);
      if (srl.ok) logAct_(who, srl.deleted ? 'Scheduling rule retired' : srl.replaced ? 'Scheduling rule rewritten' : 'Scheduling rule added', '', String(srl.deleted ? srl.was : srl.rule).slice(0, 120));
      return json_(srl);
    }
    // read-only audit of the applied week / delete duplicate applied events
    if (req.action === 'settechcal') {
      var stc = setTechCal_(req);
      if (stc.ok) logAct_(who, 'Tech calendar mapped', stc.tech, (stc.previous || '(none)') + ' → ' + (stc.calendarId || '(blank)'));
      return json_(stc);
    }
    if (req.action === 'purgeschedule') {
      // Brigham 9/14 (approved in session): same gate as applyschedule — doPost already
      // requires team PIN / Google sign-in / secret; purge is the undo of apply
      var pg = scheduleCheck_({purge: true});
      if (pg.ok) logAct_(who, 'Schedule events PURGED from tech calendars', pg.week, pg.removed + ' proposal-applied events removed');
      return json_(pg);
    }
    if (req.action === 'checkschedule' || req.action === 'dedupeschedule') {
      var sc = scheduleCheck_({dedupe: req.action === 'dedupeschedule'});
      if (sc.ok && sc.dedupe) logAct_(who, 'Schedule duplicate events removed', sc.week,
        sc.techs.map(function (r) { return r.tech + ':' + (r.removed || 0); }).join(', '));
      return json_(sc);
    }
    if (req.action === 'setpayplan') {
      var spp = setPayPlan_(req);
      if (spp.ok) logAct_(who, 'Payment plan', spp.summary || req.serial, spp.plan || '(cleared)');
      return json_(spp);
    }
    if (req.action === 'dpstepsync') return json_(dpStepSync_(!!req.dryrun));
    if (req.action === 'setadminsteps') {
      var sas = setAdminSteps_(req);
      if (sas.ok) logAct_(who, 'Admin steps', sas.summary || req.serial, sas.steps || '(cleared)');
      return json_(sas);
    }
    if (req.action === 'paytrack') {
      var ptk = payTrack_(req);
      if (ptk.ok) logAct_(who, 'Payment tracker', ptk.summary || req.serial, ptk.what || '');
      return json_(ptk);
    }
    if (req.action === 'paymilestone') {
      var pms = payMilestone_(req);
      if (pms.ok && !pms.skipped) logAct_(who, 'Payment milestone email', req.summary || req.serial,
        pms.milestone + '% — emailed ' + (pms.emailed || ''));
      return json_(pms);
    }
    if (req.action === 'payrates') {   // owners only — hourly rates for the job-costing dollars (Brigham 10/20)
      var pg = req._g;
      if (!(pg && pg.email && OWNER_EMAILS.indexOf(String(pg.email).toLowerCase()) >= 0)) return json_({error: 'Pay rates are for owners only (Google sign-in required).'});
      return json_(payRates_());
    }
    if (req.action === 'addupdate') {
      return json_(appUpdateAdd_(req, who));
    }
    if (req.action === 'shareupdates') {
      var shu = shareUpdates_(req, who);
      if (shu.ok) logAct_(who, 'App updates texted', shu.audience, shu.updates + ' updates to ' + shu.sent + ' people');
      return json_(shu);
    }
    // one-time: "<Name> out" events for time off approved BEFORE 11/2 (Mark 11/2) —
    // every approved request ending today or later; dry:true lists them only
    if (req.action === 'timeoffcalbackfill') {
      var tb = timeOffSheet_(), tbLast = tb.getLastRow(), tbOut = [];
      var tbToday = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
      var tbD = function (x) { return (x instanceof Date) ? Utilities.formatDate(x, 'America/Denver', 'yyyy-MM-dd') : String(x || ''); };
      var tbShown = tbLast >= 2 ? tb.getRange(2, 5, tbLast - 1, 1).getDisplayValues() : [];
      if (tbLast >= 2) tb.getRange(2, 1, tbLast - 1, 7).getValues().forEach(function (v, i) {
        if (!v[1] || !/^approved/i.test(String(v[6] || ''))) return;
        v[4] = (tbShown[i] && tbShown[i][0]) || v[4];   // Times as typed (Mark 11/18)
        var s0 = tbD(v[2]), e0 = tbD(v[3]) || s0;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s0) || e0 < tbToday) return;
        var by = (/approved by (\S+)/i.exec(String(v[6])) || [])[1] || 'a manager';
        var item = {row: i + 2, who: String(v[1]), start: s0, end: e0, times: String(v[4] || '')};
        if (!req.dry) { try { item.result = timeOffCalEvent_(String(v[1]), s0, e0, String(v[4] || ''), by); } catch (eB) { item.result = {error: String(eB && eB.message || eB)}; } }
        tbOut.push(item);
      });
      if (!req.dry) logAct_(who, 'Time off calendar back-fill', '', tbOut.length + ' approved request(s)');
      return json_({ok: true, dry: !!req.dry, items: tbOut});
    }
    if (req.action === 'timeoffstatus') {
      var tos = timeOffStatus_(req, who);
      if (tos.ok) logAct_(who, 'Time off ' + (String(tos.status).indexOf('approved') === 0 ? 'APPROVED ✅'
        : String(tos.status).indexOf('duplicate') === 0 ? 'copy archived ⧉' : 'DENIED ❌'), tos.tech, tos.span);
      return json_(tos);
    }
    if (req.action === 'reimburse') {   // 💸 reimbursement request (Melissa 9/24, 092426terry55)
      var rb = reimburseAdd_(req, who);
      if (rb.ok && !rb.duplicate) logAct_(who, 'Reimbursement request', rb.tech, rb.type + ' $' + rb.amount + (rb.note ? ' — ' + rb.note : ''));
      return json_(rb);
    }
    // a person's OWN request: edit while it waits, or withdraw it (Mark 12/3)
    if (req.action === 'timeoffmine') {
      var tom = timeOffMine_(req, who);
      if (tom.ok && !tom.already && !tom.unchanged) logAct_(who, tom.withdrawn ? 'Time off withdrawn' : 'Time off request changed', tom.tech,
        tom.withdrawn ? tom.span + (tom.wasApproved ? ' (was approved)' : '') : (tom.was + ' → ' + tom.span));
      return json_(tom);
    }
    if (req.action === 'timeoff') {
      var toa = timeOffAdd_(req, who);
      if (toa.ok && !toa.duplicate) logAct_(who, 'Time off requested', toa.tech,
        toa.start + (toa.end !== toa.start ? ' → ' + toa.end : ''));
      return json_(toa);
    }
    if (req.action === 'trainreq') {
      var trq = trainReqAdd_(req, who);
      if (trq.ok && !trq.duplicate) logAct_(who, 'Training requested', trq.tech, trq.topic);
      return json_(trq);
    }
    if (req.action === 'shoprosterset') {
      var srs = shopRosterSet_(String(req.tech || ''), String(req.status || 'active'));
      if (srs.ok) logAct_(who, 'Roster ' + srs.status, srs.tech, 'Shop Board roster override');
      return json_(srs);
    }
    if (req.action === 'setrefinish') return json_(setRefinish_(req, who));
    if (req.action === 'setcolor') {
      var scl = setColor_(req);
      if (scl.ok) logAct_(who, 'Color ' + (req.which === 'final' ? 'FINAL approved' : 'first pick'),
        scl.summary || req.serial, scl.value || '(cleared)');
      return json_(scl);
    }
    if (req.action === 'phasenote') {
      var pn = phaseNote_(req, who);
      if (pn.ok) logAct_(who, 'Phase note', pn.summary || req.serial,
        String(req.phase || '') + ': ' + String(req.note || '').slice(0, 120));
      return json_(pn);
    }
    // 🎹 phase not advanced (Mark 12/2): the reason a tech gave at day clock-out for
    // leaving today's finished calendar tuning in its phase. Activity Log only —
    // nothing is written to the piano's row or card.
    if (req.action === 'phaseskip') {
      var psSer = String(req.serial || '').trim(), psWhy = String(req.reason || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!psSer || !psWhy) return json_({error: 'serial and reason required'});
      var psName = String(req.summary || '').trim().slice(0, 80);
      if (psName.indexOf(psSer) < 0) psName = psSer;   // the history view matches on the serial
      logAct_(who, 'Phase not advanced', psName, String(req.phase || '').slice(0, 40) + ': ' + psWhy);
      return json_({ok: true});
    }
    if (req.action === 'setbenchnote') {
      return json_(setBenchNote_(req, who));
    }
    if (req.action === 'setbench') {
      return json_(setBench_(req, who));
    }
    if (req.action === 'platehwmigrate') {   // one-time, 11/18 — key-gated like the other admin fixes
      if (String(req.pin || '').toLowerCase() !== 'pianoman' && req.pin !== TEAM_PIN) return json_({error: 'unauthorized'});
      var phm = plateHwMigrate_(!!req.dryrun);
      if (phm.ok && !req.dryrun && phm.changed) logAct_(who, 'Plate screws statuses converted', phm.changed + ' pianos', JSON.stringify(phm.counts).slice(0, 200));
      return json_(phm);
    }
    if (req.action === 'setplatehw') {
      // one action, two card fields (Walter 10/16): the STATUS dropdown sends
      // plateHwStatus, the hardware LOCATION box sends value. Two functions
      // were both named setPlateHw_, so the later (status) one silently won
      // and every location save went to the status column.
      // Visible hardware (pedals, hinges, cabinet hardware) has its own status since 11/18 (Mark)
      if (req.visibleHwStatus != null) {
        var vhw = setHwStatus_(req, 'VISIBLE HARDWARE STATUS', VISIBLE_HW_STATUSES, req.visibleHwStatus, VISIBLE_HW_MIGRATE);
        if (vhw.ok && !vhw.skipped) logAct_(who, 'Visible hardware', vhw.summary || req.serial, vhw.status || '(cleared)');
        if (vhw.ok) vhw.visibleHwStatus = vhw.status;
        // 12/18 (Mark): the old Task Status tab follows the card's status, both ways
        if (vhw.ok && !vhw.skipped) {
          try { vhw.taskStatus = hwTaskSync_(req.serial, 'visible', vhw.status, who); } catch (eT) { vhw.taskStatus = 'not synced: ' + eT; }
        }
        return json_(vhw);
      }
      if (req.plateHwStatus != null) {
        // 🪞 plate SCREWS buffing status (Korban 9/11, request 091126greenhalgh06; "Plate screws" since 11/18)
        var phw = setPlateHw_(req);
        if (phw.ok && !phw.skipped) logAct_(who, 'Plate screws', phw.summary || req.serial, phw.plateHwStatus || '(cleared)');
        if (phw.ok && !phw.skipped) {
          try { phw.taskStatus = hwTaskSync_(req.serial, 'screws', phw.plateHwStatus, who); } catch (eT) { phw.taskStatus = 'not synced: ' + eT; }
        }
        return json_(phw);
      }
      return json_(setPlateHwLoc_(req, who));
    }
    if (req.action === 'setplatetemp') {
      // ⚙️ temp plate spot (Brigham 9/4): oversized plates that don't fit the
      // storage slats get a free-text spot; condition rides PLATE STATUS
      return json_(setPlateTemp_(req, who));
    }
    if (req.action === 'setkeystatus') {
      return json_(setKeyStatus_(req, who));
    }
    if (req.action === 'settaskcell') {
      return json_(setTaskCell_(req, who));
    }
    if (req.action === 'setimportant') {
      return json_(setImportant_(req, who));
    }
    if (req.action === 'tagprinted') {
      var tp = tagPrinted_(req, who);
      if (tp.ok && tp.row && String(req.kind || 'tag') !== 'bench') {
        // owner update (10/28): the FIRST shop tag = the piano has arrived and has its map space
        try {
          var tfs = ownerFacts_(pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID)), tp.row);
          var tou = ownerUpdate_('arrived', {serial: String(req.serial || ''), summary: tfs.summary || tp.summary, owner: tfs.owner, clientReports: tfs.clientReports, location: tfs.location,
            status: tfs.status, adminSteps: tfs.adminSteps, tagSnapshot: tfs.tagSnapshot || String(req.snapshot || ''), entered: tfs.entered, by: who});
          tp.ownerUpdate = tou;
          if (/^queued/.test(tou)) logAct_(who, 'Owner update drafted', tp.summary || req.serial, 'arrived (' + tou + ')');
        } catch (eT) {}
      }
      return json_(tp);
    }
    if (req.action === 'pianonote') {
      return json_(pianoNote_(req, who));
    }
    if (req.action === 'setcrmid') {
      // CRM CLIENT ID header col (auto-created): the CRM is the client master (Brigham 9/26);
      // the Client Portal writes this so the owner cell is linked to one CRM client.
      var ciSh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
      var ciF = findPiano_(ciSh, req.serial, req.row);
      if (ciF.error) return json_(ciF);
      var ciCol = pianoCol_(ciSh, 'CRM CLIENT ID');
      var ciVal = String(req.value == null ? '' : req.value).trim();
      ciSh.getRange(ciF.row, ciCol).setValue(ciVal);
      logAct_(who, 'CRM client id', ciF.summary || req.serial, ciVal || '(cleared)');
      return json_({ok: true, row: ciF.row, summary: ciF.summary, crmClientId: ciVal});
    }
    if (req.action === 'setcardfield') {
      // 🎨 plating finish / keytop material (Melissa 9/16, request 091626terry44)
      var cfd = setCardField_(req);
      if (cfd.ok) logAct_(who, cfd.label, cfd.summary || req.serial, cfd.value || '(cleared)');
      return json_(cfd);
    }
    if (req.action === 'setplatestatus') {
      var pls = setPlateStatus_(req);
      if (pls.ok) logAct_(who, 'Plate status', pls.summary || req.serial, pls.plateStatus || '(cleared)');
      return json_(pls);
    }
    if (req.action === 'setcabinetry') {
      var cb2 = setCabinetry_(req);
      if (cb2.ok) logAct_(who, 'Cabinetry location', cb2.summary || req.serial,
        cb2.cabinetry || '(cleared)');
      return json_(cb2);
    }
    if (req.action === 'setclientreports') {
      var cr = setClientReports_(req);
      if (cr.ok) logAct_(who, 'Client reports ' + (req.enabled ? 'ON' : 'OFF'),
        cr.summary || req.serial, '');
      return json_(cr);
    }
    if (req.action === 'settrack') {
      var tk = setTrack_(req);
      if (tk.ok) logAct_(who, 'Track change', tk.summary || req.serial,
        (tk.previous || '(none)') + ' → ' + (tk.track || '(none)'));
      return json_(tk);
    }
    if (req.action === 'cardmedia') {
      return json_(cardMedia_(req, who));
    }
    if (req.action === 'handbookpatch') return json_(handbookPatch_(req, who));
    // open (or create) the piano's Before / After / Progress / Social Video folder — the
    // video buttons on a computer, where there is no camera to record with (Brigham 11/10)
    if (req.action === 'videofolder') return json_(videoFolder_(req));
    if (req.action === 'videosession') return json_(videoSession_(req, who));
    if (req.action === 'videodone') {
      var vd = videoDone_(req, who);
      var vk = videoKind_(req.kind);
      if (vd.ok && (vk === 'before' || vk === 'after' || vk === 'progress')) {
        // owner update (10/28): before / after / progress videos go to the client
        try {
          var vsh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
          var vf = findPiano_(vsh, req.serial, req.row);
          if (!vf.error) {
            var vfs = ownerFacts_(vsh, vf.row);
            var vou = ownerUpdate_('video', {serial: String(req.serial || ''), summary: vfs.summary || vf.summary, owner: vfs.owner, clientReports: vfs.clientReports, kind: vk,
              fileId: String(req.fileId || ''), name: vd.name, mb: vd.mb, link: vd.link, note: String(req.note || ''), by: who});
            vd.ownerUpdate = vou;
            if (/^queued/.test(vou)) logAct_(who, 'Owner update drafted', vfs.summary || req.serial, vk + ' video (' + vou + ')');
          }
        } catch (eV) {}
      }
      return json_(vd);
    }
    if (req.action === 'videothumb') return json_(videoThumb_(req, who));
    if (req.action === 'mediarepair') {
      return json_(mediaRepair_(req, who));
    }
    // ⚡ fast photo path (Mark 10/5, 100526hales48): the phone PUTs the JPEG
    // straight to Drive, the bridge only opens the session and logs the file
    if (req.action === 'photowarm') {   // tapping a photo button pre-resolves the folder while the camera is up
      var pw = photoTarget_(req);
      return json_(pw.error ? {ok: false, error: pw.error} : {ok: true, cached: pw.cached, summary: pw.summary});
    }
    if (req.action === 'photosession') return json_(photoSession_(req, who));
    // 🗂 computer photo gates (Mark 11/4, 110426hales71): list the piano's Tech
    // folder photos, then file the one picked against the step — no copy made
    if (req.action === 'techphotos') return json_(techPhotos_(req));
    if (req.action === 'techwarm') return json_(techWarm_(req));
    if (req.action === 'photopick') {
      var pk = photoPick_(req, who);
      if (pk.saved) logAct_(who, 'Progress photo', pk.summary || req.serial,
        (req.stage || '(no phase)') + ' → ' + pk.name + ' (picked from the Tech folder)');
      return json_(pk);
    }
    if (req.action === 'photodone') {
      var pd = photoDone_(req, who);
      if (pd.saved) logAct_(who,
        req.kind === 'before' ? 'Before photo' : req.kind === 'after' ? 'After photo' : req.kind === 'social' ? 'Social photo' : 'Progress photo',
        pd.summary || req.serial, (req.stage || '(no phase)') + ' → ' + pd.name);
      return json_(pd);
    }
    if (req.action === 'phototrash') {
      var ptr = photoTrash_(req);
      if (ptr.ok && !ptr.already) logAct_(who, 'Photo retaken', ptr.summary || req.serial,
        (req.stage || '') + ' — old ' + ptr.name + ' moved to Drive trash');
      return json_(ptr);
    }
    if (req.action === 'photo') {
      var pt = savePhoto_(req, who);
      if (pt.saved) logAct_(who,
        req.kind === 'before' ? 'Before photo' : req.kind === 'after' ? 'After photo' : req.kind === 'social' ? 'Social photo' : 'Progress photo',
        pt.summary || req.serial, (req.stage || '(no phase)') + ' → ' + pt.name);
      return json_(pt);
    }
    if (req.action === 'queue') {
      var qm = queueMove_(req);
      if (qm.ok && qm.moved) logAct_(who, 'Queue change', qm.summary || req.serial,
        (req.from_pos && req.to_pos)
          ? 'queue #' + req.from_pos + ' → #' + req.to_pos
          : 'moved ' + (req.where === 'after' ? 'after' : 'before') + ' s/n ' + req.anchor_serial);
      return json_(qm);
    }
    var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
    var last = sh.getLastRow();
    var serials = sh.getRange(1, 3, last, 1).getValues();  // col C
    var owners = sh.getRange(1, 2, last, 1).getValues();   // col B (SOLD divider)
    var soldRow = last + 1;
    for (var i = 0; i < last; i++) {
      if (String(owners[i][0] || '').trim().toUpperCase() === 'SOLD'
          && !String(serials[i][0] || '').trim()) { soldRow = i + 1; break; }
    }
    var want = String(req.serial || '').trim().toLowerCase();
    if (!want) return json_({error: 'serial required'});
    var matches = [];
    for (var r = 1; r < soldRow; r++) {
      if (String(serials[r - 1][0] || '').trim().toLowerCase() === want) matches.push(r);
    }
    if (!matches.length) return json_({error: 'serial not found above the SOLD section'});
    // same guard as findPiano_ (Curtis 9/7): the app's row is only trusted
    // when that row really holds this serial — a stale row must never move
    // a different piano
    var reqRow = Number(req.row);
    var rowOk = reqRow >= 1 && reqRow <= last
      && String(serials[reqRow - 1][0] || '').trim().toLowerCase() === want;
    if (matches.length > 1 && !rowOk) {
      return json_({error: 'multiple active rows share this serial', rows: matches});
    }
    var row = rowOk ? reqRow : matches[0];
    var summary = String(sh.getRange(row, 4).getValue() || '');
    var current = String(sh.getRange(row, 21).getValue() || '');
    if (req.action === 'move' && req.newLocation != null && String(req.newLocation).trim()) {
      var dest = String(req.newLocation).trim();
      // a queued re-send (Walter 10/6): the relay worker replays a move whose
      // first attempt timed out — usually it HAD landed (Mark's four moves
      // that morning were each re-sent 2-3x as "47 → 47"). Never let a late
      // copy undo a newer move: already there → no-op (no write, no bump,
      // no log line); moved since it was queued → skipped as stale.
      if (req.replayOf) {
        if (current.toLowerCase() === dest.toLowerCase()) {
          return json_({ok: true, moved: true, noop: true, replay: true, row: row,
                        summary: summary, previous: current, location: current, bumped: []});
        }
        var since = locChangedSince_(summary, req.serial, req.queuedAt);
        if (since) {
          return json_({ok: true, moved: false, stale: true, replay: true, row: row,
                        summary: summary, location: current,
                        reason: 'not applied — the piano was moved after this was queued (' + since + ')'});
        }
      }
      sh.getRange(row, 21).setValue(dest);
      logAct_(who, 'Moved', summary || req.serial,
        (current || '(blank)') + ' → ' + dest);
      // one piano per spot: whoever was already there gets bumped to the
      // attic (newest assignment is the accurate one)
      var bumped = bumpOthers_(sh, dest, row);
      bumped.forEach(function (b) {
        logAct_(who, 'Bumped to attic', b.summary,
          'spot ' + dest + ' reassigned; awaiting a new spot');
      });
      return json_({ok: true, moved: true, row: row, summary: summary,
                    previous: current, location: dest, bumped: bumped});
    }
    return json_({ok: true, row: row, summary: summary, location: current});
  } catch (err) {
    return json_({error: String(err)});
  }
}

/* ---------- progress photos (one-tap capture from the Store Map) ---------- */
// Save a phone photo into the piano's existing "Tech" Drive subfolder, named
// by serial + current phase + date, and record it on the PHOTO LOG tab so
// client-update drafts can pull "photos for this stage" later.
/* 🎬 task-board card media (Brigham 8/28): videos are too big for the
 * Netlify blob store, so they land in Drive under "Task Board Media" and
 * the share link goes back to become a card note. ~30MB raw ceiling
 * (base64 inflates ≈33% against Apps Script's 50MB POST cap). */
function cardMedia_(req, who) {
  if (!req.data) return {error: 'no media data'};
  var root = DriveApp.getFolderById(PHOTOS_ROOT_ID);
  var it = root.getFoldersByName('Task Board Media');
  var folder = it.hasNext() ? it.next() : root.createFolder('Task Board Media');
  var mime = String(req.mime || 'video/mp4');
  var ext = /webm/.test(mime) ? '.webm' : /quicktime|\/mov/.test(mime) ? '.mov'
    : /image\/png/.test(mime) ? '.png' : /image/.test(mime) ? '.jpg' : '.mp4';
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var name = 'card-' + String(req.cardId || 'x').slice(0, 30) + '__' + day
    + '__' + Math.floor(Math.random() * 1e4) + ext;
  // 📎 a file from the card's paperclip (Melissa 10/21): keep its own name and
  // extension (a PDF saved as .mp4 would not open)
  var orig = String(req.fileName || '').replace(/[\\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (orig) name = 'card-' + String(req.cardId || 'x').slice(0, 30) + '__' + day + '__' + orig;
  var file = folder.createFile(Utilities.newBlob(
    Utilities.base64Decode(String(req.data)), mime, name));
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  logAct_(who, 'Card media', String(req.cardId || ''), name);
  return {ok: true, url: file.getUrl(), name: name};
}
/* The folder a photo of this kind files into — shared by savePhoto_ (base64
 * path) and photoSession_ (direct-to-Drive path). */
function photoFolderFor_(sh, row, serial, kind) {
  if (kind === 'before-edited' || kind === 'after-edited') return editedFolderFor_(sh, row, serial, kind.replace('-edited', ''));
  if (kind === 'before' || kind === 'after') return mediaFolderFor_(sh, row, serial, kind);
  if (kind === 'paperwork') return paperworkFolderFor_(sh, row, serial);
  if (kind === 'social') return socialPhotoFolderFor_(sh, row, serial);
  return techFolderFor_(sh, row, serial);
}
function photoName_(serial, stage, mime) {
  // serial__stage__day__HHmmss — unique without listing the folder (the base64
  // path counts files instead; listing a big Tech folder was seconds of the wait)
  var stageSlug = String(stage || '').replace(/[^\w &-]+/g, '').trim().replace(/\s+/g, '-') || 'no-phase';
  var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd__HHmmss');
  return serial + '__' + stageSlug + '__' + stamp + (String(mime || '') === 'image/png' ? '.png' : '.jpg');
}
/* Where the time went (measured 10/22: 7–13 s of server time per call): opening
 * the Piano Log, finding the row, walking Drive to the piano's folder. The
 * folder for (serial, kind) and the piano's summary are cached 6 h, so a
 * repeat photo of the same piano skips the sheet and the Drive walk entirely. */
function photoTarget_(req) {
  var serial = String(req.serial || '').trim();
  var kind = String(req.kind || 'tech').toLowerCase();
  var cache = CacheService.getScriptCache();
  var ck = 'pfold_' + kind + '_' + serial;
  if (serial && !req.noCache) {
    var hit = cache.get(ck);
    if (hit) {
      try {
        var cv = JSON.parse(hit);
        var fcached = DriveApp.getFolderById(cv.id);
        return {folder: fcached, summary: cv.summary || '', row: cv.row || null, serial: serial, kind: kind, cached: true};
      } catch (eC) { /* folder gone — fall through and look again */ }
    }
  }
  // ⚡ Tech folders (Mark 11/5): the first lookup of a piano's Tech folder
  // opens the whole Piano Log and searches Drive (~8 s); the 6-hour cache
  // above made that the norm for the first photo of every piano every day.
  // The folder id is also kept 30 days in User Properties (tech/progress
  // only — the folder never moves; trashed or expired → look again). NOT
  // Script Properties: every request loads all of those at boot.
  var techKind = (kind === 'tech' || kind === 'progress');
  var props = null, pk = 'pf_tech_' + serial;
  if (serial && techKind) {
    try {
      props = PropertiesService.getUserProperties();   // web app runs as the deployer → one shared store
      var ph = props.getProperty(pk);
      if (ph) {
        var pv = JSON.parse(ph);
        if (Date.now() - (pv.at || 0) < 30 * 86400000) {
          var fp = DriveApp.getFolderById(pv.id);
          if (!fp.isTrashed()) {
            var prow = Number(req.row) || pv.row || null;
            try { cache.put(ck, JSON.stringify({id: pv.id, summary: pv.summary || '', row: prow}), 21600); } catch (eP0) {}
            return {folder: fp, summary: pv.summary || '', row: prow, serial: serial, kind: kind, cached: true};
          }
        }
      }
    } catch (eK) { /* look it up the long way */ }
  }
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var sh = pianoSheet_(ss);
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return {error: found.error};
  var folder = photoFolderFor_(sh, found.row, serial, kind);
  if (!folder) return {error: 'no Drive folder found for this piano — add its link to the Main Folder column in the Piano Log'};
  if (serial) { try { cache.put(ck, JSON.stringify({id: folder.getId(), summary: found.summary || '', row: found.row}), 21600); } catch (eP) {} }
  if (props) { try { props.setProperty(pk, JSON.stringify({id: folder.getId(), summary: String(found.summary || '').slice(0, 80), row: found.row, at: Date.now()})); } catch (eS) {} }
  return {folder: folder, summary: found.summary || '', row: found.row, location: found.location || '', serial: serial, kind: kind, cached: false};
}
/* 🗂 Pick a gate photo from the Tech folder (Mark 11/4, 110426hales71): on a
 * computer the keytop and phase-advance photo gates can use a photo already
 * in the piano's Tech folder (shot on a phone earlier). Any age (Mark: "B").
 * techPhotos_ lists the images newest first; photoPick_ only accepts a file
 * that really sits in THIS piano's Tech folder, then logs it through
 * photoDone_ like a fresh upload (PHOTO LOG row with the step's stage). */
function techPhotos_(req) {
  var tg = photoTarget_({serial: req.serial, row: req.row, kind: 'tech'});
  if (tg.error) return {error: tg.error};
  var out = [], it = tg.folder.getFiles();
  while (it.hasNext()) {
    var f = it.next();
    if (String(f.getMimeType()).indexOf('image/') !== 0) continue;
    out.push({id: f.getId(), name: f.getName(), when: f.getDateCreated().toISOString()});
  }
  out.sort(function (a, b) { return a.when < b.when ? 1 : a.when > b.when ? -1 : 0; });
  return {ok: true, folderUrl: tg.folder.getUrl(), total: out.length, photos: out.slice(0, 150)};
}
/* ⚡ one-time warm-up (Mark 11/5): resolve the Tech folder of each listed
 * piano so its 30-day memory is filled before anyone clicks. Skips the
 * 6-hour cache so the 30-day entry really gets written. Stops at ~4.5 min
 * and returns what is left for the next call. */
function techWarm_(req) {
  var items = (req.items || []).slice(0, 400), t0 = Date.now(), done = [], errors = [], i = 0;
  for (; i < items.length; i++) {
    if (Date.now() - t0 > 270000) break;
    var it = items[i] || {};
    try {
      var tg = photoTarget_({serial: String(it.serial || ''), row: it.row, kind: 'tech', noCache: true});
      if (tg.error) errors.push({serial: it.serial, error: String(tg.error).slice(0, 120)});
      else done.push(String(it.serial));
    } catch (e) { errors.push({serial: it.serial, error: String(e).slice(0, 120)}); }
  }
  return {ok: true, done: done.length, errors: errors, left: items.slice(i)};
}
function photoPick_(req, who) {
  var tg = photoTarget_({serial: req.serial, row: req.row, kind: 'tech'});
  if (tg.error) return {error: tg.error};
  var file;
  try { file = DriveApp.getFileById(String(req.fileId || '')); } catch (e) { return {error: 'photo not found in Drive'}; }
  if (String(file.getMimeType()).indexOf('image/') !== 0) return {error: 'that file is not a photo'};
  var inFolder = false, ps = file.getParents(), fid = tg.folder.getId();
  while (ps.hasNext()) { if (ps.next().getId() === fid) { inFolder = true; break; } }
  if (!inFolder) return {error: 'that photo is not in this piano\u2019s Tech folder'};
  return photoDone_({serial: tg.serial, row: tg.row, summary: tg.summary, kind: 'progress',
                     stage: String(req.stage || '').slice(0, 80), fileId: file.getId(), folderId: fid}, who);
}
/* ⚡ Direct-to-Drive photo (Mark 10/5, 100526hales48): like videos, the phone
 * uploads the JPEG bytes to Google itself. photosession picks the folder and
 * file name and opens a resumable upload; photodone logs the finished file
 * (PHOTO LOG row, share, before/after + social emails) exactly like the
 * base64 path. The app falls back to action 'photo' when either step fails. */
function photoSession_(req, who) {
  var tg = photoTarget_(req);
  if (tg.error) return {error: tg.error};
  var folder = tg.folder, serial = tg.serial, kind = tg.kind;
  var name = photoName_(serial, req.stage, req.mime);
  var resp = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink,size', {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
              'X-Upload-Content-Type': String(req.mime || 'image/jpeg'),
              'X-Upload-Content-Length': String(Number(req.size) || 0),
              Origin: APP_URL},
    payload: JSON.stringify({name: name, parents: [folder.getId()]})});
  var code = resp.getResponseCode();
  var hdrs = resp.getAllHeaders();
  var loc = hdrs['Location'] || hdrs['location'];
  if (code !== 200 || !loc) return {error: 'Drive would not open an upload (' + code + ')'};
  return {ok: true, sessionUrl: String(loc), name: name, folderId: folder.getId(), folderUrl: folder.getUrl(),
          row: tg.row, summary: tg.summary, kind: kind, cached: tg.cached};
}
function photoDone_(req, who) {
  var file;
  try { file = DriveApp.getFileById(String(req.fileId || '')); } catch (e) { return {error: 'uploaded photo not found in Drive'}; }
  var serial = String(req.serial || '').trim();
  var kind = String(req.kind || 'tech').toLowerCase();
  // the session already resolved the piano — reuse what the app sends back
  var found = {summary: String(req.summary || ''), row: Number(req.row) || null, location: ''};
  if (!found.summary) {
    var tg = photoTarget_(req);
    if (tg.error) return {error: tg.error};
    found = {summary: tg.summary, row: tg.row, location: tg.location || ''};
  }
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var folder = null;
  try { if (req.folderId) folder = DriveApp.getFolderById(String(req.folderId)); } catch (eF) {}
  if (!folder) { var parents = file.getParents(); folder = parents.hasNext() ? parents.next() : null; }
  var note = String(req.note || '').trim().slice(0, 400);
  if (note) { try { file.setDescription(note); } catch (eD) {} }
  var log = ss.getSheetByName(PHOTO_LOG_TAB);
  if (!log) {
    log = ss.insertSheet(PHOTO_LOG_TAB, ss.getSheets().length);
    log.appendRow(['When', 'Serial', 'Piano', 'Stage', 'By', 'File', 'Link']);
    log.setFrozenRows(1);
  }
  log.appendRow([new Date(), serial, found.summary || '', String(req.stage || ''), who, file.getName(), file.getUrl(), note]);
  if (req.share || kind === 'before-edited' || kind === 'after-edited') { try { shareAnyoneWithLink_(file.getId()); } catch (e2) {} }
  if ((kind === 'before' || kind === 'after') && folder) notifyBaPhoto_(kind, serial, found, folder, who, req.stage);
  if (kind === 'social' && folder) notifySocial_('photo', serial, found, folder, who, note, file.getUrl());
  return {ok: true, saved: true, name: file.getName(), link: file.getUrl(), id: file.getId(),
          folder: folder ? folder.getName() : '', folderUrl: folder ? folder.getUrl() : '', summary: found.summary};
}
/* ↻ Shot-list retake (Melissa 9/25, 092526terry60): the review screen at the
 * end of the 13-shot list lets the photographer retake one shot; the new
 * photo uploads first, then the one it replaces comes here. Only a wizard
 * shot of THIS piano (file named <serial>__Before-S04…/After-S04…) taken in
 * the last 12 hours can be removed; it goes to Drive's trash (recoverable for
 * 30 days, never deleted outright) and its PHOTO LOG row is cleared so the
 * shot list and the Media columns don't count it. */
function photoTrash_(req) {
  var serial = String(req.serial || '').trim();
  var id = String(req.fileId || '').trim();
  if (!serial || !/^[-\w]{10,}$/.test(id)) return {error: 'serial and photo id required'};
  var file;
  try { file = DriveApp.getFileById(id); } catch (e) { return {error: 'photo not found in Drive'}; }
  var name = file.getName();
  if (name.indexOf(serial + '__') !== 0 || !/__(Before|After)-S\d{2}/.test(name)) {
    return {error: 'only a shot-list photo of this piano can be replaced'};
  }
  if (Date.now() - file.getDateCreated().getTime() > 12 * 3600000) {
    return {error: 'that photo is older than today\u2019s session — remove it in Drive instead'};
  }
  var summary = '';
  var log = SpreadsheetApp.openById(PIANO_LOG_ID).getSheetByName(PHOTO_LOG_TAB);
  if (log && log.getLastRow() >= 2) {
    var from = Math.max(2, log.getLastRow() - 400);
    var vals = log.getRange(from, 1, log.getLastRow() - from + 1, 7).getValues();
    for (var i = vals.length - 1; i >= 0; i--) {
      if (String(vals[i][6] || '').indexOf(id) < 0) continue;
      summary = summary || String(vals[i][2] || '');
      log.deleteRow(from + i);
    }
  }
  if (file.isTrashed()) return {ok: true, already: true, name: name, summary: summary};
  file.setTrashed(true);
  return {ok: true, trashed: true, name: name, summary: summary};
}
function savePhoto_(req, who) {
  if (!req.data) return {error: 'no image data'};
  // one upload id = one file (Alisa 10/5): the app retries a photo post when
  // Google answers with its error page, and the first post had usually
  // landed — Melissa's After shots of Lester 66823 came through 2–3× each
  var upId = String(req.uploadId || '').trim();
  var upCache = upId ? CacheService.getScriptCache() : null;
  if (upCache) {
    var prevUp = upCache.get('up_' + upId);
    if (prevUp) { try { var pj = JSON.parse(prevUp); pj.duplicate = true; return pj; } catch (eU) {} }
  }
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var sh = pianoSheet_(ss);
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var serial = String(req.serial || '').trim();
  var kind = String(req.kind || 'tech').toLowerCase();   // tech | before | after | before-edited | after-edited
  var tech;
  if (kind === 'before-edited' || kind === 'after-edited') {
    // Stage 1 photo editing (Alisa 9/11, request 091126miller02): finished
    // edits live in an "Edited" subfolder inside the Before / After folder
    tech = editedFolderFor_(sh, found.row, serial, kind.replace('-edited', ''));
  } else if (kind === 'before' || kind === 'after') {
    tech = mediaFolderFor_(sh, found.row, serial, kind);
  } else if (kind === 'paperwork') {
    tech = paperworkFolderFor_(sh, found.row, serial);
  } else if (kind === 'social') {
    tech = socialPhotoFolderFor_(sh, found.row, serial);
  } else {
    tech = techFolderFor_(sh, found.row, serial);
  }
  if (!tech) return {error: 'no Drive folder found for this piano — add its link to the Main Folder column in the Piano Log'};

  var stageSlug = String(req.stage || '').replace(/[^\w &-]+/g, '').trim()
                    .replace(/\s+/g, '-') || 'no-phase';
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var prefix = serial + '__' + stageSlug + '__' + day;
  var n = 1, it = tech.getFiles();
  while (it.hasNext()) { if (it.next().getName().indexOf(prefix) === 0) n++; }
  var name = prefix + '__' + n + (String(req.mime || '') === 'image/png' ? '.png' : '.jpg');

  var blob = Utilities.newBlob(Utilities.base64Decode(String(req.data)),
                               String(req.mime || 'image/jpeg'), name);
  var file = tech.createFile(blob);
  var note = String(req.note || '').trim().slice(0, 400);
  if (note) { try { file.setDescription(note); } catch (eD) {} }

  var log = ss.getSheetByName(PHOTO_LOG_TAB);
  if (!log) {
    log = ss.insertSheet(PHOTO_LOG_TAB, ss.getSheets().length);   // LAST tab — the apps read the first tab's CSV
    log.appendRow(['When', 'Serial', 'Piano', 'Stage', 'By', 'File', 'Link']);
    log.setFrozenRows(1);
  }
  log.appendRow([new Date(), serial, found.summary || '', String(req.stage || ''),
                 who, name, file.getUrl(), note]);
  // wizard shots ask to be link-readable so the app can show the Before
  // thumbnail as a ghost while shooting the matching After
  if (req.share) { try { shareAnyoneWithLink_(file.getId()); } catch (e2) {} }
  if (kind === 'before' || kind === 'after') notifyBaPhoto_(kind, serial, found, tech, who, req.stage);
  if (kind === 'social') notifySocial_('photo', serial, found, tech, who, note, file.getUrl());
  if (kind === 'before-edited' || kind === 'after-edited') { try { shareAnyoneWithLink_(file.getId()); } catch (e3) {} }
  var resultUp = {ok: true, saved: true, name: name, link: file.getUrl(),
          id: file.getId(), folder: tech.getName(), folderUrl: tech.getUrl(), summary: found.summary};
  if (upCache) { try { upCache.put('up_' + upId, JSON.stringify(resultUp), 21600); } catch (eU2) {} }
  return resultUp;
}

/* 📸 Before/After photo email (Alisa 9/11, request 091126miller01): the
 * first Before or After shot saved for a piano emails Alisa + Marcus with
 * the folder link. Further shots of the same piano+kind within 45 minutes
 * fold into that one email (CacheService debounce) — a 10-shot wizard run
 * is one message, not ten. Never blocks the save. */
var BA_PHOTO_TO = 'alisa@brighamlarsonpianos.com,marcus@brighamlarsonpianos.com';
function notifyBaPhoto_(kind, serial, found, folder, who, stage) {
  try {
    var cache = CacheService.getScriptCache();
    var ck = 'bamail_' + kind + '_' + serial;
    if (cache.get(ck)) return;
    cache.put(ck, '1', 2700);
    var label = kind === 'before' ? 'Before' : 'After';
    var piano = found.summary || ('SN ' + serial);
    var when = Utilities.formatDate(new Date(), 'America/Denver', 'EEE MMM d, h:mm a');
    var folderUrl = folder.getUrl();
    var logUrl = 'https://pianologapp.netlify.app/#piano=' + encodeURIComponent(serial);
    var byLine = (who || 'the team') + ' · ' + when + (stage ? ' · ' + stage : '');
    MailApp.sendEmail({
      to: BA_PHOTO_TO,
      subject: '📸 ' + label + ' photos — ' + piano + ' — SN ' + serial,
      htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px">'
        + '<h2 style="margin:0 0 8px">' + label + ' photos are being filed</h2>'
        + '<p style="font-size:15px;margin:6px 0"><b>' + esc_(piano) + '</b><br>Serial ' + esc_(serial)
        + (found.location ? ' · Spot ' + esc_(found.location) : '') + '</p>'
        + '<p style="font-size:14px;margin:6px 0">Taken by ' + esc_(byLine) + '</p>'
        + '<p style="font-size:14px"><a href="' + folderUrl + '" style="color:#9e2020;font-weight:bold">Open the '
        + esc_(folder.getName()) + ' folder ↗</a></p>'
        + '<p style="font-size:12.5px;color:#555">More ' + label.toLowerCase() + ' shots of this piano over the next 45 minutes land in the same folder — this is the only email for that batch.</p>'
        + '<p style="font-size:13px"><a href="' + APP_URL + '" style="color:#9e2020">Store Map</a> · '
        + '<a href="' + logUrl + '" style="color:#9e2020">Piano Log</a></p></div>',
      body: label + ' photos are being filed for ' + piano + ' (SN ' + serial + ')\nTaken by ' + byLine
        + '\n\nFolder: ' + folderUrl + '\n\nMore ' + label.toLowerCase()
        + ' shots of this piano over the next 45 minutes land in the same folder.',
      name: 'BLP Store Map'
    });
  } catch (e) {}
}

// PHOTO LOG rows for one serial (When/Stage/File/Link → id), newest last.
function shotRows_(serial) {
  var s = String(serial || '').trim();
  if (!s) return {ok: true, rows: []};
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var log = ss.getSheetByName(PHOTO_LOG_TAB);
  if (!log) return {ok: true, rows: []};
  var last = log.getLastRow();
  if (last < 2) return {ok: true, rows: []};
  var vals = log.getRange(2, 1, last - 1, 7).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][1] || '').trim() !== s) continue;
    var link = String(vals[i][6] || '');
    var m = /\/d\/([-\w]+)/.exec(link) || /[?&]id=([-\w]+)/.exec(link);
    out.push({when: String(vals[i][0] || ''), stage: String(vals[i][3] || ''),
              by: String(vals[i][4] || ''), file: String(vals[i][5] || ''),
              id: m ? m[1] : ''});
  }
  // photos dropped straight into the piano's Drive folders (the shop
  // photographer works outside the wizard — Melissa/7912, 9/3) count too:
  // list them so AFTER shots can match hand-taken BEFOREs.
  try {
    var sh2 = pianoSheet_(ss);
    var fp2 = findPiano_(sh2, s, '');
    if (!fp2.error) {
      var kinds2 = ['before', 'after'];
      for (var k2 = 0; k2 < kinds2.length; k2++) {
        var fold2 = mediaFolderRead_(sh2, fp2.row, s, kinds2[k2]);
        if (!fold2) continue;
        var fit2 = fold2.getFiles(), n2 = 0;
        while (fit2.hasNext() && n2 < 40) {
          var f3 = fit2.next();
          if (String(f3.getMimeType()).indexOf('image/') !== 0) continue;
          out.push({when: f3.getLastUpdated().toISOString(), stage: '', by: '',
                    file: f3.getName(), id: f3.getId(), folder: kinds2[k2]});
          n2++;
        }
      }
    }
  } catch (eF) {}
  return {ok: true, rows: out.slice(-300)};
}

// The piano's "Paperwork" folder: sits beside Tech/Before/After under the
// piano's main folder; created on first scan upload (Curtis, 9/3).
function paperworkFolderFor_(sh, row, serial) {
  var tech = techFolderFor_(sh, row, serial);
  if (!tech) return null;
  var parentIt = tech.getParents();
  var parent = parentIt.hasNext() ? parentIt.next() : tech;
  var it = parent.getFolders();
  while (it.hasNext()) {
    var f = it.next();
    if (/paperwork/i.test(f.getName())) return f;
  }
  return parent.createFolder('Paperwork');
}

// READ-ONLY twin of mediaFolderFor_: resolve the piano's Before/After photo
// folder without ever creating one (listing must never mutate Drive).
// "Edited" subfolder inside the piano's Before / After folder (Alisa 9/11):
// originals stay where they are; finished edits go here and the folder link
// lands in a header-created "BEFORE PHOTOS (EDITED)" / "AFTER PHOTOS (EDITED)"
// column so the Piano Log (and later Shopify) can point at the clean set.
function editedFolderFor_(sh, row, serial, kind) {
  var base = mediaFolderFor_(sh, row, serial, kind);
  if (!base) return null;
  var folder = null, it = base.getFoldersByName('Edited');
  if (it.hasNext()) folder = it.next(); else folder = base.createFolder('Edited');
  try {
    var col = pianoCol_(sh, kind === 'before' ? 'BEFORE PHOTOS (EDITED)' : 'AFTER PHOTOS (EDITED)');
    var cur = String(sh.getRange(row, col).getValue() || '');
    if (!/folders\//.test(cur)) sh.getRange(row, col).setValue(folder.getUrl());
  } catch (e) {}
  return folder;
}
/* ?fn=editqueue&key=…&hours=48 — Before/After ORIGINALS filed in the last N
 * hours (from the PHOTO LOG) that the photo-editing cron should process:
 * kind comes from the file's parent folder name, and each item carries the
 * Edited folder id (created on demand). The cron keeps its own "done" list. */
function editQueue_(hours, retry) {
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var log = ss.getSheetByName(PHOTO_LOG_TAB);
  if (!log || log.getLastRow() < 2) return {ok: true, items: []};
  var since = Date.now() - Math.max(1, Math.min(720, Number(hours) || 48)) * 3600000;   // up to 30 days for backfills
  var last = log.getLastRow(), from = Math.max(2, last - 300);
  ensureCol_(log, 8, 'Edit served');
  var vals = log.getRange(from, 1, last - from + 1, 8).getValues();
  var sh = pianoSheet_(ss);
  var out = [], cache = {};
  // Serve each original ONCE (Alisa 10/5, 100526miller12): the editing routine
  // asked for "the last 48 h" every run and relied on its own done-list, which
  // evidently reset — Lester 66823's After set was edited twice in 30 minutes,
  // one shot becoming four files. Column H stamps when an original was handed
  // out; it is handed out again only after 6 h with no edited output for that
  // piano+kind since, or with ?retry=1.
  retry = !!retry;
  var editedSince = {};   // serial|kind → latest "Edited …" log time
  for (var e0 = 0; e0 < vals.length; e0++) {
    var st0 = String(vals[e0][3] || '');
    if (/^edited\s+(before|after)/i.test(st0)) {
      var k0 = String(vals[e0][1] || '').trim() + '|' + (/before/i.test(st0) ? 'before' : 'after');
      var w0 = vals[e0][0] instanceof Date ? vals[e0][0].getTime() : Date.parse(vals[e0][0]);
      if (w0 && (!editedSince[k0] || w0 > editedSince[k0])) editedSince[k0] = w0;
    }
  }
  var served = [];
  for (var i = vals.length - 1; i >= 0 && out.length < 40; i--) {
    var when = vals[i][0] instanceof Date ? vals[i][0] : new Date(vals[i][0]);
    if (isNaN(when) || when.getTime() < since) continue;
    var stage = String(vals[i][3] || '');
    if (/edited/i.test(stage)) continue;
    var servedAt = vals[i][7] instanceof Date ? vals[i][7].getTime() : (vals[i][7] ? Date.parse(vals[i][7]) : 0);
    // handed out less than 6 h ago → not again (unless ?retry=1); the
    // "edited since it was served" check follows once the kind is known
    if (servedAt && !retry && Date.now() - servedAt < 6 * 3600000) continue;
    var link = String(vals[i][6] || '');
    var m = /\/d\/([-\w]+)/.exec(link) || /[?&]id=([-\w]+)/.exec(link);
    if (!m) continue;
    var kind = '', parentName = '';
    try {
      var f = DriveApp.getFileById(m[1]);
      var ps = f.getParents();
      if (ps.hasNext()) parentName = ps.next().getName();
      if (!/^image\//.test(String(f.getMimeType()))) continue;
    } catch (e) { continue; }
    if (/edited|tech|paperwork/i.test(parentName)) continue;
    if (/before/i.test(parentName)) kind = 'before'; else if (/after/i.test(parentName)) kind = 'after'; else continue;
    var serial = String(vals[i][1] || '').trim();
    if (servedAt && !retry && editedSince[serial + '|' + kind] && editedSince[serial + '|' + kind] > servedAt) continue;   // already edited since it was served
    served.push(from + i);
    var key = serial + '|' + kind, edited = cache[key];
    if (!edited) {
      try {
        var found = findPiano_(sh, serial, '');
        if (!found.error) { var ef = editedFolderFor_(sh, found.row, serial, kind); edited = cache[key] = {id: ef ? ef.getId() : '', row: found.row, location: found.location || '', summary: found.summary || ''}; }
      } catch (e2) {}
      if (!edited) edited = cache[key] = {id: '', row: '', location: '', summary: ''};
    }
    out.push({when: when.toISOString(), serial: serial, piano: String(vals[i][2] || edited.summary || ''), stage: stage,
              by: String(vals[i][4] || ''), file: String(vals[i][5] || ''), fileId: m[1], kind: kind,
              editedFolderId: edited.id, row: edited.row, location: edited.location});
  }
  // stamp the originals just handed out
  if (served.length && !retry) {
    var stamp = new Date().toISOString();
    served.forEach(function (r) { try { log.getRange(r, 8).setValue(stamp); } catch (eS) {} });
  }
  return {ok: true, items: out, served: served.length};
}
/* ?fn=mediaaudit&key=… — Piano Log rows whose BEFORE/AFTER PHOTOS cell links
 * a VIDEO folder (the misfiling Alisa reported 10/5). action:'mediarepair'
 * {serial, kind, dryrun?} moves the image files out of that video folder into
 * the piano's real photo folder (found or created) and rewrites the cell. */
function mediaAudit_(limit) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var last = sh.getLastRow(), sd = soldDividerRow_(sh);
  var end = Math.min(last, sd > 3 ? sd : last);
  var out = [], looked = 0;
  var cols = {before: mediaCol_(sh, 'bphoto'), after: mediaCol_(sh, 'aphoto')};
  var vals = sh.getRange(3, 1, end - 2, Math.max(cols.before, cols.after)).getValues();
  for (var i = 0; i < vals.length && out.length < (Number(limit) || 60); i++) {
    var serial = String(vals[i][2] || '').trim();
    if (!serial) continue;
    ['before', 'after'].forEach(function (kind) {
      var cell = String(vals[i][cols[kind] - 1] || '');
      var m = /folders\/([A-Za-z0-9_-]+)/.exec(cell);
      if (!m) return;
      looked++;
      try {
        var f = DriveApp.getFolderById(m[1]);
        var nm = f.getName();
        if (!isVideoFolderName_(nm)) return;
        var n = 0, it = f.getFiles();
        while (it.hasNext()) { if (/^image\//.test(String(it.next().getMimeType()))) n++; }
        out.push({row: i + 3, serial: serial, kind: kind, folder: nm, images: n});
      } catch (eF) {}
    });
  }
  return {ok: true, looked: looked, wrong: out};
}
function mediaRepair_(req, who) {
  var serial = String(req.serial || '').trim(), kind = String(req.kind || '').toLowerCase();
  if (!serial || (kind !== 'before' && kind !== 'after')) return {error: 'serial and kind (before|after) required'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, serial, req.row);
  if (found.error) return found;
  var col = mediaCol_(sh, kind === 'before' ? 'bphoto' : 'aphoto');
  var cell = String(sh.getRange(found.row, col).getValue() || '');
  var m = /folders\/([A-Za-z0-9_-]+)/.exec(cell);
  if (!m) return {error: 'no folder link in the ' + kind.toUpperCase() + ' PHOTOS cell'};
  var bad = DriveApp.getFolderById(m[1]);
  if (!isVideoFolderName_(bad.getName())) return {ok: true, nothingToDo: true, folder: bad.getName()};
  var moved = [], it = bad.getFiles();
  var files = [];
  while (it.hasNext()) { var f = it.next(); if (/^image\//.test(String(f.getMimeType()))) files.push(f); }
  if (req.dryrun) return {ok: true, dryrun: true, from: bad.getName(), wouldMove: files.map(function (f) { return f.getName(); })};
  var good = mediaFolderFor_(sh, found.row, serial, kind);   // ignores the video link now, finds/creates the photos folder, rewrites the cell
  if (!good || good.getId() === bad.getId()) return {error: 'could not resolve a photo folder'};
  files.forEach(function (f) { try { f.moveTo(good); moved.push(f.getName()); } catch (eM) {} });
  // the Edited subfolder, if the editor already made one inside the video folder, comes along too
  var eds = bad.getFoldersByName('Edited');
  var editedMoved = 0;
  if (eds.hasNext()) {
    var ed = eds.next();
    var target = good.getFoldersByName('Edited').hasNext() ? good.getFoldersByName('Edited').next() : good.createFolder('Edited');
    var ei = ed.getFiles();
    while (ei.hasNext()) { try { ei.next().moveTo(target); editedMoved++; } catch (eE) {} }
    try { var ecol = pianoCol_(sh, kind === 'before' ? 'BEFORE PHOTOS (EDITED)' : 'AFTER PHOTOS (EDITED)'); if (ecol) sh.getRange(found.row, ecol).setValue(target.getUrl()); } catch (eC) {}
  }
  logAct_(who, 'Photo folder repaired', found.summary || serial, kind + ': ' + moved.length + ' photo(s)' + (editedMoved ? ' + ' + editedMoved + ' edited' : '') + ' moved from "' + bad.getName() + '" to "' + good.getName() + '"');
  return {ok: true, from: bad.getName(), to: good.getName(), moved: moved, editedMoved: editedMoved, cell: good.getUrl()};
}
function mediaFolderRead_(sh, row, serial, kind) {
  var col = mediaCol_(sh, kind === 'before' ? 'bphoto' : 'aphoto');
  var cell = String(sh.getRange(row, col).getValue() || '');
  var m = /folders\/([A-Za-z0-9_-]+)/.exec(cell);
  if (m) { try { var lk = DriveApp.getFolderById(m[1]); if (!isVideoFolderName_(lk.getName())) return lk; } catch (e) {} }
  var tech = techFolderFor_(sh, row, serial);
  if (!tech) return null;
  var parentIt = tech.getParents();
  var parent = parentIt.hasNext() ? parentIt.next() : tech;
  var re = kind === 'before' ? /before/i : /after/i;
  var it = parent.getFolders(), loose2 = null;
  while (it.hasNext()) {
    var f2 = it.next(), nm2 = f2.getName();
    if (!re.test(nm2) || isVideoFolderName_(nm2)) continue;
    if (/photo/i.test(nm2)) return f2;
    if (!loose2) loose2 = f2;
  }
  if (loose2) return loose2;
  return null;
}

// Resolve the piano's "Tech" photos subfolder. Prefers the Main Folder link on
// the piano's row (located by header text, so the column can move); falls back
// to searching the photos root tree for a folder whose name carries the serial.
/* Before/After photo folders: use the folder already linked in the media
 * cell (col 14 = before, col 16 = after) if there is one; otherwise create
 * a "Before Photos"/"After Photos" subfolder beside Tech and write its link
 * back into the cell — which also flips the card's media state to done. */
// a PHOTO folder is never a video folder (Alisa 10/5, 100526miller12): the
// "after-ish" reuse below matched "After Video" first once video folders
// existed (9/17), so After photos — and their AI edits — were filed into the
// video folder and its link was written into the AFTER PHOTOS column.
function isVideoFolderName_(n) { return /video/i.test(String(n || '')); }
function mediaFolderFor_(sh, row, serial, kind) {
  var col = mediaCol_(sh, kind === 'before' ? 'bphoto' : 'aphoto');   // by header — the columns moved (9/14)
  var cell = String(sh.getRange(row, col).getValue() || '');
  var m = /folders\/([A-Za-z0-9_-]+)/.exec(cell);
  if (m) {
    try {
      var linked = DriveApp.getFolderById(m[1]);
      if (!isVideoFolderName_(linked.getName())) return linked;
      // the cell points at a video folder — fall through, find/create the real one, rewrite the cell
    } catch (e) {}
  }
  var tech = techFolderFor_(sh, row, serial);
  if (!tech) return null;
  var parentIt = tech.getParents();
  var parent = parentIt.hasNext() ? parentIt.next() : tech;
  var name = kind === 'before' ? 'Before Photos' : 'After Photos';
  // reuse ANY existing before/after-ish folder before creating one (Brigham
  // 8/28: no duplicate folders). Hand-made names count: "Before", "BEFORE
  // pics", "22947 Before Photos", "Before & After"…
  var re = kind === 'before' ? /before/i : /after/i;
  var folder = null, loose = null;
  var it = parent.getFolders();
  while (it.hasNext()) {
    var f2 = it.next(), nm = f2.getName();
    if (!re.test(nm) || isVideoFolderName_(nm)) continue;
    if (/photo/i.test(nm)) { folder = f2; break; }   // "After Photos" beats "After & Before"
    if (!loose) loose = f2;
  }
  if (!folder) folder = loose;
  if (!folder && serial && String(serial).length >= 4) {
    // …or one filed elsewhere in Drive under the serial number
    var q = DriveApp.searchFolders('title contains ' + JSON.stringify(String(serial)));
    while (q.hasNext()) {
      var cand = q.next();
      if (re.test(cand.getName()) && !isVideoFolderName_(cand.getName())) { folder = cand; break; }
    }
  }
  if (!folder) folder = parent.createFolder(name);
  try { sh.getRange(row, col).setValue(folder.getUrl()); } catch (e) {}
  return folder;
}
/* ===== BEFORE / AFTER VIDEO — phone camera → Drive, straight from the browser (Brigham 9/17) =====
 * Videos are far too big for the base64 photo path. The bridge (karmel@) opens a Drive
 * RESUMABLE upload session inside the piano's Before Video / After Video folder and hands
 * the session URL to the app; the phone PUTs the bytes to Google directly (8 MB chunks),
 * so the file is owned by karmel@ like every photo and never touches Apps Script's
 * payload limits. The Origin header on the session request is what lets the browser's
 * PUTs pass CORS. `videodone` logs the finished file to the ACTIVITY LOG. */
var VIDEO_FOLDER_NAMES = {before: 'Before Video', after: 'After Video', progress: 'Progress Video', social: 'Social Video'};
function videoKind_(k) { return k === 'after' ? 'after' : k === 'progress' ? 'progress' : k === 'social' ? 'social' : 'before'; }
/* ===== HANDBOOK PATCH (10/14) — replace the tail of the Restoration Handbook Doc =====
 * `gog docs write` can only append raw text (and inherits the last paragraph's
 * style — our 10/14 append landed as Heading 2 lines, which the Shop app's
 * handbook parser then split into 25 bogus sections). This runs as karmel@
 * through the Docs REST API with the script's existing Drive scope: delete
 * everything from the first paragraph that starts with `marker` to the end,
 * then append `blocks` [{text, style: HEADING_1|HEADING_2|NORMAL_TEXT}] with
 * real paragraph styles. Only the handbook doc; team PIN via doPost. */
var HANDBOOK_DOC_ID = '1at8y6h6pphLmAL5gaE2TzfHeDv5Xn9xdbWVdozvxhxA';
function handbookPatch_(req, who) {
  var marker = String(req.marker || '').trim();
  var blocks = Array.isArray(req.blocks) ? req.blocks : [];
  if (!marker || !blocks.length) return {error: 'marker and blocks required'};
  var tok = ScriptApp.getOAuthToken();
  var base = 'https://docs.googleapis.com/v1/documents/' + HANDBOOK_DOC_ID;
  var doc = JSON.parse(UrlFetchApp.fetch(base, {headers: {Authorization: 'Bearer ' + tok}, muteHttpExceptions: true}).getContentText());
  if (!doc.body) return {error: 'could not read the doc: ' + JSON.stringify(doc).slice(0, 200)};
  var content = doc.body.content, start = -1, mid = false, endIndex = content[content.length - 1].endIndex;
  // The marker is found INSIDE a paragraph too (Mark 11/18): the 10/14 raw append
  // glued "# 3b. …" onto the last paragraph — the "16. HELLERBASS SHEET EXAMPLE"
  // heading AND its image. Deleting from that paragraph's start would have taken
  // the heading and the image with it; the cut now starts at the marker text itself.
  for (var i = 0; i < content.length && start < 0; i++) {
    var para = content[i].paragraph; if (!para) continue;
    var els = para.elements || [];
    for (var k = 0; k < els.length; k++) {
      var run = els[k].textRun; if (!run) continue;
      var at0 = String(run.content || '').indexOf(marker);
      if (at0 < 0) continue;
      start = els[k].startIndex + at0;
      // only whitespace before the marker in its paragraph → cut from the paragraph start, as before
      var before = els.slice(0, k).some(function (e) { return !e.textRun || String(e.textRun.content || '').trim(); })
        || String(run.content || '').slice(0, at0).trim();
      if (before) mid = true; else start = content[i].startIndex;
      break;
    }
  }
  // what the cut would remove — read back for the dry run
  var gone = '';
  if (start >= 0) {
    content.forEach(function (c) {
      ((c.paragraph && c.paragraph.elements) || []).forEach(function (e) {
        if (!e.textRun || e.endIndex <= start) return;
        var t = String(e.textRun.content || '');
        gone += e.startIndex >= start ? t : t.slice(start - e.startIndex);
      });
    });
  }
  if (req.dryrun) return {ok: true, dryrun: true, found: start >= 0, start: start, midParagraph: mid, docEnd: endIndex,
    deleteChars: gone.length, deleteStartsWith: gone.slice(0, 160), deleteEndsWith: gone.slice(-120), paragraphs: blocks.length};
  var reqs = [];
  // the doc must keep its final newline: delete up to endIndex-1
  if (start >= 0 && endIndex - 1 > start) reqs.push({deleteContentRange: {range: {startIndex: start, endIndex: endIndex - 1}}});
  var at = start >= 0 ? start : endIndex - 1;
  // insert all text at once (newline-terminated paragraphs), then style each.
  // A cut inside a paragraph (or an append) first ends that paragraph, so the new
  // text starts on its own line and what was there keeps its own style.
  var lead = (mid || start < 0) ? '\n' : '';
  var full = lead + blocks.map(function (b) { return String(b.text || '').replace(/[\r\n]+/g, ' ') + '\n'; }).join('');
  reqs.push({insertText: {location: {index: at}, text: full}});
  var cursor = at + lead.length;
  blocks.forEach(function (b) {
    var len = String(b.text || '').replace(/[\r\n]+/g, ' ').length + 1;
    reqs.push({updateParagraphStyle: {range: {startIndex: cursor, endIndex: cursor + len},
      paragraphStyle: {namedStyleType: /^HEADING_[1-6]$/.test(String(b.style || '')) ? b.style : 'NORMAL_TEXT'}, fields: 'namedStyleType'}});
    cursor += len;
  });
  var res = UrlFetchApp.fetch(base + ':batchUpdate', {method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: {Authorization: 'Bearer ' + tok}, payload: JSON.stringify({requests: reqs})});
  if (res.getResponseCode() !== 200) return {error: 'batchUpdate ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300)};
  logAct_(who, 'Handbook patched', 'Restoration Handbook', (start >= 0 ? 'replaced from "' + marker.slice(0, 40) + '"' : 'appended') + ' — ' + blocks.length + ' paragraphs');
  return {ok: true, deletedFrom: start, midParagraph: mid, deletedChars: gone.length, inserted: full.length, paragraphs: blocks.length, requests: reqs.length};
}
function videoFolderFor_(sh, row, serial, kind, noMark) {
  // before/after live in the BEFORE/AFTER VIDEO media columns; progress videos
  // (Brigham 9/18) get their own PROGRESS VIDEO column, created on first use
  var field = kind === 'before' ? 'bvideo' : kind === 'after' ? 'avideo' : '';
  // social clips (Brigham 10/20) get a SOCIAL VIDEO column the same way
  var col = field ? mediaCol_(sh, field) : pianoCol_(sh, kind === 'social' ? 'SOCIAL VIDEO' : 'PROGRESS VIDEO');
  var cell = col ? String(sh.getRange(row, col).getValue() || '') : '';
  var m = /folders\/([A-Za-z0-9_-]+)/.exec(cell);
  if (m) { try { return DriveApp.getFolderById(m[1]); } catch (e) {} }
  var tech = techFolderFor_(sh, row, serial);
  if (!tech) return null;
  var parentIt = tech.getParents();
  var parent = parentIt.hasNext() ? parentIt.next() : tech;
  var re = kind === 'before' ? /before/i : kind === 'after' ? /after/i : kind === 'social' ? /social/i : /progress/i;
  var folder = null;
  var it = parent.getFolders();
  while (it.hasNext()) {
    var f = it.next();
    if (re.test(f.getName()) && /video/i.test(f.getName())) { folder = f; break; }
  }
  if (!folder) folder = parent.createFolder(VIDEO_FOLDER_NAMES[kind] || 'Before Video');
  // Alisa 10/27: the BEFORE/AFTER VIDEO cell is NOT a Drive link any more. It follows the video:
  // "✓ uploaded <date>" (raw footage, = "✓ have" on the card) → "done" (edited cut in Drive, set by the
  // Marketing app) → the YouTube link once it's public (also the Marketing app, which then embeds it
  // on the website). So only an EMPTY cell gets the stamp here; the folder is found by name next time.
  if (col && !noMark) {   // noMark: just opening the folder must not flip the card to "✓ have" (Brigham 11/10)
    try { if (!cell.trim()) sh.getRange(row, col).setValue('✓ uploaded ' + Utilities.formatDate(new Date(), 'America/Denver', 'MMM d, yyyy')); } catch (e2) {}
  }
  return folder;
}
function videoFolder_(req) {
  var kind = videoKind_(req.kind);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var folder = videoFolderFor_(sh, found.row, req.serial, kind, true);
  if (!folder) return {error: 'no Drive folder for this piano yet — add its main folder link to the Piano Log first'};
  return {ok: true, kind: kind, folderId: folder.getId(), folderUrl: folder.getUrl(), name: folder.getName(), summary: found.summary};
}
function videoSession_(req, who) {
  var kind = videoKind_(req.kind);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var folder = videoFolderFor_(sh, found.row, req.serial, kind);
  if (!folder) return {error: 'no Drive folder for this piano yet — add its main folder link to the Piano Log first'};
  var ext = (String(req.name || '').match(/\.[A-Za-z0-9]{2,5}$/) || [''])[0]
    || (/quicktime/i.test(String(req.mime || '')) ? '.mov' : '.mp4');
  var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd HH.mm');
  var stage = kind === 'progress' && req.stage ? ' (' + String(req.stage).slice(0, 40) + ')' : '';
  var name = ((found.summary || 'Piano') + ' ' + String(req.serial) + ' — '
    + (kind === 'before' ? 'Before' : kind === 'after' ? 'After' : kind === 'social' ? 'Social' : 'Progress') + ' video' + stage + ' ' + stamp)
    .replace(/[\/\\:*?"<>|]/g, '-').slice(0, 120) + ext.toLowerCase();
  var resp = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink,size', {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
              'X-Upload-Content-Type': String(req.mime || 'video/mp4'),
              'X-Upload-Content-Length': String(Number(req.size) || 0),
              Origin: APP_URL},
    payload: JSON.stringify({name: name, parents: [folder.getId()]})});
  var code = resp.getResponseCode();
  var hdrs = resp.getAllHeaders();
  var loc = hdrs['Location'] || hdrs['location'];
  if (code !== 200 || !loc) return {error: 'Drive would not open an upload (' + code + '): ' + resp.getContentText().slice(0, 160)};
  return {ok: true, sessionUrl: String(loc), name: name, folderId: folder.getId(), folderUrl: folder.getUrl(),
          row: found.row, summary: found.summary, kind: kind};
}
function videoDone_(req, who) {
  var kind = videoKind_(req.kind);
  var file;
  try { file = DriveApp.getFileById(String(req.fileId || '')); } catch (e) { return {error: 'uploaded file not found in Drive'}; }
  var mb = Math.round(file.getSize() / 1048576 * 10) / 10;
  var note = String(req.note || '').trim().slice(0, 400);
  if (note) { try { file.setDescription(note); } catch (eD) {} }
  logAct_(who, kind === 'before' ? 'Before video' : kind === 'after' ? 'After video' : kind === 'social' ? 'Social video' : 'Progress video',
          String(req.summary || req.serial || ''), file.getName() + ' (' + mb + ' MB) → ' + file.getUrl() + (note ? ' — "' + note + '"' : ''));
  if (kind === 'social') {
    try {
      var sh2 = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
      var found2 = findPiano_(sh2, req.serial, req.row);
      var parents = file.getParents(); var fold = parents.hasNext() ? parents.next() : null;
      if (!found2.error && fold) notifySocial_('video', String(req.serial || ''), found2, fold, who, note, file.getUrl());
    } catch (eS) {}
  }
  return {ok: true, link: file.getUrl(), name: file.getName(), mb: mb};
}
/* 📱 Social photo folder (Brigham 10/20): "Social Photos" beside Before /
 * After Photos under the piano's main folder; link kept in a SOCIAL PHOTOS
 * column of the Piano Log, created on first use. Reuses any folder whose
 * name says social + photo. */
function socialPhotoFolderFor_(sh, row, serial) {
  var col = pianoCol_(sh, 'SOCIAL PHOTOS');
  var cell = String(sh.getRange(row, col).getValue() || '');
  var m = /folders\/([A-Za-z0-9_-]+)/.exec(cell);
  if (m) { try { return DriveApp.getFolderById(m[1]); } catch (e) {} }
  var tech = techFolderFor_(sh, row, serial);
  if (!tech) return null;
  var parentIt = tech.getParents();
  var parent = parentIt.hasNext() ? parentIt.next() : tech;
  var folder = null, it = parent.getFolders();
  while (it.hasNext()) { var f = it.next(); if (/social/i.test(f.getName()) && !isVideoFolderName_(f.getName())) { folder = f; break; } }
  if (!folder) folder = parent.createFolder('Social Photos');
  try { if (!cell.trim()) sh.getRange(row, col).setValue(folder.getUrl()); } catch (e2) {}
  return folder;
}
/* Email the marketing team about a social submission right away, with the
 * tech's note. One email per piano + kind per 45 minutes (a camera-roll
 * batch of 8 is one message). The Marketing app's media watch also sees the
 * files within 15 minutes and lists them in its own email. */
var SOCIAL_TO = 'alisa@brighamlarsonpianos.com,marcus@brighamlarsonpianos.com,karmel@brighamlarsonpianos.com';
function notifySocial_(kind, serial, found, folder, who, note, link) {
  try {
    var cache = CacheService.getScriptCache();
    var ck = 'socmail_' + kind + '_' + serial;
    if (cache.get(ck)) return;
    cache.put(ck, '1', 2700);
    var label = kind === 'video' ? 'Social video' : 'Social photo';
    var piano = found.summary || ('SN ' + serial);
    var when = Utilities.formatDate(new Date(), 'America/Denver', 'EEE MMM d, h:mm a');
    var folderUrl = folder.getUrl();
    var byLine = (who || 'the team') + ' · ' + when;
    MailApp.sendEmail({
      to: SOCIAL_TO,
      subject: '📱 ' + label + ' submission — ' + piano + ' — SN ' + serial + ' — from ' + String(who || 'the team').replace(/\s*<.*$/, ''),
      htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px">'
        + '<h2 style="margin:0 0 8px">' + label + ' for the weekly pick</h2>'
        + '<p style="font-size:15px;margin:6px 0"><b>' + esc_(piano) + '</b><br>Serial ' + esc_(serial)
        + (found.location ? ' · Spot ' + esc_(found.location) : '') + '</p>'
        + '<p style="font-size:14px;margin:6px 0">Submitted by ' + esc_(byLine) + '</p>'
        + (note ? '<p style="font-size:14px;margin:8px 0;padding:8px 12px;background:#fdf6e3;border-left:4px solid #c9a227">“' + esc_(note) + '”</p>' : '<p style="font-size:13px;color:#555">No note from the tech.</p>')
        + '<p style="font-size:14px"><a href="' + folderUrl + '" style="color:#9e2020;font-weight:bold">Open the ' + esc_(folder.getName()) + ' folder ↗</a>'
        + (link ? ' · <a href="' + link + '" style="color:#9e2020">this file ↗</a>' : '') + '</p>'
        + '<p style="font-size:12.5px;color:#555">More ' + label.toLowerCase() + 's of this piano over the next 45 minutes land in the same folder — this is the only email for that batch. Pick the week\'s winner on Friday.</p>'
        + '<p style="font-size:13px"><a href="' + APP_URL + '" style="color:#9e2020">Store Map</a></p></div>',
      body: label + ' submission for ' + piano + ' (SN ' + serial + ')\nSubmitted by ' + byLine
        + (note ? '\n\nNote: ' + note : '') + '\n\nFolder: ' + folderUrl + (link ? '\nFile: ' + link : ''),
      name: 'BLP Store Map'
    });
  } catch (e) {}
}
/* YouTube-size thumbnail (1280×720 JPEG) for a video that was just filed —
 * saved next to the video in the same folder (Brigham 9/18: five per video,
 * the app's thumbnail wizard walks the tech through them). The last one of
 * the set writes one ACTIVITY LOG line for the whole set. */
function videoThumb_(req, who) {
  if (!req.data) return {error: 'no image data'};
  var folder;
  try { folder = DriveApp.getFolderById(String(req.folderId || '')); } catch (e) { return {error: 'video folder not found'}; }
  var name = String(req.name || ('thumbnail ' + Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd HH.mm.ss')))
    .replace(/[\/\\:*?"<>|]/g, '-').slice(0, 140);
  if (!/\.jpe?g$/i.test(name)) name += '.jpg';
  var blob = Utilities.newBlob(Utilities.base64Decode(String(req.data)), 'image/jpeg', name);
  var file = folder.createFile(blob);
  if (req.last) {
    logAct_(who, 'Video thumbnails', String(req.summary || req.serial || ''),
            (Number(req.count) || 1) + ' YouTube-size thumbnail(s) for ' + String(req.videoName || 'the video').slice(0, 80) + ' → ' + folder.getUrl());
  }
  return {ok: true, id: file.getId(), link: file.getUrl(), name: name};
}
function techFolderFor_(sh, row, serial) {
  var folder = null;
  var hdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
  for (var i = 0; i < hdr.length; i++) {
    if (String(hdr[i] || '').trim().toUpperCase() === 'MAIN FOLDER') {
      var link = String(sh.getRange(row, i + 1).getValue() || '');
      var m = /folders\/([A-Za-z0-9_-]+)/.exec(link);
      if (m) { try { folder = DriveApp.getFolderById(m[1]); } catch (e) {} }
      break;
    }
  }
  // the link may point at the make-level folder — descend to the serial folder
  if (folder && folder.getName().indexOf(serial) < 0) {
    var kids = folder.getFolders();
    while (kids.hasNext()) {
      var k = kids.next();
      if (k.getName().indexOf(serial) >= 0) { folder = k; break; }
    }
  }
  if (!folder && serial) {
    var q = DriveApp.searchFolders('title contains ' + JSON.stringify(serial));
    while (q.hasNext()) {
      var cand = q.next();
      if (underRoot_(cand)) { folder = cand; break; }
      if (!folder) folder = cand;   // fallback: any match
    }
  }
  if (!folder && serial) {
    // nothing anywhere for this piano — build its whole photo set right now
    // (Brigham 8/28): "<piano> <serial>"/ with Before, After and Tech inside,
    // link written back to MAIN FOLDER so every later lookup is instant
    try {
      var sum2 = '';
      try { sum2 = String(sh.getRange(row, 4).getValue() || '').trim(); } catch (eS) {}
      folder = DriveApp.getFolderById(PHOTOS_ROOT_ID)
        .createFolder(((sum2 ? sum2 + ' ' : '') + serial).slice(0, 90));
      folder.createFolder('Before Photos');
      folder.createFolder('After Photos');
      var hdr2 = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
      for (var h2 = 0; h2 < hdr2.length; h2++) {
        if (String(hdr2[h2] || '').trim().toUpperCase() === 'MAIN FOLDER') {
          try { sh.getRange(row, h2 + 1).setValue(folder.getUrl()); } catch (eW) {}
          break;
        }
      }
    } catch (eC) { folder = null; }
  }
  if (!folder) return null;
  var subs = folder.getFolders();
  while (subs.hasNext()) {
    var s = subs.next();
    if (/^tech/i.test(s.getName())) return s;
  }
  return folder.createFolder('Tech');
}

function underRoot_(folder) {
  try {
    var seen = 0, p = folder.getParents();
    while (p.hasNext() && seen++ < 6) {
      var par = p.next();
      if (par.getId() === PHOTOS_ROOT_ID) return true;
      p = par.getParents();
    }
  } catch (e) {}
  return false;
}

function pianoSheet_(ss) {
  // the Piano Log tab isn't necessarily the leftmost sheet: pick the one
  // whose C2 header mentions SERIAL, falling back by name
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var v = String(sheets[i].getRange(2, 3).getValue() || '').toUpperCase();
    if (v.indexOf('SERIAL') >= 0) return sheets[i];
  }
  return ss.getSheetByName('Piano Log') || sheets[0];
}


// getCalendarById only sees calendars in the account's list — a calendar
// merely SHARED with us returns null until subscribed. Subscribe on demand.
function calById_(id) {
  var c = CalendarApp.getCalendarById(id);
  if (!c) {
    try { c = CalendarApp.subscribeToCalendar(id); } catch (e) { /* not shared */ }
  }
  return c;
}

function json_(o) {
  // every reply carries its own timing (Walter 10/7, slow-bridge diagnosis):
  // ms = handler time, boot = module evaluation before it. Wall time minus
  // both is time the call spent queued / starting at Google.
  if (o && typeof o === 'object' && !Array.isArray(o) && REQ_T0) {
    if (o.ms == null) o.ms = Date.now() - REQ_T0;
    if (o.boot == null) o.boot = REQ_T0 - BOOT_T;
    if (REQ_NAME && REQ_NAME !== 'GET hb') reqlogAdd_(REQ_NAME, o.ms);
  }
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}

function isManualRun_() {
  // heuristics aside, manual editor runs should always send; the trigger
  // passes through the weekday gate above. Editor runs have no trigger id.
  return true;
}

function buildReport_(data, slotsDoc) {
  var slotFloor = {};
  slotsDoc.floors.forEach(function (f, fi) {
    f.slots.forEach(function (s) { slotFloor[s.id.toLowerCase()] = fi; });
  });
  var act = data.pianos.filter(function (p) { return p.active; });
  var today = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var moves = data.events.filter(function (e) { return e.date === today; });
  var floor = [0, 0], bySlot = {};
  act.forEach(function (p) {
    var loc = (p.location || '').toLowerCase();
    if (p.isSlot && loc in slotFloor) {
      floor[slotFloor[loc]]++;
      (bySlot[loc] = bySlot[loc] || []).push(p);
    }
  });
  var unplaced = act.filter(function (p) {
    if (!p.location) return true;
    if (p.isSlot) return !(p.location.toLowerCase() in slotFloor);
    var l = p.location.toLowerCase();
    return !KNOWN_AREAS.some(function (a) { return l.indexOf(a) >= 0; });
  });
  var dups = Object.keys(bySlot).filter(function (k) { return bySlot[k].length > 1; })
    .sort(function (a, b) { return bySlot[b].length - bySlot[a].length; })
    .map(function (k) { return {slot: k, pianos: bySlot[k]}; });
  var seen = {}, total = 0;
  act.forEach(function (p) {
    var key = p.serial || 'row' + p.row;
    if (!seen[key]) { seen[key] = 1; total++; }
  });
  return {
    total: total, floor1: floor[0], floor2: floor[1], moves: moves,
    unplaced: unplaced, dups: dups, crew: data.crew || [],
    newWeek: act.filter(function (p) { return p.isNew; }).length,
  };
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function reportHtml_(r) {
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'EEEE, MMMM d, yyyy');
  function chip(n, l) {
    return '<td style="padding:10px 16px;background:#f7f8f9;border:1px solid #e3e6e9;'
      + 'border-radius:8px;text-align:center"><div style="font-size:22px;font-weight:800;'
      + 'color:#121212">' + n + '</div><div style="font-size:10px;letter-spacing:1px;'
      + 'color:#8a929a">' + l + '</div></td>';
  }
  var chips = chip(r.total, 'TOTAL PIANOS') + chip(r.floor1, '1ST FLOOR')
    + chip(r.floor2, '2ND FLOOR') + chip(r.moves.length, 'MOVES TODAY')
    + chip(r.newWeek, 'NEW THIS WEEK')
    + chip(r.unplaced.length + ' / ' + r.dups.length, 'UNPLACED / DUP SLOTS');
  var mv = r.moves.map(function (e) {
    return '<li style="margin:4px 0">' + (e.done ? '✅ ' : '') + '<b>'
      + (e.time || 'all day') + '</b> — ' + esc_(e.summary) + '</li>';
  }).join('') || '<li>No moves on today’s calendar.</li>';
  var th = '<th style="text-align:left;font-size:10px;letter-spacing:1px;color:#8a929a;'
    + 'border-bottom:2px solid #eceef0;padding:5px 10px 5px 0">';
  var td = '<td style="border-bottom:1px solid #f0f2f4;padding:6px 10px 6px 0;font-size:13px">';
  var un = r.unplaced.slice(0, 60).map(function (p) {
    return '<tr>' + td + esc_((p.summary || '').slice(0, 45)) + '</td>' + td
      + esc_(p.serial) + '</td>' + td + esc_((p.section || '').slice(0, 30)) + '</td>'
      + td + '<b style="color:#9e2020">' + esc_(p.location || '(blank)') + '</b></td></tr>';
  }).join('');
  if (r.unplaced.length > 60) {
    un += '<tr>' + td + '… and ' + (r.unplaced.length - 60) + ' more</td></tr>';
  }
  var du = r.dups.slice(0, 40).map(function (d) {
    return '<tr>' + td + '<b style="color:#9e2020">' + esc_(d.slot) + '</b></td>' + td
      + esc_(d.pianos.map(function (p) { return (p.summary || '').slice(0, 35); }).join(' • '))
      + '</td></tr>';
  }).join('');
  var logUrl = 'https://docs.google.com/spreadsheets/d/1ZunbPKygpQlcXfTyPowDHdUE9spJ3uV1XA4iX1eoKRc/edit';
  return '<div style="font-family:Helvetica,Arial,sans-serif;max-width:680px;margin:0 auto">'
    + '<div style="background:#0d0d0d;color:#fff;padding:18px 24px;border-radius:10px 10px 0 0">'
    + '<div style="font-family:Georgia,serif;letter-spacing:4px;font-size:18px">BRIGHAM LARSON '
    + '<span style="color:#d6d6d6">PIANOS</span></div>'
    + '<div style="font-size:12px;color:#bbb;letter-spacing:2px;margin-top:3px">STORE MAP — DAILY REPORT · '
    + day + '</div></div>'
    + '<div style="border:1px solid #e3e6e9;border-top:none;border-radius:0 0 10px 10px;padding:20px 24px">'
    + '<table cellspacing="6" style="width:100%;border-collapse:separate"><tr>' + chips + '</tr></table>'
    + '<h3 style="color:#9e2020;letter-spacing:1.5px;font-size:13px;margin:18px 0 6px">🚚 TODAY\'S MOVES</h3>'
    + '<div style="font-size:12px;color:#8a929a;margin-bottom:4px">Crew: '
    + (esc_(r.crew.join(' · ')) || 'none listed') + '</div>'
    + '<ul style="margin:6px 0;padding-left:18px;font-size:13px">' + mv + '</ul>'
    + '<h3 style="color:#9e2020;letter-spacing:1.5px;font-size:13px;margin:18px 0 6px">⚠️ UNPLACED PIANOS ('
    + r.unplaced.length + ')</h3>'
    + '<table style="width:100%;border-collapse:collapse"><tr>' + th + 'PIANO</th>' + th
    + 'SERIAL</th>' + th + 'LOG SECTION</th>' + th + 'COL U SAYS</th></tr>' + un + '</table>'
    + '<h3 style="color:#9e2020;letter-spacing:1.5px;font-size:13px;margin:18px 0 6px">🔁 DUPLICATE SPOT NUMBERS ('
    + r.dups.length + ')</h3>'
    + '<table style="width:100%;border-collapse:collapse"><tr>' + th + 'SLOT</th>' + th
    + 'PIANOS CLAIMING IT</th></tr>' + du + '</table>'
    + '<p style="font-size:12px;color:#8a929a;margin-top:16px">Fix rows in the '
    + '<a href="' + logUrl + '" style="color:#9e2020">Piano Log</a> (column U) — '
    + '<a href="' + APP_URL + '" style="color:#9e2020">the map</a> updates within 2 minutes. '
    + 'Sent by the Store Map Apps Script, weekdays at 6 AM Mountain.</p></div></div>';
}

// Run once from the editor to grant Calendar access (used by the tuning feature)
function authorizeCalendar() {
  var cal = calById_(TUNING_CAL);
  Logger.log(cal ? 'OK: can see ' + cal.getName() : 'Calendar not shared with this account');
}


/**
 * Shop pipeline phase — shared with the BLP Shop app. Stored in the Piano
 * Log's CURRENT PHASE column (created at the first free column, header on
 * row 2, and found by name so column shuffles can't break it).
 */
var PHASE_HEADER = 'CURRENT PHASE';
var PHASE_VALUES = ['New Arrival - Admin', 'Assessment', 'CAP',
  // 9/16 (Mark): PRSB runs as Downbearing then Notching and Pins, and
  // Lacquer Soundboard follows both. Retired names are normalised on the way
  // in by PHASE_MIGRATE, so stale clients and old sheet cells still work.
  'PRSB - Downbearing', 'PRSB - Notching and Pins',
  'Lacquer Soundboard', 'Restringing',
  'Chip Tuning', 'DHRT', '1st Tuning', 'Refinishing', 'QC & Assembly',
  '2nd Tuning', 'Exit Prep - Admin', 'Delivered',
  'In Queue', 'Paused', 'Player Piano Work', 'For Sale', 'Sale Pending', 'Sold', 'Post Sale QC',
  'Waiting on Brigham', 'Waiting on Curtis Harper', 'Waiting on Customer', 'Waiting on OTHER',
  // rentals (Mark 11/10): out at a renter's home, then a check-in step when it comes back
  'Out on Rental', 'Rental Check-in',
  // track-sheet steps outside the master 14 (refurbishing/repair tracks) —
  // the app's normTrackPhase canonicalizes the Sequence-sheet wording to
  // these (082726hales17: "unknown phase" saving Key Servicing)
  'Key Service', 'Refurb Checklist', 'Repair Work', 'Add-ons',
  // refurbish phases (Jacob 9/22, 092226mower21) — the app expands 'Refurb Checklist' into these (grands too since 11/18)
  'Cabinetry Cleaning and Prep', 'Action Problems and Hammer Prep', 'Action Lubrication and Alignment', 'Regulation'];

// July 2026 phase rework: how the old phase names translate to the new
// 14-phase pipeline. Used once by the 'migratephases' action to update
// every CURRENT PHASE cell in the Piano Log.
var PHASE_MIGRATE = {
  'New Arrival': 'New Arrival - Admin',
  'Teardown': 'CAP',
  'PRSB': 'PRSB - Downbearing',
  'PRSB & Plate Refinishing': 'PRSB - Downbearing',
  'PRSBa - Pre-Plate': 'PRSB - Downbearing',      // retired 9/16
  'PRSBb - Plate In': 'PRSB - Notching and Pins', // retired 9/16
  'Final Assembly': 'QC & Assembly',
  'Tuning': '1st Tuning',
  'QC': 'QC & Assembly',
  'Admin Exit Prep': 'Exit Prep - Admin',
};

function migratePhases_() {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var col = phaseCol_(sh);
  var last = sh.getLastRow();
  var rng = sh.getRange(1, col, last, 1);
  var vals = rng.getValues();
  var changed = 0, counts = {};
  for (var i = 0; i < vals.length; i++) {
    var v = String(vals[i][0] || '').trim();
    if (v && PHASE_MIGRATE[v]) {
      vals[i][0] = PHASE_MIGRATE[v];
      counts[v + ' → ' + PHASE_MIGRATE[v]] = (counts[v + ' → ' + PHASE_MIGRATE[v]] || 0) + 1;
      changed++;
    }
  }
  if (changed) rng.setValues(vals);
  return {ok: true, changed: changed, counts: counts};
}

/**
 * Work TRACK(s) — multi-select (Rebuild, Hybrid, Refurbish, Refinish,
 * Technology, Player Rebuild — was Old Player until 10/22), stored comma-separated in a TRACK column
 * (header row 2, created at the first free column like CURRENT PHASE).
 */
var TRACK_HEADER = 'TRACK';
var TRACK_VALUES = ['Rebuild', 'Hybrid', 'Refurbish', 'Refinish',
                    'Technology', 'Player Rebuild', 'Storage', 'Misc'];
// older spellings still accepted, saved under the current name (Mark 10/22)
function trackCanon_(t) {
  t = String(t || '').trim();
  if (/^(old\s*)?player(\s*rebuild)?$/i.test(t)) return 'Player Rebuild';
  for (var i = 0; i < TRACK_VALUES.length; i++) if (TRACK_VALUES[i].toLowerCase() === t.toLowerCase()) return TRACK_VALUES[i];
  return t;
}

function trackCol_(sh) {
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === TRACK_HEADER) return c + 1;
  }
  sh.getRange(2, last + 1).setValue(TRACK_HEADER);
  return last + 1;
}

function setTrack_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var tracks = [];
  (req.tracks || []).forEach(function (t) {
    t = trackCanon_(t);
    if (TRACK_VALUES.indexOf(t) >= 0 && tracks.indexOf(t) < 0) tracks.push(t);
  });
  var col = trackCol_(sh);
  var prev = String(sh.getRange(found.row, col).getValue() || '');
  // Misc is unique work — its write-in summary rides along as "Misc (…)"
  var misc = String(req.miscNote || '').trim().replace(/,/g, ';');
  var val = tracks.map(function (t) {
    return (t === 'Misc' && misc) ? 'Misc (' + misc + ')' : t;
  }).join(', ');
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary,
          previous: prev, track: val};
}

/* 🧮 all-time skill job counts from the TECH CALENDARS (Brigham 9/4): every
 * event on a mapped tech calendar since 2024 whose title matches a skill's
 * keywords counts toward that tech×skill — distinct serials where the title
 * has one, plus serial-less events counted individually (tunings etc.).
 * Heavy scan → cached 6 hours. */
var CAL_SKILL_STEMS = [
  ['CAP', /\bcap\b|action prep/i],
  ['PRSB', /prsb|soundboard|bridge|pinblock|downbearing/i],
  ['lacquer soundboard', /lacquer/i],
  ['restringing', /restring|string/i],
  ['chip tuning', /chip/i],
  ['tuning', /tun(e|ed|ing)/i],
  ['DHRT for uprights', /dhrt|regulat|voicing|damper|trapwork/i],
  ['refinishing', /refinish|sanding|buff|spray/i],
  ['QC and assembly', /\bqc\b|quality|assembl/i],
  ['keys', /keytop|key ?work|\bkeys\b/i],
  ['repairs', /repair/i],
  ['refurbishing', /refurb/i],
];
function calSkillHist_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('calskillhist2');
  if (hit) return JSON.parse(hit);
  var map = techCalMap_();
  var since = new Date('2024-01-01');
  var now = new Date();
  var out = {};   // "first|skill" -> {serials: {sn:1}, extra: n}
  for (var first in map) {
    var cal = null;
    try { cal = CalendarApp.getCalendarById(map[first]); } catch (e1) {}
    if (!cal) continue;
    var evs = [];
    try { evs = cal.getEvents(since, now); } catch (e2) { continue; }
    for (var i = 0; i < evs.length; i++) {
      var title = String(evs[i].getTitle() || '');
      // piano YEARS (1905 Steinway…) are not serials — a year-only title
      // still counts as one job via the serial-less path
      var sns = (title.match(/\d{4,8}/g) || []).filter(function (t) {
        var n = +t; return !(n >= 1850 && n <= 2035);
      });
      for (var s = 0; s < CAL_SKILL_STEMS.length; s++) {
        if (!CAL_SKILL_STEMS[s][1].test(title)) continue;
        var key = first + '|' + CAL_SKILL_STEMS[s][0];
        var slot = out[key] || (out[key] = {serials: {}, extra: 0});
        if (sns.length) { for (var q = 0; q < sns.length; q++) slot.serials[sns[q]] = 1; }
        else slot.extra++;
        break;   // one skill per event — first stem wins
      }
    }
  }
  var res = {ok: true, since: '2024-01-01', techs: {}};
  for (var k in out) {
    res.techs[k] = {serials: Object.keys(out[k].serials), extra: out[k].extra};
  }
  try { cache.put('calskillhist2', JSON.stringify(res), 21600); } catch (e3) {}
  return res;
}
/* 🌟 Team Spotlight (Brigham 9/8): weekly pairs — one teammate interviews
 * another and presents at the morning meeting. Pairs on "Team Spotlight"
 * tab (Week of | Interviewer | Spotlight on | Presented), question bank on
 * "Spotlight Questions" (# | Question). Both auto-created. */
function spotlightData_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var p = ss.getSheetByName('Team Spotlight');
  if (!p) {
    p = ss.insertSheet('Team Spotlight', ss.getSheets().length);
    p.getRange(1, 1, 1, 4).setValues([['Week of', 'Interviewer', 'Spotlight on', 'Presented']]);
  }
  var q = ss.getSheetByName('Spotlight Questions');
  if (!q) {
    q = ss.insertSheet('Spotlight Questions', ss.getSheets().length);
    q.getRange(1, 1, 1, 2).setValues([['#', 'Question']]);
  }
  var pv = p.getDataRange().getValues(), qv = q.getDataRange().getValues();
  var pairs = [], qs = [];
  for (var i = 1; i < pv.length; i++) {
    var w = pv[i][0];
    var wk = (w instanceof Date) ? Utilities.formatDate(w, 'America/Denver', 'yyyy-MM-dd') : String(w || '').trim();
    if (!wk) continue;
    pairs.push({week: wk, interviewer: String(pv[i][1] || ''), subject: String(pv[i][2] || ''),
      presented: String(pv[i][3] || '')});
  }
  for (var j = 1; j < qv.length; j++) {
    var t = String(qv[j][1] || '').trim();
    if (t) qs.push(t);
  }
  return {ok: true, pairs: pairs, questions: qs};
}
/* 🪜 Specialties store — "Specialties" tab on the report sheet, one row per
 * skill×tech: Skill | Tech | Level 0-6 | Rank | Note | Updated | By.
 * Levels: 0 n/a · 1 Trainee · 2 Trained · 3 Competent · 4 Reliable ·
 * 5 Expert · 6 Best in Shop (one per skill). Rank = ladder order. */
function specSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Specialties');
  if (!sh) {
    sh = ss.insertSheet('Specialties', ss.getSheets().length);
    sh.getRange(1, 1, 1, 7).setValues([['Skill', 'Tech', 'Level', 'Rank', 'Note', 'Updated', 'By']]);
  }
  return sh;
}
function specialtiesRows_() {
  var v = specSheet_().getDataRange().getValues();
  var rows = [], skills = [];
  for (var i = 1; i < v.length; i++) {
    var sk = String(v[i][0] || '').trim();
    if (!sk) continue;
    if (skills.indexOf(sk) < 0) skills.push(sk);
    rows.push({skill: sk, tech: String(v[i][1] || '').trim(), level: Number(v[i][2]) || 0,
      rank: Number(v[i][3]) || 0, note: String(v[i][4] || ''), updated: String(v[i][5] || '')});
  }
  return {ok: true, skills: skills, rows: rows};
}
function specSet_(req, who) {
  var sh = specSheet_();
  var v = sh.getDataRange().getValues();
  var skill = String(req.skill || '').trim();
  if (!skill) throw new Error('skill required');
  var today = Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yy');
  if (req.order && req.order.length) {   // whole-ladder re-rank in one write
    var want = {};
    for (var o = 0; o < req.order.length; o++) want[String(req.order[o]).trim().toLowerCase()] = o + 1;
    var nSet = 0;
    for (var r2 = 1; r2 < v.length; r2++) {
      if (String(v[r2][0] || '').trim() !== skill) continue;
      var t = String(v[r2][1] || '').trim().toLowerCase();
      if (want[t] != null) {
        sh.getRange(r2 + 1, 4).setValue(want[t]);
        sh.getRange(r2 + 1, 6, 1, 2).setValues([[today, who]]);
        nSet++;
      }
    }
    logAct_(who, 'Specialties', skill, 'ladder reordered (' + nSet + ' techs)');
    return {ok: true, ranked: nSet};
  }
  var tech = String(req.tech || '').trim();
  if (!tech) throw new Error('tech required');
  var lvl = parseInt(req.level, 10);
  if (isNaN(lvl) || lvl < 0 || lvl > 6) throw new Error('level must be 0-6');
  var rowN = -1, maxRank = 0;
  for (var r = 1; r < v.length; r++) {
    if (String(v[r][0] || '').trim() !== skill) continue;
    maxRank = Math.max(maxRank, Number(v[r][3]) || 0);
    if (String(v[r][1] || '').trim().toLowerCase() === tech.toLowerCase()) rowN = r + 1;
  }
  if (rowN < 0) {
    sh.appendRow([skill, tech, lvl, maxRank + 1, String(req.note || '').slice(0, 140), today, who]);
  } else {
    sh.getRange(rowN, 3).setValue(lvl);
    if (req.note != null) sh.getRange(rowN, 5).setValue(String(req.note).slice(0, 140));
    sh.getRange(rowN, 6, 1, 2).setValues([[today, who]]);
  }
  logAct_(who, 'Specialties', tech, skill + ' → level ' + lvl);
  return {ok: true};
}
function specSeed_(req, who) {
  var rows = req.rows || [];
  if (!rows.length || rows.length > 600) throw new Error('rows 1-600 required');
  var sh = specSheet_();
  sh.clearContents();
  var out = [['Skill', 'Tech', 'Level', 'Rank', 'Note', 'Updated', 'By']];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    out.push([String(r[0] || ''), String(r[1] || ''), Number(r[2]) || 0, Number(r[3]) || 0,
      String(r[4] || '').slice(0, 140), String(r[5] || ''), String(r[6] || '')]);
  }
  sh.getRange(1, 1, out.length, 7).setValues(out);
  logAct_(who, 'Specialties', '', 'seeded ' + rows.length + ' rows');
  return {ok: true, rows: rows.length};
}
// 🎬 attach training media to a Phase Checklists step. Video entries live in
// col H ('ytid@sec|Title' or 'drive:FILEID|Title', ';;'-joined); photos in
// col I ('FILEID|Caption', ';;'-joined). Uploaded files land in the
// "Checklist Training Media" Drive folder, link-shared so <img>/<iframe>
// render for the whole team.
function clStepMedia_(req, who) {
  var phase = String(req.phase || '').trim();
  var step = parseInt(req.step, 10);
  var kind = String(req.kind || '');
  if (!phase || isNaN(step) || (kind !== 'photo' && kind !== 'video')) throw new Error('phase, step and kind required');
  var sh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I').getSheetByName('Phase Checklists');
  if (!sh) throw new Error('Phase Checklists tab missing');
  var last = sh.getLastRow();
  var phases = sh.getRange(2, 1, last - 1, 1).getValues();
  var rowN = -1, n = 0;
  for (var i = 0; i < phases.length; i++) {
    if (String(phases[i][0] || '').trim() === phase) {
      if (n === step) { rowN = i + 2; break; }
      n++;
    }
  }
  if (rowN < 0) throw new Error('step ' + step + ' not found for ' + phase);
  var title = String(req.title || '').slice(0, 60).replace(/[|;]/g, ' ');
  var entry = '';
  if (req.yt) {
    var m = /(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/.exec(String(req.yt))
         || /^([\w-]{11})$/.exec(String(req.yt).trim());
    if (!m) throw new Error('could not read a YouTube id from that link');
    entry = m[1] + '@0|' + (title || 'Training video');
    kind = 'video';
  } else if (req.data) {
    var folderId = driveFolderIdByName_('Checklist Training Media');
    var mime = String(req.mime || (kind === 'photo' ? 'image/jpeg' : 'video/mp4'));
    var fname = phase.replace(/[^\w]+/g, '-') + '-step' + step + '-' + Date.now()
      + (kind === 'photo' ? '.jpg' : '.mp4');
    var boundary = 'blpclm' + Date.now();
    var payload = Utilities.newBlob(
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'
      + JSON.stringify({name: fname, parents: [folderId]})
      + '\r\n--' + boundary + '\r\nContent-Type: ' + mime
      + '\r\nContent-Transfer-Encoding: base64\r\n\r\n'
      + req.data + '\r\n--' + boundary + '--').getBytes();
    var res = UrlFetchApp.fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'post', contentType: 'multipart/related; boundary=' + boundary,
        payload: payload, headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()}});
    var f = JSON.parse(res.getContentText());
    if (!f.id) throw new Error('Drive upload failed');
    shareAnyoneWithLink_(f.id);
    entry = (kind === 'video' ? 'drive:' : '') + f.id + '|' + (title || (kind === 'video' ? 'Training video' : 'Training photo'));
  } else {
    throw new Error('send a YouTube link (yt) or a file (data)');
  }
  var col = kind === 'video' ? 8 : 9;   // H video · I photo
  var cur = String(sh.getRange(rowN, col).getValue() || '').trim();
  sh.getRange(rowN, col).setValue(cur ? cur + ';;' + entry : entry);
  logAct_(who, 'Checklist media', phase + ' step ' + (step + 1),
    kind + (req.yt ? ' (YouTube)' : ' uploaded') + (title ? ' — ' + title : ''));
  return {ok: true, row: rowN, kind: kind, entry: entry};
}
// 🧠 approved sequence recommendation → first empty cell of the tech's row
// on the scheduling sheet's "Sequence" tab (gid 0). Tech matched by first
// name in column B, case-insensitive.
var SCHED_SHEET_ID = '1k9ToAeueEg5WOtaY91xXzL-a0l_AJsSZWw23tcAWECU';
function seqAdd_(tech, entry, who) {
  tech = tech.trim(); entry = entry.trim().slice(0, 200);
  if (!tech || !entry) throw new Error('tech and entry are required');
  var ss = SpreadsheetApp.openById(SCHED_SHEET_ID);
  var sh = null;
  var all = ss.getSheets();
  for (var i = 0; i < all.length; i++) { if (all[i].getSheetId() === 0) { sh = all[i]; break; } }
  if (!sh) sh = all[0];
  var first = tech.split(/\s+/)[0].toLowerCase();
  var vals = sh.getDataRange().getValues();
  var rowI = -1;
  for (var r = 0; r < vals.length; r++) {
    var nm = String(vals[r][1] || '').trim();
    if (nm && nm.split(/\s+/)[0].toLowerCase() === first) { rowI = r; break; }
  }
  if (rowI < 0) throw new Error('No "' + tech + '" lane on the Sequence tab — add the row there first.');
  var row = vals[rowI];
  var col = 2;   // append AFTER the last filled cell (mid-row gaps stay gaps)
  for (var c = 2; c < row.length; c++) {
    if (String(row[c] || '').trim()) col = c + 1;
  }
  sh.getRange(rowI + 1, col + 1).setValue(entry);
  logAct_(who, 'Sequence add', entry.slice(0, 60), 'added to ' + tech + "'s sequence (recommendation approved)");
  return {ok: true, tech: tech, cell: sh.getRange(rowI + 1, col + 1).getA1Notation()};
}
function phaseCol_(sh) {
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === PHASE_HEADER) return c + 1;
  }
  sh.getRange(2, last + 1).setValue(PHASE_HEADER);
  return last + 1;
}

/* Shop work is finished and the piano becomes admin's job. Nothing used to
 * be sent at all (Mark 9/16) — a phase change only wrote to the sheet. Texts
 * whoever the Settings page lists in `exit_prep_notify` (default Melissa;
 * add anyone there any time, no code change) with what admin still has to
 * finish. Fires only on the move INTO Exit Prep - Admin, once per piano per
 * 12 h, so a retried POST cannot text twice. */
/* ===== OWNER UPDATES (Brigham 10/28) =====
 * Shop events on a client's piano draft an owner-update email into the
 * info@ Gmail Drafts folder for an admin to read, edit and send. The draft
 * itself is made by the Client Portal; this bridge only reports the event:
 *   arrived        first shop tag printed (tagprinted, kind 'tag')
 *   phase_changed  every real phase change (the portal emails the ones that
 *                  passed a mini-QC, Restringing + Refinishing advances, and
 *                  the final-QC one) with that phase's
 *                  team photos from the PHOTO LOG
 *   video          a before / after / progress video filed (videodone)
 * Best-effort and fire-and-forget: the portal answers 202 at once and works
 * after; it also de-duplicates, so a retried call never drafts twice.
 * Replaces the batch client-update drafting (Shop Manager Client Reports +
 * the portal's 30-minute phase emails). */
var OWNER_UPDATE_URL = 'https://blpclientportal.netlify.app/api/webhooks/shop-event';
function ownerFacts_(sh, row) {
  var f = {};
  try {
    f.owner = String(sh.getRange(row, 2).getValue() || '');
    f.summary = String(sh.getRange(row, 4).getValue() || '');
    f.status = String(sh.getRange(row, 19).getValue() || '');
    f.location = String(sh.getRange(row, 21).getValue() || '');
    f.entered = String(sh.getRange(row, 22).getValue() || '');
    f.adminSteps = String(sh.getRange(row, pianoCol_(sh, 'ADMIN STEPS')).getValue() || '');
    f.tagSnapshot = String(sh.getRange(row, pianoCol_(sh, 'TAG SNAPSHOT')).getValue() || '');
    f.clientReports = String(sh.getRange(row, pianoCol_(sh, 'CLIENT REPORTS')).getValue() || '');   // the card's SEND REPORTS / NO REPORTS switch
  } catch (e) {}
  return f;
}
/* the PHOTO LOG rows of one piano taken during one phase (team photos), newest last, max 12 */
function phasePhotos_(serial, stage) {
  var out = [];
  try {
    var log = SpreadsheetApp.openById(PIANO_LOG_ID).getSheetByName(PHOTO_LOG_TAB);
    if (!log || log.getLastRow() < 2) return out;
    var n = Math.min(log.getLastRow() - 1, 2500);
    var vals = log.getRange(log.getLastRow() - n + 1, 1, n, 7).getValues();
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      if (String(v[1] || '').trim() !== String(serial).trim()) continue;
      if (String(v[3] || '').trim() !== String(stage).trim()) continue;
      var m = /\/d\/([A-Za-z0-9_-]+)|[?&]id=([A-Za-z0-9_-]+)/.exec(String(v[6] || ''));
      var id = m ? (m[1] || m[2]) : '';
      if (!id) continue;
      out.push({id: id, name: String(v[5] || ''), link: String(v[6] || ''), stage: String(v[3] || ''), by: String(v[4] || ''), when: v[0] ? new Date(v[0]).toISOString() : ''});
    }
  } catch (e) {}
  return out.slice(-12);
}
function ownerUpdate_(event, data) {
  try {
    var owner = String(data.owner || '');
    if (!owner.trim() || /blp\s*owned|^\s*blp\s*$|^sold$/i.test(owner.trim())) return 'skipped (BLP-owned / no owner)';
    if (/^no$/i.test(String(data.clientReports || '').trim())) return 'skipped (NO REPORTS on the card)';
    var key = PropertiesService.getScriptProperties().getProperty('APP_ACCESS_KEY') || 'pianoman';
    var payload = {key: key, event: event};
    for (var k in data) if (data[k] != null) payload[k] = data[k];
    var r = UrlFetchApp.fetch(OWNER_UPDATE_URL, {method: 'post', contentType: 'application/json',
      payload: JSON.stringify(payload), muteHttpExceptions: true});
    var j = {}; try { j = JSON.parse(r.getContentText()); } catch (eJ) {}
    return j.ok ? ((j.queued || []).length ? 'queued ' + (j.queued || []).length : (j.duplicates || []).length ? 'already drafted' : 'no email for this event')
                : 'portal ' + r.getResponseCode() + ' ' + (j.error || '');
  } catch (e) { return 'failed: ' + String(e && e.message || e).slice(0, 80); }
}
function exitPrepNotify_(req, ph) {
  if (String(ph.phase || '') !== 'Exit Prep - Admin') return '';
  if (String(ph.previous || '') === 'Exit Prep - Admin') return '';
  var serial = String(req.serial || '').trim();
  var cache = CacheService.getScriptCache();
  var key = ('exitprep:' + serial).slice(0, 240);
  try { if (cache.get(key)) return ''; } catch (eC) {}
  var setting = String(appSetting_('exit_prep_notify', 'Melissa')).trim();
  if (/^(off|none|no)$/i.test(setting)) return '';   // Settings can switch this off
  var names = setting.split(',').map(function (n) { return n.trim(); }).filter(String);
  if (!names.length) return '';
  var owner = '', left = [];
  try {
    var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
    owner = String(sh.getRange(ph.row, 2).getValue() || '').split('\n')[0].trim();
    var ac = pianoCol_(sh, 'ADMIN STEPS');
    var done = String(sh.getRange(ph.row, ac).getValue() || '')
      .split('|').map(function (x) { return x.trim(); });
    left = SM_ADMIN_STEPS.filter(function (x) { return done.indexOf(x) < 0; });
  } catch (eR) {}
  var msg = '\ud83d\udccb Exit Prep \u2014 ' + (ph.summary || ('#' + serial))
    + (serial ? ' (#' + serial + ')' : '') + (owner ? ' \u2014 ' + owner : '')
    + ' is out of the shop and with admin now.'
    + (left.length ? ' Still to do: ' + left.join(', ') + '.' : ' All admin steps are already ticked.')
    + ' ' + APP_URL + '/#piano=' + encodeURIComponent(serial);
  try {
    notifyTeam_(names, msg.slice(0, 1100));
    try { cache.put(key, '1', 43200); } catch (eP) {}
    return names.join(', ');
  } catch (eT) { return ''; }
}
/* the phase a piano is parked FROM (112126terry20): '' unless the move goes
 * from a track phase into Waiting on … / Paused / Player Piano Work / In Queue */
var LW_PARK_RE = /^(waiting on |paused$|player piano work$|in queue$)/i;
var LW_NONWORK_RE = /^(waiting on |paused$|player piano work$|in queue$|for sale$|sale pending$|sold$|delivered$|post sale qc$|out on rental$|rental check-in$)/i;
/* one cell: a parked piano's LAST WORK PHASE (112126terry20 back-fill) — owners
 * and shop managers; only while the piano is parked, only a track phase */
function setLastWork_(req, who) {
  if (!timelogAdmin_(req._g)) return {error: 'Only owners and the shop managers can set this (Google sign-in required).'};
  var val = String(req.value || '').trim();
  if (!val || LW_NONWORK_RE.test(val)) return {error: 'not a track phase: ' + val};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var cur = String(sh.getRange(found.row, phaseCol_(sh)).getValue() || '').trim();
  if (!LW_PARK_RE.test(cur)) return {error: found.summary + ' is in ' + (cur || 'no phase') + ', not parked — nothing to hold'};
  var c = pianoCol_(sh, 'LAST WORK PHASE');
  var was = String(sh.getRange(found.row, c).getValue() || '');
  sh.getRange(found.row, c).setValue(val);
  logAct_(who, 'Last work phase set', found.summary || req.serial, (was || '(blank)') + ' → ' + val + ' — progress held while ' + cur);
  return {ok: true, row: found.row, summary: found.summary, phase: cur, lastWorkPhase: val, was: was};
}
function lastWorkPhaseOf_(p) {
  return String((p && (p.lastWorkPhase || (p.logExtras || {})['LAST WORK PHASE'])) || '').trim();
}
function lastWorkFor_(prev, phase) {
  prev = String(prev || '').trim(); phase = String(phase || '').trim();
  return (LW_PARK_RE.test(phase) && prev && !LW_NONWORK_RE.test(prev)) ? prev : '';
}
function setPhase_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var phase = String(req.phase == null ? '' : req.phase).trim();
  // a retired name from a stale client (or an old track sheet) is normalised
  // rather than rejected — it lands as the phase that replaced it (9/16)
  if (phase && PHASE_MIGRATE[phase]) phase = PHASE_MIGRATE[phase];
  if (phase && PHASE_VALUES.indexOf(phase) < 0) return {error: 'unknown phase: ' + phase};
  var col = phaseCol_(sh);
  var prev = String(sh.getRange(found.row, col).getValue() || '');
  // Restringing needs the plate (Mark 11/11): ANY move into Restringing first
  // checks the card's PLATE STATUS — still in BEFORE storage or out At Curtis
  // Harper means the plate isn't back, so the piano goes to Waiting on Curtis
  // Harper instead (waiting note "… — was <phase>", so rule D can put it
  // back). AFTER / Back in piano / In piano / blank → Restringing as asked
  // (some restrings never take the plate out). Not from a sale phase, and not
  // when the plate itself set Restringing (rule C, _fromPlate).
  var plateHold = '';
  if (phase === 'Restringing' && !req._fromPlate
      && !/^(for sale|sale pending|sold|delivered|post sale qc)$/i.test(prev.trim())) {
    try {
      var hdrP = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0], pcolP = -1;
      for (var cp = 0; cp < hdrP.length; cp++) if (String(hdrP[cp] || '').trim().toUpperCase() === 'PLATE STATUS') { pcolP = cp + 1; break; }
      var plNow = pcolP > 0 ? String(sh.getRange(found.row, pcolP).getValue() || '').trim() : '';
      if (/^plate storage\s*\W*\s*before/i.test(plNow) || /^at curtis/i.test(plNow)) {
        plateHold = plNow;
        phase = 'Waiting on Curtis Harper';
        if (prev.trim() !== 'Waiting on Curtis Harper') {
          req.note = (/^at curtis/i.test(plNow) ? 'Plate at Curtis Harper' : 'Plate not refinished yet (BEFORE storage)')
            + (prev.trim() && prev.trim() !== 'Restringing' ? ' \u2014 was ' + prev.trim() : '');   // never "was Restringing" — rule D would undo the hold
        } else req.note = null;   // already waiting — keep its note
      }
    } catch (ePH) { /* plate unreadable — save Restringing as asked */ }
  }
  // a queued re-send (Walter 10/7): the relay worker kept replaying phase
  // changes every 5 min for hours (Lester 185231 "1st Tuning → 1st Tuning"
  // since 7:28) because the bridge answered slower than its budget. Already
  // in that phase → no-op (no write, no side effects, no log line); phase
  // changed after it was queued → skipped as stale, never undoing it.
  if (req.replayOf) {
    var sameExtras = !(req.note != null && String(req.note).trim()) && !req.checkBack;
    if (prev === phase && sameExtras) {
      return {ok: true, noop: true, replay: true, row: found.row, summary: found.summary,
              previous: prev, phase: phase};
    }
    if (prev !== phase) {
      var since = changedSince_(found.summary, req.serial, req.queuedAt,
        {'Phase change': 1, 'Moved to SOLD section': 1, 'Phases auto-completed': 1});
      if (since) return {ok: true, stale: true, replay: true, row: found.row, summary: found.summary,
        previous: prev, phase: prev,
        reason: 'not applied — the phase was changed after this was queued (' + since + ')'};
    }
  }
  sh.getRange(found.row, col).setValue(phase);
  // LAST WORK PHASE (Melissa 11/21, 112126terry20): moving from a track phase
  // into a waiting / parking state remembers the phase it left, so the progress
  // bar and payment milestones hold their % while the piano waits (0% before)
  var lastWork = lastWorkFor_(prev, phase);
  if (lastWork) {
    try {
      var lwc = pianoCol_(sh, 'LAST WORK PHASE');
      if (!(lwc > 0)) { lwc = sh.getLastColumn() + 1; sh.getRange(2, lwc).setValue('LAST WORK PHASE'); }
      sh.getRange(found.row, lwc).setValue(lastWork);
    } catch (eLw) { lastWork = ''; }
  }
  // waiting note: why we're waiting — stored in a WAITING NOTE column,
  // written with Waiting phases and cleared when the piano moves on
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var ncol = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'WAITING NOTE') { ncol = c + 1; break; }
  }
  if (ncol < 0 && (req.note || phase.indexOf('Waiting') === 0)) {
    sh.getRange(2, last + 1).setValue('WAITING NOTE'); ncol = last + 1;
  }
  var note = '';
  if (ncol > 0) {
    if (phase.indexOf('Waiting') === 0) {
      if (req.note != null && String(req.note).trim()) {
        note = String(req.note).trim();
        sh.getRange(found.row, ncol).setValue(note);
      } else {
        note = String(sh.getRange(found.row, ncol).getValue() || '');
      }
    } else {
      sh.getRange(found.row, ncol).setValue('');
    }
  }
  // check-back date chosen in the Waiting popup rides the same write
  var cb = '';
  var cbcol = -1;
  hdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
  for (var cc = 0; cc < hdr.length; cc++) {
    if (String(hdr[cc] || '').trim().toUpperCase() === 'CHECK BACK') { cbcol = cc + 1; break; }
  }
  if (cbcol < 0 && req.checkBack) {
    sh.getRange(2, sh.getLastColumn() + 1).setValue('CHECK BACK');
    cbcol = sh.getLastColumn();
  }
  if (cbcol > 0) {
    if (phase.indexOf('Waiting') === 0) {
      if (req.checkBack != null && String(req.checkBack).trim()) {
        cb = String(req.checkBack).trim();
        sh.getRange(found.row, cbcol).setValue(cb);
      } else {
        cb = String(sh.getRange(found.row, cbcol).getValue() || '');
      }
    } else {
      sh.getRange(found.row, cbcol).setValue('');
    }
  }
  // Rule B RETIRED (Mark 11/10, 111026hales81): Waiting on Curtis Harper used
  // to set the plate to At Curtis Harper and free its rack slat — "too
  // grabby": the plate can sit in plate storage while the piano waits on
  // Curtis (1922 Steinway 211935 lost slat 2P that way). The phase no longer
  // touches the plate. Rules A / C / D (plate status ⇒ phase) are unchanged.
  var plateSet = '';
  // 🏠 Out on Rental (Mark 11/10): the piano is at the renter's home — its
  // spot becomes "Rented — was at <spot>" (the map's rented zone; the row
  // stays where it is, active, never below SOLD). A spot already saying
  // rented is left alone. Rental Check-in leaves the spot to whoever places it.
  var spotSet = '';
  if (phase === 'Out on Rental' && prev !== 'Out on Rental') {
    try {
      var lcol = 21;   // U  LOCATION / STATUS
      var lh = String(sh.getRange(2, lcol).getValue() || '').trim().toUpperCase();
      if (lh.indexOf('LOCATION') === 0) {
        var spotWas = String(sh.getRange(found.row, lcol).getValue() || '').trim();
        if (!/rent/i.test(spotWas)) {
          spotSet = 'Rented' + (spotWas ? ' \u2014 was at ' + spotWas : '');
          sh.getRange(found.row, lcol).setValue(spotSet);
        }
      }
    } catch (eR) { /* the phase still saved */ }
  }
  var movedTo = null;
  // Delivered pianos exit the map: physically relocate the row into the
  // SOLD section (right after the divider) so the parsers' soldZone skip
  // takes it off the live map on the next fetch
  // prev !== 'Delivered' (Walter 9/17): the bottleneck flow ran twice on 9/11
  // and the second pass logged "Delivered → Delivered" and relocated a SECOND
  // row. Re-stating the phase a piano already has is not a delivery and must
  // never move anything.
  if (phase === 'Delivered' && prev !== 'Delivered' && found.row < soldDividerRow_(sh)) {
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var sd = soldDividerRow_(sh);
      if (found.row < sd) {
        sh.moveRows(sh.getRange(found.row, 1), sd + 1);
        SpreadsheetApp.flush();
        movedTo = sd + 1;
      }
    } finally { lock.releaseLock(); }
  }
  // A piano reaching For Sale has finished the shop, so every work phase is
  // complete by definition — tick them all so the Done row and the shop
  // progress bar agree with reality instead of needing 13 manual taps.
  // Only ever ADDS marks (nothing is un-ticked), and it runs here rather
  // than in the app so the Shop app and any other caller get it too.
  var autoDone = null;
  if (phase === 'For Sale' && prev !== 'For Sale') {
    try {
      var dcol = pianoCol_(sh, 'PHASES DONE');
      var had = String(sh.getRange(found.row, dcol).getValue() || '')
        .split(',').map(function (t) { return t.trim(); }).filter(String);
      var work = PHASE_VALUES.slice(0, 13);        // New Arrival .. Exit Prep
      var missing = work.filter(function (ph) { return had.indexOf(ph) < 0; });
      if (missing.length) {                        // already all ticked? leave it
        autoDone = work.join(', ');                // canonical sheet order
        sh.getRange(found.row, dcol).setValue(autoDone);
      }
    } catch (e) { /* automation is a convenience — never fail the phase write */ }
  }
  return {ok: true, plateSet: plateSet, spotSet: spotSet, row: movedTo || found.row, summary: found.summary,
          previous: prev, phase: phase, note: note, checkBack: cb, plateHold: plateHold,
          movedToSold: !!movedTo, done: autoDone, autoCompleted: !!autoDone, lastWorkPhase: lastWork || ''};
}

/* 🧾 Below SOLD means Delivered (Walter 10/13): a row dragged below the SOLD
 * divider by hand kept its old phase (For Sale, Exit Prep - Admin, CAP …), so
 * its card read wrong and every action on it failed with "serial not found
 * above the SOLD section". This sweep sets CURRENT PHASE to Delivered on any
 * row below the divider whose phase is filled in and isn't Delivered. Rows
 * with a blank phase (the old archive) are left alone. A row whose serial
 * also sits ABOVE the divider (an active twin, e.g. Steinway 55038) is only
 * reported, never written. Logged as "Phase auto-set" — not "Phase change",
 * which the queue's stale-replay check reads. salesapp2 sold-sweep-cron
 * calls it every 15 min in the daytime; dryrun:true only lists. */
function soldSweep_(req) {
  // one at a time (Walter 10/16): stacked cron retries ran it 3× a minute
  var sc = CacheService.getScriptCache();
  if (!req.dryrun && sc.get('sweepBusy')) return {ok: true, skipped: 'another sweep is already running', changed: [], twins: []};
  if (!req.dryrun) sc.put('sweepBusy', '1', 120);
  try { return soldSweepLocked_(req); } finally { if (!req.dryrun) { try { sc.remove('sweepBusy'); } catch (eS) {} } }
}
function soldSweepLocked_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var sd = soldDividerRow_(sh), last = sh.getLastRow();
  if (sd >= last) return {ok: true, changed: [], twins: []};
  var col = phaseCol_(sh);
  var serials = sh.getRange(1, 3, last, 1).getValues();
  var summaries = sh.getRange(1, 4, last, 1).getValues();
  var phases = sh.getRange(sd + 1, col, last - sd, 1).getValues();
  var above = {};
  for (var i = 2; i < sd - 1; i++) {
    var sa = String(serials[i][0] || '').trim().toLowerCase();
    if (sa && sa !== '?') above[sa] = true;
  }
  var changed = [], twins = [];
  for (var k = 0; k < phases.length; k++) {
    var row = sd + 1 + k;
    var ser = String(serials[row - 1][0] || '').trim();
    var ph = String(phases[k][0] || '').trim();
    if (!ser || !ph || ph === 'Delivered') continue;
    var item = {row: row, serial: ser, summary: String(summaries[row - 1][0] || '').split('\n')[0].slice(0, 60), was: ph};
    if (above[ser.toLowerCase()]) { twins.push(item); continue; }
    changed.push(item);
  }
  if (!req.dryrun) {
    changed.forEach(function (it) {
      sh.getRange(it.row, col).setValue('Delivered');
      logAct_('Store Map (below SOLD)', 'Phase auto-set', it.summary || it.serial,
        it.was + ' → Delivered (row ' + it.row + ' is below the SOLD divider)');
    });
  }
  return {ok: true, dryrun: !!req.dryrun, soldRow: sd, changed: changed, twins: twins};
}

/* ↩️ Undo a mistaken Delivered (Walter 9/28): Claude's own test of the new
 * Exit Prep → Delivered path ran a real setphase on Steinway D #38930 and
 * setPhase_ moved the row below the SOLD divider. This puts a row that is
 * BELOW the divider back ABOVE it (at req.toRow, else just above the
 * divider), restores the phase, and optionally the waiting note and
 * check-back. Owners / payroll admins only; refuses anything already on the
 * map. req: {serial, toRow?, phase, note?, checkBack?} */
function undeliver_(req, who) {
  if (!payrollAdmin_(req._g)) return {error: 'owners / lead admin only'};   // the 10/13 Petrof 2046 one-off key is gone
  var phase = String(req.phase || '').trim();
  if (!phase || PHASE_VALUES.indexOf(phase) < 0 || phase === 'Delivered') return {error: 'a real non-Delivered phase is required'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sd = soldDividerRow_(sh), last = sh.getLastRow();
    if (sd > last) return {error: 'no SOLD divider found'};
    var serials = sh.getRange(sd + 1, 3, last - sd, 1).getValues();
    var hit = -1;
    for (var i = 0; i < serials.length; i++) if (String(serials[i][0] || '').trim() === String(req.serial).trim()) { hit = sd + 1 + i; break; }
    if (hit < 0) return {error: 'serial ' + req.serial + ' is not below the SOLD divider — nothing to undo'};
    var to = Number(req.toRow) || sd;
    if (to < 3 || to > sd) return {error: 'toRow must be above the SOLD divider (row ' + sd + ')'};
    sh.moveRows(sh.getRange(hit, 1), to);
    SpreadsheetApp.flush();
    var row = to;
    sh.getRange(row, phaseCol_(sh)).setValue(phase);
    var hdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
    var put = function (name, val) {
      if (val == null || String(val).trim() === '') return;
      for (var c = 0; c < hdr.length; c++) if (String(hdr[c] || '').trim().toUpperCase() === name) { sh.getRange(row, c + 1).setValue(String(val)); return; }
    };
    put('WAITING NOTE', req.note);
    for (var c2 = 0; c2 < hdr.length; c2++) {
      var h = String(hdr[c2] || '').trim().toUpperCase();
      if ((h === 'CHECK BACK' || h === 'CHECK-BACK' || h === 'CHECK BACK DATE') && req.checkBack) { sh.getRange(row, c2 + 1).setValue(String(req.checkBack)); break; }
    }
    logAct_(who, 'Delivered undone', String(req.serial), 'row moved back above the SOLD divider to row ' + row + ' · phase restored to ' + phase);
    return {ok: true, serial: req.serial, fromRow: hit, row: row, phase: phase, dividerWas: sd};
  } finally { lock.releaseLock(); }
}

// the row number of the "SOLD" divider (col B = SOLD, blank serial) —
// rows at or after this index are exited/sold, not on the live map
function soldDividerRow_(sh) {
  var last = sh.getLastRow();
  var owners = sh.getRange(1, 2, last, 1).getValues();
  var serials = sh.getRange(1, 3, last, 1).getValues();
  for (var i = 0; i < last; i++) {
    if (String(owners[i][0] || '').trim().toUpperCase() === 'SOLD'
        && !String(serials[i][0] || '').trim()) return i + 1;
  }
  return last + 1;
}

/**
 * Who made this change — for the ACTIVITY LOG sheet. If the request carries
 * a Google ID token (from "Sign in with Google" in the map app) it is
 * verified against Google's tokeninfo endpoint; otherwise the unverified
 * display name the app sent is used, and failing that just "Team (PIN)".
 */
function who_(req) {
  var g = verifyGoogle_(req.idToken);
  if (g) return (g.name || g.email) + (g.email ? ' <' + g.email + '>' : '');
  if (req.user && (req.user.name || req.user.email)) {
    return String(req.user.name || req.user.email).slice(0, 60) + ' (session expired — unverified)';
  }
  return 'Team (PIN)';
}

function verifyGoogle_(tok) {
  if (!tok) return null;
  // Speed (Brigham 9/8 "can we speed up the save?"): the same token is sent
  // with every write for up to an hour — verify it once, cache 20 min.
  var ck = null, cache = null;
  try {
    cache = CacheService.getScriptCache();
    ck = 'gtok_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, tok)).slice(0, 40);
    var hit = cache.get(ck);
    if (hit) { var hj = JSON.parse(hit); if (Number(hj.exp) * 1000 > Date.now()) return {email: hj.email, name: hj.name}; }
  } catch (eC) { ck = null; }
  try {
    var r = UrlFetchApp.fetch(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok),
      {muteHttpExceptions: true});
    if (r.getResponseCode() !== 200) return null;
    var j = JSON.parse(r.getContentText());
    if (GOOGLE_CLIENT_ID.indexOf('PASTE') < 0 && j.aud !== GOOGLE_CLIENT_ID) return null;
    if (Number(j.exp) * 1000 < Date.now()) return null;
    if (ck && cache) { try { cache.put(ck, JSON.stringify({email: j.email || '', name: j.name || '', exp: j.exp}), 1200); } catch (eP) {} }
    return {email: j.email || '', name: j.name || ''};
  } catch (err) { return null; }
}

/**
 * Activity log — every write through this bridge is appended to an
 * "ACTIVITY LOG" tab in the Piano Log spreadsheet (created on first use).
 * ?fn=activity returns the most recent 300 entries, newest first.
 */
/* Has this piano's location changed (moved / bumped / sent to SOLD) since
 * `queuedAt`? Reads the ACTIVITY LOG tail newest-first and stops at the first
 * entry older than the queue time. Returns a short description or ''. */
function locChangedSince_(summary, serial, queuedAt) {
  return changedSince_(summary, serial, queuedAt, {'Moved': 1, 'Bumped to attic': 1, 'Moved to SOLD section': 1});
}
// same check for any set of ACTIVITY LOG actions (phase replays, 10/7)
function changedSince_(summary, serial, queuedAt, LOC) {
  var t = Date.parse(String(queuedAt || ''));
  if (!t) return '';
  try {
    var sh = SpreadsheetApp.openById(PIANO_LOG_ID).getSheetByName('ACTIVITY LOG');
    if (!sh || sh.getLastRow() < 2) return '';
    var n = Math.min(800, sh.getLastRow() - 1);
    var vals = sh.getRange(sh.getLastRow() - n + 1, 1, n, 5).getValues();
    serial = String(serial || '').trim();
    for (var i = vals.length - 1; i >= 0; i--) {
      var v = vals[i];
      var when = v[0] instanceof Date ? v[0].getTime() : Date.parse(String(v[0]));
      if (when && when < t) break;
      if (!LOC[String(v[2] || '')]) continue;
      var cell = String(v[3] || '');
      if (!((summary && cell === summary) || (serial && cell.indexOf(serial) >= 0))) continue;
      return String(v[2]) + ' ' + String(v[4] || '').slice(0, 40) + ' by ' + String(v[1] || '?').split(' (')[0]
        + ' at ' + Utilities.formatDate(new Date(when), 'America/Denver', 'M/d h:mm a');
    }
  } catch (e) {}
  return '';
}

function logAct_(who, action, piano, detail) {
  try {
    var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
    var sh = ss.getSheetByName('ACTIVITY LOG');
    if (!sh) {
      sh = ss.insertSheet('ACTIVITY LOG', ss.getSheets().length);   // LAST tab — the apps read the first tab's CSV
      sh.appendRow(['When', 'Who', 'Action', 'Piano', 'Details']);
      sh.setFrozenRows(1);
    }
    sh.appendRow([new Date(), String(who || ''), String(action || ''),
                  String(piano || ''), String(detail || '')]);
  } catch (err) { /* logging must never break the write itself */ }
}

function activity_(since) {
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var sh = ss.getSheetByName('ACTIVITY LOG');
  if (!sh || sh.getLastRow() < 2) return {rows: []};
  var tz = 'America/Denver';
  var n = Math.min(sh.getLastRow() - 1, 300);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(since || ''))) {
    // walk back from the newest row to the first row before `since` (cap 6000)
    var all = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    n = 0;
    for (var i = all.length - 1; i >= 0 && n < 6000; i--) {
      var d = all[i][0] instanceof Date ? Utilities.formatDate(all[i][0], tz, 'yyyy-MM-dd') : String(all[i][0]).slice(0, 10);
      n++;
      if (d < since) break;
    }
  }
  var vals = sh.getRange(sh.getLastRow() - n + 1, 1, n, 5).getValues();
  return {rows: vals.map(function (r) {
    return [r[0] instanceof Date ? Utilities.formatDate(r[0], tz, 'MMM d, yyyy h:mm a') : String(r[0]),
            String(r[1]), String(r[2]), String(r[3]), String(r[4])];
  }).reverse()};
}

/**
 * Media checkoffs — "photos taken" / "video made" from the map's data card.
 * Writes a dated ✓ stamp into the Piano Log's media columns
 * (N=before photos, P=after photos, Q=before video, R=after video).
 * One-way on purpose: it never overwrites a non-empty cell (those often
 * hold real links), so un-marking is done in the spreadsheet itself.
 */
// Alisa 9/14 (request 091426miller06): these used to be fixed column numbers
// (N/P/Q/R) from before Alisa re-ordered the media columns — marks and folder
// links landed one column off. Resolve by HEADER NAME on every call.
var MEDIA_HEADERS = {bphoto: 'BEFORE PHOTOS', bvideo: 'BEFORE VIDEO', aphoto: 'AFTER PHOTOS', avideo: 'AFTER VIDEO'};
function mediaCol_(sh, field) {
  var h = MEDIA_HEADERS[field];
  return h ? pianoCol_(sh, h) : 0;
}
var MEDIA_NAMES = {bphoto: 'before photos', aphoto: 'after photos',
                   bvideo: 'before video', avideo: 'after video'};

function setMedia_(req, who) {
  if (!MEDIA_HEADERS[req.field]) return {error: 'unknown media field: ' + req.field};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var col = mediaCol_(sh, req.field);
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var cell = sh.getRange(found.row, col);
  var prev = String(cell.getValue() || '').trim();
  if (prev) {   // already has a link/note — nothing to do, but not an error
    return {ok: true, row: found.row, summary: found.summary,
            field: req.field, already: true};
  }
  var stamp = (req.skip ? 'Skipped ' : '✓ ')
    + Utilities.formatDate(new Date(), 'America/Denver', 'MMM d, yyyy');
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  if (name && name !== 'Team (PIN)') stamp += ' — ' + name;
  cell.setValue(stamp);
  return {ok: true, row: found.row, summary: found.summary, field: req.field,
          skipped: !!req.skip,
          detail: MEDIA_NAMES[req.field] + (req.skip ? ' skipped' : ' marked done')};
}

/* One appointment per piano (Walter 10/16): a service request for a piano
 * that already has an upcoming Service appointment with the SAME technician
 * is added to that appointment instead of booking a second one — Merrill
 * 38180 got two back-to-back hour slots from two requests 28 minutes apart.
 * The request text goes into the event description and the time is extended
 * by the new minutes: after the appointment when the tech is free then, else
 * before it, else the minutes are noted and the time left as it is. A request
 * naming a DIFFERENT tech still books separately and reports the other
 * appointment. ASAP requests combine only when the existing appointment is
 * on or before the ASAP day. */
function existingService_(master, serial, techId, techName) {
  var re = new RegExp(' SN ' + String(serial).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s|$)');
  var now = new Date();
  var evs = master.getEvents(now, new Date(now.getTime() + 42 * 86400000)).filter(function (ev) {
    var t = ev.getTitle() || '';
    return /^(ASAP )?Service: /.test(t) && re.test(t) && !ev.isAllDayEvent();
  }).sort(function (a, b) { return a.getStartTime() - b.getStartTime(); });
  if (!evs.length) return null;
  var first = String(techName || '').split(' ')[0].toLowerCase();
  var want = String(techId || '').toLowerCase();
  for (var i = 0; i < evs.length; i++) {
    var ev = evs[i], same = false;
    try { same = ev.getGuestList().some(function (g) { return String(g.getEmail() || '').toLowerCase() === want; }); } catch (e) {}
    if (!same && first) same = new RegExp('— ' + first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(ev.getTitle() || '');
    if (same) return {ev: ev, sameTech: true};
  }
  return {ev: evs[0], sameTech: false};
}
function serviceWhen_(ev, tz) {
  return Utilities.formatDate(ev.getStartTime(), tz, 'EEE, MMM d h:mm a');
}
function combineService_(master, techCal, hit, req, minutes, found, techName, tz, asap) {
  var ev = hit.ev;
  var start = ev.getStartTime(), end = ev.getEndTime();
  var had = Math.round((end - start) / 60000);
  var cals = [master].concat(techCal ? [techCal] : []);
  function free(s, e) {
    return cals.every(function (c) {
      return !c.getEvents(s, e).some(function (o) {
        return o.getId() !== ev.getId() && !o.isAllDayEvent() && o.getStartTime() < e && o.getEndTime() > s;
      });
    });
  }
  var y = Utilities.formatDate(start, tz, 'yyyy-MM-dd');
  var dayStart = new Date(y + 'T' + ('0' + TECH_WORK_START).slice(-2) + ':00:00');
  var dayEnd = new Date(y + 'T' + ('0' + TECH_WORK_END).slice(-2) + ':00:00');
  var after = new Date(end.getTime() + minutes * 60000), before = new Date(start.getTime() - minutes * 60000);
  var how = null, ns = start, ne = end;
  if (after <= dayEnd && free(end, after)) { how = 'after'; ne = after; }
  else if (before >= dayStart && free(before, start)) { how = 'before'; ns = before; }
  var total = had + (how ? minutes : 0);
  var stamp = Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a');
  var add = '\n\n' + (asap ? 'ASAP request' : 'Also requested') + ' via BLP Store Map (' + stamp + ') — combined into this appointment'
    + (how ? ', +' + minutes + ' minutes'
           : ', time NOT extended (no room next to it on ' + techName.split(' ')[0] + "'s calendar) — " + minutes + ' more minutes asked for')
    + ':';
  if (req.notes && String(req.notes).trim()) add += '\n' + String(req.notes).trim();
  if (!req.dryrun) {
    var desc = String(ev.getDescription() || '').replace(/Time allotted: \d+ minutes/, 'Time allotted: ' + total + ' minutes');
    var k = desc.indexOf('\n\nPiano Log:');
    desc = k >= 0 ? desc.slice(0, k) + add + desc.slice(k) : desc + add;
    ev.setDescription(desc);
    if (how) ev.setTime(ns, ne);
  }
  return {ok: true, scheduled: true, combined: true, extended: how, dryrun: !!req.dryrun, tech: techName,
          minutes: total, added: minutes, had: had,
          date: Utilities.formatDate(ns, tz, 'EEE, MMM d'),
          time: Utilities.formatDate(ns, tz, 'h:mm a'),
          summary: found.summary, title: ev.getTitle()};
}

function delSeries_(req) {
  var tz = 'America/Denver';
  var map = techCalMap_();
  var tech = String(req.tech || '').trim().toLowerCase();
  var calId = map[tech] || map[tech.split(/\s+/)[0]] || '';
  if (!calId) return {error: 'no calendar mapped for ' + (req.tech || '?')};
  var cal = calById_(calId);
  if (!cal) return {error: 'no access to ' + calId};
  var date = String(req.date || ''), time = String(req.time || ''), title = String(req.title || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) || !title) return {error: 'title, date (yyyy-MM-dd) and time (HH:mm) required'};
  var hits = cal.getEvents(new Date(date + 'T00:00:00'), new Date(date + 'T23:59:59')).filter(function (ev) {
    return String(ev.getTitle() || '').trim() === title && Utilities.formatDate(ev.getStartTime(), tz, 'HH:mm') === time;
  });
  if (hits.length !== 1) return {error: hits.length ? 'more than one event matches' : 'no "' + title + '" on ' + date + ' at ' + time, matches: hits.length};
  var ev = hits[0];
  if (!ev.isRecurringEvent()) return {error: 'that event is not part of a recurring series — nothing removed'};
  var series = ev.getEventSeries();
  var out = {ok: true, dryrun: !!req.dryrun, tech: req.tech, title: title, when: Utilities.formatDate(ev.getStartTime(), tz, 'EEE MMM d h:mm a')};
  if (!req.dryrun) series.deleteEventSeries();
  return out;
}

/* {tech, title, days:['Mon',…], start:'14:30', end:'15:00', from?:'yyyy-MM-dd',
 *  everyWeeks?: 2 (every other week), description?, dryrun?} → a weekly event series on that tech's own calendar
 * (Tech Calendars tab). Starts on the first matching day on/after `from`
 * (default today; today counts only if the start time hasn't passed). Refuses
 * when the same title already starts at that time on the calendar in the
 * next two weeks, so a second tap can't double it. */
function addRecurring_(req) {
  var tz = 'America/Denver';
  var map = techCalMap_();
  var tech = String(req.tech || '').trim().toLowerCase();
  var calId = map[tech] || map[tech.split(/\s+/)[0]] || '';
  if (!calId) return {error: 'no calendar mapped for ' + (req.tech || '?') + ' on the Tech Calendars tab'};
  var cal = calById_(calId);
  if (!cal) return {error: 'no access to ' + calId};
  var title = String(req.title || '').trim().slice(0, 120);
  if (!title) return {error: 'title required'};
  var hm = function (t) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim()); return m ? {h: +m[1], m: +m[2]} : null; };
  var t1 = hm(req.start), t2 = hm(req.end);
  if (!t1 || !t2 || t2.h * 60 + t2.m <= t1.h * 60 + t1.m) return {error: 'start / end as HH:mm, end after start'};
  var DAY = {mon: CalendarApp.Weekday.MONDAY, tue: CalendarApp.Weekday.TUESDAY, wed: CalendarApp.Weekday.WEDNESDAY,
             thu: CalendarApp.Weekday.THURSDAY, fri: CalendarApp.Weekday.FRIDAY, sat: CalendarApp.Weekday.SATURDAY, sun: CalendarApp.Weekday.SUNDAY};
  var NUM = {mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7};
  var days = (req.days || []).map(function (d) { return String(d).trim().toLowerCase().slice(0, 3); }).filter(function (d) { return DAY[d]; });
  if (!days.length) return {error: 'days required, e.g. ["Mon"]'};
  var pad = function (n) { return ('0' + n).slice(-2); };
  var from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.from || '')) ? String(req.from) : Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var first = null;
  for (var k = 0; k < 14 && !first; k++) {
    var dd = new Date(new Date(from + 'T12:00:00').getTime() + k * 86400000);
    var ymd = Utilities.formatDate(dd, tz, 'yyyy-MM-dd');
    var dow = Number(Utilities.formatDate(dd, tz, 'u'));
    if (!days.some(function (d) { return NUM[d] === dow; })) continue;
    var st = new Date(ymd + 'T' + pad(t1.h) + ':' + pad(t1.m) + ':00');
    if (st <= new Date()) continue;
    first = {st: st, en: new Date(ymd + 'T' + pad(t2.h) + ':' + pad(t2.m) + ':00')};
  }
  if (!first) return {error: 'no matching day in the next two weeks'};
  var norm = function (x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); };
  var dup = cal.getEvents(new Date(), new Date(Date.now() + 15 * 86400000)).filter(function (ev) {
    return norm(ev.getTitle()) === norm(title) && Utilities.formatDate(ev.getStartTime(), tz, 'HH:mm') === pad(t1.h) + ':' + pad(t1.m);
  })[0];
  var every = Math.max(1, Math.min(4, Number(req.everyWeeks) || 1));   // 2 = every other week
  var when = days.map(function (d) { return d.charAt(0).toUpperCase() + d.slice(1); }).join('/') + ' ' + pad(t1.h) + ':' + pad(t1.m) + '–' + pad(t2.h) + ':' + pad(t2.m)
    + (every > 1 ? ', every ' + every + ' weeks' : ', weekly') + ' from ' + Utilities.formatDate(first.st, tz, 'EEE MMM d');
  if (dup) return {error: 'already on the calendar: "' + dup.getTitle() + '" ' + Utilities.formatDate(dup.getStartTime(), tz, 'EEE MMM d h:mm a'), exists: true};
  var out = {ok: true, dryrun: !!req.dryrun, tech: req.tech, calendar: calId, title: title, when: when};
  if (req.dryrun) return out;
  var rule = CalendarApp.newRecurrence().addWeeklyRule();
  if (every > 1) rule = rule.interval(every);
  var rec = rule.onlyOnWeekdays(days.map(function (d) { return DAY[d]; }));
  var series = cal.createEventSeries(title, first.st, first.en, rec, {description: String(req.description || '').slice(0, 1000)});
  out.seriesId = series.getId();
  return out;
}

function setCalDescs_(req) {
  var items = (req.items || []).slice(0, 200), map = null, out = [], updated = 0;
  items.forEach(function (it) {
    var cid = String(it.cal || '');
    if (cid.indexOf('@') < 0) { map = map || techCalMap_(); cid = map[cid.toLowerCase()] || ''; }
    var cal = cid ? calById_(cid) : null;
    if (!cal) { out.push({title: it.title, status: 'no calendar'}); return; }
    var st = new Date(String(it.start || ''));
    if (isNaN(st)) { out.push({title: it.title, status: 'bad start'}); return; }
    var ev = cal.getEvents(new Date(st.getTime() - 60000), new Date(st.getTime() + 60000)).filter(function (e) {
      return e.getTitle() === String(it.title || '') && e.getStartTime().getTime() === st.getTime();
    })[0];
    if (!ev) { out.push({title: it.title, start: it.start, status: 'event not found'}); return; }
    var cur = String(ev.getDescription() || '');
    if (cur !== String(it.expect || '')) { out.push({title: it.title, start: it.start, status: 'note changed since the preview — left alone'}); return; }
    if (!req.dryrun) ev.setDescription(String(it.desc || ''));
    updated++;
    out.push({title: it.title, start: it.start, status: req.dryrun ? 'would update' : 'updated'});
  });
  return {ok: true, dryrun: !!req.dryrun, updated: updated, results: out};
}

/* 🛠 Building maintenance (Melissa 111126terry18, Mark 11/11): a request from
 * the Store Map's top Request menu goes on Korban's own calendar at the START
 * of his next Hardware Buffing Queue block (normally 11:00), for as long as the
 * requester estimated, and the buffing block then starts when it ends — its END
 * stays put (3:00, 2:30 Mondays) for his building cleaning (Mark 11/11). Several
 * requests on one day stack in order. A block must keep at least 30 minutes of
 * buffing, else the next day's block is used. No buffing block on the calendar
 * in the next 3 weeks (next week not approved yet) → the next open slot on his
 * calendar; Approve later starts that day's buffing block after it.
 * req: {task, room?, serial?, minutes 30–180, dryrun?} */
var MAINT_TITLE = '\ud83d\udee0 Building maintenance';
function scheduleMaintenance_(req, who) {
  var tz = 'America/Denver';
  var task = String(req.task || '').trim();
  if (!task) return {error: 'say what needs doing'};
  var room = String(req.room || '').trim().slice(0, 60);
  var minutes = Math.max(30, Math.min(180, Math.round((Number(req.minutes) || 60) / 30) * 30));
  var cal = calById_(TUNING_CAL);   // Korban's own calendar
  if (!cal) return {error: "Korban's calendar is not shared with the bridge account"};
  var pianoTxt = '';
  if (String(req.serial || '').trim()) {
    try {
      var f = findPiano_(pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID)), req.serial, req.row);
      if (!f.error) pianoTxt = (f.summary || '') + ' SN ' + req.serial + (f.location ? ' @ spot ' + f.location : '');
    } catch (eP) {}
  }
  var short = task.replace(/\s+/g, ' ');
  if (short.length > 60) short = short.slice(0, 58).trim() + '\u2026';
  var title = MAINT_TITLE + ': ' + (room ? room + ' \u2014 ' : '') + short;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var now = new Date(), soonest = new Date(now.getTime() + 15 * 60000);
    var blocks = cal.getEvents(soonest, new Date(now.getTime() + 21 * 86400000)).filter(function (ev) {
      return !ev.isAllDayEvent() && /hardware buffing queue/i.test(ev.getTitle() || '') && ev.getStartTime() >= soonest;
    }).sort(function (a, b) { return a.getStartTime() - b.getStartTime(); });
    var pick = null;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i].getEndTime() - blocks[i].getStartTime() >= (minutes + 30) * 60000) { pick = blocks[i]; break; }
    }
    var start, end, buffingNow = '', fallback = false;
    if (pick) {
      start = pick.getStartTime();
      end = new Date(start.getTime() + minutes * 60000);
    } else {
      var slot = openGap_(cal, tz, 'Korban Greenhalgh', minutes);
      if (!slot) return {error: 'no Hardware Buffing Queue block with room and no open ' + minutes + "-minute slot on Korban's calendar in the next 6 weeks"};
      start = slot.start; end = slot.end; fallback = true;
    }
    var desc = 'Requested via BLP Store Map by ' + String(who || 'the team') + ' ('
      + Utilities.formatDate(now, tz, 'MMM d, h:mm a') + ')'
      + (room ? '\nWhere: ' + room : '') + (pianoTxt ? '\nPiano: ' + pianoTxt : '')
      + '\nTime allotted: ' + minutes + ' minutes\n\n' + task
      + (pick ? '\n\nBooked at the start of the Hardware Buffing Queue \u2014 buffing starts when this is done.' : '');
    if (!req.dryrun) {
      cal.createEvent(title, start, end, {description: desc, location: room});
      if (pick) pick.setTime(end, pick.getEndTime());
    }
    if (pick) buffingNow = Utilities.formatDate(end, tz, 'h:mm a');
    return {ok: true, scheduled: true, dryrun: !!req.dryrun, title: title, room: room, minutes: minutes,
            date: Utilities.formatDate(start, tz, 'EEE, MMM d'), time: Utilities.formatDate(start, tz, 'h:mm a'),
            endTime: Utilities.formatDate(end, tz, 'h:mm a'), buffingNow: buffingNow, fallback: fallback};
  } finally { lock.releaseLock(); }
}

function refreshBuffing_(req) {
  var tz = 'America/Denver';
  var cal = calById_(String(req.cal || 'korbangreenhalgh.blp@gmail.com').trim());
  if (!cal) return {error: 'calendar not found or not shared with the bridge account'};
  var ws = String(req.weekStart || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ws)) {   // default: this week's Monday
    var now = new Date(), dow = Number(Utilities.formatDate(now, tz, 'u'));
    var mon = new Date(now.getTime() - (dow - 1) * 86400000);
    ws = Utilities.formatDate(mon, tz, 'yyyy-MM-dd');
  }
  var w0 = new Date(ws + 'T00:00:00'), w1 = new Date(w0.getTime() + 7 * 86400000);
  var text = buffingDesc_();
  if (!text) return {error: 'the buffing list is unreachable — nothing changed'};
  var evs = cal.getEvents(w0, w1).filter(function (ev) { return /hardware buffing queue/i.test(ev.getTitle() || ''); });
  var out = [];
  evs.forEach(function (ev) {
    var old = String(ev.getDescription() || '');
    var tag = (old.match(/^Applied from the Shop Manager schedule proposal.*$/m) || [''])[0];
    var desc = text + (tag ? '\n' + tag : '');
    out.push({when: Utilities.formatDate(ev.getStartTime(), tz, 'EEE h:mm a'), before: old.slice(0, 80), after: desc});
    if (!req.dryrun) ev.setDescription(desc);
  });
  return {ok: true, dryrun: !!req.dryrun, weekStart: ws, updated: out.length, events: out, text: text};
}

function moveEvent_(req) {
  var tz = 'America/Denver';
  var cal = calById_(String(req.cal || '').trim());
  if (!cal) return {error: 'calendar not found or not shared with the bridge account'};
  var serial = String(req.serial || '').trim(), date = String(req.date || '').trim(), time = String(req.time || '').trim();
  if (!serial || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return {error: 'serial, date (yyyy-MM-dd) and time (HH:mm) required'};
  var hits = cal.getEvents(new Date(date + 'T00:00:00'), new Date(date + 'T23:59:59')).filter(function (ev) {
    return !ev.isAllDayEvent() && String(ev.getTitle() || '').indexOf(serial) >= 0
      && Utilities.formatDate(ev.getStartTime(), tz, 'HH:mm') === time;
  });
  if (hits.length !== 1) return {error: hits.length ? 'more than one event matches' : 'no event with ' + serial + ' on ' + date + ' at ' + time, matches: hits.length};
  var ev = hits[0];
  var fmt = function (e) { return Utilities.formatDate(e.getStartTime(), tz, 'EEE, MMM d h:mm a') + '–' + Utilities.formatDate(e.getEndTime(), tz, 'h:mm a') + ' "' + e.getTitle() + '"'; };
  var before = fmt(ev);
  var nd = String(req.newDate || date), nt = String(req.newTime || time);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nd) || !/^\d{2}:\d{2}$/.test(nt)) return {error: 'newDate / newTime malformed'};
  var dur = ev.getEndTime() - ev.getStartTime();
  var ns = new Date(nd + 'T' + nt + ':00'), ne = new Date(ns.getTime() + dur);
  // newEndTime (Mark 12/26): shorten / lengthen it — Curtis's all-day Conover
  // block trimmed to make room for a hand-booked QC
  var net = String(req.newEndTime || '').trim();
  if (net) {
    if (!/^\d{2}:\d{2}$/.test(net)) return {error: 'newEndTime malformed'};
    ne = new Date(nd + 'T' + net + ':00');
    if (ne <= ns) return {error: 'newEndTime must be after the start'};
  }
  var newTitle = String(req.newTitle || '').trim();
  var after = Utilities.formatDate(ns, tz, 'EEE, MMM d h:mm a') + '–' + Utilities.formatDate(ne, tz, 'h:mm a') + ' "' + (newTitle || ev.getTitle()) + '"';
  if (!req.dryrun) {
    if (nd !== date || nt !== time || net) { ev.setTime(ns, ne); if (/tun(e|ing)/i.test(ev.getTitle() || '')) tuneLocSync_(ev, serial); }
    if (newTitle) ev.setTitle(newTitle);
  }
  return {ok: true, dryrun: !!req.dryrun, before: before, after: after, guests: (function () { try { return ev.getGuestList().map(function (g) { return g.getEmail(); }); } catch (e) { return []; } })()};
}

/* Book one QC on the QC & Showroom repairs calendar with the tech as a quiet
 * guest (as Approve does). req: {serial, tech, date 'yyyy-MM-dd', start/end
 * 'HH:mm' Denver, title, note?, dryrun?, force?}. Refused when a QC for that
 * serial is already on the QC calendar a week either side (force overrides). */
function bookQc_(req) {
  var tz = 'America/Denver';
  var serial = String(req.serial || '').trim(), date = String(req.date || '').trim();
  var st = String(req.start || '').trim(), en = String(req.end || '').trim(), title = String(req.title || '').trim();
  if (!serial || !title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(st) || !/^\d{2}:\d{2}$/.test(en))
    return {error: 'serial, title, date (yyyy-MM-dd), start and end (HH:mm) required'};
  if (title.indexOf(serial) < 0) return {error: 'the title must carry the serial (the duplicate checks read it)'};
  var map = techCalMap_(), techName = String(req.tech || '').trim().toLowerCase();
  var calId = map[techName] || '';
  if (!calId) Object.keys(map).forEach(function (k) { if (!calId && k.split(/\s+/)[0] === techName.split(/\s+/)[0]) calId = map[k]; });
  if (!calId) return {error: 'no calendar on the Tech Calendars tab for ' + req.tech};
  var qc = calById_(SERVICE_CAL);
  if (!qc) return {error: 'the QC calendar is not shared with the bridge account'};
  var s = new Date(date + 'T' + st + ':00'), e = new Date(date + 'T' + en + ':00');
  if (!(e > s)) return {error: 'end must be after start'};
  var w0 = new Date(s); w0.setDate(w0.getDate() - 7); var w1 = new Date(s); w1.setDate(w1.getDate() + 7);
  var dup = qc.getEvents(w0, w1).filter(function (ev) {
    var t = String(ev.getTitle() || '');
    return !ev.isAllDayEvent() && /\bqc\b/i.test(t) && qcSerialToks_(t).indexOf(serial.toUpperCase()) >= 0;
  })[0];
  if (dup && !req.force) return {error: 'a QC for ' + serial + ' is already on the QC calendar: ' + dup.getTitle() + ' · ' + Utilities.formatDate(dup.getStartTime(), tz, 'EEE M/d h:mm a')};
  var out = {ok: true, dryrun: !!req.dryrun, title: title, tech: req.tech,
             when: Utilities.formatDate(s, tz, 'EEE M/d h:mm a') + '–' + Utilities.formatDate(e, tz, 'h:mm a')};
  if (req.dryrun) return out;
  var opts = {guests: calId, sendInvites: false, description: (req.note ? String(req.note).slice(0, 500) + '\n' : '') + 'Booked from the Store Map (' + (req.by || 'Mark') + ')'};
  qc.createEvent(title, s, e, opts);
  return out;
}

/* Delete one Service appointment on the QC & Showroom repairs calendar.
 * req: {serial, date: 'yyyy-MM-dd', time: 'HH:mm' (Denver), dryrun?} — all
 * three must match exactly one event, or nothing is touched. */
function deleteService_(req) {
  var tz = 'America/Denver';
  var serial = String(req.serial || '').trim(), date = String(req.date || '').trim(), time = String(req.time || '').trim();
  if (!serial || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return {error: 'serial, date (yyyy-MM-dd) and time (HH:mm) required'};
  var master = calById_(SERVICE_CAL);
  if (!master) return {error: 'the QC & Showroom repairs calendar is not shared with the bridge account'};
  var re = new RegExp(' SN ' + serial.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s|$)');
  var hits = master.getEvents(new Date(date + 'T00:00:00'), new Date(date + 'T23:59:59')).filter(function (ev) {
    var t = ev.getTitle() || '';
    return /^(ASAP )?Service: /.test(t) && re.test(t) && !ev.isAllDayEvent()
      && Utilities.formatDate(ev.getStartTime(), tz, 'HH:mm') === time;
  });
  if (hits.length !== 1) return {error: hits.length ? 'more than one service appointment matches' : 'no service appointment for ' + serial + ' on ' + date + ' at ' + time, matches: hits.length};
  var ev = hits[0];
  var out = {ok: true, removed: true, dryrun: !!req.dryrun, title: ev.getTitle(),
             when: Utilities.formatDate(ev.getStartTime(), tz, 'EEE, MMM d h:mm a') + '–' + Utilities.formatDate(ev.getEndTime(), tz, 'h:mm a'),
             description: String(ev.getDescription() || '')};
  if (!req.dryrun) ev.deleteEvent();
  return out;
}

/**
 * Showroom service/repair request. Availability comes from the assigned
 * technician's calendar (Jake Pulver default); the event is created on the
 * QC & Showroom repairs calendar — the permanent service record — with the
 * technician invited so it reaches their calendar too. req: {serial, row?,
 * techId, techName, notes?, minutes (30-min increments), dryrun?}
 */
/* Days a tech is never booked for a service / QC request (Mark 10/28:
 * Curtis doesn't work Wednesdays or Fridays). A BLANK weekday cell on the
 * Team Schedule tab is a scheduled day off — the same reading the Shop Board
 * and the Friday draft use — and approved whole-day time off counts too.
 * Returns fn('yyyy-MM-dd') → true when the tech is off that day. A row with
 * every weekday blank is read as "no schedule", not "never works". */
function serviceOffDay_(techName, tz) {
  var first = String(techName || '').trim().toLowerCase().split(/\s+/)[0];
  var offDow = {};
  try {
    var vals = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I')
      .getSheetByName('Team Schedule').getDataRange().getValues();
    for (var i = 1; i < vals.length; i++) {
      if (String(vals[i][0] || '').trim().toLowerCase().split(/\s+/)[0] !== first) continue;
      var blank = {}, worked = 0;
      for (var u = 1; u <= 5; u++) {
        if (String(vals[i][u + 1] || '').trim()) worked++; else blank[u] = true;
      }
      if (worked) offDow = blank;
      break;
    }
  } catch (e) {}
  var tOff = {};
  try {
    var from = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    var to = Utilities.formatDate(new Date(Date.now() + 43 * 86400000), tz, 'yyyy-MM-dd');
    tOff = approvedTimeOff_(from, to)[first] || {};
  } catch (eT) {}
  return function (ymd) {
    var u = Number(Utilities.formatDate(new Date(ymd + 'T12:00:00'), tz, 'u'));
    return !!offDow[u] || tOff[ymd] === 'all day';
  };
}
function scheduleService_(req) {
  var tz = 'America/Denver';
  var techId = String(req.techId || 'jakepulver.blp@gmail.com').trim();
  var master = calById_(SERVICE_CAL);
  if (!master) return {error: 'the QC & Showroom repairs calendar is not shared with ' + 'the bridge account (brigham@)'};
  var techCal = calById_(techId);
  var searchCal = techCal || master;
  var minutes = Math.max(30, Math.min(240, Math.round((Number(req.minutes) || 60) / 30) * 30));
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var techName = String(req.techName || (techCal ? techCal.getName() : techId))
    .replace(/^\d+\s*-\s*/, '').trim();
  var title = 'Service: ' + (found.summary || 'piano') + ' SN ' + req.serial
    + (found.location ? ' @ spot ' + found.location : '') + ' — ' + techName;
  // one appointment per piano (Walter 10/16): same tech → add to it
  var hit = existingService_(master, req.serial, techId, techName);
  if (hit && hit.sameTech) return combineService_(master, techCal, hit, req, minutes, found, techName, tz, false);
  var slot = openGap_(searchCal, tz, techName, minutes, serviceOffDay_(techName, tz));
  if (!slot) return {error: 'no open ' + minutes + '-minute slot found on ' + techName + "'s calendar in the next 6 weeks"};
  var desc = 'Requested via BLP Store Map ('
    + Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a') + ')'
    + '\nAssigned to: ' + techName + '\nTime allotted: ' + minutes + ' minutes';
  if (req.notes && String(req.notes).trim()) {
    desc += '\n\nService / repair request:\n' + String(req.notes).trim();
  }
  desc += '\n\nPiano Log: https://pianologapp.netlify.app/#piano=' +
    encodeURIComponent(req.serial);
  if (!req.dryrun) {
    master.createEvent(title, slot.start, slot.end,
      {description: desc, location: String(found.location || ''), guests: techId, sendInvites: true});   // spot in Location (Melissa 9/12)
  }
  return {ok: true, scheduled: true, dryrun: !!req.dryrun, tech: techName,
          minutes: minutes,
          date: Utilities.formatDate(slot.start, tz, 'EEE, MMM d'),
          time: Utilities.formatDate(slot.start, tz, 'h:mm a'),
          summary: found.summary, title: title,
          otherAppointment: hit ? serviceWhen_(hit.ev, tz) + ' (' + String(hit.ev.getTitle() || '').split(' — ').pop() + ')' : ''};
}

/**
 * ASAP showroom service/repair — same request as scheduleService_ but skips
 * the "next open slot" search: books tomorrow (rolled past the weekend and
 * the tech's days off) at 8am on the QC & Showroom repairs calendar, tech invited. If
 * the tech's own calendar already has a "fieldwork" event that morning, the
 * appointment starts right after that event ends instead of at 8am.
 * req: {serial, row?, techId, techName, notes?, minutes, dryrun?}
 */
function scheduleServiceAsap_(req) {
  var tz = 'America/Denver';
  var techId = String(req.techId || 'jakepulver.blp@gmail.com').trim();
  var master = calById_(SERVICE_CAL);
  if (!master) return {error: 'the QC & Showroom repairs calendar is not shared with ' + 'the bridge account (brigham@)'};
  var techCal = calById_(techId);
  var minutes = Math.max(30, Math.min(240, Math.round((Number(req.minutes) || 60) / 30) * 30));
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var techName = String(req.techName || (techCal ? techCal.getName() : techId))
    .replace(/^\d+\s*-\s*/, '').trim();

  // tomorrow, rolled past the weekend and the tech's days off (Curtis is
  // never booked on a Wednesday or Friday — Mark 10/28)
  var isOff = serviceOffDay_(techName, tz);
  var day = new Date(Date.now() + 86400000), y;
  for (var n = 0; n < 21; n++, day = new Date(day.getTime() + 86400000)) {
    y = Utilities.formatDate(day, tz, 'yyyy-MM-dd');
    if (Number(Utilities.formatDate(day, tz, 'u')) > 5 || isOff(y)) continue;
    break;
  }
  // one appointment per piano (Walter 10/16): an appointment with the same
  // tech that is already on or before the ASAP day takes the request
  var hit = existingService_(master, req.serial, techId, techName);
  if (hit && hit.sameTech && Utilities.formatDate(hit.ev.getStartTime(), tz, 'yyyy-MM-dd') <= y) {
    return combineService_(master, techCal, hit, req, minutes, found, techName, tz, true);
  }

  // 8:00, or right after any field work / booked customer appointment that
  // would overlap it (Mark 11/30 — McKinly's 8:00 "Saratoga Springs:
  // GZ/SC/QB: …" tuning only counted as field work if titled "field work")
  var start = new Date(y + 'T08:00:00');
  if (techCal) {
    var fixedEv = techCal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59'))
      .filter(function (ev) { return !ev.isAllDayEvent() && asapFixedEvent_(ev); });
    for (var g = 0, again = true; again && g < 10; g++) {
      again = false;
      var endTry = new Date(start.getTime() + minutes * 60000);
      fixedEv.forEach(function (ev) {
        if (ev.getStartTime() < endTry && ev.getEndTime() > start) { start = new Date(ev.getEndTime().getTime()); again = true; }
      });
    }
  }
  var end = new Date(start.getTime() + minutes * 60000);

  var title = 'ASAP Service: ' + (found.summary || 'piano') + ' SN ' + req.serial
    + (found.location ? ' @ spot ' + found.location : '') + ' — ' + techName;
  var desc = 'ASAP request via BLP Store Map ('
    + Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a') + ')'
    + '\nAssigned to: ' + techName + '\nTime allotted: ' + minutes + ' minutes';
  if (req.notes && String(req.notes).trim()) {
    desc += '\n\nService / repair request:\n' + String(req.notes).trim();
  }
  desc += '\n\nPiano Log: https://pianologapp.netlify.app/#piano=' +
    encodeURIComponent(req.serial);

  if (!req.dryrun) {
    master.createEvent(title, start, end, {description: desc, location: String(found.location || ''), guests: techId, sendInvites: true});
  }
  var shifted = techCal ? asapShiftBlocks_(techCal, y, start, end, tz, !!req.dryrun) : {moved: [], notMoved: []};
  return {ok: true, scheduled: true, asap: true, dryrun: !!req.dryrun, tech: techName,
          moved: shifted.moved, notMoved: shifted.notMoved,
          minutes: minutes,
          date: Utilities.formatDate(start, tz, 'EEE, MMM d'),
          time: Utilities.formatDate(start, tz, 'h:mm a'),
          summary: found.summary, title: title,
          otherAppointment: hit ? serviceWhen_(hit.ev, tz) + ' (' + String(hit.ev.getTitle() || '').split(' — ').pop() + ')' : ''};
}

/* ⚡ ASAP service (Mark 11/30): the tech's own blocks that day that overlap
 * the appointment now start when it ends. A block that runs past the
 * appointment keeps its end time (it just starts later); a block that sat
 * entirely inside it moves to the appointment's end with its full length,
 * and anything it then overlaps starts after it, in order. A block that
 * began BEFORE the appointment is split around it: the part before stays,
 * the rest picks up when the appointment ends. Left alone: field work and
 * booked customer appointments (the appointment is already placed after
 * them), service appointments, all-day
 * events, and "out"/"off" events. Events the tech is only a guest on can't
 * be moved and are reported. */
// field work or a booked customer appointment — never moved, and an ASAP
// appointment goes after it: "Field…" / "field work" titles, the GZ/SC/QB
// tuning code, or a street-address location (the clock-in pop-up's test)
function asapFixedEvent_(ev) {
  var t = String(ev.getTitle() || '');
  var loc = ''; try { loc = String(ev.getLocation() || ''); } catch (eL) {}
  return /field\s*work|^\s*field\b|\bfield\s*:/i.test(t) || /GZ\/SC\/QB/i.test(t)
    || (loc.length > 10 && /\d/.test(loc) && /,|\bUT\b|\b\d{5}\b/.test(loc));
}
function asapShiftBlocks_(cal, y, start, end, tz, dryrun) {
  var moved = [], stuck = [];
  var fmt = function (d) { return Utilities.formatDate(d, tz, 'h:mm a'); };
  var evs = [];
  try { evs = cal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59')); } catch (eG) { return {moved: moved, notMoved: ['calendar unreadable']}; }
  evs = evs.filter(function (ev) {
    if (ev.isAllDayEvent()) return false;
    var t = String(ev.getTitle() || '');
    if (asapFixedEvent_(ev) || /^(ASAP )?Service: /.test(t) || /\b(out|off)\b/i.test(t)) return false;
    return ev.getEndTime() > start;
  }).sort(function (a, b) { return a.getStartTime() - b.getStartTime(); });
  var cursor = end;
  evs.forEach(function (ev) {
    var es = ev.getStartTime(), ee = ev.getEndTime();
    if (es >= cursor) return;   // starts after the appointment (and anything pushed into it)
    var name = String(ev.getTitle() || '').slice(0, 40);
    try {
      if (es < start) {   // began before the appointment: split around it
        var tail = ee > cursor ? ee : new Date(cursor.getTime() + (ee.getTime() - start.getTime()));
        moved.push(name + ' → ' + fmt(es) + '–' + fmt(start) + ', then ' + fmt(cursor) + '–' + fmt(tail));
        if (!dryrun) {
          var desc = ''; try { desc = String(ev.getDescription() || ''); } catch (eD) {}
          var loc = ''; try { loc = String(ev.getLocation() || ''); } catch (eL) {}
          ev.setTime(es, start);
          cal.createEvent(ev.getTitle(), cursor, tail, {description: desc, location: loc});
        }
        if (tail > cursor && ee <= cursor) cursor = tail;
        return;
      }
      var ne = ee > cursor ? ee : new Date(cursor.getTime() + (ee.getTime() - es.getTime()));
      moved.push(name + ' → ' + fmt(cursor) + '–' + fmt(ne));
      if (!dryrun) ev.setTime(cursor, ne);
      if (ee <= cursor) cursor = ne;
    } catch (eM) { stuck.push(name); }
  });
  return {moved: moved, notMoved: stuck};
}

/* 🧹 Cleaning request (Walter 9/28): a piano-card action that books
 * Myrrhanda for a TWO-HOUR cleaning on the next working day (tomorrow; a
 * Saturday/Sunday rolls to Monday), on her OWN calendar — cleaning is shop
 * work, not a tuning or a QC, so no organizer calendar. Starts 8:00, or right
 * after any fixed (non-Apply) event that overlaps 8–10: a field stop, a
 * personal appointment, an "off". Blocks the weekly Approve put on her
 * calendar that day and that end after the cleaning starts all slide two
 * hours later, in order, so the cleaning comes first and nothing is lost.
 * Events she is only a GUEST on (QC calendar invites) cannot be moved and are
 * reported instead. The moved blocks never run past 4:00 PM — her day stays
 * eight hours, so a block that ended at 4:00 gets two hours shorter rather
 * than later, and one squeezed out entirely is removed and reported. No text
 * for now (Walter 9/28): she sees it when she reviews her day.
 * req: {serial, row?, notes?, dryrun?} */
var CLEANING_TECH = 'Myrrhanda';
function scheduleCleaning_(req, who) {
  var tz = 'America/Denver';
  var map = techCalMap_();
  var techId = map[CLEANING_TECH.toLowerCase()] || map['myrrhanda lamping'] || '';
  if (!techId) return {error: 'Myrrhanda has no calendar on the Tech Calendars tab'};
  var cal = null;
  try { cal = calById_(techId); } catch (eC) {}
  if (!cal) return {error: 'no access to ' + techId};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  // next working day
  var day = new Date(Date.now() + 86400000);
  var dow = Number(Utilities.formatDate(day, tz, 'u'));
  if (dow === 6) day = new Date(day.getTime() + 2 * 86400000);
  else if (dow === 7) day = new Date(day.getTime() + 1 * 86400000);
  var y = Utilities.formatDate(day, tz, 'yyyy-MM-dd');
  var evs = cal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59'));
  var applied = [], fixed = [];
  evs.forEach(function (ev) {
    if (ev.isAllDayEvent()) return;
    var d = ''; try { d = String(ev.getDescription() || ''); } catch (eD) {}
    (d.indexOf(APPLIED_TAG) >= 0 ? applied : fixed).push(ev);
  });
  // 8:00, pushed past any fixed event that overlaps the two-hour window
  var start = new Date(y + 'T08:00:00'), guard = 0, again = true;
  while (again && guard++ < 10) {
    again = false;
    var endTry = new Date(start.getTime() + 7200000);
    for (var i = 0; i < fixed.length; i++) {
      var fs = fixed[i].getStartTime(), fe = fixed[i].getEndTime();
      if (fs < endTry && fe > start) { start = new Date(fe.getTime()); again = true; }
    }
  }
  var end = new Date(start.getTime() + 7200000);
  // applied blocks that end after the cleaning starts slide two hours later,
  // capped at 4:00 PM so her day stays eight hours
  var moved = [], stuck = [];
  var fourPm = new Date(y + 'T16:00:00');
  applied.sort(function (a, b) { return a.getStartTime() - b.getStartTime(); }).forEach(function (ev) {
    var es = ev.getStartTime(), ee = ev.getEndTime();
    if (ee <= start) return;
    var ns = new Date(es.getTime() + 7200000);
    var ne = new Date(Math.min(ee.getTime() + 7200000, fourPm.getTime()));
    var name = String(ev.getTitle() || '').slice(0, 40);
    if (ns.getTime() >= ne.getTime() - 15 * 60000) {   // nothing left before 4:00 PM
      var lbl = name + ' → removed (no room before 4:00 PM)';
      if (req.dryrun) { moved.push(lbl); return; }
      try { ev.deleteEvent(); moved.push(lbl); } catch (eX) { stuck.push(name); }
      return;
    }
    var label = name + ' → ' + Utilities.formatDate(ns, tz, 'h:mm a') + '–' + Utilities.formatDate(ne, tz, 'h:mm a');
    if (req.dryrun) { moved.push(label); return; }
    try { ev.setTime(ns, ne); moved.push(label); }
    catch (eM) { stuck.push(name); }
  });
  var title = 'Cleaning: ' + (found.summary || 'piano') + ' SN ' + req.serial
    + (found.location ? ' @ spot ' + found.location : '') + ' — Myrrhanda Lamping';
  var desc = 'Requested via BLP Store Map (' + Utilities.formatDate(new Date(), tz, 'MMM d, h:mm a') + ')'
    + '\nAssigned to: Myrrhanda Lamping\nTime allotted: 120 minutes';
  if (req.notes && String(req.notes).trim()) desc += '\n\nCleaning request:\n' + String(req.notes).trim();
  desc += '\n\nPiano Log: https://pianologapp.netlify.app/#piano=' + encodeURIComponent(req.serial);
  var dateS = Utilities.formatDate(start, tz, 'EEE, MMM d'), timeS = Utilities.formatDate(start, tz, 'h:mm a'), endS = Utilities.formatDate(end, tz, 'h:mm a');
  if (!req.dryrun) {
    cal.createEvent(title, start, end, {description: desc, location: String(found.location || '')});
    // no text for now (Walter 9/28) — the calendar is the notice
  }
  return {ok: true, scheduled: true, dryrun: !!req.dryrun, tech: 'Myrrhanda Lamping', minutes: 120,
          date: dateS, time: timeS, endTime: endS, moved: moved, notMoved: stuck,
          summary: found.summary, title: title};
}

/**
 * In-store move request. All requests batch into ONE event at 7am on the
 * next Monday on the moving calendar ("In-store moves — Store Map
 * requests"): the first request each week creates it, later ones append a
 * line to its description. req: {serial, row?, newSpot?, notes?, dryrun?}
 */
function requestMove_(req, who) {
  var tz = 'America/Denver';
  var cal = calById_(MOVING_CAL);
  if (!cal) return {error: 'the moving calendar is not shared with ' + 'the bridge account (brigham@)'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  // next Monday, starting tomorrow (requests made ON a Monday go to the
  // following week's batch — today's 7am move is already underway)
  var day = null;
  for (var d = 1; d <= 7; d++) {
    var cand = new Date(Date.now() + d * 86400000);
    if (Number(Utilities.formatDate(cand, tz, 'u')) === 1) { day = cand; break; }
  }
  var y = Utilities.formatDate(day, tz, 'yyyy-MM-dd');
  var start = new Date(y + 'T07:00:00');
  var end = new Date(y + 'T08:00:00');
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  var line = '• ' + (found.summary || 'piano') + ' SN ' + req.serial
    + (found.location ? ' — from ' + found.location : '')
    + (req.newSpot ? ' → to ' + String(req.newSpot).trim() : '')
    + (req.notes && String(req.notes).trim() ? ' (' + String(req.notes).trim() + ')' : '')
    + (name && name.indexOf('Team') !== 0 ? ' [' + name + ']' : '');
  if (!req.dryrun) {
    var evs = cal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59'));
    var ev = null;
    for (var i = 0; i < evs.length; i++) {
      if ((evs[i].getTitle() || '').indexOf(MOVE_EVENT_TITLE) === 0) { ev = evs[i]; break; }
    }
    if (ev) {
      ev.setDescription((ev.getDescription() || '') + '\n' + line);
    } else {
      cal.createEvent(MOVE_EVENT_TITLE, start, end,
        {description: 'Grouped in-store move requests from the Store Map app:\n\n' + line});
    }
  }
  return {ok: true, scheduled: true, dryrun: !!req.dryrun,
          date: Utilities.formatDate(start, tz, 'EEE, MMM d'),
          iso: y, time: '7:00 AM', summary: found.summary, line: line};
}

/**
 * Sale price — written into the Piano Log's PRICE column (found by header
 * name on row 2). Used by the For Sale popup on the map's data card.
 */
function setPrice_(req, who) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  // the sheet's real price column is "TAG / INVOICE PRICE" (col BJ) —
  // the bare "PRICE" column was a duplicate the bridge once created
  var col = -1, fallback = -1;
  for (var c = 0; c < hdr.length; c++) {
    var h = String(hdr[c] || '').trim().toUpperCase();
    if (h === 'TAG / INVOICE PRICE') { col = c + 1; break; }
    if (h === 'PRICE' && fallback < 0) fallback = c + 1;
  }
  if (col < 0) col = fallback;
  if (col < 0) return {error: 'no TAG / INVOICE PRICE column found in the Piano Log'};
  var raw = String(req.price == null ? '' : req.price).replace(/[^0-9.]/g, '');
  if (!raw) return {error: 'price required'};
  var num = Number(raw);
  if (!num || num <= 0) return {error: 'that does not look like a price'};
  var cell = sh.getRange(found.row, col);
  var prev = String(cell.getValue() || '');
  var pretty = '$' + num.toLocaleString('en-US');
  cell.setValue(pretty);
  // every added/changed price emails info@ the Price Tag Maker link for it (no PDF since 10/30).
  // Compare as NUMBERS (Melissa 10/25, 102426terry09): Sheets stores "$24,998"
  // as 24998, so a second save of the same price read "24998" !== "$24,998"
  // and sent a "Price updated" email for a price that hadn't changed.
  var prevNum = Number(String(prev).replace(/[^0-9.]/g, ''));
  var changed = !(prevNum > 0 && Math.abs(prevNum - num) < 0.005);
  if (prev && prevNum > 0) prev = '$' + prevNum.toLocaleString('en-US');   // "$24,000 → $24,998", not "24000 → …"
  if (!req.silent && changed) {
    try { sendTagEmail_(found, String(req.serial || ''), prev, pretty, who); }
    catch (mailErr) { /* the price is saved either way */ }
  }
  return {ok: true, row: found.row, summary: found.summary,
          previous: prev, price: pretty};
}

/**
 * Curtis Harper request — appends a row to the "Requested" tab of the
 * Curtis Harper work orders spreadsheet, matching its columns:
 * Ownership | Priority | DATE REQUESTED | location | PIANO/SERIAL # |
 * Issue | Pic | TYPE OF FINISH | ... req: {serial, row?, ctype
 * (Plate/Touch up/Decal/Other), notes?, dryrun?}
 */
function curtisRequest_(req, who) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  // serial optional: top-bar requests aren't tied to a piano
  var found = String(req.serial || '').trim()
    ? findPiano_(sh, req.serial, req.row)
    : {summary: String(req.pianoText || '').trim() || '(no specific piano)', location: '', row: 0};
  if (found.error) return found;
  var owner = found.row ? String(sh.getRange(found.row, 2).getValue() || '') : '';
  var ownership = /consign/i.test(owner) ? 'Consignment'
    : (!owner || /blp|reno|brigham/i.test(owner)) ? 'BLP' : 'Client';
  var ctype = String(req.ctype || 'Other').trim();
  var issue = ctype + (req.notes && String(req.notes).trim()
    ? ' — ' + String(req.notes).trim() : '');
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  if (req.dryrun) return {ok: true, dryrun: true, summary: found.summary, ownership: ownership};
  var css;
  try { css = SpreadsheetApp.openById(CURTIS_SHEET_ID); }
  catch (e) { return {error: 'the Curtis Harper work orders sheet is not shared with the bridge account (brigham@)'}; }
  var tab = css.getSheetByName(CURTIS_TAB) || css.getSheets()[0];
  var rowVals = [
    ownership, '',                                                        // Ownership, Priority
    Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yy'),         // DATE REQUESTED
    String(found.location || ''),                                         // location
    (found.summary || 'Piano') + ' ' + String(req.serial || ''),          // PIANO/SERIAL #
    issue + (name && name.indexOf('Team') !== 0 ? ' [' + name + ']' : ''),// Issue
  ];
  // into its SECTION, not the bottom (Walter 10/7): appendRow put every new
  // request under "Work is completed, but not yet paid & received", where it
  // read as finished work. Plates go at the end of the Plates list; touch-ups,
  // decals and anything else at the end of "In store, small projects".
  var plate = /^plate/i.test(ctype);
  var at = curtisSectionEnd_(tab, plate ? 'plates' : 'small');
  if (at > 0) {
    tab.insertRowAfter(at);
    tab.getRange(at + 1, 1, 1, rowVals.length).setValues([rowVals]);
    if (plate) { try { tab.getRange(at + 1, 14).insertCheckboxes(); } catch (eCb) {} }   // N: Korban's screws box
  } else {
    tab.appendRow(rowVals);   // section banners missing — old behaviour rather than nothing
  }
  return {ok: true, summary: found.summary, tab: tab.getName(), row: at > 0 ? at + 1 : tab.getLastRow(),
          section: at > 0 ? (plate ? 'Plates' : 'In store, small projects') : 'bottom (sections not found)'};
}

/* Last row of a section on Curtis's Requested tab: 'plates' ends just above
 * the "Small/medium sized in-store repairs" line, 'small' just above
 * "Larger projects". Returns 0 when the marker isn't found. */
function curtisSectionEnd_(tab, which) {
  var vals = tab.getRange(1, 1, Math.max(1, tab.getLastRow()), 1).getValues();
  var re = which === 'plates' ? /^\s*small\/medium/i : /^\s*larger projects/i;
  for (var i = 0; i < vals.length; i++) {
    if (re.test(String(vals[i][0] || ''))) return i;   // row i+1 is the marker → section ends at row i
  }
  return 0;
}
/* One-time fix (Walter 10/7): move the app's requests that appendRow left at
 * the bottom (Melissa flagged them "<<Are these new…") into their sections.
 * ?dryrun=1 lists what would move. Plate issues → Plates; others → small. */
function curtisMoveStranded_(dry) {
  var tab = SpreadsheetApp.openById(CURTIS_SHEET_ID).getSheetByName(CURTIS_TAB);
  var find = function () {   // stranded rows below the "Work is completed" banner, top first
    var vals = tab.getRange(1, 1, tab.getLastRow(), 7).getValues(), done = 0, rows = [];
    for (var i = 0; i < vals.length; i++) {
      if (/^\s*-+\s*work is completed/i.test(String(vals[i][0] || ''))) done = i + 1;
      else if (done && /^<<\s*are these new/i.test(String(vals[i][6] || ''))) {
        var issue = String(vals[i][5] || '');
        rows.push({row: i + 1, piano: String(vals[i][4] || '').slice(0, 50), issue: issue.slice(0, 60),
                   which: /^\s*plate\b/i.test(issue) ? 'plates' : 'small'});
      }
    }
    return rows;
  };
  var list = find(), out = [];
  if (dry) return {ok: true, dryrun: true, wouldMove: list.map(function (r) {
    return {row: r.row, piano: r.piano, issue: r.issue, to: r.which === 'plates' ? 'Plates' : 'In store, small projects'}; })};
  for (var guard = 0; guard < 20; guard++) {
    var cur = find();
    if (!cur.length) break;
    var r = cur[0], end = curtisSectionEnd_(tab, r.which);
    if (!end) { out.push({piano: r.piano, error: 'section not found'}); break; }
    tab.moveRows(tab.getRange(r.row + ':' + r.row), end + 1);   // becomes the section's last row
    if (r.which === 'plates') { try { tab.getRange(end + 1, 14).insertCheckboxes(); } catch (eCb) {} }
    out.push({piano: r.piano, issue: r.issue, to: r.which === 'plates' ? 'Plates' : 'In store, small projects', nowRow: end + 1});
  }
  return {ok: true, moved: out};
}

/**
 * Admin request — either emailed immediately to the chosen admin, or
 * collected on the WALK AROUND ADMIN NOTES tab and sent as one digest to
 * info@ every Monday at 8am. req: {serial, row?, adminEmail, adminName,
 * notes?, when: 'now'|'monday', dryrun?}
 */
function adminRequest_(req, who) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  // serial optional: top-bar requests aren't tied to a piano
  var found = String(req.serial || '').trim()
    ? findPiano_(sh, req.serial, req.row)
    : {summary: String(req.pianoText || '').trim() || '(no specific piano)', location: '', row: 0};
  if (found.error) return found;
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  var adminName = String(req.adminName || 'Admin');
  var adminEmail = String(req.adminEmail || '').trim();
  var okAdmin = ADMINS.some(function (a) { return a.email === adminEmail; });
  if (!okAdmin) return {error: 'unknown admin: ' + adminEmail};
  if (req.dryrun) return {ok: true, dryrun: true, summary: found.summary};
  if (req.when === 'monday') {
    var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
    var tab = ss.getSheetByName(ADMIN_NOTES_TAB);
    if (!tab) {
      tab = ss.insertSheet(ADMIN_NOTES_TAB, ss.getSheets().length);   // LAST tab
      tab.appendRow(['When', 'For', 'Piano', 'Serial', 'Spot', 'Request', 'By', 'Sent']);
      tab.setFrozenRows(1);
    }
    tab.appendRow([new Date(), adminName, found.summary || '', String(req.serial || ''),
                   String(found.location || ''), String(req.notes || ''), name, '']);
    return {ok: true, batched: true, summary: found.summary,
            note: 'in Monday morning batch'};
  }
  var logUrl = 'https://pianologapp.netlify.app/#piano=' + encodeURIComponent(req.serial);
  MailApp.sendEmail({
    to: adminEmail,
    subject: '📋 Admin request: ' + (found.summary || 'piano') + ' — SN ' + req.serial,
    htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px">'
      + '<h2 style="margin:0 0 8px">Admin request from the Store Map</h2>'
      + '<p style="font-size:15px;margin:6px 0"><b>' + esc_(found.summary || 'Piano') + '</b><br>'
      + 'Serial ' + esc_(req.serial) + (found.location ? ' · Spot ' + esc_(found.location) : '') + '</p>'
      + (req.notes && String(req.notes).trim()
         ? '<p style="font-size:14px;white-space:pre-wrap;border-left:3px solid #9e2020;padding-left:10px">'
           + esc_(String(req.notes).trim()) + '</p>' : '')
      + '<p style="font-size:13px;color:#555">Requested by ' + esc_(name || 'the team') + '.</p>'
      + '<p style="font-size:13px"><a href="' + APP_URL + '" style="color:#9e2020">Store Map</a> · '
      + '<a href="' + logUrl + '" style="color:#9e2020">Piano Log</a></p></div>',
    body: 'Admin request for ' + (found.summary || 'piano') + ' SN ' + req.serial
      + (req.notes ? '\n\n' + String(req.notes).trim() : '') + '\n\nRequested by ' + (name || 'the team'),
    name: 'BLP Store Map',
  });
  return {ok: true, sent: true, summary: found.summary, sentTo: adminEmail};
}

// every Monday 8am (Denver): email all unsent WALK AROUND ADMIN NOTES rows
// to info@ in one digest, then mark them sent
function mondayAdminDigest() {
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var tab = ss.getSheetByName(ADMIN_NOTES_TAB);
  if (!tab || tab.getLastRow() < 2) return;
  var n = tab.getLastRow() - 1;
  var vals = tab.getRange(2, 1, n, 8).getValues();
  var tz = 'America/Denver';
  var pending = [];
  for (var i = 0; i < vals.length; i++) {
    if (!String(vals[i][7] || '').trim()) pending.push({i: i, r: vals[i]});
  }
  if (!pending.length) return;
  // one digest PER ADMIN — each admin gets only their own requests
  var byAdmin = {};
  pending.forEach(function (p) {
    var k = String(p.r[1] || 'Admin');
    (byAdmin[k] = byAdmin[k] || []).push(p);
  });
  Object.keys(byAdmin).forEach(function (adminName) {
    var admin = null;
    for (var a = 0; a < ADMINS.length; a++) {
      if (ADMINS[a].name === adminName) { admin = ADMINS[a]; break; }
    }
    var to = admin ? admin.email : ADMIN_DIGEST_TO;
    var list = byAdmin[adminName];
    var rows = list.map(function (p) {
      var when = p.r[0] instanceof Date ? Utilities.formatDate(p.r[0], tz, 'EEE MMM d, h:mm a') : String(p.r[0]);
      return '<tr><td style="padding:5px 10px 5px 0;border-bottom:1px solid #eee;white-space:nowrap">' + esc_(when) + '</td>'
        + '<td style="padding:5px 10px 5px 0;border-bottom:1px solid #eee">' + esc_(String(p.r[2])) + (p.r[3] ? ' (SN ' + esc_(String(p.r[3])) + ')' : '') + (p.r[4] ? ' · spot ' + esc_(String(p.r[4])) : '') + '</td>'
        + '<td style="padding:5px 10px 5px 0;border-bottom:1px solid #eee">' + esc_(String(p.r[5])) + '</td>'
        + '<td style="padding:5px 0;border-bottom:1px solid #eee;color:#777">' + esc_(String(p.r[6])) + '</td></tr>';
    }).join('');
    MailApp.sendEmail({
      to: to,
      subject: '📋 Your Monday admin requests — ' + list.length + ' from the Store Map',
      htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:720px">'
        + '<h2 style="margin:0 0 10px">' + esc_(adminName) + ' — requests collected for you since last Monday</h2>'
        + '<table style="border-collapse:collapse;font-size:13px;width:100%">'
        + '<tr><th style="text-align:left;padding:4px 10px 4px 0;font-size:10px;color:#8a929a">WHEN</th>'
        + '<th style="text-align:left;padding:4px 10px 4px 0;font-size:10px;color:#8a929a">PIANO</th>'
        + '<th style="text-align:left;padding:4px 10px 4px 0;font-size:10px;color:#8a929a">REQUEST</th>'
        + '<th style="text-align:left;padding:4px 0;font-size:10px;color:#8a929a">BY</th></tr>'
        + rows + '</table>'
        + '<p style="font-size:12px;color:#8a929a;margin-top:14px">Collected on the WALK AROUND ADMIN NOTES tab of the Piano Log. Sent every Monday at 8 AM.</p></div>',
      body: list.length + ' admin requests for ' + adminName + ' — see the WALK AROUND ADMIN NOTES tab of the Piano Log.',
      name: 'BLP Store Map',
    });
  });
  var stamp = Utilities.formatDate(new Date(), tz, 'M/d/yyyy');
  pending.forEach(function (p) { tab.getRange(p.i + 2, 8).setValue(stamp); });
}

// one-time: install the Monday 8am digest trigger (idempotent)
function setupAdminDigest_() {
  var have = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'mondayAdminDigest';
  });
  if (!have) {
    ScriptApp.newTrigger('mondayAdminDigest').timeBased()
      .onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8)
      .inTimezone('America/Denver').create();
  }
  return {ok: true, installed: !have, already: have};
}

/**
 * Phases-done checklist — phases a piano has COMPLETED (so later phases
 * can proceed even out of order). Comma-separated names in a PHASES DONE
 * column (header row 2). req: {serial, row?, phases: [...]}
 */
// per-piano client-reports switch — 'No' hides the piano from client
// reporting everywhere (map card button + Shop manager Client Reports)
// snooze for Waiting pianos: when to check whether the wait is over.
// Stored in a CHECK BACK column (header row 2). req: {serial,row?,date}
function setSnooze_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'CHECK BACK') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('CHECK BACK'); col = last + 1; }
  var val = String(req.date || '').trim();
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, checkBack: val};
}

/* which Cabinetry Storage shelves hold this piano's stripped parts —
   comma-separated tokens like "7-L3, 8-5" in a CABINETRY column */
/* Accidental duplicate cleanup (non-destructive): prefixes the OWNER cell
 * (col B) with "(DUPLICATE)" so the data parsers' existing exclusion rule
 * (same one that already drops "NEVER RECEIVED" rows) removes this row
 * from the map/reports on the next fetch. The row and its full history
 * stay in the sheet — reversible by editing that one cell.
 * req: {serial, row, realRef?} */
function markDuplicate_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var ownerCell = sh.getRange(found.row, 2);
  var owner = String(ownerCell.getValue() || '');
  if (owner.toLowerCase().indexOf('duplicate') < 0) {
    ownerCell.setValue('(DUPLICATE) ' + owner);
  }
  return {ok: true, row: found.row, summary: found.summary};
}

/* Undo markDuplicate_: strips the "(DUPLICATE)" prefix back off, putting
 * the row back on the map/reports on the next fetch. req: {serial, row} */
function unmarkDuplicate_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var ownerCell = sh.getRange(found.row, 2);
  var owner = String(ownerCell.getValue() || '');
  ownerCell.setValue(owner.replace(/^\(DUPLICATE\)\s*/i, ''));
  return {ok: true, row: found.row, summary: found.summary};
}

/* Manual override for which map icon a piano gets (grand/upright/digital)
 * — for the rare case CATEGORY + summary text both mislead pianoType()'s
 * auto-detection. req: {serial, row, type: 'grand'|'upright'|'digital'|''}
 * (blank clears the override, reverting to auto-detection). */
function setTypeOverride_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'TYPE OVERRIDE') { col = c + 1; break; }
  }
  var val = String(req.type || '').trim().toLowerCase();
  if (val && ['grand', 'upright', 'digital'].indexOf(val) < 0) return {error: 'type must be grand, upright, or digital'};
  if (col < 0) { if (!val) return {ok: true, row: found.row, summary: found.summary, type: ''};
    sh.getRange(2, last + 1).setValue('TYPE OVERRIDE'); col = last + 1; }
  var prev = String(sh.getRange(found.row, col).getValue() || '');
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, previous: prev, type: val};
}

// helper: find-or-create a named column on the Piano Log header row (row 2)
function pianoCol_(sh, name) {
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === name) return c + 1;
  }
  sh.getRange(2, last + 1).setValue(name);
  return last + 1;
}

function setTagSnapshot_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var col = pianoCol_(sh, 'TAG SNAPSHOT');
  var val = String(req.snapshot == null ? '' : req.snapshot).slice(0, 8000);
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary};
}

function setKeyService_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var col = pianoCol_(sh, 'KEY SERVICE');
  var ok = ['ivory', 'acrylic', 'ebony'];   // keytops are acrylic, never "plastic" (Arnold 10/23)
  var keep = String(req.keys == null ? '' : req.keys).split(',')
    .map(function (t) { return t.trim().replace(/^plastic$/i, 'Acrylic'); })
    .filter(function (t) { return ok.indexOf(t.toLowerCase()) >= 0; });
  var val = keep.join(', ');
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, keys: val};
}

/* ===================== WORK CLOCK (per-piano time tracking) =====================
 * One "Time Log" tab on the report sheet is the ledger every punch surface
 * writes to (card button, QR scan, dock, manager corrections). THE rule:
 * a tech has at most ONE open session — clockin always closes the previous
 * open row first and reports what it closed. clockout accepts an optional
 * backdated endAt (the dock's "clock out at last activity" nudge). */
var TIME_LOG_TAB = 'Time Log';
function timeLogSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(TIME_LOG_TAB);
  if (!sh) {
    sh = ss.insertSheet(TIME_LOG_TAB, ss.getSheets().length);
    sh.getRange(1, 1, 1, 10).setValues([['Tech', 'Serial', 'Piano', 'Phase',
      'Clock In', 'Clock Out', 'Minutes', 'Source', 'Closed By', 'Void']]);
    sh.setFrozenRows(1);
  }
  return ensureCol_(sh, 10, 'Void');
}

/* ===================== VOIDING A PUNCH (Mark 9/16) =====================
 * A punch that should never have existed — the classic is a clock-in and a
 * clock-out a minute apart — is VOIDED, not deleted: the row stays, struck
 * through, carrying who voided it and why. Payroll questions surface weeks
 * later, and "the row Melissa removed" is an answer nobody can check.
 * Column J (Time Log) / H (Payroll Clock) holds the stamp; empty = live.
 * Everything that counts minutes, finds an open session, or looks for
 * evidence of a working day skips a voided row. */
function ensureCol_(sh, col, label) {
  var key = 'col' + col + label + '_' + sh.getSheetId();
  var cache = CacheService.getScriptCache();
  if (cache.get(key)) return sh;              // one check an hour, not one per call
  try {
    var max = sh.getMaxColumns();
    if (max < col) sh.insertColumnsAfter(max, col - max);
    if (!String(sh.getRange(1, col).getValue() || '').trim()) sh.getRange(1, col).setValue(label);
    cache.put(key, '1', 3600);
  } catch (e) {}
  return sh;
}
function clockTech_(req) {
  var n = String((req.user && req.user.name) || '').replace(/\s*\(.*$/, '').trim();
  return n;
}
function openSessionRow_(sh, tech) {
  var last = sh.getLastRow();
  if (last < 2) return null;
  var from = Math.max(2, last - 400);   // open rows are always near the bottom
  var vals = sh.getRange(from, 1, last - from + 1, 10).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (vals[i][9]) continue;   // a voided punch is not the tech's open session
    // finishKey_, not an exact compare (Walter 9/23): a session stored as
    // "Sadie Erickson (session expired — unverified)" was invisible to her
    // day clock-out, so it stayed open until the overnight sweep closed it at
    // 6 PM — 9/15, row 442, on top of the real session day-out HAD closed.
    if (finishKey_(vals[i][0]) === finishKey_(tech) && !vals[i][5]) {
      return {row: from + i, v: vals[i]};
    }
  }
  return null;
}
// the tech's newest CLOSED session (row + values A:F) — for the re-join rule
function recentClosedRow_(sh, tech) {
  var last = sh.getLastRow();
  if (last < 2) return null;
  var from = Math.max(2, last - 120);
  var vals = sh.getRange(from, 1, last - from + 1, 10).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (vals[i][9]) continue;   // never re-join a voided session
    if (finishKey_(vals[i][0]) === finishKey_(tech) && vals[i][5]) {
      return {row: from + i, v: vals[i]};
    }
  }
  return null;
}
function closeSession_(sh, open, closedBy, endAt) {
  var end = endAt ? new Date(endAt) : new Date();
  var start = new Date(open.v[4]);
  if (!(end > start)) end = new Date();
  var mins = Math.max(1, Math.round((end - start) / 60000));
  sh.getRange(open.row, 6, 1, 2).setValues([[end.toISOString(), mins]]);
  if (closedBy) sh.getRange(open.row, 9).setValue(String(closedBy));
  return {serial: String(open.v[1]), piano: String(open.v[2]), phase: String(open.v[3]),
          start: String(open.v[4]), minutes: mins};
}
function withClockLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}
// clock replies carry the bridge's own time in ms — the app shows it on the
// dashboard so "Google is slow" is a number, not a feeling (Jacob 9/10)
function timed_(o, t0) { if (o && typeof o === 'object') o.ms = Date.now() - t0; return o; }
function clockIn_(req) { return withClockLock_(function () { return clockInLocked_(req); }); }
function clockInLocked_(req) {
  var tech = clockTech_(req);
  if (!tech) return {error: 'no name on this session — sign in first'};
  if (!req.serial) return {error: 'serial required'};
  // Jacob 9/10 (request 091026mower13): the app used to READ the payroll
  // state itself before every piano clock-in — a second bridge round trip
  // (3–6 s at 8 AM) before the punch even started. The paid-day gate (Mark
  // 9/3: piano time only counts inside a paid day) now runs HERE, inside the
  // one call: no open day → 'dayfirst', nothing written, and the app shows
  // the "clock in for the day first" message. Mini-QC inspections (source
  // 'qc') are exempt — an owner/manager inspecting is not paid tech time.
  if (req.dayGate && String(req.source || '') !== 'qc') {
    try {
      if (!openPayRow_(payrollSheet_(), tech)) return {error: 'dayfirst'};
    } catch (eG) { /* payroll unreadable — let the punch through, as the app always did */ }
  }
  var sh = timeLogSheet_();
  var closed = null;
  var open;
  while ((open = openSessionRow_(sh, tech))) {   // a double-click can leave several
    closed = closeSession_(sh, open, 'switch');
    if (closed.minutes <= 1 && closed.serial === String(req.serial)) {
      // same piano within a minute = the same click twice — reuse, don't restack
      sh.getRange(open.row, 6, 1, 2).setValues([['', '']]);
      return {ok: true, closed: null,
              open: {tech: tech, serial: closed.serial, phase: closed.phase, start: closed.start}};
    }
  }
  // Sadie 9/11 (request 091126erickson02): a double tap on the dashboard's
  // tidying toggle (or out → straight back in on the same piano) left a trail
  // of 1-minute fragments. If this tech's most recent session is the SAME
  // serial + phase and ended under 2 minutes ago, re-open it instead of
  // stacking a new row — the log reads as one session, as it was in reality.
  if (!closed) {
    var recent = recentClosedRow_(sh, tech);
    if (recent && String(recent.v[1]) === String(req.serial)
        && String(recent.v[3] || '') === String(req.phase || '')
        && recent.v[5] && (new Date() - new Date(recent.v[5])) < 120000) {
      sh.getRange(recent.row, 6, 1, 2).setValues([['', '']]);
      sh.getRange(recent.row, 9).setValue('');
      return {ok: true, closed: null, rejoined: true,
              open: {tech: tech, serial: String(recent.v[1]), phase: String(recent.v[3] || ''), start: new Date(recent.v[4]).toISOString()}};
    }
  }
  // Management / Tidying time (pseudo-serials MGMT / TIDY): not pianos — skip
  // the Piano Log lookup and label the session plainly so reports can tell
  // them apart. MGMT mirrors the app's manager-only card (isTimelogAdmin).
  var pseudo = {MGMT: 'Management', TIDY: 'Shop tidying', MAINT: 'Building maintenance', KEYS: 'Miscellaneous keytops'}[String(req.serial)] || '';   // KEYS: Marcelo's outside keytop jobs (10/13)
  // OUTSIDE (Melissa 10/13, 101326terry90): the tech names the job — it rides
  // in pianoName — and the kind of work (Repair / Keytops / …) is the phase
  if (String(req.serial) === 'OUTSIDE') pseudo = String(req.pianoName || '').trim().slice(0, 80) || 'Outside project';
  if (String(req.serial) === 'MGMT' && !(payrollAdmin_(req._g) || timelogAdmin_(req._g))) {
    return {error: 'Management time is for owners and managers (Google sign-in required).'};
  }
  // Jacob 9/10 (request 091026mower16): the app sends the piano's name, so a
  // normal clock-in no longer reads the whole Piano Log (two full columns)
  // while holding the clock lock — most of each punch's time at 8 AM
  var summary = pseudo || String(req.pianoName || '').trim().slice(0, 80);
  if (!summary) {
    var psh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
    var f = findPiano_(psh, req.serial, req.row);
    summary = (f && f.summary) || '';
  }
  var startIso = new Date().toISOString();
  // ❗ IMPORTANT-note acknowledgment (Karmel 8/29): the tech checked the box
  // saying they read the note before this clock-in — keep a named record
  if (req.ackNote) {
    logAct_(tech, 'Acknowledged IMPORTANT note (' + String(req.phase || 'work') + ')',
            String(req.serial), String(req.ackNote).slice(0, 200));
  }
  sh.appendRow([tech, String(req.serial), summary, String(req.phase || ''),
                startIso, '', '', String(req.source || 'card'), '']);
  return {ok: true, closed: closed,
          open: {tech: tech, serial: String(req.serial), phase: String(req.phase || ''), start: startIso}};
}
function clockOut_(req) { return withClockLock_(function () { return clockOutLocked_(req); }); }
function clockOutLocked_(req) {
  var tech = clockTech_(req);
  if (!tech) return {error: 'no name on this session — sign in first'};
  var sh = timeLogSheet_();
  var open = openSessionRow_(sh, tech);
  if (!open) return {ok: true, closed: null, note: 'nothing was open'};
  var out = closeSession_(sh, open, String(req.reason || ''), req.endAt);
  var extra;   // close any race-created leftovers too
  while ((extra = openSessionRow_(sh, tech))) closeSession_(sh, extra, 'duplicate punch (auto)');
  return {ok: true, closed: out};
}
/* Forgotten PIANO sessions: anything still open from a PREVIOUS day is
 * closed at the same flat time as the day clock (6 PM; 8 PM for Melissa;
 * 11 PM for movers — Mark 10/30, was 10 PM from 10/29), +1 h if it began after that, capped at 10 hours.
 * The "last activity" lookup that used to stretch these is retired for the
 * same reason as on the day clock: it was not reviewable. Runs
 * opportunistically, at most every 10 min. */
function evidenceKey_(tech, when) {
  return String(tech || '').replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, ' ')
    .trim().toLowerCase().replace(/\s+/g, ' ')
    + '|' + Utilities.formatDate(when, 'America/Denver', 'yyyy-MM-dd');
}
function sweepForgottenClocks_() {
  var cache = CacheService.getScriptCache();
  if (cache.get('clocksweep')) return 0;
  cache.put('clocksweep', '1', 600);
  var sh = timeLogSheet_();
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var from = Math.max(2, last - 400);
  var vals = sh.getRange(from, 1, last - from + 1, 10).getValues();
  var todayStr = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var todo = [], i;
  for (i = 0; i < vals.length; i++) {
    if (!vals[i][0] || vals[i][5] || !vals[i][4] || vals[i][9]) continue;
    var st = new Date(vals[i][4]);
    if (Utilities.formatDate(st, 'America/Denver', 'yyyy-MM-dd') === todayStr) continue;
    todo.push({row: from + i, v: vals[i], start: st});
  }
  if (!todo.length) return 0;
  var crew = lateCrew_(), movers = moverFirsts_();
  if (!MOVERS_KNOWN) { cache.remove('clocksweep'); return 0; }   // roster unreadable — never guess who is a mover
  todo.forEach(function (t) {
    var start = t.start;
    var flat = flatStamp_(start, flatFinishFor_(t.v[0], crew, start));
    var end = flat > start ? flat : new Date(start.getTime() + 3600000);
    if (end - start > 36000000) end = new Date(start.getTime() + 36000000);   // 10 h cap
    closeSession_(sh, {row: t.row, v: t.v}, 'auto: forgot to clock out', end.toISOString());
  });
  return todo.length;
}

/* Every place a piano has lived, straight from the ACTIVITY LOG (moves,
 * attic bumps, SOLD relocation) plus its cabinetry-shelf changes. */
function pianoHistory_(serial, rowOverride) {
  serial = String(serial || '').trim();
  var psh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var f = findPiano_(psh, serial, rowOverride);
  var summary = (f && f.summary) || '';
  var sh = SpreadsheetApp.openById(PIANO_LOG_ID).getSheetByName('ACTIVITY LOG');
  var loc = [], cab = [], all = [];
  if (sh && sh.getLastRow() >= 2) {
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues();
    var LOC = {'Moved': 1, 'Bumped to attic': 1, 'Moved to SOLD section': 1};
    for (var i = vals.length - 1; i >= 0 && (loc.length < 40 || cab.length < 40 || all.length < 60); i--) {
      var v = vals[i];
      var pianoCell = String(v[3] || '');
      var hit = (summary && pianoCell === summary) || pianoCell === serial
        || (serial && String(v[4] || '').indexOf(serial) >= 0 && pianoCell.indexOf(serial) >= 0);
      if (!hit && serial && pianoCell.indexOf(serial) >= 0) hit = true;
      if (!hit) continue;
      var row = {when: (v[0] instanceof Date)
          ? Utilities.formatDate(v[0], 'America/Denver', 'MMM d, yyyy h:mm a') : String(v[0]),
        who: String(v[1] || ''), detail: String(v[4] || '').slice(0, 160)};
      if (all.length < 60) all.push({when: row.when, who: row.who,
        action: String(v[2] || ''), detail: row.detail});
      if (LOC[String(v[2])] && loc.length < 40) loc.push(row);
      else if (String(v[2]) === 'Cabinetry location' && cab.length < 40) cab.push(row);
    }
  }
  return {ok: true, loc: loc, cab: cab, all: all};
}
function timeClockState_() {
  try { sweepForgottenClocks_(); } catch (e) {}
  var sh = timeLogSheet_();
  var last = sh.getLastRow();
  var openList = [], today = {};
  if (last >= 2) {
    var from = Math.max(2, last - 600);
    var vals = sh.getRange(from, 1, last - from + 1, 10).getValues();
    var midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      if (!v[0] || v[9]) continue;   // voided punches count toward nobody's day
      var tech = String(v[0]);
      if (!v[5]) {
        openList.push({tech: tech, serial: String(v[1]), piano: String(v[2]),
                       phase: String(v[3]), start: String(v[4]), source: String(v[7])});
      } else if (new Date(v[5]) >= midnight) {
        today[tech] = (today[tech] || 0) + (Number(v[6]) || 0);
      }
    }
    // open sessions count toward today too
    for (var j = 0; j < openList.length; j++) {
      var o = openList[j];
      var mins = Math.max(0, Math.round((Date.now() - new Date(o.start)) / 60000));
      today[o.tech] = (today[o.tech] || 0) + mins;
    }
  }
  return {ok: true, open: openList, todayMinutes: today, at: new Date().toISOString()};
}
function timeLogRows_(days) {
  var sh = timeLogSheet_();
  var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 10).getValues();
    var cutoff = Date.now() - Math.min(days, 730) * 86400000;
    for (var i = 0; i < vals.length && out.length < 8000; i++) {
      var v = vals[i];
      if (!v[0] || !v[4]) continue;
      if (new Date(v[4]).getTime() < cutoff) continue;
      out.push({row: i + 2, tech: String(v[0]), serial: String(v[1]), piano: String(v[2]),
                phase: String(v[3]), start: String(v[4]), end: String(v[5] || ''),
                minutes: Number(v[6]) || 0, source: String(v[7] || ''),
                voided: String(v[9] || '')});
    }
  }
  return {ok: true, rows: out, days: days};
}

/* ===================== PAYROLL CLOCK (day in / day out) =====================
 * Separate from the per-piano Work Clock: one "Payroll Clock" tab records a
 * tech's whole paid day — clock in on arrival, clock out at end of day.
 * One open day row per tech; a punch left open from a previous day is
 * auto-closed at 6 PM Denver of its start day (12 h cap) with a note so
 * admin reviews it before payroll. */
var PAYROLL_TAB = 'Payroll Clock';
function payrollSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(PAYROLL_TAB);
  if (!sh) {
    sh = ss.insertSheet(PAYROLL_TAB, ss.getSheets().length);
    sh.getRange(1, 1, 1, 8).setValues([['Tech', 'Date', 'Clock In', 'Clock Out',
      'Minutes', 'Source', 'Note', 'Void']]);
    sh.setFrozenRows(1);
  }
  return ensureCol_(sh, 8, 'Void');
}
function openPayRow_(sh, tech) {
  var last = sh.getLastRow();
  if (last < 2) return null;
  var from = Math.max(2, last - 200);
  var vals = sh.getRange(from, 1, last - from + 1, 8).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (vals[i][7]) continue;   // a voided day punch is not the tech's open day
    if (finishKey_(vals[i][0]) === finishKey_(tech) && vals[i][2] && !vals[i][3]) {
      return {row: from + i, v: vals[i]};
    }
  }
  return null;
}
function closePayRow_(sh, open, endAt, note) {
  var end = endAt ? new Date(endAt) : new Date();
  var start = new Date(open.v[2]);
  if (!(end > start)) end = new Date();
  var mins = Math.max(1, Math.round((end - start) / 60000));
  sh.getRange(open.row, 4, 1, 2).setValues([[end.toISOString(), mins]]);
  if (note) sh.getRange(open.row, 7).setValue(String(note));
  return {tech: String(open.v[0]), date: String(open.v[1]), start: String(open.v[2]),
          end: end.toISOString(), minutes: mins};
}
/* Forgotten DAY clocks close at a FLAT time (Walter 9/24): 6:00 PM for the
 * shop and admin side, 8:00 PM for Melissa, and 11:00 PM for movers (roster
 * Position says "Mover"; App Settings mover_finish — Mark 10/29, 11 PM from 10/30). Movers had
 * no auto clock-out from 10/1: five forgotten punches in four weeks stayed
 * open one to three days through the morning texts, and one ran 45 hours
 * before anyone caught it. Their latest real finish was 9:38 PM; 10 PM closed the
 * night's punch at first, and Mark moved it to 11 PM (10/30) so a late move
 * isn't cut short. Nothing else moves
 * the stamp.
 *
 * Two smarter rules were tried and retired the same week. Ending at the
 * person's "last activity" (9/16) made the auto-clock-out report hard to
 * review: Walter could not tell whether a 7:06 PM stamp was the real finish
 * or just the last thing the app happened to see, and Sadie's evening request
 * from home was once counted as work. The per-person median finish (9/22)
 * was invisible to the tech and no easier to check. A flat, known time is
 * something everyone can reason about: if it says 6:00 (or 8:00), nobody
 * clocked out, and the admins ask the person. Avery (noon finisher) is the one
 * a flat 6 PM over-pays — Melissa checks his by hand.
 *
 * Every stamp still carries the "auto:" note so the review report flags it. */
function lateCrew_() {
  // a COPY of the mover list plus Melissa. Since 10/1 moverFirsts_ memoises
  // its object per execution; adding Melissa straight onto it made every
  // later moverFirsts_() call say she was a mover, so the flat-time sweep
  // skipped her and her Friday 10/2 punch was never closed (Walter 10/5).
  var m = moverFirsts_(), out = {};
  for (var k in m) out[k] = 1;
  out['melissa'] = 1;
  return out;
}
function flatFinishHour_(name, crew) {
  var first = finishKey_(name).split(' ')[0];
  return crew[first] ? 20 : 18;
}
/* Movers' flat clock-out (Mark 10/29): App Settings mover_finish, e.g.
 * "11 PM" or "22:30" — default 11:00 PM (Mark 10/30; was 10 PM). */
function moverFinishLabel_() {
  var f = moverFinish_();
  return ((f.h % 12) || 12) + ':' + ('0' + f.m).slice(-2) + (f.h < 12 ? ' AM' : ' PM');
}
function moverFinish_() {
  var tm = /(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?/i.exec(String(appSetting_('mover_finish', '') || ''));
  if (!tm) return {h: 23, m: 0};
  var h = Number(tm[1]), m = Number(tm[2] || 0);
  if (tm[3]) { var pm = /p/i.test(tm[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  return h <= 23 && m <= 59 ? {h: h, m: m} : {h: 23, m: 0};
}
function isMover_(name) {
  return !!moverFirsts_()[finishKey_(name).split(' ')[0]];
}
/* Personal flat finish time (Mark 10/19, Lisa): an App Settings row
 * `flat_finish_<first name>` — e.g. "Mon-Fri 2:05 PM, Sat 6:05 PM" —
 * overrides the 6 PM / 8 PM flat for that person, by the weekday of the
 * punch. Entries are comma-separated "<days> <time>"; days are Mon-Fri,
 * Mon,Wed, Sat, daily; time is h:mm AM/PM or 24h. The five-minute cushion
 * is Mark's: a 2:01 clock-out must never read as past the cut-off.
 * Returns {h, m}; no row or no matching entry → the flat rule as before. */
function flatFinishFor_(name, crew, when) {
  var first = finishKey_(name).split(' ')[0];
  var spec = first ? appSetting_('flat_finish_' + first, '') : '';
  if (spec) {
    var dow = Number(Utilities.formatDate(when, 'America/Denver', 'u'));   // 1 = Mon … 7 = Sun
    var DN = {mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7};
    var entries = String(spec).split(/\s*,\s*(?![^()]*\))/);
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i].trim();
      var tm = /(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?\s*$/i.exec(e);
      if (!tm) continue;
      var h = Number(tm[1]), m = Number(tm[2] || 0);
      if (tm[3]) { var pm = /p/i.test(tm[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
      var days = e.slice(0, tm.index).trim().toLowerCase();
      var ok = false;
      if (!days || /^(daily|every ?day|all)$/.test(days)) ok = true;
      else days.split(/\s*[,&\/]\s*|\s+and\s+/).forEach(function (d) {
        var rg = /^(\w{3})\w*\s*[-–]\s*(\w{3})\w*$/.exec(d);
        if (rg && DN[rg[1]] && DN[rg[2]]) { if (dow >= DN[rg[1]] && dow <= DN[rg[2]]) ok = true; }
        else if (/^weekdays?$/.test(d)) { if (dow <= 5) ok = true; }
        else if (DN[d.slice(0, 3)] === dow) ok = true;
      });
      if (ok) return {h: h, m: m};
    }
  }
  if (isMover_(name)) return moverFinish_();
  return {h: flatFinishHour_(name, crew), m: 0};
}
function flatStamp_(start, fm) {
  return new Date(Utilities.formatDate(start, 'America/Denver', "yyyy-MM-dd'T'")
    + ('0' + fm.h).slice(-2) + ':' + ('0' + fm.m).slice(-2) + ':00'
    + Utilities.formatDate(start, 'America/Denver', 'XXX'));
}
/* One key per person however their name was stamped: punches carry
 * "Alex Martin", "Alex Martin (session expired — unverified)" and
 * "Mark Hales <mark@…>". Same normalising evidenceKey_ used. */
function finishKey_(name) {
  return String(name || '').replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, ' ')
    .trim().toLowerCase().replace(/\s+/g, ' ');
}

function sweepForgottenPay_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var from = Math.max(2, last - 200);
  var vals = sh.getRange(from, 1, last - from + 1, 8).getValues();
  var todayStr = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var todo = [], i;
  for (i = 0; i < vals.length; i++) {
    if (!vals[i][0] || !vals[i][2] || vals[i][3] || vals[i][7]) continue;
    var st = new Date(vals[i][2]);
    if (Utilities.formatDate(st, 'America/Denver', 'yyyy-MM-dd') === todayStr) continue;
    todo.push({row: from + i, v: vals[i], start: st});
  }
  if (!todo.length) return;   // the common case — no roster read at all
  var crew = lateCrew_(), movers = moverFirsts_();
  if (!MOVERS_KNOWN) return;   // roster unreadable — close nothing rather than stamp a mover (10/7)
  todo.forEach(function (t) {
    var start = t.start;
    var fm = flatFinishFor_(t.v[0], crew, start);
    var flat = flatStamp_(start, fm);
    var end = flat > start ? flat : new Date(start.getTime() + 3600000);   // clocked in after the flat time: +1 h
    if (end - start > 43200000) end = new Date(start.getTime() + 43200000);   // 12 h cap
    var when = Utilities.formatDate(end, 'America/Denver', 'h:mm a');
    var personal = !!appSetting_('flat_finish_' + finishKey_(t.v[0]).split(' ')[0], '');
    closePayRow_(sh, {row: t.row, v: t.v}, end.toISOString(),
      'auto: forgot to clock out — stamped ' + when + (personal ? ' (personal cut-off)' : isMover_(t.v[0]) ? ' (movers)' : fm.h === 20 ? ' (late crew)' : '')
      + ' — nobody clocked out; check the real finish time before payroll');
  });
}

/* Geofence for payroll punches: the app sends the phone's location with
 * each punch. DAY clock-ins/outs from a confident GPS fix outside the fence
 * are BLOCKED (Brigham 8/26) — the app offers a manager time-adjustment
 * request instead. No fix / denied / desktop → allowed but flagged, so the
 * shop computers keep working. Piano punches stay soft (flag only). */
var STORE_LAT = 40.269752, STORE_LNG = -111.682881;   // 1497 S State St, Orem
var FENCE_METERS = Number(appSetting_('geofence_meters', 300)) || 300;
function geoAwayMiles_(req) {
  var g = req.geo;
  if (!g || typeof g === 'string') return 0;    // no GPS fix → allow
  var lat = Number(g.lat), lng = Number(g.lng);
  if (!isFinite(lat) || !isFinite(lng)) return 0;
  var R = 6371000, toR = Math.PI / 180;
  var dLat = (lat - STORE_LAT) * toR, dLng = (lng - STORE_LNG) * toR;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(STORE_LAT * toR) * Math.cos(lat * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  var m = 2 * R * Math.asin(Math.sqrt(a));
  return m > FENCE_METERS + (Number(g.acc) || 0) ? m / 1609.34 : 0;
}
function geoNote_(req, dir) {
  var g = req.geo;
  if (!g) return '';
  if (typeof g === 'string') return '📍 ' + dir + ': location off';
  var lat = Number(g.lat), lng = Number(g.lng);
  if (!isFinite(lat) || !isFinite(lng)) return '📍 ' + dir + ': location off';
  var R = 6371000, toR = Math.PI / 180;
  var dLat = (lat - STORE_LAT) * toR, dLng = (lng - STORE_LNG) * toR;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(STORE_LAT * toR) * Math.cos(lat * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  var m = 2 * R * Math.asin(Math.sqrt(a));
  if (m <= FENCE_METERS + (Number(g.acc) || 0)) return '';
  return '📍 ' + dir + ': ' + (m / 1609.34).toFixed(1) + ' mi from store';
}
/* Where is everyone TODAY (Brigham 8/26): a not-clocked-in tile used to look
 * like a missed punch even when the person was never due in. Sources:
 *   1. Team Schedule tab — a BLANK cell for today's weekday = scheduled off
 *      (Doris Fridays, Jacob Wednesdays, Lupita Mon/Thu…)
 *   2. the tech's own calendar — day-off / vacation / "No <name>" markers,
 *      morning/afternoon notes, appointments
 *   3. a field appointment happening right now ("City: Name" titles)
 * Cached 10 min so the Shop Board stays snappy. */
function whereIs_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('whereis2');
  if (hit) return JSON.parse(hit);
  var out = {};
  var tz = 'America/Denver';
  var dow = Utilities.formatDate(new Date(), tz, 'EEE');   // Mon … Sat
  try {
    var sh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I')
      .getSheetByName('Team Schedule');
    var vals = sh.getDataRange().getValues();
    var col = {Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6, Sat: 7}[dow];
    for (var i = 1; i < vals.length; i++) {
      var n = String(vals[i][0] || '').trim();
      if (!n || /subcontractor/i.test(String(vals[i][1] || ''))) continue;
      if (col != null && !String(vals[i][col] || '').trim()) {
        out[n.toLowerCase()] = {st: 'off', why: 'scheduled off today'};
      }
    }
  } catch (e) {}
  // approved time off today (Mark 10/23): a whole day shows as off, a partial day as part
  try {
    var todayY = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    var tOffToday = approvedTimeOff_(todayY, todayY);
    for (var tk in tOffToday) {
      var tv = tOffToday[tk][todayY];
      if (!tv) continue;
      out[tk] = tv === 'all day' ? {st: 'off', why: 'approved time off'} : {st: 'part', why: 'time off ' + tv};
    }
  } catch (eTO2) {}
  try {
    var cals = techCalMap_();
    var now = new Date();
    var d0 = new Date(now); d0.setHours(0, 0, 0, 0);
    var d1 = new Date(now); d1.setHours(23, 59, 59, 0);
    for (var name in cals) {
      var key = name.toLowerCase();
      var cal; try { cal = CalendarApp.getCalendarById(cals[name]); } catch (e2) { cal = null; }
      if (!cal) continue;
      var evs; try { evs = cal.getEvents(d0, d1); } catch (e3) { continue; }
      for (var j = 0; j < evs.length; j++) {
        var t = String(evs[j].getTitle() || '');
        if (new RegExp('no\\s+' + name + '|day off|vacation|\\bpto\\b|time off|out of town|recovery day|holiday|sick', 'i').test(t)) {
          out[key] = {st: 'off', why: t.slice(0, 60)}; break;
        }
        if (/morning off|afternoon off|leaving early|half day|dr\.?\s|dentist|appointment|appt/i.test(t) && !out[key]) {
          out[key] = {st: 'part', why: t.slice(0, 60)};
        }
        if (!out[key] && evs[j].getStartTime() <= now && evs[j].getEndTime() >= now
            && !evs[j].isAllDayEvent() && /:/.test(t)
            && !/no tuning|available|vacuum|shop organization/i.test(t)) {
          out[key] = {st: 'field', why: t.slice(0, 50),
                      until: Utilities.formatDate(evs[j].getEndTime(), tz, 'h:mm a')};
        }
      }
    }
  } catch (e4) {}
  cache.put('whereis2', JSON.stringify(out), 600);
  return out;
}
function dayIn_(req) {
  return withClockLock_(function () {
    var tech = clockTech_(req);
    if (!tech) return {error: 'no name on this session — sign in first'};
    var sh = payrollSheet_();
    sweepForgottenPay_(sh);
    var open = openPayRow_(sh, tech);
    if (open) return {ok: true, already: true,
                      open: {tech: tech, start: String(open.v[2])}};
    var awayIn = geoAwayMiles_(req);
    if (awayIn) return {error: 'geofence', awayMiles: Math.round(awayIn * 10) / 10};
    var now = new Date();
    var startIso = now.toISOString();
    sh.appendRow([tech, Utilities.formatDate(now, 'America/Denver', 'yyyy-MM-dd'),
                  startIso, '', '', String(req.source || 'dash'), geoNote_(req, 'in')]);
    return {ok: true, open: {tech: tech, start: startIso}};
  });
}
function dayOut_(req) {
  return withClockLock_(function () {
    var tech = clockTech_(req);
    if (!tech) return {error: 'no name on this session — sign in first'};
    var sh = payrollSheet_();
    var open = openPayRow_(sh, tech);
    if (!open) return {ok: true, closed: null, note: 'no open day'};
    // a clock-out the phone could not deliver at first (Mark 12/29: his phone lost
    // its connection four times at the door) arrives late, with how long ago it was
    // tapped (agoMs, so a wrong phone clock does not matter). It ends the day at the
    // tap, and never touches a day or piano session that started after it.
    var ago = Number(req.agoMs) || 0, tapped = null;
    if (ago > 12 * 3600000) return {error: 'too old', tooOld: true};
    if (ago > 5000) {
      tapped = new Date(Date.now() - ago);
      if (new Date(open.v[2]) >= tapped) return {ok: true, closed: null, note: 'clocked in again after that tap'};
      var psNow = openSessionRow_(timeLogSheet_(), tech);
      if (psNow && new Date(psNow.v[4]).getTime() > tapped.getTime() + 60000) return {error: 'kept working', keptWorking: true};
      req.endAt = tapped.toISOString();
    }
    var awayOut = geoAwayMiles_(req);
    if (awayOut) return {error: 'geofence', awayMiles: Math.round(awayOut * 10) / 10};
    var gn = geoNote_(req, 'out');
    if (ago > 60000) gn = (gn ? gn + ' · ' : '') + 'clock-out arrived ' + Math.round(ago / 60000) + ' min after the tap (no connection)';
    var oldNote = String(sh.getRange(open.row, 7).getValue() || '');
    var out = closePayRow_(sh, open, req.endAt,
      gn ? (oldNote ? oldNote + ' · ' : '') + gn : '');
    var extra;   // double-punch leftovers
    while ((extra = openPayRow_(sh, tech))) closePayRow_(sh, extra, null, 'duplicate punch (auto)');
    // Mark 9/10 (request 091026hales40): the paid day ending ends the piano
    // session too — done HERE so it holds even when the device that clocked
    // out for the day never knew about the open piano (Avery, 9/10)
    var pianoClosed = [];
    try {
      var tsh = timeLogSheet_(), ps;
      while ((ps = openSessionRow_(tsh, tech))) pianoClosed.push(closeSession_(tsh, ps, 'day-out-auto', req.endAt));
    } catch (eP) { /* piano clock is best-effort here — the day punch already closed */ }
    return {ok: true, closed: out, pianoClosed: pianoClosed};
  });
}
function payrollState_() {
  var sh = payrollSheet_();
  sweepForgottenPay_(sh);
  var last = sh.getLastRow();
  var open = [], today = [];
  var todayStr = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  if (last >= 2) {
    var from = Math.max(2, last - 200);
    var vals = sh.getRange(from, 1, last - from + 1, 8).getValues();
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      if (!v[0] || !v[2]) continue;
      if (v[7]) continue;   // a voided punch is not open (Mark 10/5: his voided Friday 7:50 showed as his live day on Monday)
      if (v[2] && !v[3]) open.push({tech: String(v[0]), start: String(v[2])});
      if (String(v[1]) === todayStr || (v[1] instanceof Date &&
          Utilities.formatDate(v[1], 'America/Denver', 'yyyy-MM-dd') === todayStr)) {
        today.push({tech: String(v[0]), start: String(v[2]),
                    end: String(v[3] || ''), minutes: Number(v[4]) || 0});
      }
    }
  }
  return {ok: true, open: open, today: today};
}
function payrollRows_(days) {
  var sh = payrollSheet_();
  var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 8).getValues();
    var cutoff = Date.now() - Math.min(days, 730) * 86400000;
    for (var i = 0; i < vals.length && out.length < 8000; i++) {
      var v = vals[i];
      if (!v[0] || !v[2]) continue;
      if (new Date(v[2]).getTime() < cutoff) continue;
      var d = (v[1] instanceof Date)
        ? Utilities.formatDate(v[1], 'America/Denver', 'yyyy-MM-dd') : String(v[1]);
      out.push({row: i + 2, tech: String(v[0]), date: d, start: String(v[2]), end: String(v[3] || ''),
                minutes: Number(v[4]) || 0, source: String(v[5] || ''), note: String(v[6] || ''),
                voided: String(v[7] || '')});
    }
  }
  return {ok: true, rows: out, days: days};
}

/* ============== CLOCK PERMISSIONS + ADJUSTMENTS + FIX REQUESTS ==============
 * Job-costing (piano Time Log) edits: owners + managers Mark/Matthew/Jacob.
 * Payroll punch edits: owners + Melissa. Permission = VERIFIED Google email
 * (req._g from doPost) — the PIN alone never grants these.
 * Jacob's sign-in email isn't on file yet: until it's added to
 * TIMELOG_ADMIN_EMAILS, any BLP-verified Google account whose first name is
 * Jacob qualifies (token-verified name, BLP domain only). */
var OWNER_EMAILS = ['brigham@brighamlarsonpianos.com', 'karmel@brighamlarsonpianos.com'];
/* ---- ⚙️ Settings-page permission engine (Brigham 9/4) ----
 * Roles tab: role → comma permission keys. Role Assignments: email → role
 * (+extra grants / -revokes). A person WITH an assignment row is governed
 * by the sheet (revokes work); a person without one falls back to the
 * legacy hardcoded lists, so a broken/missing tab can never lock the
 * shop out. Owners are always ALL and cannot be demoted by non-owners. */
var PERM_MEMO = null;
function permData_() {
  if (PERM_MEMO) return PERM_MEMO;
  var out = {roles: {}, assign: {}};
  try {   // 5-minute cache — two sheet reads on every gated write otherwise
    var pc = CacheService.getScriptCache().get('permdata1');
    if (pc) { PERM_MEMO = JSON.parse(pc); return PERM_MEMO; }
  } catch (eC) {}
  try {
    var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
    var rv = ss.getSheetByName('Roles').getDataRange().getValues();
    for (var i = 1; i < rv.length; i++) {
      var rn = String(rv[i][0] || '').trim().toLowerCase();
      if (rn) out.roles[rn] = String(rv[i][1] || '');
    }
    var av = ss.getSheetByName('Role Assignments').getDataRange().getValues();
    for (var j = 1; j < av.length; j++) {
      var em = String(av[j][0] || '').trim().toLowerCase();
      if (!em) continue;
      out.assign[em] = {name: String(av[j][1] || ''), role: String(av[j][2] || '').trim().toLowerCase(),
        plus: String(av[j][3] || ''), minus: String(av[j][4] || '')};
    }
  } catch (e) {}
  PERM_MEMO = out;
  try { CacheService.getScriptCache().put('permdata1', JSON.stringify(out), 300); } catch (eP) {}
  return out;
}
// true / false when the sheet governs this email; null → caller's legacy rule
function permHas_(g, key) {
  var em = String((g && g.email) || '').toLowerCase();
  if (!em) return null;
  if (OWNER_EMAILS.indexOf(em) >= 0) return true;   // owners: always, sheet or not
  var d = permData_();
  var a = d.assign[em];
  if (!a || !a.role) return null;
  if (a.role === 'owner') return true;
  var set = {};
  String(d.roles[a.role] || '').split(',').forEach(function (k) { k = k.trim().toLowerCase(); if (k) set[k] = 1; });
  String(a.plus || '').split(',').forEach(function (k) { k = k.trim().toLowerCase().replace(/^\+/, ''); if (k) set[k] = 1; });
  String(a.minus || '').split(',').forEach(function (k) { k = k.trim().toLowerCase().replace(/^-/, ''); if (k) delete set[k]; });
  return set['all'] ? true : !!set[String(key).toLowerCase()];
}
var SETTINGS_MEMO = null;
function appSetting_(key, dflt) {
  if (!SETTINGS_MEMO) {
    SETTINGS_MEMO = {};
    try {
      var sv = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I')
        .getSheetByName('App Settings').getDataRange().getValues();
      for (var i = 1; i < sv.length; i++) {
        var k = String(sv[i][0] || '').trim();
        if (k) SETTINGS_MEMO[k] = String(sv[i][1] == null ? '' : sv[i][1]).trim();
      }
    } catch (e) {}
  }
  var v = SETTINGS_MEMO[key];
  return v === undefined || v === '' ? dflt : v;
}
function settingsAdmin_(g) {
  var ph = permHas_(g, 'settings');
  if (ph !== null) return ph;
  var em = String((g && g.email) || '').toLowerCase();
  return OWNER_EMAILS.indexOf(em) >= 0 || em === 'melissa@brighamlarsonpianos.com' || em === 'markhales.blp@gmail.com';
}
var PAYROLL_ADMIN_EMAILS = OWNER_EMAILS.concat(['melissa@brighamlarsonpianos.com']);
var TIMELOG_ADMIN_EMAILS = OWNER_EMAILS.concat(
  ['markhales.blp@gmail.com', 'matthewwessman.blp@gmail.com', 'jacobmower.blp@gmail.com']);
function blpAccount_(g) {
  return g && g.email && (/@brighamlarsonpianos\.com$/i.test(g.email) || /\.blp@gmail\.com$/i.test(g.email));
}
/* 📜 Owner contracts & selections (Lisa 9/23, 092326litton07): Lisa needs the
 * contract links without payroll-edit rights, so contracts get their own
 * check. Everyone who could see them still can (payroll admins); Lisa is
 * added by email; anyone else can be granted +contracts_view on the Role
 * Assignments tab. */
var CONTRACT_VIEW_EMAILS = [];   // Lisa Litton removed when she left (Mark 11/3)
function contractViewer_(g) {
  if (payrollAdmin_(g)) return true;
  var ph = permHas_(g, 'contracts_view');
  if (ph !== null) return ph;
  return !!(g && g.email && CONTRACT_VIEW_EMAILS.indexOf(g.email.toLowerCase()) >= 0);
}
function payrollAdmin_(g) {
  var ph = permHas_(g, 'payroll_edit');
  if (ph !== null) return ph;
  return !!(g && g.email && PAYROLL_ADMIN_EMAILS.indexOf(g.email.toLowerCase()) >= 0);
}
function timelogAdmin_(g) {
  var ph = permHas_(g, 'tl_edit');
  if (ph !== null) return ph;
  if (g && g.email && TIMELOG_ADMIN_EMAILS.indexOf(g.email.toLowerCase()) >= 0) return true;
  return !!(blpAccount_(g) && /^jacob\b/i.test(String(g.name || '')));   // Jacob fallback (see note)
}
/* Edit an existing punch's start/end (row = sheet row from the rows
 * endpoints) or, with add:true, append a missed session outright. */
/* Who may change a punch — shared by adjustClock_ and voidClock_ so the two
 * can never drift apart. Returns an {error} object, or null when allowed. */
function clockEditGate_(req, isPay) {
  var g = req._g;
  // Lead-manager lane (Mark 9/2, approved by Brigham 9/4): shop-side clock
  // fix requests route to Mark, so Mark can also FIX shop-side DAY punches
  // — never admins' rows and never his own. Melissa + owners unchanged.
  var leadPayOk = false;
  var shopPayGrant = permHas_(g, 'payroll_edit_shop');
  if (shopPayGrant === null) shopPayGrant = !!(g && String(g.email || '').toLowerCase() === 'markhales.blp@gmail.com');
  if (isPay && !payrollAdmin_(g) && shopPayGrant) {
    var whoTech = String(req.tech || '');
    if (!whoTech && Number(req.row) >= 2) {
      try { whoTech = String(payrollSheet_().getRange(Number(req.row), 1).getValue() || ''); } catch (eL) {}
    }
    // Brigham 9/4: Mark may fix his OWN punches too — only admins' rows
    // stay out of his lane (Melissa's; she can already fix her own)
    leadPayOk = !!whoTech && roleSide_(whoTech) !== 'admin';
  }
  if (isPay ? (!payrollAdmin_(g) && !leadPayOk) : !timelogAdmin_(g)) {
    return {error: isPay
      ? 'Only owners, Melissa — or Mark for shop-side techs — can adjust payroll punches (Google sign-in required).'
      : 'Only owners and the shop managers can adjust piano clock times (Google sign-in required).'};
  }
  return null;
}

/* Void (or un-void) one punch. The row is never removed — voiding writes a
 * stamp into the Void column and every total, sweep and open-session lookup
 * skips it from then on. Same permissions as editing the punch's times. */
/* "Wed 9/16, 7:49 AM \u2192 7:50 AM" for the text — the punch as the person
 * would recognise it on their own timecard. */
var ES_DAYS = {Mon: 'lun', Tue: 'mar', Wed: 'mié', Thu: 'jue', Fri: 'vie', Sat: 'sáb', Sun: 'dom'};
function voidWhen_(wide, isPay, lang) {
  var si = isPay ? 2 : 4, ei = isPay ? 3 : 5;
  var fmt = function (v, withDay) {
    if (!v) return '';
    var d = (v instanceof Date) ? v : new Date(v);
    if (isNaN(d.getTime())) return '';
    var out = Utilities.formatDate(d, 'America/Denver', withDay ? 'EEE M/d, h:mm a' : 'h:mm a');
    if (withDay && lang === 'es') out = out.replace(/^(\w{3})/, function (m) { return ES_DAYS[m] || m; });
    return out;
  };
  var a = fmt(wide[si], true), b = fmt(wide[ei], false);
  if (!a) return '';
  return a + (b ? ' \u2192 ' + b : t_(lang, ' (left open)', ' (quedó abierto)'));
}

/* Voiding is only ever done on someone's own request (Mark 9/16), so it tells
 * them it happened — same shape as the clock-fix resolve text, and the same
 * one-per-hour cache guard so a retried POST can't text twice. */
function voidNotify_(tech, voided, when, piano, reason, row, isPay) {
  if (!tech || /^claude test/i.test(tech)) return false;
  var cache = CacheService.getScriptCache();
  var tkey = ('voidtxt:' + (isPay ? 'pay' : 'piano') + row + '|' + voided).slice(0, 240);
  try { if (cache.get(tkey)) return false; } catch (eC) {}
  var lang = teamLang_(tech, '');
  var what = when || t_(lang, 'a time clock entry', 'un registro de tu reloj');
  var where = (!isPay && piano) ? ' (' + String(piano).slice(0, 40) + ')' : '';
  var dash = ' \u2014 ';
  var msg = voided
    ? t_(lang,
        '\uD83D\uDEAB Removed from your time clock as you asked' + dash + what + where + '.'
          + (reason ? ' Reason: ' + reason + '.' : '')
          + ' It no longer counts toward your hours. Check \uD83D\uDC64 My Dashboard'
          + (isPay ? ' \u2192 Payroll Clock' : '') + dash + 'if that is not what you meant, send one new clock fix request.',
        '\uD83D\uDEAB Se quitó de tu reloj, como pediste' + dash + what + where + '.'
          + (reason ? ' Motivo: ' + reason + '.' : '')
          + ' Ya no cuenta para tus horas. Revisa \uD83D\uDC64 My Dashboard'
          + (isPay ? ' \u2192 Payroll Clock' : '') + dash + 'si no era eso lo que querías, envía una sola solicitud nueva de corrección.')
    : t_(lang,
        '\u21A9 That time clock entry is back on your timecard' + dash + what + where + '. It counts toward your hours again.',
        '\u21A9 Ese registro volvió a tu tarjeta de tiempo' + dash + what + where + '. Vuelve a contar para tus horas.');
  try {
    notifyTeam_([tech], msg);
    try { cache.put(tkey, '1', 3600); } catch (eP) {}
    return true;
  } catch (eT) { return false; }
}

function voidClock_(req) {
  return withClockLock_(function () {
    var isPay = req.clock === 'pay';
    var denied = clockEditGate_(req, isPay);
    if (denied) return denied;
    var sh = isPay ? payrollSheet_() : timeLogSheet_();
    var col = isPay ? 8 : 10;
    var row = Number(req.row);
    if (!(row >= 2) || row > sh.getLastRow()) return {error: 'bad row'};
    var wide = sh.getRange(row, 1, 1, col).getValues()[0];
    var tech = String(wide[0] || ''), piano = isPay ? '' : String(wide[2] || '');
    if (!tech) return {error: 'that row is empty'};
    var cur = String(wide[col - 1] || '');
    var cell = sh.getRange(row, col);
    var when = voidWhen_(wide, isPay, teamLang_(tech, ''));
    /* quiet (Walter 9/22): voiding normally follows the person's OWN request,
     * so telling them is right. Cleaning up an admin's double-submit is not
     * their doing — Carlos's "+ missed day punch" was filed three times by
     * mistake, and two texts saying time was removed from his clock would
     * worry him over someone else's slip. The stamp records that nobody was
     * told, so the row still explains itself. */
    var quiet = !!req.quiet;
    if (req.undo) {
      if (!cur) return {ok: true, voided: false, tech: tech, piano: piano, already: true, texted: false};
      cell.setValue('');
      return {ok: true, voided: false, tech: tech, piano: piano, was: cur, quiet: quiet,
              texted: quiet ? false : voidNotify_(tech, false, when, piano, '', row, isPay)};
    }
    if (cur) return {ok: true, voided: true, tech: tech, piano: piano, already: true, note: cur, texted: false};
    var g = req._g;
    var reason = String(req.reason || '').trim().slice(0, 120);
    var stamp = 'voided by ' + (g.name || g.email) + ' ' +
      Utilities.formatDate(new Date(), 'America/Denver', 'M/d h:mm a')
      + (reason ? ' \u2014 ' + reason : '') + (quiet ? ' (not texted)' : '');
    cell.setValue(stamp);
    return {ok: true, voided: true, tech: tech, piano: piano, note: stamp, quiet: quiet,
            texted: quiet ? false : voidNotify_(tech, true, when, piano, reason, row, isPay)};
  });
}

/* An identical punch is never a second shift: same person, same start, same
 * end, same piano. Karmel's "+ missed day punch" landed THREE times on 9/9
 * (stamped 8:42, 8:42, 8:43) when the bridge was slow, and Carlos carried 196
 * extra minutes twice over until it turned up in his clock-out history two
 * weeks later (Walter 9/22). Clock fix REQUESTS were deduped on 9/17; the
 * add-a-punch path never was.
 *
 * Unlike a fix request, an identical punch is not meaningful later either —
 * nobody works the same minutes twice — so there is no time window: a match
 * anywhere in the recent rows counts. VOIDED rows are ignored, so deliberately
 * voiding one and re-adding it still works. */
function dupPunchRow_(sh, width, ix, tech, startIso, endIso, serial) {
  try {
    var last = sh.getLastRow();
    if (last < 2) return 0;
    var from = Math.max(2, last - 300);
    var vals = sh.getRange(from, 1, last - from + 1, width).getValues();
    var iso = function (v) {
      if (!v) return '';
      var d = (v instanceof Date) ? v : new Date(v);
      return isNaN(d.getTime()) ? String(v) : d.toISOString();
    };
    var want = String(tech || '').trim().toLowerCase();
    for (var i = vals.length - 1; i >= 0; i--) {
      if (vals[i][ix.void]) continue;
      if (String(vals[i][ix.tech] || '').trim().toLowerCase() !== want) continue;
      if (iso(vals[i][ix.start]) !== String(startIso || '')) continue;
      if (iso(vals[i][ix.end]) !== String(endIso || '')) continue;
      if (ix.serial != null && String(vals[i][ix.serial] || '').trim() !== String(serial || '').trim()) continue;
      return from + i;
    }
  } catch (e) { /* dedupe is best-effort — never block a real punch */ }
  return 0;
}
/* Sessions of this person that overlap [start, end) — an open one runs until
 * now (Mark 10/29: Josh's 10/27 evening was on the day clock twice, his own
 * 3:49–7:31 PM and a hand-added 4:00–7:35 PM). The add is held back with the
 * list unless the person adding says both are real (overlapOk). Under a minute
 * is back-to-back, not a duplicate (Mark 12/29: a session ended 6:37:05 PM and
 * the next, typed as 6:37, was held) — same rule in app.js adjOverlapsFor. */
function overlapPunchRows_(sh, width, ix, tech, start, end) {
  var out = [];
  try {
    var last = sh.getLastRow();
    if (last < 2) return out;
    var from = Math.max(2, last - 600);
    var vals = sh.getRange(from, 1, last - from + 1, width).getValues();
    var now = Date.now(), s = start.getTime(), e = end ? end.getTime() : now;
    var want = finishKey_(tech);
    for (var i = vals.length - 1; i >= 0 && out.length < 5; i--) {
      if (vals[i][ix.void] || finishKey_(vals[i][ix.tech]) !== want) continue;
      var rs = new Date(vals[i][ix.start]).getTime();
      if (isNaN(rs)) continue;
      var re = vals[i][ix.end] ? new Date(vals[i][ix.end]).getTime() : now;
      if (Math.min(e, re) - Math.max(s, rs) < 60000) continue;
      out.push({row: from + i, start: new Date(rs).toISOString(),
                end: vals[i][ix.end] ? new Date(re).toISOString() : '',
                serial: ix.serial != null ? String(vals[i][ix.serial] || '') : '',
                piano: ix.piano != null ? String(vals[i][ix.piano] || '') : ''});
    }
  } catch (e) { /* best-effort — never block a real punch */ }
  return out;
}
/* The app keeps one reqId across its own retries, so a retried POST is
 * recognised exactly rather than guessed at from the values. */
function addPunchSeen_(reqId) {
  if (!reqId) return 0;
  try {
    var v = CacheService.getScriptCache().get(('addpunch:' + reqId).slice(0, 240));
    return v ? Number(v) : 0;
  } catch (e) { return 0; }
}
function addPunchRemember_(reqId, row) {
  if (!reqId) return;
  try { CacheService.getScriptCache().put(('addpunch:' + reqId).slice(0, 240), String(row), 21600); } catch (e) {}
}

/* "(was 9:25 AM–5:02 PM)" on a punch whose times an edit changes (Mark 11/10):
 * Alisa's 11/9 punch got its end set to 1:00 PM from her lunch request and the
 * evening clock-out it replaced was gone — no other copy of a day punch exists.
 * The Store Map reads the last "was …–…" back to prefill the afternoon punch. */
function clockWas_(oldStart, oldEnd, start, end) {
  var iso = function (v) { if (!v) return ''; var d = v instanceof Date ? v : new Date(v); return isNaN(d) ? '' : d.toISOString(); };
  var os = iso(oldStart), oe = iso(oldEnd), ns = start.toISOString(), ne = end ? end.toISOString() : '';
  var sameMin = function (a, b) { return (!a && !b) || (a && b && Math.abs(new Date(a) - new Date(b)) < 60000); };
  if (!os || (sameMin(os, ns) && sameMin(oe, ne))) return '';
  var f = function (x) { return Utilities.formatDate(new Date(x), 'America/Denver', 'h:mm a'); };
  return ' (was ' + f(os) + '\u2013' + (oe ? f(oe) : 'open') + ')';
}

/* A day punch now ends at dayEnd: end this person's piano clocks that started
 * inside that punch and run past its end (or are still open) at dayEnd — unless
 * they clocked back in for the day before the piano clock's end (a split day),
 * which is left alone. Each trimmed row's Closed By says so. Returns the rows. */
function trimPianoToDayEnd_(paySh, payRow, tech, dayStart, dayEnd, by) {
  var want = finishKey_(tech);
  if (!want) return [];
  var s0 = dayStart.getTime(), e0 = dayEnd.getTime();
  // this person's other live day punches, to spot a later clock-in
  var pLast = paySh.getLastRow(), pFrom = Math.max(2, pLast - 600);
  var pv = paySh.getRange(pFrom, 1, pLast - pFrom + 1, 8).getValues();
  var laterIns = [];
  for (var i = 0; i < pv.length; i++) {
    if (pFrom + i === payRow || pv[i][7] || finishKey_(pv[i][0]) !== want) continue;
    var ps = new Date(pv[i][2]).getTime();
    if (!isNaN(ps) && ps >= e0) laterIns.push(ps);
  }
  var tsh = timeLogSheet_();
  var tLast = tsh.getLastRow(), tFrom = Math.max(2, tLast - 800);
  var tv = tsh.getRange(tFrom, 1, tLast - tFrom + 1, 10).getValues();
  var out = [];
  for (var j = 0; j < tv.length; j++) {
    var r = tv[j];
    if (r[9] || finishKey_(r[0]) !== want) continue;
    var ts = new Date(r[4]).getTime();
    if (isNaN(ts) || ts < s0 - 60000 || ts >= e0) continue;
    var te = r[5] ? new Date(r[5]).getTime() : Infinity;
    if (!(te > e0 + 60000)) continue;
    if (laterIns.some(function (x) { return x < te; })) continue;   // back on the day clock before this ended
    var mins = Math.max(1, Math.round((e0 - ts) / 60000));
    var was = r[5] ? Utilities.formatDate(new Date(te), 'America/Denver', 'h:mm a') : 'open';
    var note = String(r[8] || '');
    tsh.getRange(tFrom + j, 6, 1, 4).setValues([[dayEnd.toISOString(), mins, r[7],
      (note ? note + ' · ' : '') + 'trimmed to the day clock-out (was ' + was + ') · ' + by]]);
    out.push({row: tFrom + j, serial: String(r[1] || ''), piano: String(r[2] || ''), phase: String(r[3] || ''),
              was: was, minutes: mins});
  }
  return out;
}
function adjustClock_(req) {
  return withClockLock_(function () {
    var g = req._g;
    var isPay = req.clock === 'pay';
    var denied = clockEditGate_(req, isPay);
    if (denied) return denied;
    var start = new Date(req.start), end = req.end ? new Date(req.end) : null;
    if (isNaN(start)) return {error: 'bad start time'};
    if (end && !(end > start)) return {error: 'end must be after start'};
    var mins = end ? Math.max(1, Math.round((end - start) / 60000)) : '';
    /* confirm (Walter 9/22): an auto-stamped punch that is actually RIGHT had
     * no way to be signed off — it stayed flagged for review for ever, so the
     * list never emptied and a real problem sat among rows nobody had ruled
     * on. Accepting writes the same times back with a stamp that says so,
     * rather than "adjusted by", which would claim a change that never
     * happened. Carlos confirmed his 9/11 really did end about 6 PM. */
    var stamp = (req.confirm ? 'confirmed by ' : 'adjusted by ') + ((g.name || g.email)) + ' ' +
      Utilities.formatDate(new Date(), 'America/Denver', 'M/d h:mm a')
      + (req.confirm ? ' \u2014 auto clock-out accepted as correct' : '');
    if (isPay) {
      var sh = payrollSheet_();
      if (req.add) {
        if (!req.tech) return {error: 'tech required'};
        var seenPay = addPunchSeen_(req.reqId)
          || dupPunchRow_(sh, 8, {tech: 0, start: 2, end: 3, void: 7}, req.tech,
                          start.toISOString(), end ? end.toISOString() : '', null);
        if (seenPay) {
          addPunchRemember_(req.reqId, seenPay);
          return {ok: true, tech: String(req.tech), duplicate: true, row: seenPay};
        }
        // one OPEN day punch per person (Mark 10/2): an open-ended add beside a
        // live punch made a double clock-in — the existing punch is what to edit
        if (!end) {
          var openNow = openPayRow_(sh, String(req.tech));
          if (openNow) return {error: String(req.tech) + ' is already clocked in (since '
            + Utilities.formatDate(new Date(openNow.v[2]), 'America/Denver', 'h:mm a')
            + ') — edit that punch instead of adding a second open one', openRow: openNow.row, openSince: String(openNow.v[2])};
        }
        if (!req.overlapOk) {
          var payHits = overlapPunchRows_(sh, 8, {tech: 0, start: 2, end: 3, void: 7}, req.tech, start, end);
          if (payHits.length) return {error: 'overlaps a session already on the clock', overlap: true, overlaps: payHits};
        }
        sh.appendRow([String(req.tech),
          Utilities.formatDate(start, 'America/Denver', 'yyyy-MM-dd'),
          start.toISOString(), end ? end.toISOString() : '', mins, 'adjust', 'added: ' + stamp.slice(9)]);
        addPunchRemember_(req.reqId, sh.getLastRow());
        return {ok: true, tech: String(req.tech)};
      }
      var row = Number(req.row);
      if (!(row >= 2) || row > sh.getLastRow()) return {error: 'bad row'};
      var rng = sh.getRange(row, 1, 1, 7), cur = rng.getValues()[0];   // one read, one write
      var oldNote = String(cur[6] || '');
      rng.setValues([[cur[0], Utilities.formatDate(start, 'America/Denver', 'yyyy-MM-dd'),
        start.toISOString(), end ? end.toISOString() : '', mins, cur[5],
        (oldNote ? oldNote + ' · ' : '') + stamp + (req.confirm ? '' : clockWas_(cur[2], cur[3], start, end))]]);
      // the piano clock follows a corrected day clock-out (Mark 11/17): only a
      // person's own Clock Out ended their piano clock — a fixed or manager-set
      // day end left it running (Avery 11/9: day out 12:07, piano to 8:42 PM)
      var trimmed = [];
      if (end) { try { trimmed = trimPianoToDayEnd_(sh, row, String(cur[0] || ''), start, end, stamp); } catch (eT) { /* best-effort */ } }
      return {ok: true, tech: String(cur[0] || ''), pianoTrimmed: trimmed};
    }
    var tsh = timeLogSheet_();
    if (req.add) {
      if (!req.tech || !req.serial) return {error: 'tech and piano serial required'};
      var seenTl = addPunchSeen_(req.reqId)
        || dupPunchRow_(tsh, 10, {tech: 0, serial: 1, start: 4, end: 5, void: 9}, req.tech,
                        start.toISOString(), end ? end.toISOString() : '', req.serial);
      if (seenTl) {
        addPunchRemember_(req.reqId, seenTl);
        return {ok: true, tech: String(req.tech), duplicate: true, row: seenTl,
                piano: String(tsh.getRange(seenTl, 3).getValue() || req.serial)};
      }
      if (!req.overlapOk) {
        var tlHits = overlapPunchRows_(tsh, 10, {tech: 0, serial: 1, piano: 2, start: 4, end: 5, void: 9}, req.tech, start, end);
        if (tlHits.length) return {error: 'overlaps a session already on the clock', overlap: true, overlaps: tlHits};
      }
      // a pseudo-serial session (OUTSIDE / MGMT / TIDY …) has no Piano Log row:
      // the label comes from pianoName (an Outside project's job name) or the
      // pseudo's own label — Alex's back-filled field tunings (Mark 10/20)
      var pseudoAdd = {MGMT: 'Management', TIDY: 'Shop tidying', MAINT: 'Building maintenance', KEYS: 'Miscellaneous keytops', OUTSIDE: 'Outside project'}[String(req.serial).toUpperCase()] || '';
      var label = '';
      if (pseudoAdd) label = String(req.pianoName || '').trim().slice(0, 80) || pseudoAdd;
      else { var psh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID)); var f = findPiano_(psh, req.serial, null); label = (f && f.summary) || ''; }
      tsh.appendRow([String(req.tech), String(req.serial).toUpperCase() === String(req.serial).toUpperCase() && pseudoAdd ? String(req.serial).toUpperCase() : String(req.serial), label,
        String(req.phase || ''), start.toISOString(), end ? end.toISOString() : '', mins,
        'adjust', 'added: ' + stamp.slice(9)]);
      addPunchRemember_(req.reqId, tsh.getLastRow());
      return {ok: true, tech: String(req.tech), piano: label || String(req.serial)};
    }
    var trow = Number(req.row);
    if (!(trow >= 2) || trow > tsh.getLastRow()) return {error: 'bad row'};
    var trng = tsh.getRange(trow, 1, 1, 9), tcur = trng.getValues()[0];   // one read, one write
    var oldBy = String(tcur[8] || '');
    /* a different piano / phase (Walter 10/14): Alex's 10/9 session was
     * clocked on the wrong piano, and the only fix was voiding it and adding
     * a whole new session. serial (optional) re-points the row — a Piano Log
     * piano above SOLD or a pseudo-serial (MGMT/TIDY/MAINT/KEYS); phase
     * (optional) replaces the phase. The stamp says what it was before. */
    var moved = '';
    var newSer = req.serial == null ? '' : String(req.serial).trim();
    if (newSer && newSer.toLowerCase() !== String(tcur[1] || '').trim().toLowerCase()) {
      if (newSer === '?') return {error: 'pick a piano with a real serial'};
      var pseudoUp = newSer.toUpperCase();
      var pseudoLbl = {MGMT: 'Management', TIDY: 'Shop tidying', MAINT: 'Building maintenance', KEYS: 'Miscellaneous keytops', OUTSIDE: 'Outside project'}[pseudoUp] || '';
      var newSum = pseudoLbl;
      if (pseudoLbl) newSer = pseudoUp;
      else {
        var fp = findPiano_(pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID)), newSer, null);
        if (fp.error) return {error: 'serial ' + newSer + ' — ' + fp.error};
        newSum = fp.summary || '';
      }
      moved = ' · piano was ' + (String(tcur[2] || '') || '—') + ' #' + String(tcur[1] || '');
      tcur[1] = newSer; tcur[2] = newSum;
    }
    if (req.phase != null && String(req.phase).trim() !== String(tcur[3] || '').trim()) {
      moved += ' · phase was ' + (String(tcur[3] || '') || '—');
      tcur[3] = String(req.phase).trim();
    }
    var wasT = req.confirm ? '' : clockWas_(tcur[4], tcur[5], start, end);
    tcur[4] = start.toISOString(); tcur[5] = end ? end.toISOString() : ''; tcur[6] = mins;
    tcur[8] = (oldBy ? oldBy + ' · ' : '') + stamp + wasT + moved;
    trng.setValues([tcur]);
    return {ok: true, tech: String(tcur[0] || ''), piano: String(tcur[2] || ''),
            serial: String(tcur[1] || ''), phase: String(tcur[3] || '')};
  });
}
/* Team-member "please fix my clock" requests — one tab, worked from the
 * ⏰ Time Clock report. Any signed-in team member may file. */
var CLOCK_FIX_TAB = 'Clock Fix Requests';
function clockFixSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(CLOCK_FIX_TAB);
  if (!sh) {
    sh = ss.insertSheet(CLOCK_FIX_TAB, ss.getSheets().length);
    sh.getRange(1, 1, 1, 7).setValues([['When', 'Who', 'Clock', 'Piano serial',
      'What needs fixing', 'Status', 'Lang']]);
    sh.setFrozenRows(1);
  }
  return ensureCol_(sh, 7, 'Lang');
}
/* "Myrrhanda Lamping (session expired — unverified)" and "myrrhanda lamping"
 * are the same person filing. */
function cfxWho_(x) { return String(x || '').replace(/\s*[(<].*$/, '').trim().toLowerCase(); }

function clockFixRequest_(req, who) {
  var note = String(req.note || '').trim();
  if (!note) return {error: 'say what needs fixing (date + correct times helps)'};
  var sh = clockFixSheet_();
  var clockLabel = req.clock === 'pay' ? 'Day clock' : 'Piano clock';
  var serial = String(req.serial || '');
  // Avery + Myrrhanda 9/17: one request, two rows on the list. Time off has
  // been deduped since 9/15; this path never was. Two distinct causes:
  //
  // (1) A RETRIED POST. adjustPost retries when Google answers with its
  //     generic service ping or the connection drops — but the write may
  //     already have landed, so the retry files it again (Avery's pair, same
  //     minute). The app now sends a reqId that stays the same across its own
  //     retries, so a retry is recognised exactly rather than guessed at.
  var cache = CacheService.getScriptCache();
  var ridKey = req.reqId ? ('cfxreq:' + String(req.reqId)).slice(0, 240) : '';
  if (ridKey) {
    try {
      var seenRow = cache.get(ridKey);
      if (seenRow) return {ok: true, duplicate: true, row: Number(seenRow)};
    } catch (eR) { /* cache is best-effort */ }
  }
  // (2) THE PERSON RE-SENDING, hours later, because they are not sure it went
  //     through (Myrrhanda's 4:12 PM and 11:41 PM rows — no time window
  //     catches that). If their identical request is still OPEN there is
  //     nothing new to file. Once it has been resolved an identical request
  //     IS meaningful — it means the fix did not take — so only open rows
  //     count as duplicates.
  var dupRow = 0;
  try {
    var last = sh.getLastRow();
    if (last >= 2) {
      var from = Math.max(2, last - 80);
      var vals = sh.getRange(from, 1, last - from + 1, 6).getValues();
      var norm = function (x) { return String(x || '').trim().toLowerCase().replace(/\s+/g, ' '); };
      for (var i = vals.length - 1; i >= 0 && !dupRow; i--) {
        if (String(vals[i][5] || 'open') !== 'open') continue;
        if (cfxWho_(vals[i][1]) !== cfxWho_(who)) continue;
        if (String(vals[i][2] || '') !== clockLabel) continue;
        if (String(vals[i][3] || '') !== serial) continue;
        if (norm(vals[i][4]) === norm(note.slice(0, 400))) dupRow = from + i;
      }
    }
  } catch (eD) { /* dedupe is best-effort — never block a real request */ }
  if (dupRow) {
    if (ridKey) { try { cache.put(ridKey, String(dupRow), 21600); } catch (eP) {} }
    return {ok: true, duplicate: true, row: dupRow};
  }
  sh.appendRow([new Date(), String(who || ''), clockLabel,
                serial, note.slice(0, 400), 'open',
                String(req.lang || '').slice(0, 5)]);
  if (ridKey) { try { cache.put(ridKey, String(sh.getLastRow()), 21600); } catch (eP2) {} }
  // routed by role (Brigham 9/1): shop side → Mark, admins → Melissa
  try {
    var whoName = String(who || '').replace(/\s*[(<].*$/, '').trim();
    notifyTeam_([roleSide_(whoName) === 'admin' ? 'Melissa' : 'Mark Hales'],
      '🛠 Clock fix request — ' + whoName + ': ' + note.slice(0, 120)
      + ' (approve in Store Map → Reports → ⏰ Day/Piano Clocks and Payroll)');
  } catch (eN) { /* text best-effort */ }
  return {ok: true};
}
/* Mark 9/8 (request 090826hales37): a request filed under the wrong clock
 * (McKinly's Petrof note came in as a Day clock fix) can be re-typed by
 * anyone who may resolve it, so ✎ Apply looks in the right punch list.
 * `clockfix: true` in the reply lets the app tell a real save apart from
 * an older bridge that doesn't know this action yet. */
/* A team member edits or withdraws their OWN time-fix request while it is
 * still open (Alex 10/30, 103026martin04: a wrong date or time meant sending a
 * second request, and the approver then had two to sort out). Signed-in
 * Google identity required; the row must be theirs and still "open". The
 * filed time stays — the list keeps its order — and the note says it was
 * edited. withdraw:true sets the status instead, which never texts. */
function editClockFix_(req, who) {
  var g = req._g;
  if (!g || !(g.email || g.name)) return {error: 'Sign in with Google to change your request.'};
  var sh = clockFixSheet_();
  var row = Number(req.row);
  if (!(row >= 2) || row > sh.getLastRow()) return {error: 'bad row'};
  var cur = sh.getRange(row, 1, 1, 6).getValues()[0];
  var rowWho = String(cur[1] || '');
  var mine = (g.email && rowWho.toLowerCase().indexOf(String(g.email).toLowerCase()) >= 0)
    || (g.name && cfxWho_(rowWho) === cfxWho_(g.name));
  if (!mine) return {error: 'You can only change your own requests.'};
  if (String(cur[5] || 'open') !== 'open') return {error: 'This request was already handled (' + String(cur[5]) + ') — send a new one if something is still wrong.'};
  var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'M/d h:mm a');
  if (req.withdraw) {
    sh.getRange(row, 6).setValue('withdrawn by requester · ' + stamp);
    logAct_(who, 'Clock fix withdrawn', String(cur[3] || '') || '(day clock)', String(cur[4] || '').slice(0, 120));
    return {ok: true, row: row, status: 'withdrawn'};
  }
  var note = String(req.note || '').trim();
  if (!note) return {error: 'say what needs fixing (date + correct times helps)'};
  var clock = req.clock === 'pay' ? 'Day clock' : 'Piano clock';
  var serial = clock === 'Piano clock' ? String(req.serial || '').trim().slice(0, 40) : '';
  var finalNote = (note + ' (edited ' + stamp + ')').slice(0, 400);
  sh.getRange(row, 3, 1, 3).setValues([[clock, serial, finalNote]]);
  logAct_(who, 'Clock fix edited', serial || '(day clock)', finalNote.slice(0, 120));
  return {ok: true, row: row, clock: clock, serial: serial, note: finalNote};
}
function setClockFixType_(req, who) {
  var g = req._g;
  if (!payrollAdmin_(g) && !timelogAdmin_(g)) {
    return {error: 'Only owners, Melissa, or the shop managers can change a request’s clock.'};
  }
  var sh = clockFixSheet_();
  var row = Number(req.row);
  if (!(row >= 2) || row > sh.getLastRow()) return {error: 'bad row'};
  var clock = req.clock === 'pay' ? 'Day clock' : 'Piano clock';
  var serial = clock === 'Piano clock' ? String(req.serial || '').trim().slice(0, 40) : '';
  sh.getRange(row, 3, 1, 2).setValues([[clock, serial]]);
  logAct_(who, 'Clock fix re-typed', serial || '(day clock)', 'request row ' + row + ' → ' + clock);
  return {ok: true, clockfix: true, row: row, clock: clock, serial: serial};
}
function resolveClockFix_(req, who) {
  var g = req._g;
  if (!payrollAdmin_(g) && !timelogAdmin_(g)) {
    return {error: 'Only owners, Melissa, or the shop managers can resolve fix requests.'};
  }
  var sh = clockFixSheet_();
  var row = Number(req.row);
  if (!(row >= 2) || row > sh.getLastRow()) return {error: 'bad row'};
  // Lanes opened (Brigham 9/9): Mark and Melissa may resolve ANY request now
  // that both can fix any punch. (The 9/1 shop/admin lane check lived here.)
  var by = (g.name || g.email) + ' ' + Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
  var whoName = String(sh.getRange(row, 2).getValue() || '').replace(/\s*[(<].*$/, '').trim();
  var note = String(sh.getRange(row, 5).getValue() || '').trim();
  var normNote = note.toLowerCase().replace(/\s+/g, ' ');
  // Idempotent (Avery 9/15 got several texts for one fix): a row already
  // resolved or archived is left alone and NOT re-texted — a retried POST or
  // a second click changes nothing
  var curStatus = String(sh.getRange(row, 6).getValue() || 'open');
  if (curStatus !== 'open') {
    return {ok: true, status: /^duplicate/.test(curStatus) ? 'duplicate' : 'resolved', already: true, texted: false, who: whoName};
  }
  // Brigham 9/8: team members re-send the same request 2–3× when they are not
  // sure it went through → managers can archive the copies as duplicates
  // (no text — the original's resolve already told them).
  if (String(req.status || '') === 'duplicate') {
    sh.getRange(row, 6).setValue('duplicate — already applied · ' + by);
    return {ok: true, status: 'duplicate'};
  }
  sh.getRange(row, 6).setValue('resolved by ' + by);
  // Re-sent copies of the same fix (same person, same wording — whichever
  // clock they picked) are archived with it, silently: one fix, one text.
  var archived = 0;
  try {
    var lastR = sh.getLastRow();
    if (lastR >= 2) {
      var vals = sh.getRange(2, 1, lastR - 1, 6).getValues();
      for (var i = 0; i < vals.length; i++) {
        var r2 = i + 2;
        if (r2 === row || String(vals[i][5] || 'open') !== 'open') continue;
        var w2 = String(vals[i][1] || '').replace(/\s*[(<].*$/, '').trim();
        if (w2 === whoName && String(vals[i][4] || '').trim().toLowerCase().replace(/\s+/g, ' ') === normNote) {
          sh.getRange(r2, 6).setValue('duplicate — already applied · ' + by); archived++;
        }
      }
    }
  } catch (eS) { /* best-effort */ }
  // Brigham 9/8: tell the team member their clock is fixed so they can stop
  // wondering (and stop re-sending). Best-effort text via the sales-app relay.
  // One text per fix per hour, whatever path resolves it (script cache).
  var texted = false;
  var cache = CacheService.getScriptCache();
  var tkey = ('cfxtxt:' + whoName + '|' + normNote).slice(0, 240);
  var alreadyTexted = false;
  try { alreadyTexted = !!cache.get(tkey); } catch (eC) {}
  if (whoName && !/^claude test/i.test(whoName) && !alreadyTexted) {
    try {
      var lang = teamLang_(whoName, sh.getRange(row, 7).getValue());
      var quoted = '"' + note.slice(0, 110) + (note.length > 110 ? '…' : '') + '"';
      notifyTeam_([whoName], t_(lang,
        '✅ Your clock fix request has been applied — ' + quoted + '. Your time clock is correct now. '
          + 'If anything still looks off, check 👤 My Dashboard → Payroll Clock or send one new request (no need to re-send).',
        '✅ Ya se aplicó tu solicitud de corrección de reloj — ' + quoted + '. Tu reloj ya está correcto. '
          + 'Si algo sigue mal, revisa 👤 My Dashboard → Payroll Clock o envía una sola solicitud nueva (no hace falta reenviarla).'));
      texted = true;
      try { cache.put(tkey, '1', 3600); } catch (eP) {}
    } catch (eT) { /* text best-effort */ }
  }
  return {ok: true, status: 'resolved', texted: texted, who: whoName, archived: archived};
}
function clockFixRows_() {
  var sh = clockFixSheet_();
  var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 6).getValues();
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      if (!v[0]) continue;
      out.push({row: i + 2,
        when: (v[0] instanceof Date) ? Utilities.formatDate(v[0], 'America/Denver', 'MMM d, h:mm a') : String(v[0]),
        who: String(v[1] || ''), clock: String(v[2] || ''), serial: String(v[3] || ''),
        note: String(v[4] || ''), status: String(v[5] || 'open')});
    }
  }
  out.reverse();
  return {ok: true, rows: out.slice(0, 200)};
}

/* ===================== SUGGESTION BOX (app requests) =====================
 * Team-sourced bugs/edits/ideas for the web apps. One "Requests" tab on the
 * report sheet; screenshots land in a "BLP App Requests" Drive folder.
 * Status flow: Requested -> In progress -> Live -> Tested. The requester
 * confirms "Tested" themselves from the map's My Requests list. */
// Pre-Queue approval is manager-only, enforced HERE (not just in the UI)
var PQ_ADMINS = ['markhales.blp@gmail.com',   // Mark — lead manager, full permissions
  'melissa@brighamlarsonpianos.com', 'brigham@brighamlarsonpianos.com',
  'karmel@brighamlarsonpianos.com', 'alisa@brighamlarsonpianos.com',
  'walter@brighamlarsonpianos.com'];   // Susie removed (Mark 11/11)
// 🚫 mark a piano PRE-QUEUE from the card (Brigham 9/17): appends Pre-Queue to
// the status and drops any earlier "Queue Approved" stamp. Approve reverses it.
function preQueueMark_(req) {
  var email = String((req.user && req.user.email) || '').toLowerCase();
  if (PQ_ADMINS.indexOf(email) < 0) {
    return {error: 'Only admins/managers can mark a piano pre-queue (Google sign-in required).'};
  }
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var COL_S = 19;
  var cur = String(sh.getRange(found.row, COL_S).getValue() || '');
  if (/pre[\s-]?queue/i.test(cur)) return {ok: true, row: found.row, summary: found.summary, status: cur, already: true};
  var next = cur.replace(/,?\s*queue approved[^,]*/i, '').replace(/^\s*,\s*/, '').trim();
  next = (next ? next + ', ' : '') + 'Pre-Queue';
  sh.getRange(found.row, COL_S).setValue(next);
  return {ok: true, row: found.row, summary: found.summary, status: next};
}
function preQueueApprove_(req) {
  var email = String((req.user && req.user.email) || '').toLowerCase();
  if (PQ_ADMINS.indexOf(email) < 0) {
    return {error: 'Only admins/managers can approve a piano into the queue (Google sign-in required).'};
  }
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var COL_S = 19;
  var cur = String(sh.getRange(found.row, COL_S).getValue() || '');
  if (!/pre[\s-]?queue/i.test(cur)) return {ok: true, row: found.row, summary: found.summary, status: cur};
  var next = cur.replace(/,?\s*pre[\s-]?queue/i, '').replace(/^\s*,\s*/, '').trim();
  next = (next ? next + ', ' : '') + 'Queue Approved '
    + Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yy');
  sh.getRange(found.row, COL_S).setValue(next);
  return {ok: true, row: found.row, summary: found.summary, status: next};
}

var REQUESTS_TAB = 'Requests';
/* Which app a request is about (Karmel 10/29): col K "App", appended after
 * Status At so every reader of A:J keeps working. Each app's 💡 (lightbulb.js
 * on the Store Map site, data-app="CRM") files with its own name and its
 * admin panel lists ?fn=requests&app=<name>. Rows from before col K existed
 * carried the app only as " · app: X" inside Context — appOfRequest_ falls
 * back to that, then to Store Map (the only 💡 until 8/27). */
var REQUEST_APPS = ['Admin Training', 'Agent App', 'BLP Website', 'Client Portal', 'CRM',
  'Marketing', 'Movers', 'Piano Log', 'Piano Technology Library', 'Price Tag Maker',
  'Sales App', 'Shop App', 'Store Map', 'Tuning Academy', 'US Sales Map', 'Other'];
var REQUEST_APP_ALIASES = {'marketing app': 'Marketing', 'marketing engine': 'Marketing',
  'piano log app': 'Piano Log', 'shop manager': 'Shop App', 'tuning training': 'Tuning Academy',
  'agents': 'Agent App', 'agent console': 'Agent App', 'client portal app': 'Client Portal',
  'blp crm': 'CRM', 'super-crm': 'CRM', 'storemap': 'Store Map', 'blp movers': 'Movers'};
function canonApp_(name) {
  var s = String(name || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  var k = s.toLowerCase();
  for (var i = 0; i < REQUEST_APPS.length; i++) if (REQUEST_APPS[i].toLowerCase() === k) return REQUEST_APPS[i];
  return REQUEST_APP_ALIASES[k] || s.slice(0, 40);
}
function appOfRequest_(appCell, context) {
  var a = canonApp_(appCell);
  if (a) return a;
  var m = String(context || '').match(/(?:^|·)\s*app:\s*([^·]+)/);
  return (m && canonApp_(m[1])) || 'Store Map';
}
function requestsSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(REQUESTS_TAB);
  if (!sh) {
    sh = ss.insertSheet(REQUESTS_TAB, ss.getSheets().length);
    sh.getRange(1, 1, 1, 11).setValues([['ID', 'Date', 'Who', 'Type', 'Request',
      'Context', 'Screenshot', 'Status', 'Status By', 'Status At', 'App']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
// one-time (idempotent) col K header + backfill for rows filed before it existed
function backfillRequestApps_() {
  var sh = requestsSheet_();
  if (String(sh.getRange(1, 11).getValue()) !== 'App') sh.getRange(1, 11).setValue('App');
  var last = sh.getLastRow();
  if (last < 2) return {ok: true, filled: 0};
  var vals = sh.getRange(2, 1, last - 1, 11).getValues();
  var out = [], filled = 0, counts = {};
  for (var i = 0; i < vals.length; i++) {
    var a = vals[i][0] ? appOfRequest_(vals[i][10], vals[i][5]) : String(vals[i][10] || '');
    if (a !== String(vals[i][10] || '')) filled++;
    if (a) counts[a] = (counts[a] || 0) + 1;
    out.push([a]);
  }
  if (filled) sh.getRange(2, 11, out.length, 1).setValues(out);
  return {ok: true, filled: filled, rows: vals.length, apps: counts};
}
var REQUEST_SHOTS_MAX = 6;
// the Screenshot cell → its links (one per line since 12/1; older rows hold one)
function reqShots_(v) {
  return String(v || '').split(/\s+/).filter(function (u) { return /^https?:\/\//.test(u); });
}
function addRequest_(req) {
  var sh = requestsSheet_();
  var who = clockTech_(req) || 'Unknown';
  // friendly id: MMDDYY + last name + that person's running request count
  // e.g. 081926wessman01, then 082026wessman02 on their next one
  var lastName = String(who).trim().split(/\s+/).pop().toLowerCase().replace(/[^a-z]/g, '') || 'team';
  var n = 0;
  var lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    var whos = sh.getRange(2, 3, lastRow - 1, 1).getValues();
    for (var w = 0; w < whos.length; w++) {
      if (String(whos[w][0]).trim().toLowerCase() === String(who).trim().toLowerCase()) n++;
    }
  }
  var id = Utilities.formatDate(new Date(), 'America/Denver', 'MMddyy')
    + lastName + ('0' + (n + 1)).slice(-2);
  // preferred path (8/25): the client pre-uploads via the sales-app service
  // account (request-shot) — this web app's own token has NO Drive scope in
  // the anonymous deployment, so the REST upload below always failed silently
  /* several photos per request (Mark 12/1 — Melissa had two screenshots for
   * one time-fix problem and had to e-mail them): screenshotUrls[] next to the
   * old single screenshotUrl; the Screenshot cell keeps them one per line */
  var shotList = [].concat(req.screenshotUrls || [], req.screenshotUrl || []).map(String)
    .filter(function (u, k, a) { return /^https:\/\/(drive\.google\.com|blpsalesapp\.netlify\.app)\//.test(u) && a.indexOf(u) === k; })
    .slice(0, REQUEST_SHOTS_MAX);
  var shot = shotList.join('\n');
  if (!shot && req.photo) {
    // Drive REST, not DriveApp — DriveApp throws in the anonymous web-app
    // context, which silently ate every screenshot the team attached
    try {
      var folderId = driveFolderIdByName_('BLP App Requests');
      var meta = {name: id + '-' + (req.photoName || 'screenshot.jpg'), parents: [folderId]};
      var boundary = 'blpshot' + id;
      var payload = Utilities.newBlob(
        '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'
        + JSON.stringify(meta)
        + '\r\n--' + boundary + '\r\nContent-Type: ' + (req.photoType || 'image/jpeg')
        + '\r\nContent-Transfer-Encoding: base64\r\n\r\n'
        + req.photo + '\r\n--' + boundary + '--').getBytes();
      var res = UrlFetchApp.fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
          method: 'post',
          contentType: 'multipart/related; boundary=' + boundary,
          payload: payload,
          headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()},
        });
      var f = JSON.parse(res.getContentText());
      if (f.id) { shareAnyoneWithLink_(f.id); shot = f.webViewLink || ('https://drive.google.com/file/d/' + f.id + '/view'); }
    } catch (e) { shot = ''; }
  }
  var app = appOfRequest_(req.app, req.context);
  if (String(sh.getRange(1, 11).getValue()) !== 'App') sh.getRange(1, 11).setValue('App');
  sh.appendRow([id, new Date().toISOString(), who, String(req.type || 'idea'),
    String(req.text || '').slice(0, 2000), String(req.context || '').slice(0, 300),
    shot, 'Requested', '', '', app]);
  var shotsOut = reqShots_(shot);
  return {ok: true, id: id, screenshot: shotsOut[0] || '', screenshots: shotsOut, app: app};
}
// '' when this status change is allowed, otherwise the reason (shown to the user)
function handbookStatusBlock_(row, req) {
  if (String(row[3] || '').trim().toLowerCase() !== 'handbook') return '';
  var to = String(req.status), cur = String(row[7] || 'Requested');
  if (to === cur) return '';
  var gEm = String((req._g && req._g.email) || '').toLowerCase();
  if (OWNER_EMAILS.indexOf(gEm) >= 0) return '';
  if (to === 'In progress' || to === 'Declined') {
    return 'Only Brigham or Karmel can approve or decline a handbook suggestion (signed in with their own Google account).';
  }
  var APPROVED = ['In progress', 'Live', 'Tested', 'Resolved'];
  if ((to === 'Live' || to === 'Tested' || to === 'Resolved') && APPROVED.indexOf(cur) < 0) {
    return 'This handbook suggestion has not been approved yet. Brigham or Karmel must set it to In progress before it can go Live.';
  }
  if ((cur === 'In progress' || cur === 'Declined') && APPROVED.indexOf(to) < 0) {
    return 'Only Brigham or Karmel can undo an approval or a decline on a handbook suggestion.';
  }
  return '';
}
function setRequestStatus_(req) {
  // Duplicate (Brigham 9/11: lots of re-sent requests) + Declined (the Store Map offered it but this list rejected it)
  var STATUSES = ['Requested', 'In progress', 'Texted for info', 'Live', 'Tested', 'Resolved', 'Archived', 'Declined', 'Duplicate'];
  if (STATUSES.indexOf(String(req.status)) < 0) return {error: 'bad status'};
  var sh = requestsSheet_();
  var vals = sh.getDataRange().getValues();
  // an exact row wins when given and still holds this id (Mark 11/2: three
  // copies of 082726larson02 — by id alone only the first ever changed)
  var want = Number(req.row) || 0;
  var order = [];
  if (want >= 2 && want <= vals.length && String(vals[want - 1][0]) === String(req.id)) order.push(want - 1);
  // no row (an older page): a copy that already has this status goes last, so
  // the next copy changes instead of the same first one every time
  var later = [];
  for (var k = 1; k < vals.length; k++) {
    if (order.indexOf(k) >= 0) continue;
    if (!want && String(vals[k][0]) === String(req.id) && String(vals[k][7] || '') === String(req.status)) later.push(k);
    else order.push(k);
  }
  order = order.concat(later);
  for (var oi = 0; oi < order.length; oi++) {
    var i = order[oi];
    if (String(vals[i][0]) === String(req.id)) {
      var wasLive = String(vals[i][7] || '') === 'Live';
      // 📖 handbook suggestions (Mark 11/16): only Brigham or Karmel — by a
      // VERIFIED Google sign-in, never a PIN — approve (In progress) or
      // decline, or undo either. Live / Tested / Resolved only once approved.
      // Housekeeping (Texted for info, Duplicate, Archived) stays open to admins.
      var hbBlock = handbookStatusBlock_(vals[i], req);
      if (hbBlock) return {error: hbBlock};
      var stBy = String((req._g && req._g.name) || '') || clockTech_(req) || '';
      sh.getRange(i + 1, 8, 1, 3).setValues([[String(req.status),
        stBy, new Date().toISOString()]]);
      var rWho = String(vals[i][2]), rText = String(vals[i][4]);
      var rApp = appOfRequest_(vals[i][10], vals[i][5]);
      // Walter 9/9: flipping a request to Live from the Store Map now texts
      // the requester (the Shop Manager already did) — once, not on every
      // re-select of the same status. `quiet: true` skips the text (used when
      // back-filling statuses for work that shipped weeks ago).
      var texted = false;
      if (String(req.status) === 'Live' && !wasLive && !req.quiet && rWho && !/^claude test/i.test(rWho)) {
        try {
          notifyTeam_([rWho], '✅ Your app request ' + String(req.id) + ' is live — "'
            + rText.slice(0, 110) + (rText.length > 110 ? '…' : '')
            + '". Try it, then open the 💡 box in the ' + rApp
            + ' and tap "It works" (or send a new request if it isn’t right yet).');
          texted = true;
        } catch (eT) { /* text best-effort */ }
      }
      return {ok: true, id: String(req.id), status: String(req.status),
              who: rWho, text: rText.slice(0, 140), app: rApp, texted: texted};
    }
  }
  return {error: 'request not found'};
}
/* Tech Phones tab -> [{name, phone}] so the share sheet can open a text
 * to a teammate with the link prefilled. Digits normalized to +1XXXXXXXXXX. */
function teamPhones_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Tech Phones');
  if (!sh) return {ok: true, phones: []};
  var vals = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 2).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var name = String(vals[i][0] || '').trim();
    var digits = String(vals[i][1] || '').replace(/\D/g, '');
    if (!name || digits.length < 10) continue;
    if (digits.length === 10) digits = '1' + digits;
    out.push({name: name, phone: '+' + digits});
  }
  out.sort(function (a, b) { return a.name.localeCompare(b.name); });
  // BLP email per teammate (Current Team: firstname col A, BLP Email col AE) —
  // only name/phone/email ever leave this function, nothing else from that sheet
  try {
    var ts = SpreadsheetApp.openById('1j1FP78rRj1jrl2z-_vIg95kN3GuG8TI4dpOheSnIoPc')
      .getSheetByName('Current Team');
    var tv = ts.getRange(2, 1, Math.max(1, ts.getLastRow() - 1), 31).getValues();
    var emails = {};
    for (var k = 0; k < tv.length; k++) {
      var fn = String(tv[k][0] || '').trim().toLowerCase();
      var em = String(tv[k][30] || '').trim();
      if (fn && em.indexOf('@') > 0) emails[fn] = em;
    }
    for (var m2 = 0; m2 < out.length; m2++) {
      var key = out[m2].name.split(' ')[0].toLowerCase();
      if (emails[key]) out[m2].email = emails[key];
    }
  } catch (e) {}
  return {ok: true, phones: out};
}

function requestsList_(app) {
  var sh = requestsSheet_();
  var last = sh.getLastRow();
  var want = canonApp_(app);
  // one app's panel scans further back: its own list is short, the window isn't
  var span = want ? 3000 : 500;
  var out = [];
  if (last >= 2) {
    var first = Math.max(2, last - span + 1);
    var vals = sh.getRange(first, 1, Math.min(span, last - 1), 11).getValues();
    for (var i = vals.length - 1; i >= 0; i--) {
      var v = vals[i];
      if (!v[0]) continue;
      var a = appOfRequest_(v[10], v[5]);
      if (want && a !== want) continue;
      // row: the sheet row — a few August requests share an id (re-sent the
      // same second), so the list keys and status changes by row (Mark 11/2)
      out.push({id: String(v[0]), row: first + i, date: String(v[1]), who: String(v[2]), type: String(v[3]),
                text: String(v[4]), context: String(v[5]), screenshot: reqShots_(v[6])[0] || '', screenshots: reqShots_(v[6]),
                status: String(v[7]) || 'Requested', statusBy: String(v[8]), statusAt: String(v[9]),
                app: a});
    }
  }
  return {ok: true, app: want || '', apps: REQUEST_APPS, requests: out};
}

/* Paperwork — QC checklist scans live in one shared Drive folder, filed in
 * year subfolders with names like "Acrosonic 583056". paperworkScan_ finds a
 * piano's scans by serial (Drive title search, 6h cache); setPaperwork_
 * stores manual attachments (bass string order, tear down sheet, plating
 * order…) as JSON in a PAPERWORK column the map serves back out. */
var PAPERWORK_FOLDER = '1hcITGeJpzoBSk4fMsdnIs-FA0LZMu-Cl';
function paperworkScan_(serial) {
  serial = String(serial || '').trim();
  if (serial.length < 4) return {files: []};
  var cache = CacheService.getScriptCache();
  var hit = cache.get('pw_' + serial);
  if (hit) return JSON.parse(hit);
  var q = "title contains '" + serial.replace(/'/g, "\\'") + "'";
  var out = [];
  var folders = [DriveApp.getFolderById(PAPERWORK_FOLDER)];
  var subs = folders[0].getFolders();          // year folders, one level down
  while (subs.hasNext()) folders.push(subs.next());
  for (var i = 0; i < folders.length && out.length < 12; i++) {
    var fs = folders[i].searchFiles(q);
    while (fs.hasNext() && out.length < 12) {
      var f = fs.next();
      out.push({name: f.getName(), url: f.getUrl()});
    }
    var fo = folders[i].searchFolders(q);      // some pianos get a subfolder
    while (fo.hasNext() && out.length < 12) {
      var d = fo.next();
      out.push({name: d.getName() + ' 📁', url: d.getUrl()});
    }
  }
  var res = {files: out};
  cache.put('pw_' + serial, JSON.stringify(res), 21600);
  return res;
}

function setPaperwork_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var kind = String(req.kind || '').trim().toLowerCase();
  if (!kind) return {error: 'kind required'};
  var col = pianoCol_(sh, 'PAPERWORK');
  var cur = {};
  try { cur = JSON.parse(String(sh.getRange(found.row, col).getValue() || '{}')) || {}; }
  catch (e) { cur = {}; }
  var url = String(req.url == null ? '' : req.url).trim();
  if (!url) delete cur[kind];
  else cur[kind] = {url: url.slice(0, 500), name: String(req.name || '').slice(0, 120)};
  sh.getRange(found.row, col).setValue(Object.keys(cur).length ? JSON.stringify(cur) : '');
  return {ok: true, row: found.row, summary: found.summary, paperwork: cur};
}

function setPayPlan_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var col = pianoCol_(sh, 'PAYMENT PLAN');
  var val = String(req.plan == null ? '' : req.plan).trim();
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, plan: val};
}

/* Down-payment date → "$1000 Queue Payment" step (Melissa 10/7, 100726terry85):
 * the Piano Log's "Date of Down Payment (Customer Shopwork)" column is where
 * admins record the deposit. A row above the SOLD divider with a date there
 * and the step neither done nor skipped gets the step ticked in ADMIN STEPS,
 * so the card's Admin section and the Admin Brief stop asking for a deposit
 * that is already dated. "n/a" and other non-dates are left alone; a skipped
 * step ("~…") is the admin's call and stays skipped. A Pre-Queue piano with a
 * dated deposit is also approved for the queue (Mark 10/19): the status gets
 * "Queue Approved <date>", exactly what the ✅ Approve for queue button writes.
 * A date in "WELCOME EMAIL (Melissa)" ticks the "Welcome Email" step the same
 * way (Mark 10/20). Runs each weekday in
 * morningBriefs (before the briefs build) and on demand: action
 * 'dpstepsync' {dryrun}. */
var DP_DATE_HEADER = 'Date of Down Payment (Customer Shopwork)';
var WE_DATE_HEADER = 'WELCOME EMAIL (Melissa)', WE_STEP = 'Welcome Email';   // Mark 10/20
function dpStepSync_(dry) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var hdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h || '').trim(); });
  var dpC = hdr.indexOf(DP_DATE_HEADER) + 1, stC = hdr.indexOf('ADMIN STEPS') + 1;
  if (dpC < 1 || stC < 1) return {error: 'column missing: ' + (dpC < 1 ? DP_DATE_HEADER : 'ADMIN STEPS')};
  var weC = hdr.indexOf(WE_DATE_HEADER) + 1;   // 0 = no Welcome Email column — the down-payment part still runs
  var last = sh.getLastRow();
  var owners = sh.getRange(1, 2, last, 2).getValues();   // B (owner / SOLD divider), C (serial)
  var soldRow = last + 1;
  for (var i = 0; i < last; i++) {
    if (String(owners[i][0] || '').trim().toUpperCase() === 'SOLD' && !String(owners[i][1] || '').trim()) { soldRow = i + 1; break; }
  }
  var n = soldRow - 3;
  if (n < 1) return {ok: true, changed: []};
  var dps = sh.getRange(3, dpC, n, 1).getDisplayValues();
  var wes = weC ? sh.getRange(3, weC, n, 1).getDisplayValues() : [];
  var steps = sh.getRange(3, stC, n, 1).getValues();
  var bs = sh.getRange(3, 2, n, 18).getValues();   // B..S: section labels + STATUS (col S)
  var STEP = '$1000 Queue Payment';
  var changed = [], approved = [];
  var section = '';
  for (var r = 0; r < n; r++) {
    var serial = String(owners[r + 2][1] || '').trim();
    // section labels, as the map's parser reads them (pianolog-parse.cjs)
    var head = String(bs[r][0] || '').trim(), summary = String(bs[r][2] || '').trim();
    var caps = !String(bs[r][3] || '').trim() && !String(bs[r][4] || '').trim() && !String(bs[r][5] || '').trim()
      && head && head.indexOf('\n') < 0 && head.length < 60 && /[A-Z]/.test(head) && !/[a-z]/.test(head);
    var custRow = head.indexOf('\n') >= 0 || /@|\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/.test(head);
    if (!serial && (!summary || caps)) { if (head && !custRow) section = head; continue; }
    // the cell must START with a date: "5/2/25 (Reached $1k)" counts, a note
    // like "Sent contract to sign 10/6/26" does not (Mark 10/20, 126050)
    var DATE_RE = /^\s*\d{1,2}\/\d{1,2}\/\d{2,4}\b/;
    var dp = String(dps[r][0] || '').trim(), we = weC ? String((wes[r] || [])[0] || '').trim() : '';
    var dpDated = DATE_RE.test(dp), weDated = DATE_RE.test(we);
    if (!serial || (!dpDated && !weDated)) continue;
    // Pre-Queue + a dated deposit → approved for the queue, same write as the
    // ✅ Approve for queue button (preQueueApprove_) (Mark 10/19)
    var status = String(bs[r][17] || '');
    var preQ = dpDated && !/queue approved/i.test(status)
      && (/pre[\s-]?queue/i.test(status) || /^pending shopwork$/i.test(section.trim()));
    if (preQ) {
      var nextSt = status.replace(/,?\s*pre[\s-]?queue/i, '').replace(/^\s*,\s*/, '').trim();
      nextSt = (nextSt ? nextSt + ', ' : '') + 'Queue Approved ' + Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yy');
      approved.push({row: r + 3, serial: serial, date: dp, status: nextSt});
    }
    var cur = String(steps[r][0] || '').split('|').map(function (t) { return t.trim(); }).filter(Boolean);
    var has = function (x) { return cur.indexOf(x) >= 0 || cur.indexOf('~' + x) >= 0; };   // done or skipped
    // a dated down payment ticks the queue-payment step; a dated welcome
    // email (Melissa's column) ticks the Welcome Email step (Mark 10/20)
    var adds = [], why = [];
    if (dpDated && !has(STEP)) { adds.push(STEP); why.push(STEP + ' — down payment ' + dp); }
    if (weDated && !has(WE_STEP)) { adds.push(WE_STEP); why.push(WE_STEP + ' — welcome email ' + we); }
    if (!adds.length) continue;
    // same canonical order the app writes (adminStepsSerialize)
    var done = cur.filter(function (t) { return t[0] !== '~'; }).concat(adds);
    var skipped = cur.filter(function (t) { return t[0] === '~'; }).map(function (t) { return t.slice(1).trim(); });
    var val = SM_ADMIN_STEPS.filter(function (x) { return done.indexOf(x) >= 0 || skipped.indexOf(x) >= 0; })
      .map(function (x) { return done.indexOf(x) >= 0 ? x : '~' + x; }).join(' | ');
    changed.push({row: r + 3, serial: serial, added: adds, why: why.join('; '), steps: val});
  }
  if (!dry) changed.forEach(function (c) {
    // re-check the row still holds that serial right before writing
    if (String(sh.getRange(c.row, 3).getValue() || '').trim() !== c.serial) { c.skipped = 'row moved'; return; }
    sh.getRange(c.row, stC).setValue(c.steps);
    logAct_('Store Map (Piano Log dates)', 'Admin step auto-checked', c.serial, c.why);
  });
  if (!dry) approved.forEach(function (a) {
    if (String(sh.getRange(a.row, 3).getValue() || '').trim() !== a.serial) { a.skipped = 'row moved'; return; }
    sh.getRange(a.row, 19).setValue(a.status);
    logAct_('Store Map (down-payment date)', 'Queue APPROVED (deposit in)', a.serial, a.status + ' — Piano Log down payment ' + a.date);
  });
  return {ok: true, dryrun: !!dry, changed: changed, approved: approved};
}

/* 🏆 WON handoff → Scope of Work (Mark 10/21). A shop project's fix requests
 * and piano notes from the Sales App handoff land on the piano's card as
 * pinned 🏆 lines in SCOPE NOTES (the card's 🧾 Scope of Work → Special
 * instructions box shows them above the typed text, like the 📜 contract
 * lines), instead of on a task-board card. The piano is found by serial,
 * else by the client's name in the owner cell (above SOLD, one match only).
 * Lines already on the card are skipped, so a retry never doubles them.
 * {serial?, leadName, pianoLabel?, header, lines[], dryrun?} */
function wonScope_(req) {
  var lines = (req.lines || []).map(function (l) { return String(l || '').replace(/\s+/g, ' ').trim(); })
    .filter(Boolean).slice(0, 12);
  if (!lines.length) return {error: 'no lines'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var row = 0, summary = '';
  var ser = String(req.serial || '').trim();
  if (ser && ser !== '?') {
    var f = findPiano_(sh, ser, req.row);
    if (!f.error) { row = f.row; summary = f.summary; }
  }
  if (!row) {
    var name = String(req.leadName || '').toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (name.length < 4) return {error: 'not found', why: 'no serial match and the client name is too short to match'};
    var last = sh.getLastRow();
    var vals = sh.getRange(1, 1, last, 6).getValues();   // A..F: owner B, serial C, summary D, make F
    var soldRow = last + 1;
    for (var i = 0; i < last; i++) {
      if (String(vals[i][1] || '').trim().toUpperCase() === 'SOLD' && !String(vals[i][2] || '').trim()) { soldRow = i + 1; break; }
    }
    var norm = function (t) { return String(t || '').toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' '); };
    // "Michael & Elizabeth Goodman" → also try first + last ("michael", "goodman")
    var toks = name.split(' ').filter(function (t) { return t.length >= 2 && t !== '&' && t !== 'and'; });
    var firstLast = toks.length >= 2 ? [toks[0], toks[toks.length - 1]] : null;
    var hits = [];
    for (var r = 3; r < soldRow; r++) {
      var own = norm(vals[r - 1][1]);
      if (!own || !String(vals[r - 1][3] || '').trim()) continue;
      var ok = own.indexOf(name) >= 0
        || (firstLast && new RegExp('\\b' + firstLast[0] + '\\b').test(own) && new RegExp('\\b' + firstLast[1] + '\\b').test(own));
      if (ok) hits.push(r);
    }
    if (hits.length > 1 && req.pianoLabel) {   // two pianos for one client — the make in the label decides
      var make = norm(req.pianoLabel).split(' ').filter(function (t) { return t.length >= 4 && !/^\d+$/.test(t); });
      var narrowed = hits.filter(function (r2) {
        var txt = norm(vals[r2 - 1][3] + ' ' + vals[r2 - 1][5]);
        return make.some(function (m) { return txt.indexOf(m) >= 0; });
      });
      if (narrowed.length) hits = narrowed;
    }
    if (!hits.length) return {error: 'not found', why: 'no Piano Log row for ' + req.leadName + ' yet'};
    if (hits.length > 1) return {error: 'ambiguous', rows: hits};
    row = hits[0]; summary = String(vals[row - 1][3] || '');
  }
  var lastC = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, lastC).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) { if (String(hdr[c] || '').trim().toUpperCase() === 'SCOPE NOTES') { col = c + 1; break; } }
  if (col < 0) { if (req.dryrun) return {ok: true, dryrun: true, row: row, summary: summary, adding: lines}; sh.getRange(2, lastC + 1).setValue('SCOPE NOTES'); col = lastC + 1; }
  var prev = String(sh.getRange(row, col).getValue() || '');
  var flat = prev.toLowerCase().replace(/\s+/g, ' ');
  var fresh = lines.filter(function (l) { return flat.indexOf(l.toLowerCase()) < 0; });
  if (!fresh.length) return {ok: true, row: row, summary: summary, added: 0, already: true};
  var block = ['🏆 ' + String(req.header || 'From the sales handoff').trim()].concat(fresh.map(function (l) { return '🏆 ' + l; }));
  if (req.dryrun) return {ok: true, dryrun: true, row: row, summary: summary, adding: block};
  // re-check the row right before writing (rows shift when someone sorts the log)
  if (String(sh.getRange(row, 4).getValue() || '') !== summary) return {error: 'row moved — try again'};
  sh.getRange(row, col).setValue((prev.trim() ? prev.trim() + '\n' : '') + block.join('\n'));
  logAct_('Sales App (WON handoff)', 'Scope of Work note', summary || ser, fresh.join(' · ').slice(0, 300));
  return {ok: true, row: row, summary: summary, added: fresh.length, block: block};
}

/* 🎨 Refinishing on the card (Mark 10/21): "Refinishing?" Yes / No lives in a
 * header-created REFINISHING column (blank = go by PROJECT CATEGORY, col X);
 * the instructions under it are the Piano Log's REQUESTED FINISH / REQUESTED
 * SHEEN cells (AJ/AK, admin columns — Mark 11/6; until then FINISH / SHEEN,
 * K/L, which the Shopify sync publishes as website tags — never write there).
 * Found by header name. {serial, row, refinishing?, finish?, sheen?} */
function setRefinish_(req, who) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0].map(function (h) { return String(h || '').trim().toUpperCase(); });
  var colOf = function (name, create) {
    var c = hdr.indexOf(name) + 1;
    if (c < 1 && create) { sh.getRange(2, last + 1).setValue(name); c = last + 1; last++; hdr.push(name); }
    return c;
  };
  var out = {ok: true, row: found.row, summary: found.summary}, did = [];
  if (req.refinishing != null) {
    var rv = String(req.refinishing).trim();
    if (['', 'Yes', 'No'].indexOf(rv) < 0) return {error: 'refinishing must be Yes, No or blank'};
    sh.getRange(found.row, colOf('REFINISHING', true)).setValue(rv);
    out.refinishing = rv; did.push('Refinishing? ' + (rv || '(cleared — goes by the project category)'));
  }
  if (req.finish != null) {
    var fc = colOf('REQUESTED FINISH', false); if (fc < 1) return {error: 'REQUESTED FINISH column missing from the Piano Log'};
    var fv = String(req.finish).trim().slice(0, 200);
    sh.getRange(found.row, fc).setValue(fv); out.finish = fv; did.push('Finish: ' + (fv || '(cleared)'));
  }
  if (req.sheen != null) {
    var sc = colOf('REQUESTED SHEEN', false); if (sc < 1) return {error: 'REQUESTED SHEEN column missing from the Piano Log'};
    var sv = String(req.sheen).trim().slice(0, 200);
    sh.getRange(found.row, sc).setValue(sv); out.sheen = sv; did.push('Sheen: ' + (sv || '(cleared)'));
  }
  if (!did.length) return {error: 'nothing to save'};
  logAct_(who, 'Refinishing', found.summary || req.serial, did.join(' · '));
  return out;
}

function setAdminSteps_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var col = pianoCol_(sh, 'ADMIN STEPS');
  var val = String(req.steps == null ? '' : req.steps).trim();
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, steps: val};
}

// A shop-progress payment milestone (25/50/75/100%) was crossed: email info@
// a shop update + progress-photo folder link + a prepared client email, then
// record the milestone so it never emails twice
/* 💰 Payment tracker (Melissa 10/24, 102426terry06 — replaces her
 * "Restoration Progress Payment Customers" sheet). One Piano Log column,
 * PAY TRACK, readable in the sheet:
 *   Installment $6,100 | 25%: requested 2026-09-02, paid 2026-09-05 (Melissa) | 50%: paid 2026-10-03 (Melissa) | 75%: requested 2026-10-30 (Mark)
 * Set from the 💰 Payment Milestones report — "mark requested" / "mark paid"
 * / undo per mark, and the installment amount. A mark requested or paid by
 * hand counts as handled: the morning milestone sweep does not email it. */
var PAY_TRACK_MARKS = [25, 50, 75, 100];
function payTrackParse_(s) {
  var t = {install: '', marks: {}};
  String(s || '').split('|').forEach(function (seg) {
    seg = seg.trim(); if (!seg) return;
    var mi = /^installment\s*\$?\s*([\d,]+(?:\.\d+)?)/i.exec(seg);
    if (mi) { t.install = mi[1].replace(/,/g, ''); return; }
    var mm = /^(25|50|75|100)%\s*:\s*(.*)$/i.exec(seg);
    if (!mm) return;
    var st = {}, rest = mm[2];
    var r = /requested\s+(\d{4}-\d{2}-\d{2})/i.exec(rest); if (r) st.req = r[1];
    var pd = /paid\s+(\d{4}-\d{2}-\d{2})/i.exec(rest); if (pd) st.paid = pd[1];
    var by = /\(([^)]+)\)\s*$/.exec(rest); if (by) st.by = by[1].trim();
    if (st.req || st.paid) t.marks[mm[1]] = st;
  });
  return t;
}
function payTrackFormat_(t) {
  var parts = [];
  if (t.install) parts.push('Installment $' + Number(t.install).toLocaleString('en-US', {minimumFractionDigits: 0, maximumFractionDigits: 2}));
  PAY_TRACK_MARKS.forEach(function (m) {
    var st = (t.marks || {})[m]; if (!st || !(st.req || st.paid)) return;
    var bits = [];
    if (st.req) bits.push('requested ' + st.req);
    if (st.paid) bits.push('paid ' + st.paid);
    parts.push(m + '%: ' + bits.join(', ') + (st.by ? ' (' + st.by + ')' : ''));
  });
  return parts.join(' | ');
}
// the highest mark someone requested or marked paid by hand (0 = none)
function payTrackHandled_(s) {
  var t = payTrackParse_(s), hi = 0;
  PAY_TRACK_MARKS.forEach(function (m) { var st = t.marks[m]; if (st && (st.req || st.paid)) hi = Math.max(hi, m); });
  return hi;
}
function payTrack_(req) {
  var g = req._g || {};
  var email = String(g.email || '').toLowerCase();
  if (!email || (PQ_ADMINS.indexOf(email) < 0 && !payrollAdmin_(g))) return {error: 'Only owners, Melissa and Mark can update payments (Google sign-in required).'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var f = findPiano_(sh, req.serial, req.row);
  if (f.error) return f;
  var col = pianoCol_(sh, 'PAY TRACK');
  var cell = sh.getRange(f.row, col);
  var t = payTrackParse_(cell.getValue());
  var first = String(g.name || email).split(/\s+/)[0];
  var today = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  // the real date (Melissa 11/7, 110726terry15): the card's picker sends
  // date=YYYY-MM-DD — the day the payment / request actually happened; blank
  // = today as before. Never in the future.
  var when = String(req.date || '').trim();
  if (when) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(when) || isNaN(new Date(when + 'T12:00:00').getTime())) return {error: 'bad date: ' + when};
    if (when > today) return {error: 'that date is in the future'};
  }
  var what = '';
  if (req.install != null) {
    var amt = String(req.install).replace(/[^0-9.]/g, '');
    t.install = amt && Number(amt) > 0 ? String(Number(amt)) : '';
    what = 'installment ' + (t.install ? '$' + t.install : 'cleared');
  }
  var m = String(req.mark || '');
  if (m) {
    if (PAY_TRACK_MARKS.indexOf(Number(m)) < 0) return {error: 'bad mark'};
    // 2 Progress Payments = payments at 50% and 100% only (Melissa 11/7,
    // 110726terry16) — 25 / 75 can be cleared, never requested or paid
    if ((req.op === 'req' || req.op === 'paid') && (m === '25' || m === '75')) {
      var planNow = '';
      try { planNow = String(sh.getRange(f.row, pianoCol_(sh, 'PAYMENT PLAN')).getValue() || '').trim(); } catch (ePl) {}
      if (planNow === '2 Progress Payments') return {error: 'This piano is on 2 Progress Payments — its payments are at 50% and 100%, not ' + m + '%.'};
    }
    var st = t.marks[m] || {};
    if (req.op === 'req') { st.req = when || st.req || today; st.by = first; what = m + '% requested ' + st.req; }
    else if (req.op === 'paid') { st.paid = when || today; if (!st.req || st.req > st.paid) st.req = st.paid; st.by = first; what = m + '% paid ' + st.paid; }
    else if (req.op === 'setdate') {   // change a date already stamped (the date on the cell is tappable)
      var which = req.which === 'req' ? 'req' : 'paid';
      if (!st[which]) return {error: 'nothing to re-date — that mark is not ' + (which === 'req' ? 'requested' : 'paid') + ' yet'};
      if (!when) return {error: 'date required'};
      st[which] = when;
      if (which === 'paid' && st.req && st.req > when) st.req = when;
      if (which === 'req' && st.paid && st.paid < when) return {error: 'the request date can\u2019t be after the paid date (' + st.paid + ')'};
      what = m + '% ' + (which === 'req' ? 'requested' : 'paid') + ' date changed to ' + when;
    }
    else if (req.op === 'unpaid') { delete st.paid; what = m + '% paid — undone'; }
    else if (req.op === 'unreq') { delete st.req; delete st.paid; what = m + '% request — undone'; }
    else return {error: 'bad op'};
    if (st.req || st.paid) t.marks[m] = st; else delete t.marks[m];
  }
  var val = payTrackFormat_(t);
  cell.setValue(val);
  return {ok: true, row: f.row, summary: f.summary, payTrack: val, what: what};
}
function payMilestone_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var col = pianoCol_(sh, 'PAY MILESTONE');
  var prev = parseInt(String(sh.getRange(found.row, col).getValue() || '').replace(/\D/g, ''), 10) || 0;
  var ms = parseInt(req.milestone, 10) || 0;
  if (ms <= prev) return {ok: true, row: found.row, milestone: prev, skipped: 'already emailed'};
  // a mark already requested / paid by hand on the 💰 tracker is handled —
  // read from the SHEET, not the caller's copy: on 11/9 the sweep's feed came
  // from the Supabase mirror, whose parser dropped PAY TRACK, and two handled
  // marks were emailed anyway (Conover 25%, Steinway B 75%)
  try {
    var hdl = payTrackHandled_(sh.getRange(found.row, pianoCol_(sh, 'PAY TRACK')).getValue());
    if (ms <= hdl) return {ok: true, row: found.row, milestone: prev, skipped: 'handled by hand on the payment tracker (' + hdl + '%)'};
  } catch (eH) {}
  var tech = null;
  try { tech = techFolderFor_(sh, found.row, req.serial); } catch (e) {}
  var subject = '💰 ' + ms + '% payment milestone — ' + (req.summary || req.serial)
    + (req.plan ? ' (' + req.plan + ')' : '');
  var body = 'Shop work progress update\n'
    + '========================\n'
    + 'Piano: ' + (req.summary || '') + '  (serial ' + (req.serial || '—') + ')\n'
    + 'Client: ' + (req.ownerName || '—') + (req.clientEmail ? '  <' + req.clientEmail + '>' : '') + '\n'
    + 'Milestone reached: ' + ms + '%  (currently ' + (req.pct || ms) + '% · phase: ' + (req.phase || '—') + ')\n'
    + 'Payment plan: ' + (req.plan || 'not set') + '\n'
    + 'Progress photos: ' + (tech ? tech.getUrl() : 'no Tech folder found for this piano') + '\n'
    + 'Store Map: ' + APP_URL + '\n\n'
    + '--- Prepared email for the client (review, personalize, send) ---\n\n'
    + (req.clientDraft || '(none)') + '\n';
  MailApp.sendEmail(REPORT_TO, subject, body);
  sh.getRange(found.row, col).setValue(String(ms));
  return {ok: true, row: found.row, milestone: ms, emailed: REPORT_TO};
}

/* ===== Payment milestone sweep (Melissa 10/8, 100726terry86; Mark 10/23) =====
 * The card's milestone email fired only from the phase dropdown, on the device
 * that changed the phase, signed in — a phase set by text, the relay or Approve
 * never triggered it, and 10 of 14 progress-plan pianos had no email at all.
 * This runs every morning with the SAME progress % the card shows (the piano's
 * own track phases — pmPhaseSeq_ mirrors app.js pianoPhases / shopProgressPct)
 * and sends the highest crossed milestone not yet emailed, once (payMilestone_
 * records it in PAY MILESTONE, so a piano past several marks gets ONE email). */
function pmNormPhase_(s) {
  var t = String(s || '').toLowerCase();
  if (t.indexOf('new arrival') >= 0) return 'New Arrival - Admin';
  if (t.indexOf('assessment') >= 0) return 'Assessment';
  if (t.indexOf('add-ons') === 0) return 'Add-ons';
  if (t.indexOf('key servic') >= 0) return 'Key Service';
  if (t.indexOf('refurb') >= 0) return 'Refurb Checklist';
  if (t.indexOf('repair') >= 0) return 'Repair Work';
  if (t.indexOf('chip tuning') >= 0) return 'Chip Tuning';
  if (t.indexOf('string') >= 0) return 'Restringing';
  if (t.indexOf('cap') >= 0) return 'CAP';
  if (t.indexOf('notch') >= 0 || t.indexOf('bridge pin') >= 0 || t.indexOf('prsbb') >= 0
      || (t.indexOf('prsb') >= 0 && t.indexOf('plate in') >= 0)) return 'PRSB - Notching and Pins';
  if (t.indexOf('downbearing') >= 0 || t.indexOf('prsb') >= 0) return 'PRSB - Downbearing';
  if (t.indexOf('lacquer') >= 0) return 'Lacquer Soundboard';
  if (t.indexOf('dhrt') >= 0) return 'DHRT';
  if (t.indexOf('1st tuning') >= 0) return '1st Tuning';
  if (t.indexOf('2nd tuning') >= 0) return '2nd Tuning';
  if (t.indexOf('(refinishing') === 0) return 'Refinishing';
  if (t.indexOf('qc') >= 0) return 'QC & Assembly';
  if (t.indexOf('exit prep') >= 0) return 'Exit Prep - Admin';
  if (t.indexOf('delivered') >= 0) return 'Delivered';
  if (t === 'tuning') return '1st Tuning';
  return String(s || '').trim().replace(/\s+/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); });
}
var PM_PHASES = ['New Arrival - Admin', 'Assessment', 'CAP', 'PRSB - Downbearing', 'PRSB - Notching and Pins', 'Lacquer Soundboard',
  'Restringing', 'Chip Tuning', 'DHRT', '1st Tuning', 'Refinishing', 'QC & Assembly', '2nd Tuning', 'Exit Prep - Admin', 'Delivered'];
var PM_REFURB_UPRIGHT = ['Cabinetry Cleaning and Prep', 'Action Problems and Hammer Prep', 'Action Lubrication and Alignment', 'Regulation'];
function pmPhaseSeq_(p, defs) {
  var keys = smTrackKeys_(p, defs);
  if (!keys.length) return null;
  var lists = keys.map(function (k) { return (defs.tracks[k].phases || []).map(pmNormPhase_); });
  var seq = lists[0].filter(function (x, i, a) { return a.indexOf(x) === i; });
  for (var li = 1; li < lists.length; li++) {
    var anchor = -1;
    lists[li].forEach(function (ph) {
      var at = seq.indexOf(ph);
      if (at >= 0) { anchor = at; return; }
      seq.splice(anchor + 1, 0, ph); anchor += 1;
    });
  }
  var ai = seq.indexOf('PRSB - Downbearing');
  if (ai >= 0 && seq.indexOf('PRSB - Notching and Pins') < 0) seq.splice(ai + 1, 0, 'PRSB - Notching and Pins');
  var ri = seq.indexOf('Refurb Checklist');
  if (ri >= 0) Array.prototype.splice.apply(seq, [ri, 1].concat(PM_REFURB_UPRIGHT));   // grands too since 11/18 (Mark; Brigham approved 11/17)
  return seq;
}
function pmEffectivePhase_(p) { if (p.phase) return p.phase; return (p.isNew && !p.coming) ? 'New Arrival - Admin' : ''; }
function pmProgressPct_(p, defs) {
  var list = (pmPhaseSeq_(p, defs) || PM_PHASES).filter(function (ph) { return ph !== 'Delivered'; });
  if (!list.length || !p.serial) return 0;
  var dl = String(p.phasesDone || '').split(',').map(function (t) { return t.trim(); }).filter(Boolean);
  var eff = list.indexOf(pmEffectivePhase_(p)), done = 0;
  // parked (Waiting on … / Paused / Player Piano Work / In Queue): hold the % of the
  // phase it left (LAST WORK PHASE, 112126terry20) instead of dropping to 0
  if (eff < 0 && LW_PARK_RE.test(String(pmEffectivePhase_(p) || ''))) eff = list.indexOf(lastWorkPhaseOf_(p));
  list.forEach(function (ph, i) { if (dl.indexOf(ph) >= 0 || (eff >= 0 && i < eff)) done++; });
  return Math.min(100, Math.round(done / list.length * 100));
}
function pmOwnerName_(blob) {
  var lines = String(blob || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
  var bad = /sold|consign|paid|add |qrs|pick.?up|deliver|steps|@|http|\d{3}[-.)\s]\d{3}|\*\*?/i;
  for (var i = 0; i < lines.length; i++) {
    var ln = lines[i];
    if (bad.test(ln)) continue;
    if (/^[A-Za-z][A-Za-z .,'&-]+$/.test(ln) && ln.split(/\s+/).length >= 2 && ln.length < 40) return ln.replace(/,+$/, '');
  }
  for (var j = 0; j < lines.length; j++) {
    var t = lines[j].replace(/^(consignment|sold to:?|owner:?)\s*/i, '').replace(/\s*\(.*$/, '').trim();
    if (t !== lines[j] && /^[A-Za-z][A-Za-z .,'&-]+$/.test(t) && t.split(/\s+/).length >= 2 && t.length < 40) return t;
  }
  return '';
}
function pmOwnerEmail_(blob) { var m = /[\w.+-]+@[\w-]+\.[\w.]+/.exec(String(blob || '')); return m ? m[0] : ''; }
function pmClientDraft_(p, milestone, plan) {
  var rawFirst = (pmOwnerName_(p.owner) || 'there').split(/\s+/)[0];
  var first = rawFirst.charAt(0).toUpperCase() + rawFirst.slice(1).toLowerCase();
  var nmYr = [p.year, p.make, p.model].filter(Boolean).join(' ') || p.summary;
  var monthly = /^Monthly\b/i.test(plan);
  var payAsk = plan === 'Pd in Full' ? ''
    : plan === 'Pay upon completion' ? '\n\nPayment for this work is due upon completion — nothing is due at this milestone.'
    : (plan === '4 Progress Payments' || (plan === '2 Progress Payments' && (milestone === 50 || milestone === 100)))
      ? '\n\nWith the ' + milestone + '% milestone reached, this is also the point in your payment plan where the next progress payment comes due. We\'ll send the invoice separately — and as always, reach out with any questions.'
    : plan === '2 Progress Payments'
      ? '\n\nNothing is due at this milestone — your next progress payment comes due ' + (milestone < 50 ? 'at the 50% mark' : 'at completion') + '.'
    : monthly ? '\n\nYour monthly payment plan (' + plan.replace(/^Monthly\s*/i, '') + ') simply continues as arranged — nothing extra is due at this milestone.'
    : '\n\nA friendly note that per your ' + plan + ' plan, this milestone is a great time for the next payment — we\'ll send the details separately.';
  return 'Subject: Your ' + nmYr + ' — ' + milestone + '% complete at Brigham Larson Pianos\n\n'
    + 'Hi ' + first + ',\n\nGreat news from the shop — your ' + nmYr + ' has reached ' + milestone + '% completion. '
    + 'The piano is currently in ' + (pmEffectivePhase_(p) || 'the shop') + ', and the work is moving along beautifully.' + payAsk + '\n\n'
    + 'We\'ll keep the updates coming as we move into the next phase.\n\nWarmly,\nBrigham Larson Pianos';
}
function payMilestoneSweep_(dry) {
  // App Settings `milestone_sweep` = off pauses the emails (every run is then a preview)
  if (/^(off|no|false|0|pause)/i.test(String(appSetting_('milestone_sweep', 'on') || 'on'))) dry = true;
  var live = JSON.parse(UrlFetchApp.fetch(APP_URL + '/api/data').getContentText());
  var defs = null;
  try { defs = JSON.parse(UrlFetchApp.fetch(TRACKDEFS_URL).getContentText()); } catch (eD) {}
  if (!defs || !defs.tracks) return {error: 'track definitions unavailable — nothing sent'};
  var out = {ok: true, dry: !!dry, checked: 0, sent: [], skipped: [], all: []};
  (live.pianos || []).forEach(function (p) {
    if (!p.active || p.coming || !p.serial || String(p.serial).trim() === '?') return;
    if (String(p.section || '').trim().toUpperCase() !== 'CUSTOM SHOPWORK') return;
    var plan = String(p.payPlan || '').trim();
    if (!plan) return;
    out.checked++;
    var pct = pmProgressPct_(p, defs);
    var last = parseInt(String(p.payMilestone || '').replace(/\D/g, ''), 10) || 0;
    // a mark someone already requested or marked paid by hand (💰 tracker) is
    // handled — never emailed afterwards (Melissa 10/24: Wendy paid 75% on the phone)
    var handled = payTrackHandled_(p.payTrack);
    var crossed = [25, 50, 75, 100].filter(function (m) { return pct >= m && m > last && m > handled; });
    var item = {serial: p.serial, piano: p.summary, plan: plan, pct: pct, phase: pmEffectivePhase_(p), lastEmailed: last, handledByHand: handled,
                milestone: crossed.length ? Math.max.apply(null, crossed) : 0};
    out.all.push(item);
    if (!crossed.length) return;
    if (dry) { out.sent.push(item); return; }
    var r = payMilestone_({serial: p.serial, row: p.row, milestone: item.milestone, pct: pct, phase: item.phase, plan: plan,
      summary: p.summary, ownerName: pmOwnerName_(p.owner), clientEmail: pmOwnerEmail_(p.owner), clientDraft: pmClientDraft_(p, item.milestone, plan)});
    if (r.ok && !r.skipped) {
      logAct_('Store Map (milestone sweep)', 'Payment milestone email', p.summary || p.serial, item.milestone + '% — emailed ' + (r.emailed || ''));
      out.sent.push(item);
    } else out.skipped.push({serial: p.serial, why: r.error || r.skipped || '?'});
  });
  return out;
}

/* ============ SHOP MANAGER DAILY BRIEFING ============
 * A working checklist for the shop manager, not just a headcount: what
 * changed yesterday and who did it, what's blocked, what needs a decision,
 * and what data is missing. Every section hides itself when it's empty, so
 * a quiet day is a short email.
 * Run sendShopManagerReport() manually, or sendShopManagerReportTo('a@b.com')
 * to send a sample somewhere else. */
// morning recipients (Brigham 8/28): shop brief → managers + owners;
// admin brief → Melissa, info@, owners
var SHOPMGR_TO = 'shop@brighamlarsonpianos.com,markhales.blp@gmail.com,matthewwessman.blp@gmail.com,'
  + 'jacobmower.blp@gmail.com,brigham@brighamlarsonpianos.com,karmel@brighamlarsonpianos.com';
var ADMIN_TO = 'melissa@brighamlarsonpianos.com,info@brighamlarsonpianos.com,'
  + 'brigham@brighamlarsonpianos.com,karmel@brighamlarsonpianos.com';   // Admin Morning Brief
var TRACKDEFS_URL = 'https://blpsalesapp.netlify.app/.netlify/functions/track-defs';
var TASKS_URL = 'https://blpsalesapp.netlify.app/.netlify/functions/piano-tasks';
// phase -> the specialty area that staffs it (mirrors the Store Map card)
var SM_PHASE_AREA = {
  'CAP': 'CAP', 'PRSB & Plate Refinishing': 'PRSB',
  'PRSB - Downbearing': 'PRSB', 'PRSB - Notching and Pins': 'PRSB', 'Restringing': 'Restringing',
  'Refinishing': 'Refinishing', 'QC & Assembly': 'QC', '1st Tuning': 'Tuning',
  '2nd Tuning': 'Tuning', 'Chip Tuning': 'Tuning'
};
// median scheduled hours per phase (7 months of tech calendar history) turned
// into "this is taking too long" day thresholds
var SM_PHASE_DAYS = {
  'CAP': 21, 'PRSB & Plate Refinishing': 21,
  'PRSB - Downbearing': 21, 'PRSB - Notching and Pins': 7, 'Lacquer Soundboard': 10,
  'Restringing': 14, 'Chip Tuning': 5, 'DHRT': 30, '1st Tuning': 5,
  'Refinishing': 30, 'QC & Assembly': 10, '2nd Tuning': 5,
  'Exit Prep - Admin': 7, 'Assessment': 7, 'New Arrival - Admin': 5
};
// same order as the app's ADMIN_STEPS — Welcome Email before Selections Made (Melissa 10/7, 100726terry84)
var SM_ADMIN_STEPS = ['$1000 Queue Payment', 'Welcome Email',
  'Selections Made (Google Form)', 'Before Photos', 'Plan Entered to Shop Tag & Printed',
  'Upsell Offers — Brigham Call (after 50%)',
  '100% Payment Collected Prior to Delivery', 'Delivery Scheduled'];

function smDenverDay_(d) {
  return Utilities.formatDate(d || new Date(), 'America/Denver', 'yyyy-MM-dd');
}
// not in the building yet: a Coming Soon row, or a location that says
// "not here yet" (Mark 10/22, app request 102226hales63) — no serial or map
// number is expected until it arrives
function smNotHereYet_(p) {
  return !!p.coming || /coming soon|not here yet/i.test(String(p.location || ''));
}
function smIsShopwork_(p) {
  return String(p.section || '').trim().toUpperCase() === 'CUSTOM SHOPWORK';
}
function smPhaseIdx_(ph) { return PHASE_VALUES.indexOf(ph); }
// no replating when every track token is Refurbish or Player Rebuild (Mark 11/6)
function smNoReplating_(p) {
  var t = String((p && p.track) || '').split(',').map(function (x) { return x.trim(); }).filter(String)
    .map(function (x) { return /^(old\s*)?player(\s*rebuild)?$/i.test(x) ? 'Player Rebuild' : x; });
  return t.length > 0 && t.every(function (x) { return /^(refurbish|player rebuild)$/i.test(x); });
}
function smIsWorkPhase_(ph) {
  var i = smPhaseIdx_(ph);
  return i >= 0 && i <= 12;   // New Arrival .. Exit Prep
}
// pianos whose track phases are done, as a rough % (mirrors the card's bar)
function smProgress_(p) {
  var done = String(p.phasesDone || '').split(',').map(function (s) { return s.trim(); })
    .filter(String);
  var list = PHASE_VALUES.slice(0, 13);
  var cur = smPhaseIdx_(p.phase);
  if ((cur < 0 || cur >= 13) && LW_PARK_RE.test(String(p.phase || ''))) cur = list.indexOf(lastWorkPhaseOf_(p));   // held while parked (112126terry20)
  var n = 0;
  for (var i = 0; i < list.length; i++) {
    if (done.indexOf(list[i]) >= 0 || (cur >= 0 && i < cur)) n++;
  }
  return Math.round(n / list.length * 100);
}
// "City, ST" hiding in the owner blob — the Shop Work Map needs one to pin
function smHasPlace_(p) {
  var blob = String(p.owner || '');
  return /[A-Za-z][A-Za-z .'-]{2,},?\s*[A-Z]{2}[,.]?\s+\d{5}/.test(blob)
      || /[A-Za-z][A-Za-z .'-]{2,},\s*[A-Z]{2}\b/.test(blob);
}
function smDaysSince_(iso) {
  if (!iso) return null;
  var t = new Date(iso + 'T00:00:00Z').getTime();
  if (isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}
function smName_(p) {
  return (p.summary || [p.year, p.make, p.model].filter(String).join(' ') || 'piano');
}
function smSpot_(p) { return p.location ? String(p.location) : '—'; }
/* "Steinway 160095" (Melissa 10/21, app request 102126terry95): the make plus
 * the serial, no year, model or measurement — cleaner to read in a long list
 * and no mix-ups between two pianos of the same make. A make cell that also
 * carries the type and size ("Hallet Davis Upright / 58\"") is trimmed to the
 * make; no serial yet → the map spot instead. */
function smMakeSerial_(p) {
  var trim = function (t) {
    return String(t || '').split('/')[0]
      .replace(/\b(baby grand|grand|upright|console|spinet|square|player|studio)\b.*$/i, '')
      .replace(/\s*&\s*sons\b/i, '').replace(/\s+/g, ' ').trim();
  };
  var mk = trim(p.make) || trim(String(p.summary || '').replace(/^\s*(circa\s+|~)?\d{4}\s+/i, '')) || 'piano';
  var ser = String(p.serial || '').trim();
  return mk + (ser && ser !== '?' ? ' ' + ser : ' (no serial yet · map #' + smSpot_(p) + ')');
}

/* ---- yesterday's activity, grouped by person ---- */
function smYesterdayActivity_() {
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var sh = ss.getSheetByName('ACTIVITY LOG');
  var out = {byWho: {}, phases: [], dups: [], total: 0};
  if (!sh || sh.getLastRow() < 2) return out;
  var n = Math.min(sh.getLastRow() - 1, 600);
  var vals = sh.getRange(sh.getLastRow() - n + 1, 1, n, 5).getValues();
  var since = new Date(Date.now() - 36 * 3600 * 1000);   // since ~yesterday morning
  for (var i = 0; i < vals.length; i++) {
    var when = vals[i][0];
    if (!(when instanceof Date) || when < since) continue;
    var who = String(vals[i][1] || 'unknown');
    var action = String(vals[i][2] || '');
    var piano = String(vals[i][3] || '');
    var detail = String(vals[i][4] || '');
    var stamp = Utilities.formatDate(when, 'America/Denver', 'h:mm a');
    out.total++;
    if (!out.byWho[who]) out.byWho[who] = [];
    out.byWho[who].push({t: stamp, action: action, piano: piano, detail: detail});
    if (/phase change/i.test(action)) out.phases.push({who: who, piano: piano, detail: detail});
    if (/marked duplicate/i.test(action)) out.dups.push({who: who, piano: piano, detail: detail});
  }
  return out;
}

/* ---- concurrent tasks that must finish before the NEXT phase starts ----
 * Done-ness comes from the card's ⚙ Shop Progress statuses (Mark 11/3, option
 * A): the per-track Done checklist left the card 10/21, so nothing could clear
 * the old Task Status stamps any more and the list only grew. An old Done stamp
 * still counts. Tasks with no Shop Progress status (order parts, pinblock,
 * soundboard) are not listed at all.
 *   key service          → Keytops "Done", or Keys "No key service"
 *   plate refinishing    → Plate "Plate storage — AFTER" / "Back in piano"
 *   plate bolts/screws   → Plate hardware "Buffed" / "Installed"
 *   pedals/cabinetry hardware electroplating → off Korban's Hardware Queue
 *                          (Prepped for shipping / Buffed / Already done)
 *   order decal          → Decals Received / In Stock / Installed / Not needed */
var SM_TASK_NO_STATUS = ['order parts', 'pinblock', 'soundboard'];
// → {done, why}: why names the Shop Progress status a manager sets to clear it
function smTaskDoneByStatus_(p, id, rows) {
  var stamp = function (name) {
    var n = smTaskId_(name);
    return rows.some(function (x) { return smTaskId_(x.task) === n && !x.part && (x.step1At || x.step2At); });
  };
  var shown = function (label, v) { v = String(v || '').trim(); return label + ' ' + (v ? '“' + v + '”' : 'not set'); };
  if (id === 'key service')
    return {done: /^(done|not needed)\b/i.test(String(p.keytopStatus || '').trim())
      || /^no key service$/i.test(String(p.keytopMaterial || '').trim()), why: shown('Keytops', p.keytopStatus)};
  if (id === 'plate refinishing')
    return {done: /after|back in piano|not needed/i.test(String(p.plateStatus || '')), why: shown('Plate', p.plateStatus)};
  if (id === 'plate bolts/screws buffing')
    return {done: /^(buffed|installed|not needed)$/i.test(String(p.plateHwStatus || '').trim()) || stamp('plate screws (buffing list)'),
      why: shown('Plate screws', p.plateHwStatus)};
  if (id.indexOf('electroplating') >= 0)
    // past QC & Assembly the piano has left Korban's Hardware Queue (PRSB..QC &
    // Assembly since Mark 11/6 — 189150 reached QC with its hardware unbuffed).
    // Refurb-only / player-only pianos get no replating at all (Mark 11/6);
    // Refurbish + Refinish (133299) still does.
    return {done: smNoReplating_(p) || /^not needed$/i.test(String(p.visibleHwStatus || '').trim())
      || stamp('pedals/cabinetry hardware electroplating and polishing') || stamp('visible hardware (buffing list)')
      || smPhaseIdx_(p.phase) > smPhaseIdx_('QC & Assembly'), why: 'still on Hardware Queue'};
  if (id === 'order decal')
    return {done: /received|in stock|installed|not needed|completed/i.test(String((p.tasks || {}).decals || '')),
      why: shown('Decals', (p.tasks || {}).decals)};
  return null;
}
function smBlockedByTasks_(pianos, defs) {
  if (!defs || !defs.tracks) return [];
  var live = pianos.filter(function (p) {
    return p.serial && smIsShopwork_(p) && smIsWorkPhase_(p.phase);
  }).slice(0, 60);                       // cap so the trigger can't time out
  if (!live.length) return [];
  var reqs = live.map(function (p) {
    return {url: TASKS_URL + '?serial=' + encodeURIComponent(p.serial),
            muteHttpExceptions: true};
  });
  var resp;
  try { resp = UrlFetchApp.fetchAll(reqs); } catch (e) { return []; }
  var out = [];
  for (var i = 0; i < live.length; i++) {
    var p = live[i], rows = [];
    try { rows = (JSON.parse(resp[i].getContentText()) || {}).rows || []; }
    catch (e) { continue; }
    var keys = smTrackKeys_(p, defs);
    if (!keys.length) continue;
    var curIdx = smPhaseIdx_(p.phase);
    var late = [];
    for (var k = 0; k < keys.length; k++) {
      var tasks = defs.tracks[keys[k]].tasks || [];
      for (var t = 0; t < tasks.length; t++) {
        var endIdx = smPhaseIdx_(smNormPhase_(tasks[t].endPhase));
        if (endIdx < 0 || endIdx > curIdx) continue;      // not due yet
        var id = smTaskId_(tasks[t].name);
        if (SM_TASK_NO_STATUS.indexOf(id) >= 0) continue;   // no Shop Progress status to read
        var st = smTaskDoneByStatus_(p, id, rows);
        if (st && st.done) continue;
        // the long electroplating task name reads as "Visible hardware" in the brief (Mark 12/17)
        var label = (id.indexOf('electroplating') >= 0 ? 'Visible hardware' : String(tasks[t].name).replace(/\s*\(if applicable\)/i, ''))
          + (st ? ' (' + st.why + ')' : '');
        var row = null;
        for (var r = 0; r < rows.length; r++) {
          if (smTaskId_(rows[r].task) === id && !rows[r].part) { row = rows[r]; break; }
        }
        var parts = rows.filter(function (x) { return smTaskId_(x.task) === id && x.part; });
        var doneAll = parts.length
          ? parts.every(function (x) { return x.step2At; })
          : !!(row && row.step2At);
        if (!doneAll && late.indexOf(label) < 0) late.push(label);
      }
    }
    if (late.length) out.push({p: p, tasks: late});
  }
  return out;
}
function smTaskId_(n) {
  return String(n || '').toLowerCase().replace(/\s*\(.*?\)\s*/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function smNormPhase_(s) {
  var t = String(s || '').toLowerCase();
  if (t.indexOf('new arrival') >= 0) return 'New Arrival - Admin';
  if (t.indexOf('assessment') >= 0) return 'Assessment';
  if (t.indexOf('chip tuning') >= 0) return 'Chip Tuning';
  if (t.indexOf('string') >= 0) return 'Restringing';
  if (t.indexOf('cap') >= 0) return 'CAP';
  if (t.indexOf('notch') >= 0 || t.indexOf('bridge pin') >= 0 || t.indexOf('prsbb') >= 0
      || (t.indexOf('prsb') >= 0 && t.indexOf('plate in') >= 0)) return 'PRSB - Notching and Pins';
  if (t.indexOf('downbearing') >= 0 || t.indexOf('prsb') >= 0) return 'PRSB - Downbearing';
  if (t.indexOf('lacquer') >= 0) return 'Lacquer Soundboard';
  if (t.indexOf('dhrt') >= 0) return 'DHRT';
  if (t.indexOf('1st tuning') >= 0) return '1st Tuning';
  if (t.indexOf('2nd tuning') >= 0) return '2nd Tuning';
  if (t.indexOf('refinish') >= 0) return 'Refinishing';
  if (t.indexOf('qc') >= 0) return 'QC & Assembly';
  if (t.indexOf('exit prep') >= 0) return 'Exit Prep - Admin';
  if (t.indexOf('delivered') >= 0) return 'Delivered';
  return String(s || '').trim();
}
function smTrackKeys_(p, defs) {
  // whole track names (Mark 10/22): "Player Rebuild" must not read as Rebuild
  var have = String(p.track || '').split(',').map(function (t) { return trackCanon_(t.replace(/\(.*\)/, '')).toLowerCase(); });
  var alias = {rebuild: 'rebuild', hybrid: 'hybrid', refurbish: 'refurbishing',
               refurbishing: 'refurbishing', repair: 'repair'};
  var keys = [];
  have.forEach(function (t) {
    var k = alias[t];
    if (k && defs.tracks[k] && keys.indexOf(k) < 0) keys.push(k);
  });
  return keys;
}

/* ---- stale phases: Friday reports say a phase is finished but the map
   still shows the piano IN that phase. Matches on word STEMS because the
   team writes shorthand and ESL phrasing — "restring" == "restringing",
   "chip tune" == "Chip Tuning" (this exact miss happened with M&H 55383:
   "I finished restring" 7/31, map still said Restringing a week later). ---- */
var SM_PHASE_STEMS = {
  'Restringing': ['restring', 'string'],
  'Chip Tuning': ['chip'],
  '1st Tuning': ['tun'], '2nd Tuning': ['tun'],
  'CAP': ['cap'],
  'PRSB & Plate Refinishing': ['prsb', 'plate'],
  'PRSB - Downbearing': ['prsb', 'downbearing', 'plate'],
  'PRSB - Notching and Pins': ['prsb', 'notch', 'pin'],
  'Lacquer Soundboard': ['lacquer', 'soundboard'],
  'Refinishing': ['refinish', 'spray', 'sanded', 'sanding'],
  'DHRT': ['dhrt', 'regulat', 'voicing', 'voice'],
  'QC & Assembly': ['qc', 'assembl'],
  'Exit Prep - Admin': ['exit prep']
};
var SM_DONE_RE = /finish|finished|done|complete|completed|100\s*%/;
function smReportSheetLatest_() {
  // latest non-empty Friday column + the one before it (completion claims
  // often appear the week BEFORE the phase gets advanced — read both)
  try {
    var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
    var year = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy');
    var sh = null, tabs = ss.getSheets();
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].getName().indexOf(year) >= 0) { sh = tabs[i]; break; }
    }
    if (!sh) return '';
    var vals = sh.getDataRange().getValues();
    var lastCol = -1;
    for (var c = vals[0].length - 1; c >= 1; c--) {
      for (var r2 = 1; r2 < vals.length; r2++) {
        if (String(vals[r2][c] || '').trim()) { lastCol = c; break; }
      }
      if (lastCol >= 0) break;
    }
    if (lastCol < 1) return '';
    var txt = [];
    for (var r3 = 1; r3 < vals.length; r3++) {
      txt.push(String(vals[r3][lastCol] || ''));
      if (lastCol > 1) txt.push(String(vals[r3][lastCol - 1] || ''));
    }
    return txt.join('\n').toLowerCase();
  } catch (e) { return ''; }
}
function smStalePhases_(pianos) {
  var blob = smReportSheetLatest_();
  if (!blob) return [];
  // split into sentence-ish segments so "finished" binds to the right serial
  var segs = blob.split(/[\n.|;]+/);
  var out = [];
  pianos.forEach(function (p) {
    if (!p.serial || !smIsShopwork_(p)) return;
    var stems = SM_PHASE_STEMS[p.phase];
    if (!stems) return;
    var ser = String(p.serial).toLowerCase();
    if (ser.length < 4) return;                     // too short to trust a match
    for (var i = 0; i < segs.length; i++) {
      if (segs[i].indexOf(ser) < 0) continue;
      if (!SM_DONE_RE.test(segs[i])) continue;
      for (var k = 0; k < stems.length; k++) {
        if (segs[i].indexOf(stems[k]) >= 0) {
          out.push({p: p, quote: segs[i].trim().slice(0, 140)});
          return;
        }
      }
      // bare "<serial>: completed" with no phase word at all still counts —
      // McKinly wrote exactly that about Baldwin 191714 while the map said
      // Refinishing, and a stem-only match missed it
      if (segs[i].replace(ser, '').length < 60) {
        out.push({p: p, quote: segs[i].trim().slice(0, 140)});
        return;
      }
    }
  });
  return out;
}

/* ---- arrivals on the moving calendar with no Piano Log row: pickups
   headed to the shop whose client name matches no owner cell — these
   pianos will never appear on the map unless a Coming Soon row is added
   (caught live 8/8: Metler, Karhan, Haas pickups had no rows). ---- */
function smArrivalName_(sum) {
  var t = String(sum || '');
  var m = /from\s+([A-Z][A-Za-z .'-]{3,40}?)'s/i.exec(t);   // "from Suzanne Metler's house"
  if (m) return m[1].trim();
  var parts = t.split(':');
  if (parts.length > 1) {
    var last = parts[parts.length - 1]
      .replace(/\b(pick\s?up|pickup|delivery|move)\b/gi, '').trim();
    if (/^[A-Za-z .'&-]{4,40}$/.test(last)) return last;
  }
  return '';
}
/* 🚚 Delivery Forecasting (Walter 10/15): every piano arriving at BLP in the
 * next 14 days (moving calendar — "… to BLP …" or a pickup), matched to its
 * piano by serial in the title or the client's name, and whether it is READY
 * TO WORK ON = its $1,000 queue deposit is in. The Piano Log card is the live
 * record (Queue Approved = yes; Pre-Queue / Pending Shopwork = no); a piano
 * with neither falls back to the WON handoff's deposit answer (salesapp2
 * won-deposits — "collected" = yes). */
function smForecastName_(sum) {
  var t = String(sum || '');
  var m = /\bto\s+BLP\b\s*[-–—:,]*\s*([^,\-–—]{4,40})/i.exec(t);
  if (m) return m[1].replace(/\s+/g, ' ').trim();
  return smArrivalName_(t);
}
function smDeliveryForecast_(pianos, events, refDate) {
  var tz = 'America/Denver';
  var from = Utilities.formatDate(refDate || new Date(), tz, 'yyyy-MM-dd');
  var to = Utilities.formatDate(new Date((refDate || new Date()).getTime() + 14 * 86400000), tz, 'yyyy-MM-dd');
  var deps = [];
  try {
    var dj = JSON.parse(UrlFetchApp.fetch('https://blpsalesapp.netlify.app/.netlify/functions/won-deposits?key=pianoman',
      {muteHttpExceptions: true}).getContentText());
    deps = (dj.handoffs || []).filter(function (h) { return !/^zz\b|intake test/i.test(String(h.lead_name || '')); });
  } catch (eD) { deps = []; }
  // the bridge's own cached moving calendar, not the data feed's copy — a
  // freshly started data server answers before its calendar has loaded, and
  // the forecast came back empty (10/15)
  var evs = events || [];
  try { var own = fetchEvents_(); if (own && own.length) evs = own; } catch (eE) {}
  var out = [];
  evs.forEach(function (e) {
    var sum = String(e.summary || '');
    var d = String(e.date || '');
    if (!d || d < from || d > to) return;
    if (!/\bto\s+BLP\b|\bto\s+the\s+shop\b|pick\s?up|pickup/i.test(sum)) return;          // arrivals only
    if (/cancel|not happening|tentative|for admin|need(s)? to call|\?\?|bench|plate|skid|board|parts?\b|tool|rug|dolly/i.test(sum)) return;
    var name = smForecastName_(sum);
    var low = sum.toLowerCase(), nlow = name.toLowerCase();
    var p = null;
    for (var i = 0; i < pianos.length && !p; i++) {               // serial in the title wins
      var ser = String(pianos[i].serial || '').trim();
      if (ser.length >= 4 && ser !== '?' && new RegExp('\\b' + ser.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(sum)) p = pianos[i];
    }
    if (!p && nlow.length >= 5) p = pianos.filter(function (x) { return String(x.owner || '').toLowerCase().indexOf(nlow) >= 0; })[0] || null;
    var h = null;
    if (nlow.length >= 5) h = deps.filter(function (x) {
      var ln = String(x.lead_name || '').toLowerCase();
      return ln && (ln.indexOf(nlow) >= 0 || nlow.indexOf(ln) >= 0);
    })[0] || null;
    if (!h && p && p.serial) h = deps.filter(function (x) { return x.serial && String(x.serial) === String(p.serial); })[0] || null;
    // shop work only (Mark 10/22): a WON shop handoff (won-deposits carries
    // shop projects only), or a card in CUSTOM SHOPWORK / a "piano coming"
    // placeholder. Storage, showroom and other cards are left off — the shop
    // does nothing with storage-only pianos — and an arrival with no card or
    // handoff at all (the Mall concert, an unknown pickup) is left to the
    // "Arrivals with no Piano Log row" list.
    if (!(h || (p && (smIsShopwork_(p) || p.coming)))) return;
    var st = String((p && p.status) || ''), sec = String((p && p.section) || '').trim();
    var ready = null, why = '';
    // a dated down payment in the Piano Log counts as the deposit (Mark 10/20,
    // Janelle Peters: paid 6/4, already Current Shop Work, so never Queue
    // Approved and older than the WON handoffs) — same "starts with a date"
    // test as dpStepSync_
    var dpCell = String(((p && p.logExtras) || {})[DP_DATE_HEADER] || '').trim();
    var dpDated = /^\s*\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(dpCell);
    if (/queue approved/i.test(st)) { ready = true; why = 'Queue Approved on the card'; }
    else if (dpDated) { ready = true; why = 'down payment ' + dpCell.match(/\d{1,2}\/\d{1,2}\/\d{2,4}/)[0] + ' on the Piano Log'; }
    else if (/pre[\s-]?queue/i.test(st) || /^pending shopwork$/i.test(sec)) { ready = false; why = 'Pre-Queue — deposit not received'; }
    else if (h && h.deposit === 'collected') { ready = true; why = 'deposit collected (handoff)'; }
    else if (h) { ready = false; why = h.deposit === 'admin' ? 'deposit assigned to Admin — not confirmed' : 'deposit not discussed at the close'; }
    // strict (Walter 10/15): YES only with a confirmed deposit — anything else is NO
    if (ready === null) { ready = false; why = p ? 'deposit not confirmed — card isn\u2019t marked Queue Approved' : 'deposit not confirmed — no card or handoff found'; }
    out.push({date: d, time: String(e.time || ''), summary: sum.slice(0, 110), name: name, p: p,
              lead: h ? h.lead_name : '', pianoLabel: p ? '' : (h ? h.piano : ''), ready: ready, why: why});
  });
  out.sort(function (a, b) { return (a.date + a.time) < (b.date + b.time) ? -1 : 1; });
  return {from: from, to: to, items: out};
}
/* 🏠 rental safety net (Mark 11/10): moving-calendar entries from the past
 * 7 days that mention a rental. A rental DELIVERY whose piano isn't Out on
 * Rental, or a rental PICKUP whose piano still is, gets listed. One-day
 * rentals (events) and cancelled bookings are skipped. The piano is found by
 * a serial in the booking (#SERIAL from the delivery form, or any serial on
 * the Piano Log that appears in the text); none found → listed by title. */
function smRentalCheck_(allPianos, refDate) {
  var cal = calById_(MOVING_CAL);
  if (!cal) return [];
  var now = refDate || new Date();
  var evs = cal.getEvents(new Date(now.getTime() - 7 * 86400000), now);
  var bySerial = {};
  (allPianos || []).forEach(function (p) {
    var k = String(p.serial || '').trim().toLowerCase();
    if (k.length >= 4 && k !== '?' && (!bySerial[k] || p.active)) bySerial[k] = p;
  });
  var out = [], seen = {};
  evs.forEach(function (ev) {
    var title = String(ev.getTitle() || '');
    var desc = String(ev.getDescription() || '').replace(/<[^>]+>/g, ' ').replace(/&amp;?/g, '&').replace(/\\;/g, ';');
    var text = title + ' ' + desc;
    // a rental only when the TITLE or the form's Purpose line says so — a
    // mention in the notes ("confirm it isn't out on rental") doesn't count
    var pm = /purpose\s*:\s*([^\n]*?)\s+piano\s*:/i.exec(desc);
    var purpose = pm ? pm[1] : '';
    var RENT_RE = /\brent(al|ing|ed|er)?\b|\brent[- ]to[- ]own\b/i;   // whole words — "different" is not a rental
    if (!RENT_RE.test(title) && !RENT_RE.test(purpose)) return;
    if (/\b(1|one)[- ]day\b/i.test(title + ' ' + purpose) || /cancel/i.test(title)) return;
    var pickup = /pick\s?-?up|pickup|end of rental/i.test(title) || /PIANO PICK/i.test(desc) || /end of rental/i.test(purpose);
    // a combined job that DELIVERS a rental and picks up something else (Mark 12/21:
    // "Deliver rental spinet + pickup Yamaha grand" read as the Baldwin's end of rental)
    // is the rental's delivery — a pickup only when the rental itself is ending
    var delivers = /deliver/i.test(title) && RENT_RE.test(title) || /rental\s+delivery|rental\s*\(\s*delivery\s*\)/i.test(desc);
    if (pickup && delivers && !/end of\b[^.\n]{0,25}\brental/i.test(title + ' ' + purpose)) pickup = false;
    var p = null, hm = /#\s*([A-Za-z0-9-]{4,})/.exec(text);
    if (hm && bySerial[hm[1].toLowerCase()]) p = bySerial[hm[1].toLowerCase()];
    if (!p) {
      // only the title and the form's "Piano :" line — never addresses / phones / ZIPs
      var pl = /piano\s*:\s*([\s\S]*?)\s+(bench|spot in shop|delivery address|pickup address|notes)\s*:/i.exec(desc);
      var toks = (title + ' ' + (pl ? pl[1] : '')).match(/[A-Za-z0-9-]{4,}/g) || [];
      for (var i = 0; i < toks.length && !p; i++) {
        var tk = toks[i].toLowerCase();
        if (/\d/.test(tk) && bySerial[tk]) p = bySerial[tk];
      }
    }
    var when = Utilities.formatDate(ev.getStartTime(), 'America/Denver', 'EEE M/d');
    var phase = p ? String(p.phase || '').trim() : '';
    var key = (p ? p.serial : title) + '|' + (pickup ? 'u' : 'd');
    if (seen[key]) return;
    seen[key] = 1;
    if (!pickup) {
      if (p && phase === 'Out on Rental') return;
      out.push({kind: 'delivery', when: when, title: title.replace(/^x\s+/i, '').slice(0, 80), p: p, phase: phase, belowSold: !!(p && !p.active)});
    } else if (p && phase === 'Out on Rental') {
      out.push({kind: 'pickup', when: when, title: title.replace(/^x\s+/i, '').slice(0, 80), p: p, phase: phase});
    }
  });
  return out;
}
/* 🏠 any doubt about a rental goes to Mark to confirm (Mark 11/10): a
 * card that disagrees with itself — rented section / spot / status tag /
 * owner cell say rented but the phase doesn't, or the phase says Out on
 * Rental while the spot is a numbered floor spot. */
function smRentalQuestions_(pianos) {
  var RENT = /\brent(al|ing|ed|er)?\b|\brent[- ]to[- ]own\b/i, SLOT = /^\d+(?:\.\d)?[a-zA-Z]?$/;
  var out = [];
  (pianos || []).forEach(function (p) {
    if (!p.active || p.coming) return;
    var ph = String(p.phase || '').trim(), loc = String(p.location || '').trim();
    var sec = String(p.section || '').trim().toUpperCase();
    var own = String(p.owner || '').split('\n').slice(0, 2).join(' '), st = String(p.status || '');
    var why = [];
    if (ph === 'Out on Rental' || ph === 'Rental Check-in') {
      if (ph === 'Out on Rental' && SLOT.test(loc)) why.push('card says Out on Rental but its spot is ' + loc + ' \u2014 is it back?');
    } else {
      if (sec === 'CURRENTLY RENTED') why.push('it\u2019s in the CURRENTLY RENTED section');
      if (RENT.test(loc)) why.push('its spot says \u201c' + loc.slice(0, 40) + '\u201d');
      if (/\brented\b/i.test(st)) why.push('its status tags say Rented');
      if (RENT.test(own) && !/\bfor rent\b/i.test(own)) why.push('the owner cell says \u201c' + own.slice(0, 50) + '\u201d');
    }
    if (why.length) out.push({kind: 'question', p: p, phase: ph, why: why});
  });
  return out;
}
function smMissingArrivals_(pianos, events) {
  var out = [];
  (events || []).forEach(function (e) {
    var sum = String(e.summary || '');
    if (!/pick\s?up|pickup|grab/i.test(sum)) return;             // arrivals only
    if (/bench|plate|skid|board|part|tool|rug|dolly/i.test(sum)) return;  // gear, not pianos
    var name = smArrivalName_(sum);
    if (!name || name.length < 5) return;                        // nothing matchable
    var needle = name.toLowerCase();
    var found = pianos.some(function (p) {
      return String(p.owner || '').toLowerCase().indexOf(needle) >= 0;
    });
    if (!found) out.push({date: String(e.date || ''), summary: sum.slice(0, 90), name: name});
  });
  return out;
}

/* ---- weekly schedule proposal: stored on a hidden tab of the report
   sheet (the anonymous web-app deployment cannot call DriveApp — its
   grant lacks the Drive scope — but SpreadsheetApp works), embedded in
   the Shop Manager's Planner page, and (after Brigham approves) written
   onto the technicians' real Google Calendars ---- */
var PROPOSAL_TAB = 'Proposal Store';   // A1 = meta JSON, A2.. = plan JSON chunks
var TECH_CAL_TAB = 'Tech Calendars';   // Name | Calendar ID — editable, no redeploy
var PROPOSAL_CHUNK = 40000;            // stay under the 50k-char cell limit
function proposalSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(PROPOSAL_TAB);
  if (!sh) { sh = ss.insertSheet(PROPOSAL_TAB, ss.getSheets().length); sh.hideSheet(); }
  return sh;
}
/* A proposal is a JSON OBJECT with a techs array. Two ways a bad one got in
 * on 9/18 (Brigham): the Planner's adjust job saved plan = JSON.stringify(<a
 * string>) — a DOUBLE-encoded plan, which JSON.parse happily returns as a
 * string, and whose inner text was itself broken JSON — so every reader
 * (Planner, adjust job, Friday nudge) failed to parse it and the Planner fell
 * back to the Aug 10 snapshot. Now: unwrap a string plan, require an object
 * with technicians whose days are arrays, and store it single-encoded. */
function normalizePlan_(plan) {
  var parsed = null;
  try { parsed = JSON.parse(plan); } catch (e) { return {error: 'plan is not valid JSON'}; }
  if (typeof parsed === 'string') {   // double-encoded — unwrap once
    try { parsed = JSON.parse(parsed); } catch (e2) { return {error: 'plan is a JSON string whose contents are not valid JSON (double-encoded and broken) — nothing saved'}; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {error: 'plan must be a JSON object — nothing saved'};
  if (!Array.isArray(parsed.techs) || !parsed.techs.length) return {error: 'plan has no technicians — nothing saved'};
  for (var i = 0; i < parsed.techs.length; i++) {
    var t = parsed.techs[i];
    if (!t || typeof t !== 'object' || !t.name) return {error: 'technician #' + (i + 1) + ' is malformed — nothing saved'};
    if (t.days != null && !Array.isArray(t.days)) return {error: 'technician ' + t.name + ' has malformed days — nothing saved'};
  }
  return {parsed: parsed, text: JSON.stringify(parsed)};
}
function saveProposal_(req) {
  var plan = String(req.plan || '');
  if (!plan || plan.length > 400000) return {error: 'plan missing or too large'};
  var norm = normalizePlan_(plan);
  if (norm.error) return norm;
  var parsed = norm.parsed;
  plan = norm.text;
  // the week rides inside the plan too — never let a saver's missing field
  // blank the meta (that is what disarmed the guards on 9/18)
  if (!String(req.weekStart || '').trim() && parsed.weekStart) req.weekStart = String(parsed.weekStart);
  if (!String(req.week || '').trim() && parsed.week) req.week = String(parsed.week);
  // automation only ever proposes the week AHEAD: a bot save whose week has
  // already started is a stale draft — refused (Brigham 9/18)
  var botSaver = PROPOSAL_BOT_RE.test(String((req.user && req.user.name) || req.by || ''));
  if (!req.force && botSaver && /^\d{4}-\d{2}-\d{2}$/.test(String(req.weekStart || ''))) {
    var today = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
    if (String(req.weekStart) <= today) return {error: 'automated drafts must be for the week AHEAD — ' + req.weekStart + ' has already started; nothing saved'};
  }
  // A BLANK save wiped the store on 9/18 — week:'', weekStart:'', zero techs,
  // from "Mark Hales (Planner notes)". Both guards below compare weekStarts,
  // so a missing one walked straight past them; worse, it left the store with
  // no weekStart at all, which disarms the older-week guard for every save
  // after it. A proposal that names no week, or carries no technicians, is
  // not a proposal — it is a wipe, and it is refused before anything is
  // touched. force:true still allows a deliberate clear.
  if (!req.force) {
    if (!String(req.weekStart || '').trim()) {
      return {error: 'refusing to save a proposal with no weekStart — nothing saved'};
    }
    if (!((parsed && parsed.techs) || []).length) {
      return {error: 'refusing to save a proposal with no technicians — nothing saved'};
    }
  }
  // 🏆 sale notes at CAP / PRSB (Mark 12/1) — add the manager items, record answered ones
  var saleRes = null;
  try {
    var prev = latestProposal_();
    var prevPlan = prev && prev.ok ? prev.plan : null;
    var sameWeek = !!(prev && prev.ok && prev.meta && String(prev.meta.weekStart || '') === String(req.weekStart || ''));
    saleRes = saleItemsOnSave_(parsed, prevPlan, sameWeek && !botSaver);   // a bot re-draft never closes one
    if (saleRes.added) plan = JSON.stringify(parsed);
  } catch (eSale) { saleRes = {error: String(eSale).slice(0, 120)}; }
  // 🔧 service notes from the Showroom Tuning Check (Mark 12/30) — same list, same rules
  var svcRes = null;
  try {
    svcRes = serviceItemsOnSave_(parsed, prevPlan, sameWeek && !botSaver);
    if (svcRes.added || svcRes.updated) plan = JSON.stringify(parsed);
  } catch (eSvc) { svcRes = {error: String(eSvc).slice(0, 120)}; }
  var savedBy = String((req.user && req.user.name) || req.by || '').slice(0, 80);
  // aiRevised (Walter 9/18): the Planner-notes flow saves under the NAME of the
  // human who clicked apply — correct, since they asked for it and it may
  // overwrite their own plan — but the week itself was written by a model.
  // Without this the history reads as if they typed it all by hand.
  var meta = {week: String(req.week || ''), weekStart: String(req.weekStart || ''),
              savedAt: new Date().toISOString(), store: 'sheet', applied: false, savedBy: savedBy,
              aiRevised: !!req.aiRevised, aiModel: req.aiRevised ? String(req.aiModel || '').slice(0, 60) : ''};
  var rows = [[JSON.stringify(meta)]];
  for (var i = 0; i < plan.length; i += PROPOSAL_CHUNK) rows.push([plan.substr(i, PROPOSAL_CHUNK)]);
  var sh = proposalSheet_();
  // Guard (9/11): an OLDER week never overwrites a newer proposal — the
  // Planner's adjust job, fed the Aug 10 snapshot by a slow bridge, saved it
  // over the live Sep 14–18 plan. force:true is the deliberate override.
  var curMeta = {};
  try {
    curMeta = JSON.parse(String(sh.getRange(1, 1).getValue() || '{}'));
    if (!req.force && curMeta.weekStart && meta.weekStart && meta.weekStart < curMeta.weekStart) {
      return {error: 'refusing to replace the ' + (curMeta.week || curMeta.weekStart) + ' proposal with an older week (' + (meta.week || meta.weekStart) + ') — nothing saved'};
    }
    // Guard (Brigham 9/14): an AUTOMATED saver (cloud routine, scheduler,
    // Claude draft) never overwrites a same-week proposal a HUMAN saved — the
    // retired Saturday routine saved over Mark's Friday final and that draft
    // went to 15 calendars. Humans may overwrite anything; force:true overrides.
    if (!req.force && curMeta.weekStart && curMeta.weekStart === meta.weekStart
        && PROPOSAL_BOT_RE.test(savedBy) && curMeta.savedBy != null && !PROPOSAL_BOT_RE.test(String(curMeta.savedBy))) {
      return {error: 'a proposal for ' + (curMeta.week || curMeta.weekStart) + ' was already saved by ' + curMeta.savedBy + ' at ' + curMeta.savedAt + ' — automated drafts do not overwrite a human edit; nothing saved'};
    }
    // an applied plan is also protected from bots — the calendars already carry it
    if (!req.force && curMeta.applied && curMeta.weekStart === meta.weekStart && PROPOSAL_BOT_RE.test(savedBy)) {
      return {error: 'the ' + (curMeta.week || curMeta.weekStart) + ' proposal is already APPLIED to calendars — nothing saved'};
    }
  } catch (eG) { /* unreadable meta — proceed */ }
  // history (Brigham 9/14): every save first snapshots the store it replaces,
  // so an overwrite is recoverable without Sheets version history
  try { proposalHistoryPush_(sh, curMeta, savedBy); } catch (eH) {}
  sh.clearContents();
  sh.getRange(1, 1, rows.length, 1).setValues(rows);
  return {ok: true, week: meta.week, saleItems: saleRes, serviceItems: svcRes};
}
// saver names that count as automation for the overwrite guard
var PROPOSAL_BOT_RE = /claude|cloud|scheduler|routine|automation|bot\b|draft/i;
var PROPOSAL_HISTORY_TAB = 'Proposal History';   // When | Saved by (old) | Replaced by | Meta | Plan (chunked in cols E..)
function proposalHistoryPush_(sh, oldMeta, newBy) {
  var vals = sh.getDataRange().getValues();
  if (!vals.length || !String(vals[0][0] || '')) return;
  var raw = '';
  for (var i = 1; i < vals.length; i++) raw += String(vals[i][0] || '');
  if (!raw) return;
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var h = ss.getSheetByName(PROPOSAL_HISTORY_TAB);
  if (!h) {
    h = ss.insertSheet(PROPOSAL_HISTORY_TAB, ss.getSheets().length);
    h.appendRow(['When', 'Saved by (this version)', 'Replaced by', 'Meta', 'Plan chunks →']);
    h.setFrozenRows(1); h.hideSheet();
  }
  var row = [new Date(), String((oldMeta && oldMeta.savedBy) || ''), newBy || '', JSON.stringify(oldMeta || {})];
  for (var j = 0; j < raw.length; j += PROPOSAL_CHUNK) row.push(raw.substr(j, PROPOSAL_CHUNK));
  h.appendRow(row);
  var last = h.getLastRow();
  if (last > 61) h.deleteRows(2, last - 61);   // keep the newest 60 versions
}
/* Put a history version back into the store (Walter 9/18). Recovery used to
 * mean unhiding two tabs and copying chunked cells by hand — needed twice now,
 * after 9/11 and 9/18. `{action:'restoreproposal', row: N}`, N from
 * ?fn=proposalhistory. The restore snapshots whatever it replaces first, so an
 * unwanted restore is itself recoverable. */
function restoreProposal_(req) {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var h = ss.getSheetByName(PROPOSAL_HISTORY_TAB);
  if (!h || h.getLastRow() < 2) return {error: 'no proposal history yet'};
  var row = Number(req.row);
  if (!(row >= 2) || row > h.getLastRow()) return {error: 'bad history row'};
  var vals = h.getRange(row, 1, 1, h.getLastColumn()).getValues()[0];
  var meta = {};
  try { meta = JSON.parse(String(vals[3] || '{}')); } catch (e) { return {error: 'that history row has unreadable meta'}; }
  var raw = '';
  for (var i = 4; i < vals.length; i++) raw += String(vals[i] || '');
  if (!raw) return {error: 'that history row has no plan stored'};
  var parsed = null;
  try { parsed = JSON.parse(raw); } catch (e2) { return {error: 'that history row holds invalid JSON'}; }
  var sh = proposalSheet_();
  var curMeta = {};
  try { curMeta = JSON.parse(String(sh.getRange(1, 1).getValue() || '{}')); } catch (e3) {}
  try { proposalHistoryPush_(sh, curMeta, 'restore of history row ' + row); } catch (e4) {}
  meta.restoredAt = new Date().toISOString();
  meta.restoredBy = String((req.user && req.user.name) || req.by || '').slice(0, 80);
  var rows = [[JSON.stringify(meta)]];
  for (var j = 0; j < raw.length; j += PROPOSAL_CHUNK) rows.push([raw.substr(j, PROPOSAL_CHUNK)]);
  sh.clearContents();
  sh.getRange(1, 1, rows.length, 1).setValues(rows);
  return {ok: true, week: meta.week || '', weekStart: meta.weekStart || '',
          techs: ((parsed && parsed.techs) || []).length, from_row: row,
          replaced: (curMeta.week || '(blank)')};
}
// ?fn=proposalhistory (key-gated) → the saved versions, newest first, meta only
function proposalHistory_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var h = ss.getSheetByName(PROPOSAL_HISTORY_TAB);
  if (!h || h.getLastRow() < 2) return {ok: true, versions: []};
  var vals = h.getRange(2, 1, h.getLastRow() - 1, 4).getValues();
  var out = [];
  for (var i = vals.length - 1; i >= 0; i--) {
    out.push({row: i + 2, when: vals[i][0] instanceof Date ? vals[i][0].toISOString() : String(vals[i][0]),
              savedBy: String(vals[i][1] || ''), replacedBy: String(vals[i][2] || ''), meta: String(vals[i][3] || '')});
  }
  return {ok: true, versions: out};
}
function latestProposal_() {
  var vals = proposalSheet_().getDataRange().getValues();
  if (!vals.length || !String(vals[0][0] || '')) return {error: 'no proposal saved yet'};
  var meta = JSON.parse(String(vals[0][0]));
  var raw = '';
  for (var i = 1; i < vals.length; i++) raw += String(vals[i][0] || '');
  if (!raw) return {error: 'proposal store has meta but no plan'};
  var plan = JSON.parse(raw);
  // legacy double-encoded store: unwrap; if the inside is broken say so
  // plainly instead of handing readers a string they cannot parse (9/18)
  if (typeof plan === 'string') {
    try { plan = JSON.parse(plan); }
    catch (e) { return {error: 'the saved proposal is damaged (double-encoded, inner JSON invalid) — restore a version from Proposal History', meta: meta}; }
  }
  if (plan && typeof plan === 'object') {   // the week lives in the plan too
    if (!meta.weekStart && plan.weekStart) meta.weekStart = String(plan.weekStart);
    if (!meta.week && plan.week) meta.week = String(plan.week);
  }
  return {ok: true, meta: meta, plan: plan};
}
/* 🎄 Mark 12/16: a "Merry Christmas, <First>!" block (8 AM–4 PM, no guests, no
 * invites) on each Tech Calendars tab calendar that has no event naming Christmas
 * that day. {date:'yyyy-MM-dd' (must be 12-25), names?:[first names — only these],
 * skip?:[first names], dryrun}. Re-running adds nothing twice.
 * recur:true (Mark 12/16: "recur every year on Dec. 25") — new blocks are a
 * yearly series, and our own one-off "Merry Christmas, <First>!" 8–4 block from
 * an earlier run is swapped for one (series made first, then the single deleted).
 * Someone else's Christmas event is left alone and reported (recurring or not). */
function xmasBlocks_(req) {
  var tz = 'America/Denver';
  var y = String(req.date || '').trim();
  if (!/^\d{4}-12-25$/.test(y)) return {error: 'date must be a Christmas Day (yyyy-12-25)'};
  var only = (req.names || []).map(function (n) { return String(n).trim().toLowerCase(); }).filter(Boolean);
  var skip = (req.skip || []).map(function (n) { return String(n).trim().toLowerCase(); }).filter(Boolean);
  var cals = techCalMap_();
  var added = [], had = [], skipped = [], failed = [], madeYearly = [];
  var t0 = new Date(y + 'T08:00:00'), t1 = new Date(y + 'T16:00:00');
  var yearly = function (cal, title) {
    return cal.createEventSeries(title, t0, t1, CalendarApp.newRecurrence().addYearlyRule());
  };
  Object.keys(cals).forEach(function (k) {
    var first = k.split(/\s+/)[0];
    if ((only.length && only.indexOf(first) < 0) || skip.indexOf(first) >= 0) { skipped.push(k); return; }
    var cal; try { cal = CalendarApp.getCalendarById(cals[k]); } catch (e1) { cal = null; }
    if (!cal) { failed.push(k + ' (calendar not reachable)'); return; }
    var name = first.charAt(0).toUpperCase() + first.slice(1);
    var mine = 'Merry Christmas, ' + name + '!';
    var evs = cal.getEvents(new Date(y + 'T00:00:00'), new Date(y + 'T23:59:59'));
    var isRec = function (ev) { try { return ev.isRecurringEvent(); } catch (eR) { return false; } };
    var xmas = evs.filter(function (ev) { return /christmas/i.test(ev.getTitle() || ''); });
    // our own one-off block from an earlier run (exact title, 8–4)
    var single = xmas.filter(function (ev) {
      return !isRec(ev) && ev.getTitle() === mine && ev.getStartTime().getTime() === t0.getTime() && ev.getEndTime().getTime() === t1.getTime();
    })[0];
    var series = xmas.filter(isRec)[0];
    if (req.recur && single) {
      // a retry can land after the series was made but before the single was
      // deleted — then only the leftover single goes, never a second series
      if (!req.dryrun) {
        try { if (!series) yearly(cal, mine); single.deleteEvent(); }
        catch (e3) { failed.push(k + ' (yearly: ' + String(e3).slice(0, 80) + ')'); return; }
      }
      madeYearly.push(name);
      return;
    }
    if (xmas.length) {
      had.push(k + ': ' + xmas[0].getTitle() + (isRec(xmas[0]) ? ' (recurring)' : ' (one-off)'));
      return;
    }
    if (!req.dryrun) {
      try { if (req.recur) yearly(cal, mine); else cal.createEvent(mine, t0, t1); }
      catch (e2) { failed.push(k + ' (' + String(e2).slice(0, 80) + ')'); return; }
    }
    added.push(name);
  });
  return {ok: true, dryrun: !!req.dryrun, recur: !!req.recur, date: y, added: added, madeYearly: madeYearly,
          alreadyHad: had, skipped: skipped, failed: failed};
}
function techCalMap_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(TECH_CAL_TAB);
  if (!sh) {
    sh = ss.insertSheet(TECH_CAL_TAB, ss.getSheets().length);
    // verified calendars only — Garrett VICKERY is the mover, NOT Garrett
    // Taylor the DHRT tech, so unknowns stay blank for Brigham to fill in
    var seed = [['Technician', 'Calendar ID (leave blank = skip on apply)'],
      ['Korban', 'korbangreenhalgh.blp@gmail.com'],
      ['Curtis', 'curtisbiggs.blp@gmail.com'],
      ['Jake', 'jakepulver.blp@gmail.com'],
      ['McKinly', 'mckinlylopp.blp@gmail.com'],
      ['Matthew', 'matthewwessman.blp@gmail.com'],
      ['Mark', 'markhales.blp@gmail.com'],
      ['Avery', ''], ['Courtney', ''], ['Doris', ''], ['Garrett', ''],
      ['Jacob', ''], ['Lupita', ''], ['Marcelo', ''], ['Myrrhanda', ''],
      ['Sadie', ''], ['Victoria', '']];
    sh.getRange(1, 1, seed.length, 2).setValues(seed);
    sh.setFrozenRows(1);
  }
  var vals = sh.getDataRange().getValues();
  var map = {};
  for (var i = 1; i < vals.length; i++) {
    var n = String(vals[i][0] || '').trim(), c = String(vals[i][1] || '').trim();
    if (n && c) map[n.toLowerCase()] = c;
  }
  return map;
}
// plan times are shop-clock 12h without am/pm: 7-11 = morning, 12-6 = afternoon
function shopClock_(t) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
  if (!m) return null;
  var h = parseInt(m[1], 10);
  if (h >= 1 && h <= 6) h += 12;
  return {h: h, min: parseInt(m[2], 10)};
}
/* Does this plan block get WRITTEN to the tech's calendar on Apply?
 * 'hold' blocks never do — they are already there. Nor does field work
 * (Melissa 9/22, 092226terry50): the Friday draft reads McKinly's calendar,
 * sees the field appointments admins booked, and writes "Field: <town> —
 * tuning" into the plan to hold that time — so Apply was writing each booked
 * appointment straight back onto his calendar as a second, salmon-coloured
 * copy beside the real one. The draft only knows the town BECAUSE an
 * appointment is booked there, so these are always duplicates. They stay in
 * the plan, which keeps shop work out of his field hours; they just never
 * reach the calendar. Same "Field:" test as the In Store Tuning guard. */
function planBlockOnCal_(b) {
  if (!b || b[2] === 'hold') return false;
  return !/^\s*field\b|\bfield\s*:/i.test(String(b[3] || ''));
}

/* Korban's buffing block text. Since Mark 12/3 the Store Map Hardware Queue is
 * the ONE source of truth for his buffing work: the block no longer copies jobs
 * from the list (10/19–12/3 it carried the top two plate screws and top two
 * visible-hardware jobs), it just points him to the queue. Approve and the
 * weekday-morning refresh both write this. */
// Mark 12/3 (later the same day): just "See buffing queue: <link>"
var BUFFING_BLOCK_TEXT = 'See buffing queue: https://blpstoremap.netlify.app/#report=buffing';
function buffingDesc_() { return BUFFING_BLOCK_TEXT; }

/* Calendar event description on Approve (Walter 9/25): the plan note is the
 * Planner's reasoning for Mark and Brigham ("MOVED per Brigham's note this
 * week", lane math, report echoes) and was landing on every tech's calendar
 * verbatim. Techs get only what reads as an instruction — deadlines, today's
 * buffing list, one-off notes — followed by the APPLIED_TAG line the audit
 * and purge rely on. The Planner and the Store Map's Weekly Planning view keep
 * the full note. Everything else in the note is dropped by pattern, so an
 * instruction that trips a pattern is lost from the calendar (never from the
 * plan); the DEADLINE / "Today's list" fragment of such a sentence is kept. */
var CHATTER_RE = [
  /\b(per|from|after|following)\s+(brigham|mark|melissa|walter|karmel|the\s+manager)('s)?\s+(note|notes|report|instruction|instructions|answer|answers|request|fix|guidance|explicit)/i,
  /\b(CHANGED|MOVED|NEW|ADDED|REPLACED|RENAMED|RESTRUCTURED|SHIFTED|REASSIGNED|CORRECTED|CORRECTION|REMOVED|SWAPPED|COMPRESSED|EXPEDITE)\b/,
  /\bpreviously\b|\bprior (pass|draft|round|assignment)\b|\bearlier (round|draft|pass)\b|\bthis (pass|draft|round)\b|\bthis week's note|\blast week's\b|\bthe 9\/\d+ (draft|report)\b|\b(his|her|their) \d+\/\d+ report\b|\b(his|her|their|the) report\b|\breport fix\b/i,
  /\bbottleneck|\bqueue #\d+|\blane\b|\bestimated days\b|\bmedian\b|\bwork clock\b|\bstanding rule\b|\bstanding (daily|mon|tue)|\bnew standing\b|\brule\b/i,
  /\bwoven in\b|\bnot duplicated\b|\bpre-?booked\b|\bfallback\b|\bunassigned\b|\bcarry ?over\b|\bnot newly created\b|\balready (scheduled|on (his|her|the))/i,
  /\bspot <unconfirmed>|\bmap spot not confirmed\b|\bserial (required|confirmation)|\bflagged\b|\bsee bottlenecks\b|\bconfirm(ed)? (this|it) is (expected|ok)/i,
  /\bHOLD \(|\bApprove must not\b|\bthis week only\b/i,
  /\b(draft|planner|proposal)\b/i,
  /\b(closed|marked|reports?|reported) DONE\b|\bstanding (note|block|assignment)\b|\b(estimates?|has|needs) \d+ (days?|hours?)\b|\bcan continue next week\b/i,
  /\bONE block per day\b|\bmoved (off|to|from|onto)\b|\bto accommodate\b|\bnow (Mon|Tue|Wed|Thu|Fri)\b/i,
  // a wrap target is the tech's own estimate from their report, used to size the
  // week — not a commitment to put on their calendar (Walter 9/28)
  /\bwrap (target|day|up|pushed|moved|bumped)\b|\bfinish (by|target)\b|\bdays? to finish\b|\bpushed to (Mon|Tue|Wed|Thu|Fri)/i,
  // Planner reasoning that was still reaching the calendars (Walter 10/16):
  // report echoes ("Rebuilt from HIS OWN 10/15 report", "Jake's 10/15 report
  // closes…", "report-over-card pick"), lane/sequence justifications ("is the
  // correct next phase", "Intern rotation", "correctly sequenced"), revision
  // trail ("replacing the prior … plan", "push to next week"), card-state
  // commentary ("card still reads", "per card"), the uppercase PROPOSED
  // status and "slot was open", week-shape math ("has 4 working days"), and
  // the assistant-manager project note ("never scheduled on any other")
  /\bfrom (his|her|their) own\b|\b(his|her|their) own (estimate|report|plan)\b|\b\w+'s \d+\/\d+ report\b|\breport-over-card\b|\bcard (still|now|already) reads\b|\bper (the )?card\b/i,
  /\b(is|are|remains|was) the (correct|right|logical|next)\b|\bcorrect (next|first|first-rotation) phase\b|\bintern rotation\b|\bcorrectly sequenced\b|\bnext phase on the \w+ track\b/i,
  /\breplac(es|ed|ing) the (prior|previous|earlier|old)\b|\bprior plan\b|\bpush(es|ed)? to (next|the following) week\b|\bboth push\b/i,
  /\bPROPOSED\b|\bslot was open\b|\bhas (exactly )?\d+ working days\b|\bnever scheduled on\b|\bdedicated special project\b|\bclosed (its|the|his|her) .{0,40}\bDONE\b/,
  /\bgave no (day )?estimate\b|\bno day estimate\b|\bsee changes\b|\bre-?confirmation\b|\bbumped to\b|\boverflow\b|^FLAG:|^spot\s+[\w<>]+\.?$/i,
  // Mark 10/26 — a calendar note is ONLY about the piano work, in second person:
  // nothing private (health, personal, performance, payment) …
  /\b(migraines?|sick|illness|injur\w*|surgery|doctor|medical|hospital|funeral|pregnan\w*|family emergency|personal (day|reasons))\b|\bno (reported )?progress\b|\bweeks with no\b|\bfell behind\b|\bbehind schedule\b|\bPAID IN FULL\b|\$\s?\d|\b(paid|payment|deposit|invoice|refund|balance due|financ\w*)\b/i,
  // … nothing about the schedule (times, days off, field bookings, who covers
  // what, open slots, dates) …
  /\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b|\b(today|tomorrow|tonight|this week|next week|this hour|this slot)\b|\b\d{1,2}\/\d{1,2}\b|\b\d{1,2}:\d\d\b|\b\d{1,2}\s*(am|pm)\b|\b\d{1,2}\s*-\s*\d{1,2}\s*(am|pm)\b/i,
  /\b(ends?|starts?|begins?) at\b|\b(is|he's|she's) off\b|\bday off\b|\boff (for|from)\b|\bfield (appointments?|bookings?|work|tunings?|days?)\b|\bfull shop day\b|\buninterrupted\b|\bopen (day|slot|block|afternoon|morning)\b|\bfills? (his|her|their|the)\b|\bfrees? (this|the|up)\b|\brehearsal\b|\bcalendar\b|\breassign\w*\b|\bcheck-?back\b|\bevery gap\b|\b(his|her|their) (whole )?week\b|\bdays? of report\b|\bschedule[ds]?\b/i,
  // … no Planner bookkeeping about the card or other pianos …
  /\bnothing gates\b|\bgates? (it|the)\b|\bblocks \w+ only\b|\bthat closes\b|\bscope note\b|\bis stale\b|\bnot this piano\b|\bruns? concurrently\b|\btwin[- ]check\b|\bdistinguish\b|\bsee questions\b|\bwith Brigham\b|\boverdue\b|\bhas run every\b|\bcard phase\b|\bBLP owned\b|\bTuning Queue\b|\brank \d+\b|\bthe pause is over\b|\blive job\b|\bthe card's\b|\bTask Status tab\b|\bcard note\b|\bwait note\b|\bhandoff\b/i,
  // … no filler, and no third person ("she says", "his next steps")
  /^(continuing|continued)\b[^.]*\.?$|^one block a day\.?$|\bper (brigham|mark|melissa|walter|karmel)\b|\bmoved (here|up|back|in)\b/i,
  /\b(he|she|him|his|her|hers|he's|she's)\b/i
];
/* The card's 🏆 sale lines, fit for a technician's calendar (Mark 10/22):
 * the header and "Fix requests:" / "Piano note:" labels come off, and the
 * standing rules hold even if a line slipped past review — a line that
 * mentions money or payment, or carries a phone number, email or street
 * address, is left off whole. */
/* "(see notes)" rides on an applied event's title when it carries notes from
 * Brigham's sale (Mark 10/22). Every title match — Approve's "already on the
 * calendar" check, the schedule check's duplicate finder — compares titles
 * without it, so a re-run never doubles an event. */
function calBaseTitle_(t) {
  return String(t || '').replace(/\s*\(see notes\)\s*$/i, '').replace(/\s*\u2013\s*(?:Renner|Abel)\b[^\u2013()]*$/i, '');
}

/* ── Sale notes at CAP / PRSB (Mark 12/1) ────────────────────────────────
 * Steinway 289994 was sold with "New pinblock" and "Upgraded action parts
 * (Renner)" in the Piano Log's admin NOTES (col AA). Renner reached Courtney
 * only because someone typed it into her CAP title; the pinblock never
 * reached anyone and was not put in. Two guards:
 *  1. When a saved week plan has a CAP or PRSB block for a piano whose sale
 *     notes (the card's 🏆 lines + col AA) say anything, a 🛎 Manager
 *     Clarification item lists them for that phase. CAP and PRSB only — that
 *     is when specialty parts and big woodworking happen. Answering it (the
 *     item leaves the plan on the next save of the same week) closes it for
 *     good for that piano + phase.
 *  2. Brand words in the calendar TITLE (Mark 12/1): a CAP block gets
 *     " – Renner parts" / " – Renner hammers" / " – Renner parts + hammers"
 *     when the sale notes ask for Renner (hammers are ordered during CAP);
 *     a DHRT block gets " – Renner hammers" or " – Abel hammers" so the tech
 *     knows which hammers to look for. Everything else stays "(see notes)". */
var SALE_ACK_PROP = 'saleItemAcks';
var SALE_ITEM_RE = /^🏆 Sale notes — .* (\S+) \((CAP|PRSB)\)$/;
function salePhaseGroup_(title) {
  var t = String(title || '');
  if (/\bCAP\b/.test(t)) return 'CAP';
  if (/\bPRSB\b|downbearing|notching and pins/i.test(t)) return 'PRSB';
  return '';
}
// col AA lines worth a manager's eye: no money, no contact details, no old
// "[CAP: 2026-05-07] completed by …" bookkeeping
function adminNoteLines_(txt) {
  var PERSONAL = /[\w.+-]+@[\w-]+\.[\w.]+|\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b|\b\d{2,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.' ]{2,30}\s(?:st|street|rd|road|dr|drive|ave|avenue|ln|lane|ct|court|cir|circle|way|blvd|pl|place|trail|hwy)\b/i;
  var MONEY = /\$\s?\d|\b\d[\d,]*\s?(?:dollars|usd)\b|\b(pay|paid|payment|deposit|invoice|price|priced|cost|financ|insurance|refund|balance|owe|loan|interest)/i;
  return String(txt || '').split(/\n+/).map(function (l) { return l.replace(/^[\s*•-]+|[\s*]+$/g, '').trim(); })
    .filter(function (l) { return l.length >= 3 && !MONEY.test(l) && !PERSONAL.test(l) && !/^\[[^\]]+\]/.test(l) && !/^private|keep contact info/i.test(l); })
    .map(function (l) { return l.length > 220 ? l.slice(0, 217).replace(/\s+\S*$/, '') + '…' : l; })
    .slice(0, 8);
}
// serial → {piano, row, sale: [🏆 lines], admin: [col AA lines]} for active pianos;
// col AA is read from the sheet (the app's copy stops at 300 characters)
function saleNotesBySerial_() {
  var out = {};
  var live = JSON.parse(UrlFetchApp.fetch(APP_URL + '/api/data').getContentText());
  var rows = {};
  (live.pianos || []).forEach(function (p) {
    if (!p.serial || !p.active) return;
    out[String(p.serial)] = {piano: String(p.make || '').trim(), row: Number(p.row) || 0,
                             sale: saleNotesClean_(p.scopeNotes), admin: [], track: String(p.track || ''),
                             shopwork: String(p.section || '').trim().toUpperCase() === 'CUSTOM SHOPWORK'};
    if (p.row >= 2 && p.row < 900000) rows[p.row] = String(p.serial);
  });
  try {
    var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
    var last = sh.getLastRow();
    var aa = sh.getRange(1, 27, last, 1).getValues();
    Object.keys(rows).forEach(function (r) {
      var o = out[rows[r]];
      if (o && aa[r - 1]) o.admin = adminNoteLines_(aa[r - 1][0]);
    });
  } catch (eAA) { /* 🏆 lines only */ }
  return out;
}
/* Refurb blocks are titled "<make> <serial> - Refurb" whatever the phase
 * (Mark 12/4): one technician does the whole refurb, so the four phase names
 * (Cabinetry Cleaning and Prep, Action Problems and Hammer Prep, Action
 * Lubrication and Alignment, Regulation) and the older "Refurbish" / "Refurb
 * Checklist" wordings all become "Refurb". Only the phase words change — a
 * manager's title words, a [CAL: …] or "(see notes)" after them stay. A bare
 * "Regulation" counts only when the piano's TRACK says Refurbish (without the
 * live data, only the unmistakable refurb names are changed). */
var REFURB_PHASE_WORDS_RE_ = /(\s[-\u2013\u2014]\s*)(refurb(?:ish(?:ing)?)?(?:\s+checklist)?|cabinetry\s+cleaning(?:\s+and\s+prep)?|action\s+problems(?:\s+and\s+hammer\s+prep)?|action\s+lubrication(?:\s+and\s+alignment)?|regulation)(?=\s|$|[(\[\u2013\u2014,;:])/i;
function refurbTitle_(t, o) {
  var s = String(t || '');
  var m = REFURB_PHASE_WORDS_RE_.exec(s);
  if (!m) return s;
  if (/^regulation$/i.test(m[2]) && !(o && /refurb/i.test(String(o.track || '')))) return s;
  return s.slice(0, m.index) + ' - Refurb' + s.slice(m.index + m[0].length);
}
/* Delivery / rental QC and tuning blocks (Mark 12/26): the title carries the
 * date — "Yamaha 3949471 - 12/29 Post Sale QC", "Yamaha 3949471 - 12/29
 * Pre-Delivery Tuning", "Baldwin 343593 - 12/29 Rental QC" — and the "Delivery
 * Tuesday 12/29" calendar note is dropped (anything a manager added after it
 * stays). The piano stays in the title: the Planner and Approve find an
 * already-booked QC or tuning by the serial in it. The date is the DELIVERY
 * (or rental move) date, not the day of the block.
 * Returns {title, note}; any other block comes back as is. */
function deliveryQcTitle_(title, note, kind, o) {
  var t = String(title || ''), n = String(note || '');
  t = t.replace(/(\d{1,2}\/\d{1,2})\s+pre-?\s*delivery\s+qc\b/i, '$1 Post Sale QC');   // an already-dated title in the old wording
  var isQc = kind === 'qc' || /\bqc\b/i.test(t);
  var isTune = !isQc && (kind === 'tune' || /\btun(?:e|ing)\b/i.test(t));
  // a SHOP-WORK piano's only QC is its QC & Assembly phase (Mark 12/26): a QC before
  // it goes home is never a "Post Sale QC" — the block is "<piano> - QC & Assembly"
  // (a rental QC is BLP's own piano, never shop work). The note is left as written.
  if (isQc && o && o.shopwork && /\b(?:pre-?\s*delivery|delivery|post[- ]sale)\s+qc\b/i.test(t)) {
    return {title: t.replace(/\s*\(see notes\)\s*$/i, '').split(/\s[-\u2013\u2014]\s/)[0].trim() + ' - QC & Assembly', note: n};
  }
  if (!isQc && !isTune) return {title: t, note: n};
  var dateRe = /\b(?:pre-?\s*)?(delivery|rental|rented)\b(?:\s+(?:on\s+)?(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)[a-z]*\.?)?\s*,?\s*(\d{1,2}\/\d{1,2})(?:\/\d{2,4})?/i;
  var titled = /(?:pre-?\s*)?(?:delivery|rental)\s+(?:qc|tun(?:e|ing))/i.test(t);
  var dm = dateRe.exec(n) || dateRe.exec(t);
  if (!dm || !(titled || dateRe.test(n))) return {title: t, note: n};
  var rental = /rental|rented/i.test(dm[1]) || /rental\s+(?:qc|tun)/i.test(t);
  var piano = t.replace(/\s*\(see notes\)\s*$/i, '').split(/\s[-\u2013\u2014]\s/)[0].trim();
  // the QC before a sale delivery is the Post Sale QC — the calendar says what the
  // tech clocks (Mark 12/26); the tuning keeps "Pre-Delivery Tuning", its own clock choice
  var newTitle = piano + ' - ' + dm[2] + ' ' + (rental ? 'Rental' : isQc ? 'Post Sale' : 'Pre-Delivery') + (isQc ? ' QC' : ' Tuning');
  var strip = function (x) {
    return String(x).replace(dateRe, '').replace(/^\s*[\u00b7\/|;,\-\u2013\u2014]+\s*/, '').replace(/\s*[\u00b7\/|;,\-\u2013\u2014]+\s*$/, '').trim();
  };
  var newNote;
  if (/\[\s*CAL\s*:/i.test(n)) {
    newNote = n.replace(/\[\s*CAL\s*:\s*([^\]]*)\]/gi, function (whole, inner) {
      var rest = dateRe.test(inner) ? strip(inner) : String(inner).trim();
      return rest ? '[CAL: ' + rest + ']' : '';
    }).trim();
  } else newNote = dateRe.test(n) ? strip(n) : n.trim();
  return {title: newTitle, note: newNote};
}
function serialIn_(title, map) {
  var runs = String(title || '').match(/[A-Za-z]*\d{3,}[A-Za-z0-9]*/g) || [];
  for (var i = 0; i < runs.length; i++) {
    if (map[runs[i]]) return runs[i];
    var dg = runs[i].replace(/\D/g, '');
    if (map[dg]) return dg;
  }
  return '';
}
function saleBrands_(o) {
  var r = {rennerParts: false, rennerHammers: false, abel: false};
  (o ? (o.sale || []).concat(o.admin || []) : []).forEach(function (l) {
    if (/\brenner\b/i.test(l)) {
      var ham = /hammer/i.test(l);
      if (ham) r.rennerHammers = true;
      if (!ham || /\b(parts?|action|components?|whippens?|wippens?|shanks?|jacks?)\b/i.test(l)) r.rennerParts = true;
    }
    if (/\babel\b/i.test(l) && /hammer|light|felt/i.test(l)) r.abel = true;   // Abel makes hammers ("Abel lights")
  });
  return r;
}
// the words that go after the block title, or ''
function saleTitleTag_(evTitle, o) {
  if (!o) return '';
  var b = saleBrands_(o), t = String(evTitle || '');
  if (salePhaseGroup_(t) === 'CAP' && !/renner/i.test(t)) {
    return b.rennerParts && b.rennerHammers ? 'Renner parts + hammers' : b.rennerHammers ? 'Renner hammers' : b.rennerParts ? 'Renner parts' : '';
  }
  if (/\bDHRT\b/.test(t) && !/renner|abel/i.test(t)) {
    return b.rennerHammers && b.abel ? 'Renner or Abel hammers? check' : b.rennerHammers ? 'Renner hammers' : b.abel ? 'Abel hammers' : '';
  }
  return '';
}
// called by saveProposal_ — adds the CAP/PRSB items and records the answered ones
function saleItemsOnSave_(parsed, prevPlan, sameWeek) {
  var props = PropertiesService.getScriptProperties();
  var acks = {};
  try { acks = JSON.parse(props.getProperty(SALE_ACK_PROP) || '{}'); } catch (e) { acks = {}; }
  var bns = Array.isArray(parsed.bottlenecks) ? parsed.bottlenecks : [];
  var key = function (t) { var m = SALE_ITEM_RE.exec(String(t || '')); return m ? m[1] + '|' + m[2] : ''; };
  var have = {};
  bns.forEach(function (b) { var k = key(b && b[0]); if (k) have[k] = 1; });
  // answered = it was in this week's saved plan and a person's save left it out
  var newAck = 0;
  if (sameWeek && prevPlan && Array.isArray(prevPlan.bottlenecks)) {
    prevPlan.bottlenecks.forEach(function (b) {
      var k = key(b && b[0]);
      if (k && !have[k] && !acks[k]) { acks[k] = new Date().toISOString(); newAck++; }
    });
  }
  if (newAck) props.setProperty(SALE_ACK_PROP, JSON.stringify(acks));
  var want = {};   // serial|grp → [who · day]
  var DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  var notes = null;
  (parsed.techs || []).forEach(function (tc) {
    (tc.days || []).forEach(function (blocks, di) {
      (blocks || []).forEach(function (b) {
        var grp = salePhaseGroup_(b && b[3]);
        if (!grp) return;
        if (!notes) { try { notes = saleNotesBySerial_(); } catch (eN) { notes = {}; } }
        var ser = serialIn_(b[3], notes);
        if (!ser) return;
        var k = ser + '|' + grp;
        (want[k] = want[k] || []).push(String(tc.name || '').split(/\s+/)[0] + ' ' + (DAYS[di] || ''));
      });
    });
  });
  var added = 0;
  Object.keys(want).forEach(function (k) {
    if (have[k] || acks[k]) return;
    var ser = k.split('|')[0], grp = k.split('|')[1], o = notes[ser];
    if (!o || !(o.sale.length || o.admin.length)) return;
    var when = want[k].filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', ');
    var body = 'Scheduled this week: ' + when + '. Brigham’s sale notes for this piano:'
      + (o.sale.length ? '\n🏆 On the card: ' + o.sale.map(function (l) { return '\n• ' + l; }).join('') : '')
      + (o.admin.length ? '\n📒 Piano Log admin notes: ' + o.admin.map(function (l) { return '\n• ' + l; }).join('') : '')
      + '\nConfirm what belongs to ' + grp + ' is covered — parts ordered, who does it — or say it does not apply. Once answered this stays closed for this piano’s ' + grp + '.';
    bns.push(['🏆 Sale notes — ' + (o.piano || 'Piano') + ' ' + ser + ' (' + grp + ')', body]);
    added++;
  });
  if (added) parsed.bottlenecks = bns;
  return {added: added, acked: newAck};
}

/* 🔧 Showroom service notes (Mark 12/30): a note typed on the Showroom Tuning
 * Check ("F6 sticks", "middle pedal needs regulating") sat on that sheet and
 * nobody was asked to fix it. Every plan save — the Friday draft included —
 * puts each one under Manager Clarification so Mark can assign someone. An item
 * closes when a person answers or dismisses it, and comes back only if the note
 * changes. Skipped pianos are left out: that note is the reason for the skip. */
var SERVICE_ACK_PROP = 'serviceItemAcks';
var SERVICE_ITEM_RE = /^🔧 Showroom service — /;
function serviceNoteKey_(note) { return String(note || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 120); }
function serviceItemKey_(b) {
  if (!Array.isArray(b) || !SERVICE_ITEM_RE.test(String(b[0] || ''))) return '';
  var m = /“([\s\S]*)”/.exec(String(b[1] || ''));
  return String(b[0]) + '|' + serviceNoteKey_(m ? m[1] : '');
}
// the notes still in force: 30 days, like the sheet itself
function serviceNotes_() {
  var K = 'sb_publishable_MamcjSX0CHTdYlpKDWSkmQ_-nbuQ1z-';
  var r = UrlFetchApp.fetch('https://ismacawxfvvllfinibbf.supabase.co/rest/v1/tuning_check?select=serial,mark,note,marked_by,marked_at&note=neq.&order=marked_at.asc',
    {headers: {apikey: K, Authorization: 'Bearer ' + K}, muteHttpExceptions: true});
  if (r.getResponseCode() !== 200) throw new Error('tuning_check ' + r.getResponseCode());
  var since = Date.now() - 30 * 86400000;
  return JSON.parse(r.getContentText()).filter(function (m) {
    var n = String(m.note || '').trim();
    // "Everything is good on this piano" is not a job
    if (/^(everything|all)\b.{0,20}\b(good|fine|great|ok|okay)\b/i.test(n) && !/\b(but|except|other than|needs?)\b/i.test(n)) return false;
    return m.mark !== 'skip' && n.length >= 3 && Date.parse(m.marked_at) >= since;
  });
}
function serviceItemsOnSave_(parsed, prevPlan, sameWeek) {
  var props = PropertiesService.getScriptProperties();
  var acks = {}, dirty = false;
  try { acks = JSON.parse(props.getProperty(SERVICE_ACK_PROP) || '{}'); } catch (e) { acks = {}; }
  Object.keys(acks).forEach(function (k) {   // an old answer never hides a note from a later walk
    if (!(Date.parse(acks[k]) > Date.now() - 45 * 86400000)) { delete acks[k]; dirty = true; }
  });
  var bns = Array.isArray(parsed.bottlenecks) ? parsed.bottlenecks : [];
  var titles = {};
  bns.forEach(function (b) { if (serviceItemKey_(b)) titles[String(b[0])] = b; });
  // answered = it was in this week's saved plan and a person's save left it out
  var acked = 0;
  if (sameWeek && prevPlan && Array.isArray(prevPlan.bottlenecks)) {
    prevPlan.bottlenecks.forEach(function (b) {
      var k = serviceItemKey_(b);
      if (k && !titles[String(b[0])] && !acks[k]) { acks[k] = new Date().toISOString(); acked++; dirty = true; }
    });
  }
  if (dirty) props.setProperty(SERVICE_ACK_PROP, JSON.stringify(acks));
  var notes = serviceNotes_(), added = 0, updated = 0;
  if (!notes.length) return {added: 0, updated: 0, acked: acked};
  var live = {};
  (JSON.parse(UrlFetchApp.fetch(APP_URL + '/api/data').getContentText()).pianos || []).forEach(function (p) {
    if (p.active && p.serial) live[String(p.serial).trim().toUpperCase()] = p;
  });
  notes.forEach(function (m) {
    var p = live[String(m.serial).trim().toUpperCase()];
    if (!p) return;   // gone from the store since the walk
    var title = '🔧 Showroom service — ' + (String(p.make || '').trim() || 'Piano') + ' ' + p.serial;
    var body = (String(m.marked_by || '').split(' ')[0] || 'Tuning check') + ', '
      + Utilities.formatDate(new Date(m.marked_at), 'America/Denver', 'M/d') + (p.location ? ', spot ' + p.location : '')
      + ': “' + String(m.note).replace(/\s+/g, ' ').trim() + '”'
      + (m.mark === 'tune' ? '\nIt is also waiting for a tuning, so plan this first.' : '')
      + '\nWho should do it, and when?';
    if (acks[title + '|' + serviceNoteKey_(m.note)]) return;
    if (titles[title]) {
      if (serviceItemKey_(titles[title]) !== title + '|' + serviceNoteKey_(m.note)) { titles[title][1] = body; updated++; }
      return;
    }
    bns.push([title, body]);
    added++;
  });
  if (added) parsed.bottlenecks = bns;
  return {added: added, updated: updated, acked: acked};
}

function saleNotesClean_(scope) {
  var PERSONAL = /[\w.+-]+@[\w-]+\.[\w.]+|\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b|\b\d{2,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.' ]{2,30}\s(?:st|street|rd|road|dr|drive|ave|avenue|ln|lane|ct|court|cir|circle|way|blvd|pl|place|trail|hwy)\b/i;
  var MONEY = /\$\s?\d|\b\d[\d,]*\s?(?:dollars|usd)\b|\b(pay|paid|payment|deposit|invoice|price|priced|cost|financ|insurance|refund|balance|owe)/i;
  return String(scope || '').split('\n').map(function (l) { return l.trim(); })
    .filter(function (l) { return /^🏆/.test(l); })
    .map(function (l) { return l.replace(/^🏆\s*/, '').trim(); })
    .filter(function (l) { return l && !/^From .{1,40} sale\b.{0,40}\d/i.test(l); })
    .map(function (l) { return l.replace(/^(Fix requests|Piano note|Service \/ fix requests[^:]*)\s*:\s*/i, '').trim(); })
    .filter(function (l) { return l.length >= 3 && !MONEY.test(l) && !PERSONAL.test(l); })   // the line goes whole or not at all
    .slice(0, 6);
}

function calDescription_(note, calOnly) {
  var s = String(note || '').replace(/\s+/g, ' ').trim();
  s = s.replace(/[\u2019\u2018]/g, "'");               // curly apostrophes → straight, so "Today's list" is recognised
  s = s.replace(/[\u201c\u201d]/g, '"');
  // "Her own next steps, in her words:" / "His stated next steps:" → "Next steps:" (Mark 10/26)
  s = s.replace(/\b(?:his|her|their)\s+(?:own\s+|stated\s+)?next steps(?:,\s*in\s+(?:his|her|their)\s+(?:own\s+)?words)?\s*:/gi, 'Next steps:');
  // [CAL: …] = words a note asked to put on the calendar, copied verbatim by the
  // Planner AI. They go on top untouched and never meet the chatter filter
  // (Walter 10/13: Garrett's "Lupita is still restringing…" was fused into a
  // "NEW per Brigham's note" sentence and dropped).
  var cal = [];
  s = s.replace(/\[\s*CAL\s*:\s*([^\]]*)\]/gi, function (_, t) {
    t = String(t).trim(); if (t && cal.indexOf(t) < 0) cal.push(t); return ' ';
  }).replace(/\s+/g, ' ').trim();
  var calTxt = cal.join('\n').slice(0, 1000);
  // Mark 10/26: the Planner writes each block's calendar text in [CAL: …]
  // (second person, the piano work only) and keeps its reasoning outside it —
  // when a note has the segment, nothing else in it reaches the calendar
  if (calTxt || calOnly) return calTxt;   // calOnly: a plan written to the 10/26 rule — no segment, no description
  // planner metadata inside a job line — "(queue #27, PRSB — Downbearing)" —
  // is dropped on its own so the job itself survives (Walter 10/2: Korban's
  // whole Today's list vanished because "queue #27" read as chatter)
  s = s.replace(/\s*\((?:queue|lane|est\.?|estimated)[^)]*\)/gi, '');
  s = s.replace(/^spot\s+[^·]*·\s*/i, '');           // live spot rides in Location
  // same spot prefix in the other shapes the Planner writes it (Walter 10/16):
  // "spot 88. …", "spot 78 - PROPOSED…", and a phase/title echo in front of it
  // ("Restringing - spot TBD - P.S. Wick 29908. …") — the spot is in Location
  // and the title is the event, so neither belongs in the description
  // (Mark 10/26: a size like 5' 2" stopped the old pattern mid-name and left
  // '" 20772 (Jane Larsen).' on the calendar — the echo now goes to its sentence end)
  s = s.replace(/^[A-Za-z&' ]{2,30} - spot [^.-]{1,16} - .*?(?:[)"\d]|[a-z]{2})\.(?:\s+|$)/, '');
  s = s.replace(/^spot\s+[^.·-]{1,16}(?:\.\s*|\s*-\s*|\s*$)/i, '');
  // "- target completion today" / "- target wrap Tuesday" is the Planner's
  // pacing, not a commitment (rule 9/28): strip the fragment, keep "Day 2 of 2"
  s = s.replace(/\s*[-–—]\s*target (wrap|completion)[^.;]*/gi, '');
  s = s.replace(/·\s*HOLD \(Walter[^)]*\)[^.]*\.?/g, '');
  // split into sentences / clauses; keep the ones that read as instructions
  // sentence split — "8:00 a.m. to 4:00 p.m." and "e.g." are not sentence ends
  var guarded = s.replace(/\b([A-Z])\.([A-Z])\./g, '$1\u0002$2\u0002')   // "P.S. Wick" is not a sentence end
    .replace(/\b([ap])\.m\./gi, '$1\u0002m\u0002').replace(/\be\.g\./gi, 'e\u0002g\u0002').replace(/\bvs\./gi, 'vs\u0002');
  // a quoted phrase is one piece (Mark 10/26: "'Muffler rail clicks. D7 clicks…'"
  // split inside the quote and left "D7 clicks and jack needs adjustment.'." behind)
  guarded = guarded.replace(/(^|[\s(])(['"])([^'"]{2,300}?)\2(?=[\s.,;)]|$)/g, function (m, pre, q, inner) {
    return pre + q + inner.replace(/\./g, '\u0002') + q;
  });
  // a semicolon separates clauses too (Walter 10/16): "The client comes in for
  // a final look; Avery closed the refurb checklist DONE this week" keeps the
  // instruction and drops the reasoning instead of losing both
  // a numbered job list ("Jobs in this block, with deadlines: (1) …", "Open
  // items this week: (1) …") is the tech's actual list: it goes through WHOLE
  // (Walter 10/16 — Korban's buffing list lost two of three jobs because one
  // said "carried from his report" and another "moved to next week")
  function isChatter(t) {
    for (var k = 0; k < CHATTER_RE.length; k++) if (CHATTER_RE[k].test(t)) return true;
    return false;
  }
  // an aside in parentheses that reads as Planner reasoning — "(carried from
  // his 10/15 report)", "(Shifted to 11:45 … rule 9/11 …)" — is dropped on its
  // own, inside a job list or a kept sentence alike (Walter 10/19)
  function dropAsides(t) {
    return String(t).replace(/\s*\(([^()]*)\)/g, function (m, inner) { return isChatter(inner) ? '' : m; })
      .replace(/\s+([.,;])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  }
  var list = '';
  var lm = /\b(Jobs in this block[^:]*:|Open items[^:.]{0,30}:|Today's list:)/i.exec(guarded);
  if (lm) { list = dropAsides(guarded.slice(lm.index).replace(/\u0002/g, '.')).slice(0, 1500); guarded = guarded.slice(0, lm.index); }
  var parts = guarded.replace(/([.!?])\s+/g, '$1\u0001').replace(/\s+·\s+/g, '\u0001').split('\u0001')
    .map(function (x) { return x.replace(/\u0002/g, '.'); })
    .map(function (x) { return x.trim(); }).filter(Boolean);
  var keep = [];
  for (var i = 0; i < parts.length; i++) {
    var t = parts[i];
    // semicolon clauses (Walter 10/16): judged one by one, so "The client
    // comes in for a final look; Avery closed the checklist DONE" keeps the
    // instruction — but when the FIRST clause is chatter the rest are its
    // continuation ("His 10/15 report: cracks shimmed; templates made; …")
    // and the whole sentence goes
    var clauses = t.split(/;\s+/);
    if (clauses.length > 1) {
      if (isChatter(clauses[0])) continue;
      var kc = clauses.filter(function (c) { return !isChatter(c); }).join('; ');
      // a dropped clause inside "( … ; … )" leaves the paren open — cut back to it
      if ((kc.match(/\(/g) || []).length > (kc.match(/\)/g) || []).length) kc = kc.slice(0, kc.lastIndexOf('(')).replace(/[\s,;:-]+$/, '');
      if (kc) keep.push(kc);
      continue;
    }
    if (isChatter(t)) {
      // an instruction hiding inside a chatter sentence: keep the DEADLINE part only
      var m = /\b((?:DEADLINE|Deadline)\s*(?::|by\b)[^.]*\.?)/.exec(t);   // "no DEADLINE line to carry" is not one
      if (m && !/\bno\s+$/i.test(t.slice(0, m.index))) keep.push(m[1].trim());
      continue;
    }
    keep.push(t);
  }
  // a stripped fragment or dropped clause leaves "Day 2" without its period
  keep = keep.map(dropAsides).filter(Boolean).map(function (t) { return /[.!?)]$/.test(t) ? t : t + '.'; });
  var out = keep.join(' ').trim().slice(0, 600);
  if (list) out = out ? out + '\n' + list : list;
  return calTxt && out ? calTxt + '\n' + out : (calTxt || out);
}

// plan day index (0 = Mon … 5 = Sat) a technician never works — Approve skips
// it whatever the plan says. Alex: Mon/Tue/Thu/Fri/Sat (Mark 11/13, 12/4)
var TECH_DAYS_OFF_ = {alex: [2]};
function applySchedule_(req) {
  // Brigham 2026-09-06: three "Apply selected" taps on the phone raced and
  // each read meta before any wrote it, so the week went out 3x for most
  // techs. Serialize applies — the second caller then sees appliedTechs.
  var lock = LockService.getScriptLock();
  try { lock.waitLock(45000); }
  catch (eL) { return {error: 'another apply is still running — wait a minute, reload, and check the calendars before retrying'}; }
  try { return applyScheduleLocked_(req); } finally { lock.releaseLock(); }
}
function applyScheduleLocked_(req) {
  var got = latestProposal_();
  if (!got.ok) return got;
  // selective approve: req.techs = ['Doris', …] applies only those; omitted
  // = every mapped tech. Per-tech idempotency via meta.appliedTechs.
  var only = null;
  if (req.techs && req.techs.length) {
    only = {};
    req.techs.forEach(function (n) { only[String(n).toLowerCase()] = true; });
  }
  // days:[1,2] (Mon=0) limits the apply to those weekdays — used with
  // force:true to re-create days the off-day check wrongly skipped (9/28)
  var onlyDays = Array.isArray(req.days) && req.days.length ? req.days.map(Number) : null;
  var done = {};
  (got.meta.appliedTechs || []).forEach(function (n) { done[String(n).toLowerCase()] = true; });
  if (!only && got.meta.applied && !req.force) {
    return {error: 'already applied ' + got.meta.appliedAt + ' — resend with force:true to re-apply'};
  }
  var plan = got.plan;
  var start = new Date((plan.weekStart || got.meta.weekStart) + 'T12:00:00');
  if (isNaN(start.getTime())) return {error: 'proposal has no weekStart date'};
  var map = techCalMap_();
  var tuneMaster = null;
  try { tuneMaster = calById_(MASTER_TUNING_CAL); } catch (eM) {}
  var qcCal = null;
  try { qcCal = calById_(SERVICE_CAL); } catch (eQ) {}
  // Already-booked guard (Walter 10/5): a tuning the Store Map request form
  // already put on the master calendar for this week is NOT created again,
  // whatever slot the plan drew it in. Korban's week of 10/5 went out with
  // five pianos doubled (and shifted) because Approve never looked. The
  // match is serial + kind — "Tuning" vs "1st/2nd/Chip Tuning" — so a 2nd
  // tuning on Friday still goes out when the first is booked Wednesday.
  var bookedTunes = [];
  try {
    if (tuneMaster) {
      var wk0 = new Date((plan.weekStart || got.meta.weekStart) + 'T00:00:00');
      var wk1 = new Date(wk0); wk1.setDate(wk1.getDate() + 7);
      tuneMaster.getEvents(wk0, wk1).forEach(function (ev) {
        if (ev.isAllDayEvent()) return;
        var gl = [];
        try { gl = ev.getGuestList().map(function (g) { return String(g.getEmail() || '').toLowerCase(); }); } catch (eGl) {}
        bookedTunes.push({key: tuneKey_(ev.getTitle()), when: Utilities.formatDate(ev.getStartTime(), 'America/Denver', 'EEE h:mm a'),
          ev: ev, title: String(ev.getTitle() || ''), start: ev.getStartTime(), end: ev.getEndTime(), guests: gl});
      });
    }
  } catch (eB) { bookedTunes = []; }
  /* Already-booked QCs (Mark 12/26): Approve only checked tunings, so a
   * pre-delivery QC Melissa or Mark had typed onto the QC calendar went out a
   * second time from the plan — week of 12/28: Yamaha 3949471 (Jake 9:30 booked,
   * plan Jake 12:30) and Kimball 485236 (Jake 11:30 booked, plan McKinly 9:30).
   * A delivery / rental QC block is skipped when the QC calendar already holds a
   * QC for that serial from a week before the plan week through its end. Shop
   * "QC & Assembly" work blocks are not checked — they run over several blocks. */
  var bookedQcs = [];
  try {
    if (qcCal) {
      var q0 = new Date((plan.weekStart || got.meta.weekStart) + 'T00:00:00'); q0.setDate(q0.getDate() - 7);
      var q1 = new Date(q0); q1.setDate(q1.getDate() + 14);
      qcCal.getEvents(q0, q1).forEach(function (ev) {
        if (ev.isAllDayEvent()) return;
        var tt = String(ev.getTitle() || '');
        if (!/\bqc\b/i.test(tt)) return;
        bookedQcs.push({title: tt, toks: qcSerialToks_(tt), when: Utilities.formatDate(ev.getStartTime(), 'America/Denver', 'EEE M/d h:mm a')});
      });
    }
  } catch (eQb) { bookedQcs = []; }
  // standing rule (Brigham 2026-08-17): every scheduled piano event carries the
  // piano's CURRENT map spot in the Google event's location field (bare value)
  var spotBySerial = {}, plateBySerial = {}, saleBySerial = {};
  var saleAll = null;   // serial → 🏆 + col AA lines, for the Renner title (Mark 12/1)
  try { saleAll = saleNotesBySerial_(); } catch (eSA) { saleAll = null; }
  try {
    var live = JSON.parse(UrlFetchApp.fetch(APP_URL + '/api/data').getContentText());
    (live.pianos || []).forEach(function (p) {
      if (p.serial && p.location) spotBySerial[String(p.serial)] = String(p.location);
      if (p.serial && p.plateStatus) plateBySerial[String(p.serial)] = String(p.plateStatus).trim();
      var sale = saleNotesClean_(p.scopeNotes);
      if (p.serial && sale.length) saleBySerial[String(p.serial)] = sale;
    });
  } catch (e) { /* no map data — events just go out without locations */ }
  // 🏆 notes from Brigham's sale on the tech's event (Mark 10/22, app request
  // 102126hales62) — the card's reviewed 🏆 Scope of Work lines, e.g. the
  // Labrousse's "be extra careful with the cabinetry… mouse nest under the keys"
  function saleNotesFor_(title) {
    var runs = String(title || '').match(/[A-Za-z]*\d{3,}[A-Za-z0-9]*/g) || [];
    for (var i = 0; i < runs.length; i++) {
      var hit = saleBySerial[runs[i]] || saleBySerial[runs[i].replace(/\D/g, '')];
      if (hit) return hit;
    }
    return [];
  }
  // serials with letters (Kimball D96158, Kohler IJOCG0272, 1803HPCHICK) match
  // whole first (Mark 11/23: Korban's D96158 tuning went out with no spot —
  // the digits-only "96158" never matched); digits-only stays the fallback
  function spotFor_(title) {
    var runs = String(title || '').match(/[A-Za-z]*\d{3,}[A-Za-z0-9]*/g) || [];
    for (var i = 0; i < runs.length; i++) {
      var hit = spotBySerial[runs[i]] || spotBySerial[runs[i].toUpperCase()] || spotBySerial[runs[i].replace(/\D/g, '')];
      if (hit) return hit;
    }
    return '';
  }
  // Plate-ready guard (Walter 10/13, Scheduling Rule 94): a restring block is
  // not created while the card's plate status says the plate is out and not
  // yet refinished — Removed, Plate storage — BEFORE, At Curtis Harper. The
  // draft gave Alex "Steinway 3536 - Restringing" with its plate still in
  // BEFORE storage. AFTER, Back in piano, In piano and untracked go out as usual.
  function plateNotReady_(title) {
    if (!/\brestring|\bstringing\b/i.test(String(title || ''))) return '';
    var runs = String(title || '').match(/[A-Za-z]*\d{3,}[A-Za-z0-9]*/g) || [];
    for (var i = 0; i < runs.length; i++) {
      var st = plateBySerial[runs[i]] || plateBySerial[runs[i].replace(/\D/g, '')];
      if (st && /^(removed|plate storage\s*\W*\s*before|at curtis)/i.test(st)) return st;
    }
    return '';
  }
  var results = [];
  var applied = [];
  // approved time off for the plan week (Mark 10/23) — first name → {day: 'all day' | times}
  var timeOffByTech = {};
  try {
    var toFrom = String(plan.weekStart || got.meta.weekStart || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(toFrom)) {
      var toEnd = new Date(toFrom + 'T12:00:00'); toEnd.setDate(toEnd.getDate() + 6);
      timeOffByTech = approvedTimeOff_(toFrom, Utilities.formatDate(toEnd, 'America/Denver', 'yyyy-MM-dd'));
    }
  } catch (eTO) { timeOffByTech = {}; }
  (plan.techs || []).forEach(function (tch) {
    var key = String(tch.name || '').toLowerCase();
    if (only && !only[key]) return;
    if (done[key] && !req.force) { results.push({tech: tch.name, skipped: 'already applied'}); return; }
    // Brigham 9/14: the Friday draft named "Jake Pulver" / "Hunter Rawlings"
    // (full names, to keep Jake and Jacob apart) while the Tech Calendars tab
    // said "Jake" / "Hunter" — both were silently skipped. Fall back to the
    // first name, then to a map name that is the first word of the plan name.
    var calId = map[key] || map[key.split(/\s+/)[0]]
      || (function () { var hit = Object.keys(map).find(function (k) { return k.split(/\s+/)[0] === key.split(/\s+/)[0]; }); return hit ? map[hit] : ''; })();
    if (!calId) { results.push({tech: tch.name, skipped: 'no calendar mapped'}); return; }
    if (req.markOnly) { applied.push(tch.name); results.push({tech: tch.name, events: 0, marked: true}); return; }
    var cal;
    try { cal = calById_(calId); } catch (e) { cal = null; }   // subscribes if only shared
    if (!cal) { results.push({tech: tch.name, error: 'no access to ' + calId}); return; }
    var made = 0, failed = 0, offDays = [], partialOff = [], tuned = 0, tuneFellBack = 0, fieldHeld = 0, qcRouted = 0, qcFellBack = 0, alreadyBooked = [], movedTunes = [], slotTaken = [];
    // Already-on-the-calendar guard (Walter 10/7): Korban's 3–4 "Vacuum/sweep/mop"
    // came out twice a day for weeks — a standing event on his calendar plus
    // the copy Approve made from the Scheduling Rules. Any block whose title
    // (letters and digits only) and start time match an event already on the
    // tech's calendar that week is skipped and reported; invitations from the
    // in-store / QC calendars count too, since they show on the tech's calendar.
    // Blocks Approve creates are added as it goes, so a plan that lists the
    // same block twice makes it once.
    var onCal = {}, alreadyOn = [], plateHeld = [];
    var calKey_ = function (title, when) {
      return String(calBaseTitle_(title)).toLowerCase().replace(/[^a-z0-9]+/g, '') + '|' + Math.round(when.getTime() / 60000);
    };
    var standing = [];   // the tech's own events that Approve did not make (standing / one-off)
    try {
      var gw0 = new Date((plan.weekStart || got.meta.weekStart) + 'T00:00:00');
      var gw1 = new Date(gw0); gw1.setDate(gw1.getDate() + 7);
      cal.getEvents(gw0, gw1).forEach(function (ev) {
        onCal[calKey_(ev.getTitle(), ev.getStartTime())] = 1;
        var dsc = ''; try { dsc = String(ev.getDescription() || ''); } catch (eD2) {}
        if (!ev.isAllDayEvent() && dsc.indexOf(APPLIED_TAG) < 0) standing.push({s: ev.getStartTime(), e: ev.getEndTime(), t: String(ev.getTitle() || '')});
      });
    } catch (eG) { onCal = {}; standing = []; }
    /* Pre-booked tunings follow the plan (Mark 10/19): a manager's priority
     * list in the Planner outranks what was already on the In Store Tuning
     * calendar, so the plan may place a pre-booked piano in a different slot.
     * Approve used to skip that piano ("already booked") and leave its event
     * where it was — on 10/16 the Lester and the Mason & Hamlin stayed in the
     * slots the plan had given to Steinway 38930 and Kranich & Bach 60534,
     * and Monday/Tuesday 8:00 went out double-booked. Now the existing event
     * is MOVED to the plan's slot first (this tech's own tunings only), and a
     * block whose slot still holds another piano's tuning is skipped and
     * reported as slotTaken instead of being created on top of it. */
    var isMine_ = function (x) { return !x.guests.length || x.guests.indexOf(String(calId).toLowerCase()) >= 0; };
    if (tuneMaster) (tch.days || []).forEach(function (blocks, di) {
      if (onlyDays && onlyDays.indexOf(di) < 0) return;
      (blocks || []).forEach(function (b) {
        if (!b || b[2] !== 'tune' || !planBlockOnCal_(b)) return;
        var t1 = shopClock_(b[0]), t2 = shopClock_(b[1]);
        if (!t1 || !t2) return;
        var d1 = new Date(start); d1.setDate(d1.getDate() + di); d1.setHours(t1.h, t1.min, 0, 0);
        var d2 = new Date(start); d2.setDate(d2.getDate() + di); d2.setHours(t2.h, t2.min, 0, 0);
        var tk = tuneKey_(String(b[3] || ''));
        if (!tk.serial) return;
        var hit = bookedTunes.filter(function (x) { return x.key.serial === tk.serial && x.key.kind === tk.kind && isMine_(x); })[0];
        if (!hit || hit.start.getTime() === d1.getTime()) return;
        // the new slot must be free (Mark 11/2): the move never checked, so the
        // Irmler 63270 was moved onto Wed 9:30 on top of the Schafer #155 Melissa
        // had typed onto the tuning calendar the day before. The event stays
        // where it is and the clash is reported, like a new block's slotTaken.
        var mvClash = bookedTunes.filter(function (x) { return x !== hit && x.start < d2 && x.end > d1 && isMine_(x); })[0];
        if (mvClash) {
          slotTaken.push(Utilities.formatDate(d1, 'America/Denver', 'EEE h:mm a') + ' ' + String(b[3] || '').slice(0, 40)
            + ' — NOT moved there from ' + hit.when + ': the slot holds ' + mvClash.title.slice(0, 50));
          return;
        }
        try {
          var from = hit.when;
          hit.ev.setTime(d1, d2);
          tuneLocSync_(hit.ev, tk.serial);
          hit.start = d1; hit.end = d2; hit.when = Utilities.formatDate(d1, 'America/Denver', 'EEE h:mm a');
          movedTunes.push(tk.serial + ' — moved from ' + from + ' to ' + hit.when + ' to match the plan');
        } catch (eMv) { failed++; }
      });
    });
    (tch.days || []).forEach(function (blocks, di) {
      // Melissa 9/7 (request 090726terry22): the draft put Curtis on
      // Wednesday + Friday although his calendar says "Curtis off Wednesdays
      // and Fridays". The tech's own calendar wins — a day it marks off is
      // skipped and reported, whatever the proposal says.
      if (onlyDays && onlyDays.indexOf(di) < 0) return;
      var dayAt = new Date(start); dayAt.setDate(dayAt.getDate() + di);
      var off = calOffMarker_(cal, dayAt);
      // approved time off (Mark 10/23): an approved whole day off on the Time
      // Off tab skips the day like a calendar off marker; a partial day is
      // reported but still gets its blocks
      var dayYmd = Utilities.formatDate(dayAt, 'America/Denver', 'yyyy-MM-dd');
      var tOff = (timeOffByTech[key.split(/\s+/)[0]] || {})[dayYmd] || '';
      if (!off && tOff === 'all day') off = 'approved time off';
      // standing days a tech never works (Mark 12/4: the plan gave Alex a
      // Wednesday; his "No Wednesdays for Alex" block is noon–4, which the
      // calendar off-marker reads as an afternoon event)
      if (!off && (TECH_DAYS_OFF_[key.split(/\s+/)[0].toLowerCase()] || []).indexOf(di) >= 0) off = 'never works this weekday';
      if (tOff && tOff !== 'all day') partialOff.push({day: Utilities.formatDate(dayAt, 'America/Denver', 'EEE M/d'), times: tOff});
      if (off && (blocks || []).some(planBlockOnCal_)) {
        offDays.push({day: Utilities.formatDate(dayAt, 'America/Denver', 'EEE M/d'), why: off});
        return;
      }
      (blocks || []).forEach(function (b) {
        if (!planBlockOnCal_(b)) { if (b && b[2] !== 'hold') fieldHeld++; return; }   // already on their calendar
        var t1 = shopClock_(b[0]), t2 = shopClock_(b[1]);
        if (!t1 || !t2) { failed++; return; }
        var d1 = new Date(start); d1.setDate(d1.getDate() + di); d1.setHours(t1.h, t1.min, 0, 0);
        var d2 = new Date(start); d2.setDate(d2.getDate() + di); d2.setHours(t2.h, t2.min, 0, 0);
        // the Hardware Buffing Queue ends where a standing event on the tech's
        // own calendar starts (Mark 10/19): Korban's Monday 2:30 "Vacuum
        // maintenance" and every-other-Tuesday 2:30 "BLDG: Exterior check" —
        // so the plan's 11:00–3:00 block never sits on top of them. Only an
        // event starting in the block's last hour trims it: a noon appointment
        // must not erase the afternoon's buffing
        if (/hardware buffing queue/i.test(String(b[3] || ''))) {
          var lastHour = new Date(d2.getTime() - 3600000);
          standing.forEach(function (x) { if (x.s >= lastHour && x.s > d1 && x.s < d2) d2 = new Date(x.s); });
          // 🛠 building maintenance booked before this week was approved (Mark
          // 11/11) sits at the block's start — buffing begins after it (stacked)
          for (var mGuard = 0; mGuard < 8; mGuard++) {
            var mx = standing.filter(function (x) { return /building maintenance/i.test(x.t) && x.s <= d1 && x.e > d1; })[0];
            if (!mx) break;
            d1 = new Date(mx.e);
          }
          if (d1 >= d2) return;   // maintenance fills the whole block
        }
        try {
          var evTitle = String(b[3] || 'Shop work');   // as written — a [CAL: …] in a title stays there (Mark 10/30: Garrett's DHRT titles are on purpose)
          // refurb blocks: "<make> <serial> - Refurb" for every phase (Mark 12/4)
          evTitle = refurbTitle_(evTitle, saleAll ? saleAll[serialIn_(evTitle, saleAll)] : null);
          // delivery / rental QC + tuning: "<piano> - 12/29 Post Sale QC | Pre-Delivery Tuning", no date note (Mark 12/26)
          var dq = deliveryQcTitle_(evTitle, b[4], b[2], saleAll ? saleAll[serialIn_(evTitle, saleAll)] : null);
          evTitle = dq.title;
          var bNote = dq.note;
          var ck = calKey_(evTitle, d1);
          // …or a standing event of the tech's own that starts at the same time
          // and says the same thing in longer / shorter words (Mark 11/2): the plan's
          // "Off - orchestra rehearsal" next to McKinly's own "McKinly Off (Orchestra
          // rehearsal)", and "Vacuum maintenance" next to Korban's "Vacuum
          // maintenance: clean filters, empty buckets" both went out twice — the
          // exact-title match missed them. Containment of 8+ letters, same start.
          var bNorm = String(calBaseTitle_(evTitle)).toLowerCase().replace(/[^a-z0-9]+/g, '');
          var twin = bNorm.length >= 8 && standing.filter(function (x) {
            if (x.s.getTime() !== d1.getTime()) return false;
            var xNorm = String(calBaseTitle_(x.t)).toLowerCase().replace(/[^a-z0-9]+/g, '');
            return xNorm.length >= 8 && (xNorm.indexOf(bNorm) >= 0 || bNorm.indexOf(xNorm) >= 0);
          })[0];
          if (onCal[ck] || twin) {
            alreadyOn.push(Utilities.formatDate(d1, 'America/Denver', 'EEE h:mm a') + ' ' + evTitle.slice(0, 40));
            return;
          }
          var plateSt = plateNotReady_(evTitle);
          if (plateSt) {
            plateHeld.push(Utilities.formatDate(d1, 'America/Denver', 'EEE h:mm a') + ' ' + evTitle.slice(0, 40) + ' (plate: ' + plateSt + ')');
            return;
          }
          // Korban's Hardware Buffing Queue: the calendar text only points to the
          // Store Map Hardware Queue (Mark 12/3: the queue is the one source of
          // truth — no job list, no plan deadlines; urgent work is pinned there)
          var cleanNote = calDescription_(bNote, plan.calNotes === 'cal-only');
          if (/hardware buffing queue/i.test(evTitle)) cleanNote = buffingDesc_();
          var saleLines = /hardware buffing queue/i.test(evTitle) ? [] : saleNotesFor_(evTitle).filter(function (l) {
            return cleanNote.toLowerCase().indexOf(l.toLowerCase().slice(0, 40)) < 0;   // not already in the plan note
          });
          var saleTxt = saleLines.length ? '🏆 From Brigham\'s sale:\n' + saleLines.map(function (l) { return '• ' + l; }).join('\n') + '\n' : '';
          // "Labrousse 15145 - CAP (see notes)" when the sale left notes for the
          // tech (Mark 10/22) — matching ignores the suffix (calBaseTitle_)
          // "(see notes)" whenever the event carries ANY description — a [CAL: …]
          // note or sale lines (Mark 10/30; sale lines only until then). Korban's
          // buffing block is exempt: its description is the standing queue list.
          var hasNotes = !!(saleTxt || (cleanNote && !/hardware buffing queue/i.test(evTitle)));
          // CAP: " – Renner parts/hammers"; DHRT: " – Renner/Abel hammers" (Mark 12/1)
          var brandTag = saleAll ? saleTitleTag_(evTitle, saleAll[serialIn_(evTitle, saleAll)]) : '';
          var seeNotes = hasNotes || /\(see notes\)\s*$/i.test(evTitle);
          var calTitle = String(evTitle).replace(/\s*\(see notes\)\s*$/i, '') + (brandTag ? ' \u2013 ' + brandTag : '') + (seeNotes ? ' (see notes)' : '');
          var opts = {description: (cleanNote ? cleanNote + '\n' : '') + saleTxt
            + 'Applied from the Shop Manager schedule proposal (' + plan.week + ')'};
          var spot = spotFor_(evTitle);
          if (spot) opts.location = spot;
          // BLP protocol (Walter 9/18): an in-store tuning belongs to the
          // "03-In Store Tuning" calendar, with the technician as a GUEST —
          // it reaches their own calendar as an invitation and that calendar
          // stays the organizer. Plan tuning blocks used to be written
          // straight onto the tech's calendar instead, so the record lived in
          // the wrong place. Every block the plan marks 'tune' goes this way
          // (named tunings, bench Chip/1st/2nd tunings, and the OPEN
          // placeholders that hold the slot). Field work is typed 'misc' and
          // is untouched. If the master is unreachable the event still lands
          // on the tech's own calendar rather than being lost.
          // IN STORE only (Walter 9/18). The type marker alone is not proof:
          // the weekly plan is AI-drafted, and a field tuning typed 'tune' by
          // mistake would otherwise land on the customer-facing calendar.
          // Field work is titled "Field: <place> — tuning", so a title that
          // says field never goes to the master whatever its type says.
          // Today McKinly's field tunings are all typed 'misc' and this never
          // fires — it is here so that staying true does not depend on the
          // draft getting the type right every week.
          var isField = /^\s*field\b|\bfield\s*:/i.test(evTitle);
          /* QCs follow the same protocol (Melissa 9/22, 092226terry54): a QC
           * belongs to the "20-QC & Showroom Repairs" calendar with the tech as
           * a GUEST. Apply was writing them straight onto Curtis's own
           * calendar, so #20 — where admins search a serial to see when a
           * piano was last QC'd — never saw planned QCs at all. Every block
           * the plan types 'qc' now goes there; the title already carries the
           * serial, so search-by-serial works on it. */
          var orgCal = (b[2] === 'tune' && !isField) ? tuneMaster
                     : (b[2] === 'qc' && !isField) ? qcCal : null;
          if (orgCal === qcCal && qcCal && /\b(?:pre-delivery|post[- ]sale|rental)\s+qc\s*$/i.test(String(evTitle).replace(/\s*\(see notes\)\s*$/i, ''))) {
            var qSer = tuneKey_(evTitle).serial;
            var qHit = qSer ? bookedQcs.filter(function (x) { return x.toks.indexOf(qSer) >= 0; })[0] : null;
            if (qHit) { alreadyBooked.push(qSer + ' — QC already on the QC calendar ' + qHit.when + ' (' + qHit.title.slice(0, 50) + ')'); return; }
            if (qSer) bookedQcs.push({title: evTitle, toks: [qSer], when: Utilities.formatDate(d1, 'America/Denver', 'EEE M/d h:mm a') + ' (this plan)'});
          }
          if (orgCal === tuneMaster && tuneMaster) {
            var tk = tuneKey_(evTitle);
            var hit = tk.serial ? bookedTunes.filter(function (x) { return x.key.serial === tk.serial && x.key.kind === tk.kind; })[0] : null;
            if (hit) { alreadyBooked.push(tk.serial + ' — already on the tuning calendar ' + hit.when); return; }
            // the slot still holds ANOTHER piano's tuning for this tech — never stack
            var clash = bookedTunes.filter(function (x) { return x.start < d2 && x.end > d1 && isMine_(x); })[0];
            if (clash) {
              slotTaken.push(Utilities.formatDate(d1, 'America/Denver', 'EEE h:mm a') + ' ' + evTitle.slice(0, 40) + ' — slot holds ' + clash.title.slice(0, 50));
              return;
            }
          }
          var placed = false;
          if (orgCal) {
            try {
              opts.guests = calId;
              // no invitation emails (Walter 9/18): applying a week would
              // otherwise send the tech one per block — 10 at once for Korban.
              // Adding the guest still puts the event on their own calendar;
              // it just arrives quietly. Same for QCs.
              opts.sendInvites = false;
              var mk = orgCal.createEvent(calTitle, d1, d2, opts);
              placed = true;
              if (orgCal === tuneMaster) bookedTunes.push({key: tuneKey_(evTitle), when: Utilities.formatDate(d1, 'America/Denver', 'EEE h:mm a'),
                ev: mk, title: evTitle, start: d1, end: d2, guests: [String(calId).toLowerCase()]});
              if (b[2] === 'qc') qcRouted++; else tuned++;
            } catch (eT) { delete opts.guests; delete opts.sendInvites; }
          }
          if (!placed) {
            cal.createEvent(calTitle, d1, d2, opts);
            if (b[2] === 'tune') tuneFellBack++;
            if (b[2] === 'qc') qcFellBack++;
          }
          onCal[ck] = 1;
          made++;
        } catch (e) { failed++; }
      });
    });
    var res = {tech: tch.name, events: made, failed: failed};
    if (alreadyBooked.length) res.alreadyBooked = alreadyBooked;
    if (movedTunes.length) res.movedOnTuningCal = movedTunes;
    if (slotTaken.length) res.slotTaken = slotTaken;
    if (alreadyOn.length) res.alreadyOnCalendar = alreadyOn;
    if (plateHeld.length) res.plateNotReady = plateHeld;
    if (tuned) res.onTuningCal = tuned;
    if (tuneFellBack) res.tuningFellBackToOwnCal = tuneFellBack;
    if (fieldHeld) res.fieldKeptOffCalendar = fieldHeld;
    if (qcRouted) res.onQcCal = qcRouted;
    if (qcFellBack) res.qcFellBackToOwnCal = qcFellBack;
    if (offDays.length) res.offDays = offDays;
    if (partialOff.length) res.partialTimeOff = partialOff;
    results.push(res);
    // a tech whose every event-create failed (e.g. read-only calendar access)
    // must NOT be recorded as applied — that hid Matthew's failure on 8/16
    if (made > 0 || failed === 0) applied.push(tch.name);
  });
  applied.forEach(function (n) { done[String(n).toLowerCase()] = true; });
  got.meta.appliedTechs = (plan.techs || []).map(function (t) { return t.name; })
    .filter(function (n) { return done[String(n).toLowerCase()]; });
  var mappable = (plan.techs || []).filter(function (t) { return map[String(t.name || '').toLowerCase()]; });
  got.meta.applied = mappable.length > 0 && mappable.every(function (t) { return done[String(t.name).toLowerCase()]; });
  got.meta.appliedAt = new Date().toISOString();
  proposalSheet_().getRange(1, 1).setValue(JSON.stringify(got.meta));
  return {ok: true, week: plan.week, results: results, appliedTechs: got.meta.appliedTechs, applied: got.meta.applied};
}

/* 🧹 Schedule apply audit (Brigham 2026-09-06): count the proposal-applied
 * events on every mapped tech calendar for the proposal's week and flag
 * duplicates (same title + start + end). Only events carrying APPLIED_TAG in
 * their description are touched — hand-made calendar entries are ignored.
 * dedupe:true deletes the extras (keeps one per title/start/end). */
var APPLIED_TAG = 'Applied from the Shop Manager schedule proposal';
/* serial + kind of a tuning event title, for the already-booked guard:
 * "Tuning: 1893 Steinway Upright … #76197 — Korban" → {76197, tuning};
 * "Kohler & Campbell IJRIG0092 — Tuning" → {IJRIG0092, tuning};
 * "Steinway 76197 — 2nd Tuning" → {76197, 2nd}. */
// the serial-like words of a QC calendar title, upper-cased ("#3949471", "SN 583056", "R14976")
function qcSerialToks_(title) {
  return (String(title || '').match(/[A-Za-z]*\d{3,}[A-Za-z0-9]*/g) || []).map(function (w) { return w.toUpperCase(); })
    .filter(function (w) { return !/^(18|19|20)\d\d$/.test(w); });
}
function tuneKey_(title) {
  var t = String(title || '');
  var kindM = /\b(chip|1st|2nd)\s+tuning/i.exec(t);
  var kind = kindM ? kindM[1].toLowerCase() : 'tuning';
  var serial = '';
  var hash = /#([A-Za-z0-9\/-]{3,})/.exec(t);
  if (hash) serial = hash[1];
  else {
    var head = t.split(/\s[—–-]\s/)[0];
    var toks = head.replace(/[(),:]/g, ' ').split(/\s+/).filter(function (w) {
      return w.length >= 3 && /\d/.test(w) && !/["']/.test(w) && !/^(18|19|20)\d\d$/.test(w);
    });
    if (toks.length) serial = toks[toks.length - 1];
  }
  return {serial: serial.toUpperCase(), kind: kind};
}
/* Is this day marked OFF on the tech's own calendar? Looks for an event
 * whose title says so ("Curtis off Wednesdays and Fridays", "PTO", "out
 * sick", "vacation", holidays…) — any length, all-day or not. Returns the
 * event title (the reason to show) or ''. */
var OFF_TITLE_RE = /\b(off|out|pto|vacation|vacay|sick|holiday|day off|no work|not (?:in|working)|unavailable|labor day|memorial day|thanksgiving|christmas|new year)\b/i;
// work that merely contains "off"/"out": drop-offs, pickups, deliveries, tunings
var NOT_OFF_RE = /\b(drop[- ]?off|pick[- ]?up|deliver(?:y|ies)?|moving|move|tuning|off[- ]?site|check[- ]?out|sign[- ]?off|kick[- ]?off)\b/i;
function calOffMarker_(cal, day) {
  // 🏬 shop closed that day (Mark 12/16) — off for everyone, whatever the calendar says
  try { var closed = shopClosed_(Utilities.formatDate(day, 'America/Denver', 'yyyy-MM-dd')); if (closed) return 'Shop closed — ' + closed; } catch (eC) {}
  try {
    var evs = cal.getEventsForDay(day);
    for (var i = 0; i < evs.length; i++) {
      var t = String(evs[i].getTitle() || '');
      // "Applied…" blocks from an earlier proposal are work, never an off marker
      var d = ''; try { d = String(evs[i].getDescription() || ''); } catch (e1) {}
      if (d.indexOf(APPLIED_TAG) >= 0) continue;
      // the "<Name> out" events approved time off puts on calendars (Mark 11/23):
      // Approve reads the Time Off tab itself (no times = whole day, any times =
      // partial), so the calendar copy never decides — "McKinly out (Get off at
      // 4pm)" and "Mark out (Noon-4)" had wiped whole days
      if (d.indexOf('Approved time off (') === 0) continue;
      if (NOT_OFF_RE.test(t)) continue;
      // "Dentist — out 1-3pm": a stated time range is a partial absence, not a day off
      // ("Mark out (Noon-4)" too — Mark 11/23: a noon start wasn't read as a range and his 8–12 was skipped)
      if (/(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon)\s*(?:[-–—]|to)\s*(?:\d{1,2}|noon)/i.test(t)) continue;
      // A TIMED event is only a day off if it covers the working day: an
      // all-day marker, or one that starts by mid-morning and runs 4+ hours.
      // "McKinly Off (Orchestra rehearsal)" 5–6 PM and "McKinly Off" 4:30 PM
      // blanked his Tue/Wed shop afternoons on 9/28 (Walter) — those are
      // evening absences, not days off.
      try {
        if (!evs[i].isAllDayEvent()) {
          var st = evs[i].getStartTime(), en = evs[i].getEndTime();
          var startH = Number(Utilities.formatDate(st, 'America/Denver', 'H')) + Number(Utilities.formatDate(st, 'America/Denver', 'm')) / 60;
          var hours = (en - st) / 3600000;
          if (startH >= 12 || hours < 4) continue;
        }
      } catch (e2) {}
      if (OFF_TITLE_RE.test(t)) return t.trim();
    }
  } catch (e) { /* calendar unreadable — don't block the apply */ }
  return '';
}
/* Standing scheduling rules — the "Scheduling Rules" tab every weekly draft
 * (and the Planner's Claude revision) reads. Managers add one directly. */
function schedRulesSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Scheduling Rules');
  if (!sh) {
    sh = ss.insertSheet('Scheduling Rules', ss.getSheets().length);
    sh.getRange(1, 1, 1, 3).setValues([['When', 'Rule', 'By']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
/* Change the date on ONE Activity Log line (Mark 11/20). Owners and shop
 * managers only (Google sign-in). The line must still read exactly what the
 * caller saw (action, piano, start of details), so a shifted sheet can never
 * re-date a different line. The correction itself is logged as a new line. */
/* fix a MISTAKEN phase change in place (Mark 12/4: Doris moved Lester 39753
 * Refinishing → Restringing by mistake; it was restrung months ago and really
 * went to QC & Assembly). Rewrites the piano's latest "Phase change" log line
 * to "<from> → <phase>" (its time stays, so phase spans read as if the move
 * had been right) and sets the card's phase cell directly — no new Phase
 * change line, none of setphase's side effects (no texts, client email, plate
 * rule). Guarded: that line must read exactly req.expect and end in the
 * card's current phase. Audit line "Phase corrected". dryrun previews. */
/* 🚀 RUSH FEE (Mark 12/15, Steinway 37055): a piano whose client paid a rush fee
 * goes right after the hand-pinned ⭐ top priorities in every queue — Korban's
 * hardware queue and plate screws, the Shop Queue, his tuning slots, the
 * Planner — and leads both morning briefs, until it is delivered. The Piano
 * Log column RUSH FEE holds "yyyy-MM-dd by <name>" (blank = no rush); the date
 * orders two rushes, oldest first. Set from the card by owners / managers.
 * req: {serial, row?, on: true|false} */
// owners, managers and admins (Mark 12/15) — the same people the Map's queue editors list allows
var RUSH_ADMIN_EMAILS = ['melissa@brighamlarsonpianos.com', 'alisa@brighamlarsonpianos.com', 'walter@brighamlarsonpianos.com'];
function rushEditor_(g) {
  if (timelogAdmin_(g) || payrollAdmin_(g) || settingsAdmin_(g)) return true;
  return !!(g && g.email && RUSH_ADMIN_EMAILS.indexOf(String(g.email).toLowerCase()) >= 0);
}
function setRush_(req, who) {
  if (!rushEditor_(req._g)) return {error: 'Only owners, managers and admins can set a rush fee (Google sign-in required).'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0], col = -1;
  for (var c = 0; c < hdr.length; c++) { if (String(hdr[c] || '').trim().toUpperCase() === 'RUSH FEE') { col = c + 1; break; } }
  if (col < 0) {
    if (!req.on) return {ok: true, row: found.row, summary: found.summary, value: ''};
    sh.getRange(2, last + 1).setValue('RUSH FEE');
    col = last + 1;
  }
  var cur = String(sh.getRange(found.row, col).getValue() || '').trim();
  var curYes = !!cur && !/^no\b/i.test(cur), curNo = /^no\b/i.test(cur);
  // already on: keep its first date (it orders the rushes)
  if (req.on && curYes) return {ok: true, already: true, row: found.row, summary: found.summary, value: cur};
  if (!req.on && curNo) return {ok: true, already: true, row: found.row, summary: found.summary, value: ''};
  // No is written as "No by <name>" (Mark 12/15) so the Piano Log's own RUSH
  // wording (OWNER / IMPORTANT NOTES) can't switch it back on
  var by = String(who || '').replace(/\s*<.*$/, '').trim();
  var val = req.on ? Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd') + ' by ' + by : 'No by ' + by;
  sh.getRange(found.row, col).setValue(val);
  logAct_(who, req.on ? 'Rush fee on' : 'Rush fee off', found.summary || req.serial, val);
  return {ok: true, row: found.row, summary: found.summary, value: req.on ? val : '', cell: val};
}
// same rule as the parser's rushValue (pianolog-parse.cjs): the RUSH FEE cell
// wins ("No …" = no); blank → the office's RUSH wording in OWNER / IMPORTANT NOTES
function rushValue_(cell, owner, imp) {
  var c = String(cell || '').trim();
  if (/^no\b/i.test(c)) return '';
  if (c) return c;
  var ts = [String(owner || ''), String(imp || '')];
  for (var i = 0; i < ts.length; i++) {
    var t = ts[i];
    if (!/\brush\b/i.test(t) || /\bno\s+rush\b|\bnot\s+(a\s+)?rush\b/i.test(t)) continue;
    var m = /(?:[A-Z0-9][A-Z0-9 \/&✓-]*)?\bRUSH\b[A-Z0-9 \/&✓-]*/.exec(t);
    return 'Piano Log: ' + (m ? m[0] : 'rush').replace(/\s+[A-Z]$/, '').replace(/\s+/g, ' ').trim().slice(0, 50);
  }
  return '';
}
// "rush since 12/15" or "rush fee in the Piano Log" (briefs)
function rushSinceTxt_(p) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String((p && p.rush) || ''));
  return m ? 'rush since ' + Number(m[2]) + '/' + Number(m[3]) : 'rush fee in the Piano Log';
}
// a rush counts until the piano is delivered (rows below the SOLD divider are inactive)
function rushActive_(p) {
  return !!p && !!String(p.rush || '').trim() && p.active !== false
    && !/^delivered$/i.test(String(p.phase || '').trim());
}
// the piano's rush, read straight from the sheet (tuning bookings): RUSH FEE
// cell, else OWNER (col B) / IMPORTANT NOTES wording
function rushCell_(sh, row) {
  try {
    var last = sh.getLastColumn();
    var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
    var vals = sh.getRange(row, 1, 1, last).getValues()[0];
    var cell = '', imp = '';
    for (var c = 0; c < hdr.length; c++) {
      var h = String(hdr[c] || '').trim().toUpperCase();
      if (h === 'RUSH FEE') cell = vals[c];
      else if (h === 'IMPORTANT NOTES' || h === 'IMPORTANT NOTE') imp = vals[c];
    }
    return rushValue_(cell, vals[1], imp);
  } catch (eR) {}
  return '';
}

function phaseFix_(req, who) {
  var g = req._g;
  if (!timelogAdmin_(g)) return {error: 'Only owners and the shop managers can correct a phase change (Google sign-in required).'};
  var phase = String(req.phase || '').trim();
  if (PHASE_VALUES.indexOf(phase) < 0) return {error: 'unknown phase: ' + phase};
  var expect = String(req.expect || '').trim();
  if (!expect) return {error: 'expect (the log line as it reads now) is required'};
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var sh = pianoSheet_(ss);
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var col = phaseCol_(sh);
  var cur = String(sh.getRange(found.row, col).getValue() || '').trim();
  var log = ss.getSheetByName('ACTIVITY LOG');
  var last = log.getLastRow(), from = Math.max(2, last - 4000);
  var vals = log.getRange(from, 1, last - from + 1, 5).getValues();
  var hit = -1;
  for (var i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][2]) === 'Phase change' && String(vals[i][3]) === found.summary) { hit = i; break; }
  }
  if (hit < 0) return {error: 'no Phase change line found for ' + found.summary};
  var det = String(vals[hit][4]);
  if (det !== expect) return {error: 'the latest phase change reads "' + det + '", not "' + expect + '" — nothing changed'};
  var m = /^(.*?)\s*→\s*(.*)$/.exec(det);
  if (!m || m[2].trim() !== cur) return {error: 'that line ends in "' + (m ? m[2].trim() : det) + '" but the card is in ' + cur + ' — nothing changed'};
  var now = m[1].trim() + ' → ' + phase;
  var logRow = from + hit;
  var when = vals[hit][0] instanceof Date ? Utilities.formatDate(vals[hit][0], 'America/Denver', 'M/d/yyyy h:mm a') : String(vals[hit][0]);
  if (req.dryrun) return {ok: true, dryrun: true, row: found.row, summary: found.summary, logRow: logRow, when: when, was: det, now: now, phaseNow: cur};
  sh.getRange(found.row, col).setValue(phase);
  log.getRange(logRow, 5).setValue(now);
  logAct_((g && (g.name || g.email)) || who, 'Phase corrected', found.summary,
    'phase change of ' + when + ' was "' + det + '" (mistake) → now "' + now + '"; card set to ' + phase
    + (req.reason ? ' — ' + String(req.reason).slice(0, 160) : ''));
  return {ok: true, row: found.row, summary: found.summary, logRow: logRow, when: when, was: det, now: now, phase: phase};
}
function actLogDate_(req, who) {
  var g = req._g;
  if (!timelogAdmin_(g)) return {error: 'Only owners and the shop managers can correct Activity Log dates (Google sign-in required).'};
  var sh = SpreadsheetApp.openById(PIANO_LOG_ID).getSheetByName('ACTIVITY LOG');
  var row = Number(req.row);
  if (!sh || !(row >= 2) || row > sh.getLastRow()) return {error: 'bad log row'};
  var v = sh.getRange(row, 1, 1, 5).getValues()[0];
  if (String(v[2]) !== String(req.expectAction || '') || String(v[3]) !== String(req.expectPiano || '')
      || String(v[4]).indexOf(String(req.expectDetail || '')) !== 0 || !String(req.expectDetail || '')) {
    return {error: 'that log line changed — reload and try again', saw: [String(v[2]), String(v[3]), String(v[4]).slice(0, 60)]};
  }
  var when = new Date(String(req.when || ''));
  if (isNaN(when.getTime())) return {error: 'bad date: ' + req.when};
  var fmt = function (d) { return d instanceof Date ? Utilities.formatDate(d, 'America/Denver', 'M/d/yyyy h:mm a') : String(d); };
  var was = v[0];
  sh.getRange(row, 1).setValue(when);
  logAct_((g && (g.name || g.email)) || who, 'Activity Log date corrected', String(v[3]),
    String(v[2]) + ' ' + String(v[4]).slice(0, 60) + ': ' + fmt(was) + ' → ' + fmt(when) + (req.reason ? ' — ' + String(req.reason).slice(0, 160) : ''));
  return {ok: true, row: row, was: fmt(was), now: fmt(when)};
}
function addSchedRule_(req, who) {
  var g = req._g;
  if (!timelogAdmin_(g)) return {error: 'Only owners and the shop managers can add scheduling rules (Google sign-in required).'};
  // 1000 not 400 (Walter 10/14): Korban's tuning-slot rule was cut off mid-word
  var rule = String(req.rule || '').trim().slice(0, 1000);
  if (!rule && !req.deleteRow) return {error: 'write the rule first'};
  var sh = schedRulesSheet_();
  // deleteRow (Mark 10/30): retire one rule for good — same `expect` guard as
  // replaceRow, so a stale page can never delete a different rule
  if (req.deleteRow) {
    var dr = Number(req.deleteRow);
    if (!(dr >= 2) || dr > sh.getLastRow()) return {error: 'bad rule row'};
    var dRule = String(sh.getRange(dr, 2).getValue() || '');
    var dExp = String(req.expect || '').trim();
    if (!dExp || dRule.indexOf(dExp) !== 0) return {error: 'that rule row changed — reload and try again'};
    sh.deleteRow(dr);
    return {ok: true, deleted: dr, was: dRule.slice(0, 120), rules: sh.getLastRow() - 1};
  }
  // replaceRow: rewrite one rule in place — only while that row still starts
  // with `expect`, so a stale page can never overwrite a different rule
  if (req.replaceRow) {
    var rr = Number(req.replaceRow);
    if (!(rr >= 2) || rr > sh.getLastRow()) return {error: 'bad rule row'};
    var curRule = String(sh.getRange(rr, 2).getValue() || '');
    var exp = String(req.expect || '').trim();
    if (!exp || curRule.indexOf(exp) !== 0) return {error: 'that rule row changed — reload and try again'};
    sh.getRange(rr, 1, 1, 3).setValues([[Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yy h:mm a'), rule, String((g && (g.name || g.email)) || who || '')]]);
    return {ok: true, rule: rule, replaced: rr, rules: sh.getLastRow() - 1};
  }
  sh.appendRow([Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yy h:mm a'), rule, String((g && (g.name || g.email)) || who || '')]);
  return {ok: true, rule: rule, rules: sh.getLastRow() - 1};
}
function scheduleCheck_(req) {
  var got = latestProposal_();
  if (!got.ok) return got;
  var plan = got.plan;
  var weekStart = plan.weekStart || got.meta.weekStart;
  var start = new Date(weekStart + 'T00:00:00');
  if (isNaN(start.getTime())) return {error: 'proposal has no weekStart date'};
  // Mon 00:00 -> Sun 00:00: Alex works Saturdays (his Saturday blocks were
  // left out of the count, so he always showed one short — Mark 12/7)
  var end = new Date(start); end.setDate(end.getDate() + 6);
  var map = techCalMap_();
  var doDelete = !!(req && req.dedupe);
  // purge (Brigham 9/14): delete EVERY proposal-applied event of the week so
  // a wrong plan can be replaced — hand-made calendar entries untouched
  var doPurge = !!(req && req.purge);
  var techs = [], dupExtra = 0, removed = 0;
  // Tagged tuning events sit on the In Store Tuning calendar with the tech as
  // a guest, so a scan of the tech's OWN calendar alone would under-count them
  // and a purge would leave them behind. Read the master once and index by
  // guest (Walter 9/18).
  var masterByGuest = {};
  // tagged events on the organizer calendars — In Store Tuning AND QC &
  // Showroom Repairs — indexed by guest (Walter 9/18, 9/23)
  [MASTER_TUNING_CAL, SERVICE_CAL].forEach(function (orgId) {
  try {
    var mCal = calById_(orgId);
    if (mCal) {
      mCal.getEvents(start, end).forEach(function (ev) {
        var desc = '';
        try { desc = String(ev.getDescription() || ''); } catch (eD) {}
        if (desc.indexOf(APPLIED_TAG) < 0) return;
        var gs = [];
        try { gs = ev.getGuestList(); } catch (eG) {}
        gs.forEach(function (g) {
          var em = String(g.getEmail() || '').toLowerCase();
          if (!em) return;
          (masterByGuest[em] = masterByGuest[em] || []).push(ev);
        });
      });
    }
  } catch (eMS) { /* that calendar unreadable — fall back to tech calendars only */ }
  });
  (plan.techs || []).forEach(function (tch) {
    var key = String(tch.name || '').toLowerCase();
    var row = {tech: tch.name, planned: 0, applied: 0, unique: 0, extra: 0, removed: 0, events: []};
    (tch.days || []).forEach(function (blocks) {
      (blocks || []).forEach(function (b) { if (planBlockOnCal_(b)) row.planned++; });
    });
    var calId = map[key];
    if (!calId) { row.skipped = 'no calendar mapped'; techs.push(row); return; }
    var cal = null;
    try { cal = calById_(calId); } catch (e1) {}
    if (!cal) { row.error = 'no access to ' + calId; techs.push(row); return; }
    var evs = [];
    try { evs = cal.getEvents(start, end); } catch (e2) { row.error = String(e2); techs.push(row); return; }
    var fromMaster = masterByGuest[String(calId).toLowerCase()] || [];
    if (fromMaster.length) { evs = evs.concat(fromMaster); row.onTuningCal = fromMaster.length; }
    var seen = {};
    // ONE event seen twice is not a duplicate (Mark 12/7): a QC or in-store
    // tuning lives on the QC / In Store Tuning calendar with the tech as a
    // guest, so it shows up both as the invitation on the tech's own calendar
    // and as the original on the organizer calendar. The check counted both,
    // and "Remove duplicates" on 12/6 deleted Curtis's three 189150 QC blocks
    // and Garrett's Schafer 23910 chip tuning outright. Both copies share the
    // event's id (iCalUID), so each id is counted once; real duplicates are
    // separate events with their own ids and are still caught.
    var seenId = {};
    evs.forEach(function (ev) {
      var desc = '';
      try { desc = String(ev.getDescription() || ''); } catch (e3) {}
      if (desc.indexOf(APPLIED_TAG) < 0) return;
      var evId = '';
      try { evId = String(ev.getId() || ''); } catch (eId) {}
      if (evId) {
        var idKey = evId + '|' + ev.getStartTime().getTime();   // recurring copies share an id, not a start
        if (seenId[idKey]) return;
        seenId[idKey] = true;
      }
      row.applied++;
      var k = calBaseTitle_(ev.getTitle()) + '|' + ev.getStartTime().getTime() + '|' + ev.getEndTime().getTime();
      // every tagged event, so a planned-vs-on-calendar mismatch is explainable
      // (Mark showed 7 vs 6 on 9/6 with counts alone)
      row.events.push({title: String(ev.getTitle() || ''),
        start: Utilities.formatDate(ev.getStartTime(), 'America/Denver', 'EEE M/d h:mm a'),
        end: Utilities.formatDate(ev.getEndTime(), 'America/Denver', 'h:mm a'),
        dup: !!seen[k]});
      if (doPurge) { try { ev.deleteEvent(); row.removed++; } catch (e5) {} }
      if (!seen[k]) { seen[k] = true; row.unique++; return; }
      row.extra++;
      if (doDelete && !doPurge) { try { ev.deleteEvent(); row.removed++; } catch (e4) {} }
    });
    dupExtra += row.extra; removed += row.removed;
    techs.push(row);
  });
  if (doPurge && removed > 0) {
    // the calendars no longer carry this plan — let the next Apply through
    try { got.meta.applied = false; got.meta.appliedTechs = []; got.meta.purgedAt = new Date().toISOString();
          proposalSheet_().getRange(1, 1).setValue(JSON.stringify(got.meta)); } catch (e6) {}
  }
  return {ok: true, week: plan.week, weekStart: weekStart, dedupe: doDelete, purge: doPurge,
          duplicates: dupExtra, removed: removed, techs: techs};
}

/* Tech Calendars upsert (Brigham 2026-09-06: Ricardo had no row, so his
 * approved week was skipped). PIN-gated; {tech, calendarId} — blank
 * calendarId keeps the row but disables applies for that tech. */
function setTechCal_(req) {
  var name = String(req.tech || '').trim();
  var id = String(req.calendarId || '').trim();
  if (!name) return {error: 'tech name required'};
  if (id && !/^[^@\s]+@[^@\s]+$/.test(id)) return {error: 'calendarId must be an email-style calendar id'};
  techCalMap_();   // ensures the tab exists
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(TECH_CAL_TAB);
  var vals = sh.getDataRange().getValues();
  var prev = '', rowNo = 0;
  for (var i = 1; i < vals.length; i++) {
    if (String(vals[i][0] || '').trim().toLowerCase() === name.toLowerCase()) { rowNo = i + 1; prev = String(vals[i][1] || ''); break; }
  }
  if (rowNo) sh.getRange(rowNo, 2).setValue(id);
  else { sh.appendRow([name, id]); rowNo = sh.getLastRow(); }
  var access = null;
  if (id) { try { access = !!calById_(id); } catch (e) { access = false; } }
  return {ok: true, tech: name, calendarId: id, previous: prev, row: rowNo, calendarReachable: access};
}

/* ---- the briefing itself ---- */
/* ---------- Morning Standup (8AM) — celebration + culture block ---------- */
var SM_SAFETY_TIPS = [
  'Lifting a grand? Never alone — three points of contact on the skid board, and clear the path first.',
  'Tilters and dollies: check straps for fraying before the first move of the day, not after.',
  'Lacquer and finishing areas: respirators on, and check the spray booth exhaust is running before the gun.',
  'String replacement: eye protection ALWAYS — a breaking bass string carries real force.',
  'Keep walkways between map spots clear — a dolly path blocked by a bench is how toes get broken.',
  'Sanding and buffing: dust masks on, and vacuum the station at the end of the shift, not "later".',
  'Soldering and hot tools: unplug at the outlet when you step away, even "just for a minute".',
  'Cabinet parts on high shelves: heavy pieces live at waist height — never above shoulder level.',
  'Extension cords: fully unrolled before load, out of walk paths, and never daisy-chained.',
  'Chemical strippers: gloves, ventilation, and label every transfer container the moment you pour.',
  'Ladders: 3 points of contact, never the top step, and a spotter for anything over 8 feet.',
  'Pinblock and plate work: crane straps rated and inspected — a plate drop is unforgiving.',
  'Blades and chisels: sharpen at the bench, cap or sheath before they go in the apron.',
  'End of day: hot rags from oil finishing go in the metal can with water — spontaneous combustion is real.'
];
var SM_STANDARDS = [
  'Every piano leaves cleaner than it arrived — wipe your station and the piano before you clock out of it.',
  'Photograph before you disassemble. Future-you (and the client) will thank you.',
  'If you touch it, log it — the Work Clock and activity log are how we prove our craftsmanship story.',
  'Client parts are sacred: label, bag, and shelf every screw the same day it comes off.',
  'A phase isn’t done until the checklist says it’s done — no verbal "basically finished".',
  'See something drifting on another bench? Say something kindly, today, not at the deadline.',
  'The queue order is a promise to clients — jumping it needs a manager’s yes, every time.',
  'Tools back on the shadow board before lunch and before close — hunting tools is stolen shop time.',
  'When in doubt on a call (finish level, part choice), stop and ask — rework costs triple.',
  'Write notes a stranger could follow — the next tech on this piano might not be you.',
  'Under-promise, over-deliver: pad the estimate, beat the date.',
  'Treat every walk-through like the client is watching — because on delivery day, they are.',
  'A near-miss is a report, not a story for later — we fix hazards the day we meet them.',
  'Celebrate finished work out loud — a piano leaving the shop is why we’re all here.'
];
function smParseMonthDay_(s) {
  var m = /^(\d{1,2})\s*[\/\-]\s*(\d{1,2})/.exec(String(s || '').trim());
  if (!m) return null;
  var mo = +m[1], d = +m[2];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  var yr = /[\/\-](\d{2,4})\s*$/.exec(String(s).trim().slice(m[0].length));
  var y = yr ? +yr[1] : null;
  if (y !== null && y < 100) y += (y > 30 ? 1900 : 2000);
  return {mo: mo, d: d, y: y};
}
function smStandup_(pianos, R) {
  var S = {bdays: [], annivs: [], newFaces: [], delivered: [], teamwork: [],
           champ: null, personalBests: [], safety: '', standard: '', focus: [], notes: [], dbg: []};
  // anchor every date window on the brief's own date, so an evening send
  // celebrates the birthdays of the morning it's prepping for
  var now = (R && R.refDate) ? R.refDate : new Date();
  var doy = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
  S.safety = SM_SAFETY_TIPS[doy % SM_SAFETY_TIPS.length];
  S.standard = SM_STANDARDS[doy % SM_STANDARDS.length];

  // birthdays + work anniversaries + new team members (Current Team sheet;
  // only first name, position, and the dates below ever leave this function)
  try {
    var ts = SpreadsheetApp.openById('1j1FP78rRj1jrl2z-_vIg95kN3GuG8TI4dpOheSnIoPc')
      .getSheetByName('Current Team');
    var tv = ts.getRange(2, 1, Math.max(1, ts.getLastRow() - 1), 25).getValues();
    var win = [];   // today + next 6 days as {mo, d, off}
    for (var o = 0; o < 7; o++) {
      var dt = new Date(now.getTime() + o * 86400000);
      win.push({mo: dt.getMonth() + 1, d: dt.getDate(), off: o});
    }
    // anniversaries are rarer than birthdays — a 7-day window sits empty most
    // mornings, so give them a full month of runway to always have a spot
    var winAnniv = [];
    for (var o2 = 0; o2 < 30; o2++) {
      var dt2 = new Date(now.getTime() + o2 * 86400000);
      winAnniv.push({mo: dt2.getMonth() + 1, d: dt2.getDate(), off: o2});
    }
    function inWinArr(md, arr) {
      if (!md) return null;
      for (var wI = 0; wI < arr.length; wI++) {
        if (arr[wI].mo === md.mo && arr[wI].d === md.d) return arr[wI].off;
      }
      return null;
    }
    function inWin(md) { return inWinArr(md, win); }
    function when(off) { return off === 0 ? 'TODAY 🎉' : off === 1 ? 'tomorrow'
      : Utilities.formatDate(new Date(now.getTime() + off * 86400000), 'America/Denver', 'EEEE M/d'); }
    for (var i = 0; i < tv.length; i++) {
      var first = String(tv[i][0] || '').trim(), last = String(tv[i][1] || '').trim();
      if (!first) continue;
      var pos = String(tv[i][3] || '').trim();
      // birthdate cells arrive as Date objects when the cell is date-formatted,
      // as strings otherwise — and a year the sheet invented (e.g. "10/27"
      // parsing to the current year) is not a real birth year
      var bdRaw = tv[i][24];
      var bd = (bdRaw instanceof Date)
        ? {mo: bdRaw.getMonth() + 1, d: bdRaw.getDate(),
           y: (bdRaw.getFullYear() > 1930 && bdRaw.getFullYear() <= now.getFullYear() - 8)
              ? bdRaw.getFullYear() : null}
        : smParseMonthDay_(bdRaw);
      var off1 = inWin(bd);
      if (off1 !== null) {
        var age = bd.y ? (now.getFullYear() - bd.y) : null;
        S.bdays.push({name: first + ' ' + last, when: when(off1), off: off1,
                      age: age && age > 10 && age < 90 ? age : null});
      }
      var st = tv[i][6];
      var sd = (st instanceof Date) ? {mo: st.getMonth() + 1, d: st.getDate(), y: st.getFullYear()}
                                    : smParseMonthDay_(st);
      if (sd && sd.y) {
        var off2 = inWinArr(sd, winAnniv);
        var yrs = now.getFullYear() - sd.y;
        if (off2 !== null && yrs >= 1) {
          S.annivs.push({name: first + ' ' + last, when: when(off2), off: off2, years: yrs, pos: pos});
        }
        var stDate = new Date(sd.y, sd.mo - 1, sd.d);
        var daysHere = Math.floor((now - stDate) / 86400000);
        if (daysHere >= 0 && daysHere <= 21) {
          S.newFaces.push({name: first + ' ' + last, pos: pos, days: daysHere});
        }
      }
    }
    S.bdays.sort(function (a, b) { return a.off - b.off; });
    S.annivs.sort(function (a, b) { return a.off - b.off; });
  } catch (e) { S.dbg.push(String(e)); }

  // pianos delivered / completed yesterday — from the activity log
  try {
    (R.activity.phases || []).forEach(function (a) {
      if (/deliver/i.test(String(a.detail || ''))) {
        S.delivered.push({piano: a.piano, who: a.who});
      }
    });
  } catch (e) { S.dbg.push(String(e)); }

  // teamwork: for pianos delivered yesterday or moving today, everyone who
  // ever clocked time on them — "these N techs built this"
  try {
    var tl = timeLogRows_(240).rows || [];
    var bySerial = {};
    tl.forEach(function (r0) {
      if (!r0.serial) return;
      (bySerial[r0.serial] = bySerial[r0.serial] || {}).x = 1;
      bySerial[r0.serial][r0.tech] = true;
    });
    var outbound = {};
    S.delivered.forEach(function (d) { outbound[d.piano] = 'delivered yesterday'; });
    (R.moves || []).forEach(function (e0) {
      var s1 = String(e0.serial || e0.summary || '');
      if (s1) outbound[s1] = 'moving today';
    });
    for (var key in outbound) {
      for (var ser in bySerial) {
        if (key.indexOf(ser) < 0 && ser.indexOf(key) < 0
            && key.toLowerCase().indexOf(ser.toLowerCase()) < 0) continue;
        var techs = Object.keys(bySerial[ser]).filter(function (t) { return t !== 'x'; });
        if (techs.length >= 2) {
          S.teamwork.push({piano: key, why: outbound[key], techs: techs});
        }
        break;
      }
    }
  } catch (e) { S.dbg.push(String(e)); }

  // yesterday's Work Clock champion + personal-best days (last 60 days)
  try {
    if (R.clocked && R.clocked.length) S.champ = R.clocked[0];
    var tl2 = timeLogRows_(60).rows || [];
    var perDay = {};
    tl2.forEach(function (r0) {
      var d0 = Utilities.formatDate(new Date(r0.start), 'America/Denver', 'yyyy-MM-dd');
      (perDay[r0.tech] = perDay[r0.tech] || {})[d0] =
        (perDay[r0.tech][d0] || 0) + (r0.minutes || 0);
    });
    var yd = Utilities.formatDate(new Date(now.getTime() - 86400000), 'America/Denver', 'yyyy-MM-dd');
    for (var t2 in perDay) {
      var y0 = perDay[t2][yd] || 0;
      if (y0 < 120) continue;
      var best = true;
      for (var d2 in perDay[t2]) { if (d2 !== yd && perDay[t2][d2] >= y0) { best = false; break; } }
      if (best) S.personalBests.push({tech: t2, hours: Math.round(y0 / 6) / 10});
    }
  } catch (e) { S.dbg.push(String(e)); }

  // 📣 manual standup notes: anyone writes a row on the report sheet's
  // "Brief Notes" tab (Date | Note | From) and it reads out at that
  // morning's standup — Brigham 9/3, stale-app announcement was the first
  try {
    var bnSs = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
    var bn = bnSs.getSheetByName('Brief Notes');
    if (bn && bn.getLastRow() > 1) {
      var bnKey = Utilities.formatDate(now, 'America/Denver', 'yyyy-MM-dd');
      var bnv = bn.getRange(2, 1, bn.getLastRow() - 1, 3).getValues();
      for (var bi = 0; bi < bnv.length; bi++) {
        var bd = bnv[bi][0], bTxt = String(bnv[bi][1] || '').trim();
        if (!bTxt) continue;
        var bKey = bd instanceof Date
          ? Utilities.formatDate(bd, 'America/Denver', 'yyyy-MM-dd')
          : String(bd || '').trim();
        // a plain M/d or M/d/yyyy string still matches
        if (bKey !== bnKey) {
          var pm = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(bKey);
          if (!pm) continue;
          var by2 = pm[3] ? (pm[3].length === 2 ? '20' + pm[3] : pm[3]) : String(now.getFullYear());
          bKey = by2 + '-' + ('0' + pm[1]).slice(-2) + '-' + ('0' + pm[2]).slice(-2);
          if (bKey !== bnKey) continue;
        }
        var bFrom = String(bnv[bi][2] || '').trim();
        S.notes.push(bTxt + (bFrom ? ' <span style="color:#8a847b">— ' + bFrom + '</span>' : ''));
      }
    }
  } catch (eBn) {}
  // today's focus: next up in the queue + counts the room should hear
  try {
    (R.queueUp || []).slice(0, 3).forEach(function (p) {
      S.focus.push('Queue #' + p.queuePos + ' — ' + smName_(p) + ' (' + (p.phase || 'no phase') + ')');
    });
    if ((R.moves || []).length) S.focus.push((R.moves.length) + ' move' + (R.moves.length > 1 ? 's' : '') + ' on today’s calendar — confirm crews and paths');
    var od = (R.waiting || []).filter(function (w) { return w.state === 'overdue'; }).length;
    if (od) S.focus.push(od + ' “waiting on” item' + (od > 1 ? 's' : '') + ' past the check-back date — assign owners');
  } catch (e) { S.dbg.push(String(e)); }
  return S;
}

// dayOffset: 0 = classic same-morning send (brief describes "today");
// 1 = sent the evening before, ~7PM, so the brief describes "tomorrow" —
// the day of the standup it's actually prepping the team for.
function smTuningQueue_(pianos) {
  var t = tunings_();
  var now = Date.now();
  function daysSince(iso) { return Math.floor((now - new Date(iso + 'T12:00').getTime()) / 86400000); }
  var out = [];
  for (var i = 0; i < pianos.length; i++) {
    var p = pianos[i];
    if ((p.phase || '') !== 'For Sale' || !p.serial) continue;
    var loc = String(p.location || '').trim();
    if (!loc || /rent|attic|sold|deliver|storage|shop|where did/i.test(loc)) continue;
    if (/digital|realpiano|clavinova|keyboard/i.test([p.make, p.model, p.summary, p.type].join(' '))) continue;
    var booked = (t.upcoming || []).some(function (r) { return tuningTitleIsFor_(r[2], p); });
    if (booked) continue;
    var last = lastTunedFor_(t, p);   // short serials too (Walter 10/14)
    var rank, note;
    if (last) {
      var d = daysSince(last);
      rank = 100000 - d;
      note = 'last tuned ' + last + ' \u00b7 ' + d + 'd ago';
    } else {
      var ent = String(p.entered || '').slice(0, 10);
      var here = /^\d{4}-/.test(ent) ? Math.min(daysSince(ent), 9999) : 9999;
      rank = here >= 180 ? -here : 200000 - here;
      note = 'no tuning on record' + (/^\d{4}-/.test(ent) ? ' \u00b7 entered ' + ent : '');
    }
    out.push({p: p, rank: rank, note: note});
  }
  out.sort(function (a, b) { return a.rank - b.rank; });
  return out.slice(0, 10);
}

function buildShopManagerReport_(dayOffset) {
  dayOffset = dayOffset || 0;
  var refDate = new Date(Date.now() + dayOffset * 86400000);
  var data = JSON.parse(UrlFetchApp.fetch(APP_URL + '/api/data').getContentText());
  var slots = JSON.parse(UrlFetchApp.fetch(APP_URL + '/data/slots.json').getContentText());
  var defs = null;
  try { defs = JSON.parse(UrlFetchApp.fetch(TRACKDEFS_URL).getContentText()); } catch (e) {}
  var pianos = (data.pianos || []).filter(function (p) { return p.active !== false; });
  var today = smDenverDay_(refDate);
  var R = {day: Utilities.formatDate(refDate, 'America/Denver', 'EEEE, MMMM d, yyyy'),
           dayOffset: dayOffset, refDate: refDate};

  R.activity = smYesterdayActivity_();

  // Phase advances came out of the brief (Mark 12/16)

  R.blocked = smBlockedByTasks_(pianos, defs);

  // showroom tuning queue — same ranking as the Store Map's Task Queues
  // card (for-sale floor pianos, most-overdue first; scheduled ones drop
  // off). Top 10 goes in the brief so Korban's mornings fill themselves.
  try { R.tuningQueue = smTuningQueue_(pianos); } catch (eTQ) { R.tuningQueue = []; }

  // hours clocked yesterday (Work Clock) — adoption nudge + real numbers
  R.clocked = []; R.clockedTotal = 0;
  try {
    var tlRows = timeLogRows_(3).rows;
    // the day before the brief's own date — for an evening send that's the
    // shift just finishing, which is exactly what the morning wants to hear
    var yd = Utilities.formatDate(new Date(refDate.getTime() - 86400000), 'America/Denver', 'yyyy-MM-dd');
    var per = {};
    tlRows.forEach(function (r0) {
      if (Utilities.formatDate(new Date(r0.start), 'America/Denver', 'yyyy-MM-dd') !== yd) return;
      if (!per[r0.tech]) per[r0.tech] = {min: 0, pianos: {}};
      per[r0.tech].min += (r0.minutes || 0);
      per[r0.tech].pianos[r0.serial + ' ' + (r0.piano || '')] = r0.phase || '';
    });
    R.clocked = Object.keys(per).map(function (t) {
      return {tech: t, hours: Math.round(per[t].min / 6) / 10, pianos: Object.keys(per[t].pianos).length};
    }).sort(function (a, b) { return b.hours - a.hours; });
    R.clockedTotal = Math.round(R.clocked.reduce(function (s0, x) { return s0 + x.hours; }, 0) * 10) / 10;
  } catch (e) {}

  // suggestion box: filed or moved in the last 7 days — public credit fuels it
  R.suggestions = [];
  R.appLive = [];   // gone Live/Tested this week — managers announce these at the meeting
  try {
    var reqs = requestsList_().requests || [];
    var wk = Date.now() - 7 * 86400000;
    R.suggestions = reqs.filter(function (x) {
      return x.status !== 'Archived'
        && (new Date(x.date).getTime() >= wk
            || (x.statusAt && new Date(x.statusAt).getTime() >= wk));
    }).slice(0, 15);
    // newest first, so the brief's top 5 are the freshest (Mark 10/21); the
    // full count rides in the header
    R.appLive = reqs.filter(function (x) {
      return (x.status === 'Live' || x.status === 'Tested')
        && x.statusAt && new Date(x.statusAt).getTime() >= wk;
    }).sort(function (a, b) { return new Date(b.statusAt).getTime() - new Date(a.statusAt).getTime(); });
  } catch (e) {}

  // client reports ready to review/send: opt-IN pianos with shop activity
  // in the last 7 days — the news is what makes a report worth emailing
  R.clientReady = [];
  try {
    var crp = pianos.filter(function (p) {
      return String(p.clientReports || '').trim().toLowerCase() === 'yes' && p.serial;
    });
    if (crp.length) {
      var act7 = (activity_().rows || []);
      var wk7 = Date.now() - 7 * 86400000;
      R.clientReady = crp.filter(function (p) {
        return act7.some(function (r) {
          var d = new Date(r[0]);
          return (isNaN(d) || d.getTime() >= wk7)
            && String(r[3] || '').indexOf(String(p.serial)) >= 0;
        });
      }).map(function (p) {
        return {serial: p.serial, summary: String(p.summary || '').slice(0, 44), phase: p.phase || ''};
      }).slice(0, 12);
    }
  } catch (e) {}

  // field tunings on McKinly's / Curtis's own calendars, next 2 days —
  // which appointments still need a reminder call / confirmation
  R.fieldCalls = [];
  try {
    var FIELD_CALS = [['McKinly', 'mckinlylopp.blp@gmail.com'], ['Curtis', 'curtisbiggs.blp@gmail.com']];
    var fc0 = new Date();
    var fc2 = new Date(Date.now() + 2 * 86400000); fc2.setHours(23, 59, 59, 0);
    FIELD_CALS.forEach(function (fc) {
      var cal; try { cal = CalendarApp.getCalendarById(fc[1]); } catch (e) { cal = null; }
      if (!cal) return;
      cal.getEvents(fc0, fc2).forEach(function (ev) {
        var t = String(ev.getTitle() || '');
        if (!/:/.test(t)) return;                       // client appts read "City: Name"
        if (/off|available for tuning|no tuning|back-to-back/i.test(t)) return;
        var flags = [];
        if (/cancel/i.test(t)) flags.push('CANCELLED — confirm & clear the slot');
        else if (/tentative/i.test(t)) flags.push('tentative — confirm the time');
        else if (!/confirmed/i.test(t)) flags.push('needs a reminder call');
        if (/reminder txt sch/i.test(t)) flags.push('reminder text scheduled');
        if (!flags.length) return;
        R.fieldCalls.push({tech: fc[0],
          when: Utilities.formatDate(ev.getStartTime(), 'America/Denver', 'EEE h:mm a'),
          title: t.slice(0, 70), flag: flags.join(' · ')});
      });
    });
    R.fieldCalls = R.fieldCalls.slice(0, 14);
  } catch (e) {}

  // waiting on… + check-back hygiene
  R.waiting = [];
  pianos.forEach(function (p) {
    if (!/^waiting/i.test(String(p.phase || ''))) return;
    var cb = String(p.checkBack || '').trim();
    var state = 'ok', days = null;
    if (!cb) state = 'missing';
    else {
      var d = new Date(cb);
      if (isNaN(d.getTime())) state = 'missing';
      else {
        days = Math.floor((Date.now() - d.getTime()) / 86400000);
        if (days > 0) state = 'overdue';
        else if (days === 0) state = 'today';
      }
    }
    R.waiting.push({p: p, on: String(p.waitNote || String(p.phase).replace(/^Waiting on /i, '')).replace(/^\s*waiting on\s+/i, ''),
                    cb: cb, state: state, days: days});
  });
  R.waiting.sort(function (a, b) {
    var rank = {overdue: 0, missing: 1, today: 2, ok: 3};
    return rank[a.state] - rank[b.state];
  });
  // ⏸ paused and on-hold pianos sit with the waiting ones (Walter 10/14):
  // Paused phase, or HOLD written in the phase / status / owner note
  R.held = pianos.filter(function (p) {
    if (/^waiting/i.test(String(p.phase || ''))) return false;   // already in R.waiting
    return /^paused/i.test(String(p.phase || ''))
      || /\bon hold\b|\bhold\b/i.test(String(p.phase || '') + ' ' + String(p.status || '') + ' ' + String(p.owner || '').slice(0, 80));
  }).map(function (p) {
    var why = /^paused/i.test(String(p.phase || '')) ? 'Paused' : 'On hold';
    var m = /(on hold[^\n]{0,60}|\*?on hold[^*\n]*\*?)/i.exec(String(p.owner || '') + ' ' + String(p.status || ''));
    return {p: p, why: why, note: m ? m[1].replace(/\*/g, '').trim() : (p.waitNote || '')};
  });
  // 🏖 time off in the next 7 days (Walter 10/14) — everyone on the Time Off
  // tab (techs, interns, refinishers), approved or still waiting, not denied
  R.timeOff = [];
  try {
    var tz0 = 'America/Denver';
    var today0 = Utilities.formatDate(new Date(), tz0, 'yyyy-MM-dd');
    var week0 = Utilities.formatDate(new Date(Date.now() + 7 * 86400000), tz0, 'yyyy-MM-dd');
    R.timeOff = timeOffRows_().rows.filter(function (r) {
      if (/denied|declined|rejected|cancel|withdrawn/i.test(r.status)) return false;
      var st = r.start || '', en = r.end || r.start || '';
      return st && st <= week0 && en >= today0;
    }).sort(function (a, b) { return (a.start + a.who) < (b.start + b.who) ? -1 : 1; });
  } catch (eTO) { R.timeOff = []; }

  // stalled: in one work phase longer than its standard
  R.stalled = [];
  pianos.forEach(function (p) {
    if (!smIsShopwork_(p) || !smIsWorkPhase_(p.phase)) return;
    var lim = SM_PHASE_DAYS[p.phase];
    var age = smDaysSince_(p.entered);
    if (lim && age !== null && age > lim * 2) {
      R.stalled.push({p: p, age: age, lim: lim});
    }
  });
  R.stalled.sort(function (a, b) { return b.age - a.age; });

  // open numbered spots -> next up in the queue (a recommendation to approve)
  var taken = {};
  pianos.forEach(function (p) {
    if (p.isSlot) taken[String(p.location).toLowerCase()] = true;
  });
  var open = [];
  (slots.floors || []).forEach(function (f, fi) {
    (f.slots || []).forEach(function (s) {
      var id = String(s.id || s.slot || '').toLowerCase();
      if (id && !taken[id]) open.push({id: s.id || s.slot, floor: fi + 1});
    });
  });
  R.openSpots = open;
  R.queueUp = pianos.filter(function (p) {
    return p.queuePos && !p.isSlot && smIsShopwork_(p);
  }).sort(function (a, b) { return a.queuePos - b.queuePos; }).slice(0, Math.max(3, open.length));

  // data gaps
  R.noMap = pianos.filter(function (p) {
    return smIsShopwork_(p) && !p.isSlot && !smNotHereYet_(p) && !/david hyde|barrus|attic/i.test(p.location || '');
  });
  // Coming Soon / "not here yet" pianos stay out of every data gap (Mark 11/3)
  R.noTrack = pianos.filter(function (p) {
    return smIsShopwork_(p) && !smNotHereYet_(p) && !String(p.track || '').trim();
  });
  // every active piano on a map spot with a blank phase (Walter 10/14) — it
  // used to count only the CUSTOM SHOPWORK section, which found none
  R.noPhase = pianos.filter(function (p) {
    // storage pianos never go through phases (Mark 10/22) — a storage
    // section (PD STORAGE, MISC STORAGE…) or a Storage track keeps a piano off
    if (/storage/i.test(String(p.section || ''))) return false;
    if (String(p.track || '').split(',').some(function (t) { return /^\s*storage\s*$/i.test(t); })) return false;
    // a queue number reads as "In Queue" on the card (app.js) — not phaseless (Mark 10/26: Wurlitzer 79836, Q-48)
    if (p.queuePos) return false;
    return p.active !== false && !p.coming && p.isSlot && !String(p.phase || '').trim();
  });
  R.noCab = pianos.filter(function (p) {
    return smIsShopwork_(p) && !smNotHereYet_(p) && smPhaseIdx_(p.phase) >= 3 && smPhaseIdx_(p.phase) <= 12
      && !String(p.cabinetry || '').trim();
  });
  R.noAddress = pianos.filter(function (p) {
    return smIsShopwork_(p) && !smHasPlace_(p);
  });

  // media
  R.mediaBefore = pianos.filter(function (p) {
    return smIsShopwork_(p) && (p.bphoto === false || p.bvideo === false);
  });
  R.exitBlocked = pianos.filter(function (p) {
    var i = smPhaseIdx_(p.phase);
    return smIsShopwork_(p) && i >= 10 && i <= 12
      && (p.aphoto === false || p.avideo === false);
  });
  // admin brief photo list (Mark 11/20): every piano missing BEFORE or AFTER
  // photos, by the same rule as the map's 📷 icon / Media Needed report
  // (app.js mediaNeeds): not coming soon or in a storage section; before photos
  // always; after photos from QC & Assembly on; an "x" cell (na) never counts
  // the app's "late" = QC & Assembly through Delivered only (app.js PHASES ends
  // at Delivered); For Sale / Sold / waiting / rental states don't count as late
  var qcIdx = PHASE_VALUES.indexOf('QC & Assembly'), lateEnd = PHASE_VALUES.indexOf('Delivered');
  R.photosNeeded = [];
  pianos.forEach(function (p) {
    var loc = String(p.location || '').trim().replace(/\s+/g, ' ').toLowerCase();
    if (loc.indexOf('coming soon') === 0 || /storage/i.test(String(p.section || ''))) return;
    var ph = p.phase || (p.isNew ? 'New Arrival - Admin' : '');
    var pi = smPhaseIdx_(ph);
    var late = qcIdx >= 0 && pi >= qcIdx && pi <= lateEnd;
    var needB = p.bphoto !== 'na' && !p.bphoto;
    var needA = late && p.aphoto !== 'na' && !p.aphoto;
    if (needB || needA) R.photosNeeded.push({p: p, before: needB, after: needA});
  });

  // admin + payments
  // every queue piano without a payment plan (Brigham 8/26) — the ones past
  // 25% complete are the urgent tail (milestone emails stay off without one)
  R.noPlan = pianos.filter(function (p) {
    return smIsShopwork_(p) && !String(p.payPlan || '').trim();
  }).map(function (p) { return {p: p, urgent: smProgress_(p) >= 25}; })
    .sort(function (a, b) { return (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0); });
  R.adminDrift = [];
  pianos.forEach(function (p) {
    if (!smIsShopwork_(p)) return;
    var steps = String(p.adminSteps || '').split('|').map(function (s) { return s.trim(); });
    var i = smPhaseIdx_(p.phase);
    var want = [];
    if (i >= 1 && steps.indexOf('$1000 Queue Payment') < 0) want.push('$1000 Queue Payment');
    if (i >= 2 && steps.indexOf('Welcome Email') < 0) want.push('Welcome Email');
    if (i >= 2 && steps.indexOf('Before Photos') < 0) want.push('Before Photos');
    if (smProgress_(p) >= 50 && steps.indexOf('Upsell Offers — Brigham Call (after 50%)') < 0) {
      want.push('Upsell call (50%+)');
    }
    if (i >= 12 && steps.indexOf('100% Payment Collected Prior to Delivery') < 0) {
      want.push('100% payment');
    }
    if (want.length) R.adminDrift.push({p: p, want: want});
  });

  // 🚀 rush fee (Mark 12/15): top of both briefs, oldest rush first, until delivered
  R.rush = pianos.filter(rushActive_).sort(function (a, b) {
    var x = String(a.rush).slice(0, 10), y = String(b.rush).slice(0, 10);
    return x < y ? -1 : x > y ? 1 : 0;
  });

  // shop work finished — these sit with admin now (Mark 9/16)
  R.exitPrep = pianos.filter(function (p) {
    return String(p.phase || '').trim() === 'Exit Prep - Admin';
  }).map(function (p) {
    var doneSteps = String(p.adminSteps || '').split('|').map(function (x) { return x.trim(); });
    return {p: p, left: SM_ADMIN_STEPS.filter(function (x) { return doneSteps.indexOf(x) < 0; })};
  });
  // Phase looks stale vs Friday reports came out of the brief (Mark 12/16)
  // temp pianos a team member added on the floor — awaiting admin approval
  R.tempEntries = pianos.filter(function (p) {
    return p.active && String(p.tempEntry || '').trim();
  });
  R.missingArrivals = smMissingArrivals_(pianos, data.events || []);
  try { R.rentalCheck = smRentalCheck_(data.pianos || [], refDate); } catch (eRc) { R.rentalCheck = []; }
  try {
    var rcSeen = {};
    R.rentalCheck.forEach(function (r) { if (r.p) rcSeen[String(r.p.serial)] = 1; });
    smRentalQuestions_(pianos).forEach(function (q) { if (!rcSeen[String(q.p.serial)]) R.rentalCheck.push(q); });
  } catch (eRq) {}
  try { R.forecast = smDeliveryForecast_(pianos, data.events || [], refDate); } catch (eFc) { R.forecast = null; }
  // 🏆 WON card notes waiting for Mark's review (Mark 10/21 — the first 10
  // shop handoffs from 10/21, so he can teach what the techs need to see)
  R.wonReview = [];
  try {
    var wr = JSON.parse(UrlFetchApp.fetch('https://blpsalesapp.netlify.app/api/won/scope-review?key=pianoman',
      {muteHttpExceptions: true}).getContentText());
    R.wonReview = wr.pending || [];
  } catch (eWr) { R.wonReview = []; }

  R.soldPending = pianos.filter(function (p) {
    return /sold or completed but not delivered/i.test(p.section || '');
  });
  R.wonNameCheck = data.wonNameCheck || [];   // 🏆 first + last name matches for Melissa (Mark 12/21)

  // housekeeping (what the old daily report covered)
  R.unplaced = pianos.filter(function (p) {
    return !p.isSlot && !/coming soon/i.test(p.location || '');
  });
  var bySlot = {};
  pianos.forEach(function (p) {
    if (!p.isSlot) return;
    var k = String(p.location).toLowerCase();
    (bySlot[k] = bySlot[k] || []).push(p);
  });
  R.dupSpots = [];
  for (var k in bySlot) { if (bySlot[k].length > 1) R.dupSpots.push({spot: k, list: bySlot[k]}); }

  R.moves = (data.events || []).filter(function (e) {
    return String(e.date || e.start || '').slice(0, 10) === today;
  });
  R.total = pianos.length;
  // piano name -> serial, so lines built from activity text (clock nudges,
  // phase advances, teamwork, duplicates) can show the serial too (Walter 10/14)
  R.serialByName = {};
  pianos.forEach(function (p) {   // active pianos only — delivered ones don't need a serial here (Walter 10/14)
    var nm = String(p.summary || '').trim();
    if (nm && p.serial && String(p.serial).trim() !== '?' && !R.serialByName[nm]) R.serialByName[nm] = String(p.serial).trim();
  });
  R.standup = smStandup_(pianos, R);
  return R;
}

function smTocId_(title) {
  return 'sec-' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-+|-+$)/g, '');
}
function shopManagerHtml_(R) {
  var H = [];
  var TOC = [];
  var SEGS = [];   // where each section starts in H — reordered at the end (Walter 10/14)
  function sec(icon, title, count, note) {
    SEGS.push({key: title, start: H.length});
    var id = smTocId_(title);
    TOC.push({id: id, label: icon + ' ' + title});
    H.push('<h2 id="' + id + '" style="font:700 13px/1.4 Helvetica,Arial,sans-serif;letter-spacing:1.5px;'
      + 'text-transform:uppercase;color:#6f6a63;background:#f4f1ec;border-left:4px solid #9e2020;'
      + 'margin:22px 0 8px;padding:7px 11px">' + icon + ' ' + title
      + (count != null ? ' <span style="color:#9e2020">(' + count + ')</span>' : '') + '</h2>');
    if (note) H.push('<p style="margin:0 0 8px;font:12px Helvetica,Arial;color:#8a847b">' + note + '</p>');
  }
  function ul(items) {
    H.push('<ul style="margin:0 0 4px;padding-left:18px;font:13px/1.65 Helvetica,Arial;color:#2b2f33">'
      + items.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>');
  }
  // piano lists show the top 5 only (Mark 10/21 — "Pianos with no phase"
  // ran to 36 and the long lists made the brief hard to use); the section
  // header keeps the full count, and the last line says how many more and
  // where to see them all
  var TOP_N = 5;
  function topUl(items, reportId, reportName) {
    if (items.length <= TOP_N) return ul(items);
    var more = items.length - TOP_N;
    ul(items.slice(0, TOP_N).concat(['<span style="color:#8a847b">…and <b>' + more + '</b> more \u2014 '
      + (reportId === '' && reportName
        ? '<a href="' + APP_URL + '" style="color:#9e2020">see them all in ' + reportName + '</a>'
        : reportId
        ? '<a href="' + APP_URL + '/#report=' + reportId + '" style="color:#9e2020">see them all in ' + reportName + '</a>'
        : '<a href="' + APP_URL + '" style="color:#9e2020">see them on the Store Map</a>')
      + '</span>']));
  }
  function pill(t, bg, fg) {
    return '<span style="background:' + bg + ';color:' + fg + ';border-radius:4px;'
      + 'padding:1px 6px;font-size:11px;font-weight:700">' + t + '</span>';
  }
  function ref(p) {
    return '<b>' + smName_(p) + '</b> <span style="color:#8a847b">· map #' + smSpot_(p)
      + (p.serial ? ' · ' + p.serial : '') + '</span>';
  }

  H.push('<div style="max-width:760px;margin:0 auto;font-family:Helvetica,Arial,sans-serif">');
  H.push('<div style="text-align:center;background:#faf8f4;border:1.5px solid #121212;border-bottom:none;'
    + 'border-radius:8px 8px 0 0;padding:16px 18px 12px">'
    + '<img src="' + APP_URL + '/assets/blp-logo.png" alt="Brigham Larson Pianos" '
    +   'style="max-height:30px;max-width:140px">'
    + '<div style="font:700 12px Helvetica,Arial,sans-serif;letter-spacing:3.5px;color:#9e2020;margin-top:10px">'
    +   'SHOP MANAGER BRIEFING</div>'
    + '<div style="font:700 15px Helvetica,Arial,sans-serif;color:#2b2f33;margin-top:5px">' + R.day + '</div>'
    + '<div style="width:64px;height:3px;background:#c9a227;margin:10px auto 0;border-radius:2px"></div>'
    + '</div>');
  H.push('<div style="border:1.5px solid #121212;border-top:none;border-radius:0 0 8px 8px;padding:16px 18px">');

  // "Jump to a section" — spliced in below once every section (and its id)
  // has been rendered, so the links always match a real anchor
  var tocInsertAt = H.length;

  // every piano the brief names carries its serial (Walter 10/14): add
  // " · #serial" after the longest known piano name found in a line of text
  var SBN = R.serialByName || {};
  var SBN_KEYS = Object.keys(SBN).filter(function (k) { return k.length >= 6; })
    .sort(function (a, b) { return b.length - a.length; });
  function withSer(text) {
    var t = String(text || '');
    for (var i = 0; i < SBN_KEYS.length; i++) {
      var k = SBN_KEYS[i], at = t.indexOf(k);
      if (at < 0) continue;
      var ser = SBN[k];
      if (t.indexOf(ser) !== -1) return t;   // serial already there
      return t.slice(0, at + k.length) + ' · #' + ser + t.slice(at + k.length);
    }
    return t;
  }

  // ⏰ last evening's late-clock texts + time fixes waiting (Brigham 8/27)
  try {
    var nudges = lateNudgesRecent_();
    var openFix = clockFixRows_().rows.filter(function (r) { return r.status === 'open'; });
    if (nudges.length || openFix.length) {
      sec('⏰', 'Clock follow-ups', nudges.length + openFix.length,
        'Last evening\'s 6pm sweep texted anyone still clocked in (movers excepted); their correction requests land under ⏰ Day/Piano Clocks and Payroll.');
      var cf = [];
      nudges.forEach(function (n) {
        cf.push('📱 texted <b>' + n.who + '</b> — still on ' + withSer(n.detail));
      });
      if (openFix.length) cf.push('<b style="color:#9e2020">' + openFix.length
        + ' time-clock fix' + (openFix.length === 1 ? '' : 'es')
        + ' waiting for approval</b> — Store Map → Reports → ⏰ Day/Piano Clocks and Payroll');
      ul(cf);
    }
  } catch (eN) { /* best-effort */ }

  // ---------- Morning Standup — first thing the 8AM huddle reads ----------
  var SU = R.standup || {};
  TOC.push({id: 'sec-morning-standup', label: '🌅 Morning Standup'});
  SEGS.push({key: 'Morning Standup', start: H.length});
  H.push('<div id="sec-morning-standup" style="background:#faf8f4;border:1px solid #e6dfd2;border-radius:10px;padding:14px 16px;margin:2px 0 18px">');
  H.push('<div style="font:800 13px Helvetica,Arial;letter-spacing:2px;color:#9e2020;margin-bottom:10px">'
    + '🌅 MORNING STANDUP · 8AM</div>');
  function su(icon, label, lines) {
    if (!lines || !lines.length) return;
    H.push('<div style="margin:0 0 10px"><div style="font:700 12px Helvetica,Arial;color:#6f6a63;'
      + 'letter-spacing:1px;text-transform:uppercase;margin-bottom:3px">' + icon + ' ' + label + '</div>'
      + '<ul style="margin:0;padding-left:18px;font:13px/1.6 Helvetica,Arial;color:#2b2f33">'
      + lines.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul></div>');
  }
  su('🎂', 'Birthdays', (SU.bdays || []).map(function (b) {
    return '<b>' + b.name + '</b> — ' + b.when + (b.age ? ' <span style="color:#8a847b">(turning ' + b.age + ')</span>' : '');
  }));
  su('🥂', 'Upcoming work anniversaries', (SU.annivs || []).map(function (a) {
    return '<b>' + a.name + '</b> — ' + a.years + ' year' + (a.years > 1 ? 's' : '') + ' at BLP (' + a.when + ')';
  }));
  su('👋', 'Welcome the new faces', (SU.newFaces || []).map(function (n) {
    return '<b>' + n.name + '</b>' + (n.pos ? ' — ' + n.pos : '')
      + ' <span style="color:#8a847b">(day ' + (n.days + 1) + ')</span>';
  }));
  // Celebrate, Work Clock wins and Today's focus came out of the brief (Walter 10/14)
  su('🤝', 'Teamwork spotlight', (SU.teamwork || []).map(function (t) {
    return '<b>' + withSer(t.piano) + '</b> (' + t.why + ') — built by <b>' + t.techs.length + ' techs</b>: '
      + t.techs.join(', ') + '. Take a bow.';
  }));
  su('🛡', 'Safety minute', SU.safety ? ['<i>' + SU.safety + '</i>'] : []);
  su('⭐', 'Standard of the day', SU.standard ? ['<i>' + SU.standard + '</i>'
    + ' <a href="https://blpshop.netlify.app/#policies-stime-management" '
    + 'style="color:#9e2020;font-size:12px;white-space:nowrap">full standards ↗</a>'] : []);
  su('📣', 'Standup notes', SU.notes || []);
  H.push('</div>');

  // page 2 starts here — every other section's header lands on its own page
  H.push('<div style="page-break-before:always;height:0;margin:0;padding:0;line-height:0">&nbsp;</div>');

  // at a glance
  var alerts = R.blocked.length + R.noCab.length + R.noTrack.length + R.noPhase.length;
  H.push('<p style="font:13px/1.6 Helvetica,Arial;color:#2b2f33;margin:0 0 4px">'
    + '<b>' + R.moves.length + '</b> moves today · '
    + '<b style="color:' + (alerts ? '#9e2020' : '#2e7d4f') + '">' + alerts + '</b> items needing attention'
    + '</p>');

  // 🏖 who's out in the next 7 days (Walter 10/14)
  sec('🏖', 'Time off — next 7 days', R.timeOff.length,
    'Everyone on the Time Off tab — techs, interns, refinishers. Approve or deny from the Time Off report.');
  if (R.timeOff.length) {
    ul(R.timeOff.map(function (r) {
      var fmt = function (iso) { var d = new Date(iso + 'T12:00:00'); return isNaN(d) ? iso : Utilities.formatDate(d, 'America/Denver', 'EEE M/d'); };
      var span = r.end && r.end !== r.start ? fmt(r.start) + ' – ' + fmt(r.end) : fmt(r.start);
      var ok = /^approved/i.test(r.status);
      return '<b>' + esc_(r.who) + '</b> — ' + span + (r.times ? ' · ' + esc_(r.times) : '')
        + (r.note ? '<br><span style="font-size:12px;color:#6f6a63">' + esc_(String(r.note).slice(0, 140)) + '</span>' : '')
        + ' ' + (ok ? pill('APPROVED', '#eaf5ec', '#2f7d4f') : pill('NOT APPROVED YET', '#fdf3ec', '#8a6a00'));
    }));
  } else {
    H.push('<p style="margin:0 0 8px;font:12.5px Helvetica,Arial;color:#8a847b">Nobody has time off in the next 7 days.</p>');
  }

  // 🚚 Delivery Forecasting (Walter 10/15) — arrivals in the next 14 days and whether each is ready to work on
  if (R.forecast) {
    var FC = R.forecast.items || [];
    var fmtD = function (iso) { var dd = new Date(iso + 'T12:00:00'); return isNaN(dd) ? iso : Utilities.formatDate(dd, 'America/Denver', 'EEE M/d'); };
    sec('🚚', 'Delivery Forecasting', FC.length,
      'Shop-work pianos arriving at BLP ' + fmtD(R.forecast.from) + ' – ' + fmtD(R.forecast.to) + ' (moving calendar; storage and unknown pickups left off). YES only when the $1,000 queue deposit is confirmed — the card says Queue Approved, the Piano Log has a down-payment date, or the WON handoff recorded it collected.');
    if (FC.length) {
      topUl(FC.map(function (x) {
        var what = x.p ? ref(x.p) : '<b>' + esc_(x.pianoLabel || 'piano') + '</b>' + (x.lead ? ' <span style="color:#8a847b">· ' + esc_(x.lead) + '</span>' : '');
        var tag = x.ready ? pill('READY TO WORK ON: YES', '#eaf5ec', '#2f7d4f') : pill('READY TO WORK ON: NO', '#fbeaea', '#9e2020');
        return '<b>' + fmtD(x.date) + (x.time ? ' ' + esc_(x.time) : '') + '</b> — ' + what + ' ' + tag
          + '<br><span style="font-size:12px;color:#6f6a63">' + esc_(x.summary) + (x.why ? ' · ' + esc_(x.why) : '') + '</span>';
      }));
    } else {
      H.push('<p style="margin:0 0 8px;font:12.5px Helvetica,Arial;color:#8a847b">No shop-work pianos arriving in the next 14 days on the moving calendar.</p>');
    }
  }
  if (R.appLive && R.appLive.length) {
    var LICON = {bug: '🐛', edit: '✏️', idea: '💡'};
    sec('🚀', 'New in the apps — announce these', R.appLive.length,
      'Fixes and features that went LIVE this week. Managers: mention these at the morning '
      + 'meeting and thank the requester by name; Tested means the requester confirmed it works.');
    topUl(R.appLive.map(function (x) {
      return (LICON[x.type] || '💡') + ' ' + (x.app && x.app !== 'Store Map' ? '<b>' + x.app + ':</b> ' : '')
        + String(x.text).slice(0, 130)
        + ' <span style="color:#8a847b">(asked by <b>' + x.who + '</b>'
        + (x.context ? ', ' + x.context : '') + ')</span> '
        + pill(x.status, x.status === 'Tested' ? '#eaf5ec' : '#eaf2fd',
               x.status === 'Tested' ? '#2f7d4f' : '#2c5d96');
    }), '', 'the Store Map \u2192 🛡 Admin Dashboard \u2192 💡 App Requests');
  }
  if (R.wonReview && R.wonReview.length) {
    sec('🏆', 'Card notes waiting for your review', R.wonReview.length,
      'New shop projects from the sales handoff. These notes go on the piano card\u2019s Scope of Work only after Mark says which lines the techs should see (the first 10 from 10/21). Nothing is on the card yet.');
    var fmtSold = function (iso) { var dd = new Date(iso); return isNaN(dd) ? '' : Utilities.formatDate(dd, 'America/Denver', 'M/d'); };
    topUl(R.wonReview.map(function (w) {
      return '<b>' + esc_(w.lead) + '</b> \u2014 ' + esc_(w.piano || 'piano') + (w.serial ? ' \u00b7 ' + esc_(w.serial) : '')
        + ' <span style="color:#8a847b">(sold ' + fmtSold(w.sold) + (w.closer ? ' by ' + esc_(w.closer) : '') + ')</span>'
        + '<br><span style="font-size:12px;color:#6f6a63">' + (w.lines || []).map(function (l) { return '\u2022 ' + esc_(l); }).join('<br>') + '</span>';
    }));
  }
  // print-ready batches — edit this list to add/remove links from the brief
  var PRINTABLES = [
    '<a href="https://blpsalesapp.netlify.app/.netlify/functions/request-shot?id=shoptagbatch-C9uY7E_uivhq">'
    + '115 shop tags — storage &amp; idle pianos (2 per page, ready to print)</a> '
    + '<span style="color:#8a847b">prepared 8/25</span>',
  ];
  // Printables came out of the brief (Walter 10/14)
  // Client reports ready to send came out of the brief (Walter 10/14)
  // Field tunings (reminder calls) came out of the brief (Walter 10/14)
  // Showroom tuning queue came out of the brief (Walter 10/14)
  // App suggestions and Yesterday in the map came out of the brief (Walter 10/14)

  if (R.blocked.length) {
    sec('⛔', 'Blocked — concurrent work not finished', R.blocked.length,
      'These pianos are at or past the phase where the task below was due. Set it on the card under ⚙ Shop Progress (Plate, Plate screws, Keytops, Decals) or on Korban\u2019s Hardware Queue to clear it.');
    topUl(R.blocked.map(function (b) {
      return ref(b.p) + '<br>' + pill('IN ' + (b.p.phase || '—'), '#fdf3ec', '#8a6a00')
        + ' <span style="font-size:12px;color:#9e2020">outstanding: ' + b.tasks.join(', ') + '</span>';
    }));
  }

  if (R.waiting.length || R.held.length) {
    sec('⏸', 'Paused, waiting & on hold', R.waiting.length + R.held.length,
      'Waiting pianos with overdue or missing check-back dates first, then paused and on-hold pianos.');
    topUl(R.waiting.map(function (w) {
      var tag = w.state === 'overdue'
          ? pill('CHECK BACK ' + w.days + 'd OVERDUE', '#fbeaea', '#9e2020')
        : w.state === 'missing' ? pill('NO CHECK-BACK DATE', '#fdf3ec', '#8a6a00')
        : w.state === 'today' ? pill('CHECK BACK TODAY', '#eef4ff', '#2b5fa8')
        : '<span style="font-size:12px;color:#8a847b">check back ' + w.cb + '</span>';
      return ref(w.p) + '<br><span style="font-size:12px;color:#6f6a63">waiting on ' + w.on
        + '</span> ' + tag;
    }).concat(R.held.map(function (h) {
      return ref(h.p) + '<br><span style="font-size:12px;color:#6f6a63">' + esc_(h.note || h.p.phase || '') + '</span> '
        + pill(h.why === 'Paused' ? 'PAUSED' : 'ON HOLD', '#f0f2f4', '#5a626a');
    })));
  }

  // 🏷 pianos on the map with no phase — its own list now, not a line in Data gaps (Walter 10/14)
  if (R.noPhase.length) {
    sec('🏷', 'Pianos with no phase', R.noPhase.length, 'On a map spot with no phase set — open the card and pick one.');
    topUl(R.noPhase.map(function (p) {
      // the card's status (e.g. "Current Shop Work, Rebuilt"), not its parsed
      // section — some owner notes are being read as section headers
      return ref(p) + (p.status ? ' <span style="font-size:12px;color:#8a847b">· ' + esc_(String(p.status).slice(0, 50)) + '</span>' : '');
    }));
  }

  // (the 🐢 "sitting longer than the standard" list moved to its own
  //  Store Map report — linked in the footer below)

  // Open spots came out of the brief (Walter 10/14)

  var gaps = [];
  // one piano per line, ALWAYS with the serial (Brigham 8/27)
  function gapList_(list) {
    var cap = TOP_N;
    var lis = list.slice(0, cap).map(function (p) {
      var ser = String(p.serial || '').trim();
      return '<li style="margin:2px 0">' + smName_(p)
        + (p.location ? ' (#' + smSpot_(p) + ')' : '')
        + ' — <b>' + (ser && ser !== '?' ? 'SER ' + ser : smNotHereYet_(p) ? 'not here yet' : 'no serial in the log') + '</b></li>';
    }).join('');
    var more = list.length > cap
      ? '<li>…and ' + (list.length - cap) + ' more — see the Store Map reports</li>' : '';
    return '<ul style="margin:4px 0 2px 16px;padding:0">' + lis + more + '</ul>';
  }
  if (R.noMap.length) gaps.push('<b>' + R.noMap.length + '</b> shop-work pianos with <b>no map number</b>:'
    + gapList_(R.noMap));
  if (R.noTrack.length) gaps.push('<b>' + R.noTrack.length + '</b> with <b>no track</b> — phases can\'t be planned:'
    + gapList_(R.noTrack));
  if (R.noCab.length) gaps.push('<b>' + R.noCab.length + '</b> past PRSB with <b>no cabinetry shelf</b> recorded:'
    + gapList_(R.noCab));
  if (gaps.length) { sec('⚠️', 'Data gaps', null, 'Small fixes that keep the map and reports honest.'); ul(gaps); }

  if (R.rush && R.rush.length) {
    sec('🚀', 'Rush fee — these go first', R.rush.length,
      'The client paid a rush fee. These go right after any ⭐ top-priority pin in every queue until delivery.');
    ul(R.rush.map(function (p) {
      return ref(p) + '<br>' + pill('IN ' + (p.phase || '—'), '#fdf3ec', '#8a6a00')
        + ' <span style="font-size:12px;color:#8a847b">' + esc_(rushSinceTxt_(p)) + '</span>';
    }));
  }

  if (R.exitPrep && R.exitPrep.length) {
    sec('📋', 'Exit Prep — with admin now', R.exitPrep.length,
      'Shop work is finished on these. They are waiting on admin to close out and schedule delivery.');
    topUl(R.exitPrep.map(function (x) {
      return ref(x.p) + (x.left.length
        ? ' <span style="font-size:12px;color:#9e2020">still to do: ' + x.left.join(', ') + '</span>'
        : ' <span style="font-size:12px;color:#2f7d4f">all admin steps ticked</span>');
    }));
  }

  if (R.soldPending.length) {
    sec('✓', 'Sold / completed — awaiting delivery', R.soldPending.length,
      'Gold ring on the map. Do not re-sell or re-price these.');
    topUl(R.soldPending.map(function (p) { return ref(p); }));
  }

  if ((R.rentalCheck || []).length) {
    sec('\ud83c\udfe0', 'Rentals to check', R.rentalCheck.length,
      'Mark confirms each one. Bookings come from the moving calendar, past 7 days (one-day rentals skipped).');
    topUl(R.rentalCheck.map(function (r) {
      if (r.kind === 'question') return ref(r.p) + '<br><span style="font-size:12px;color:#8a6a00"><b>Confirm \u2014 on rental?</b> '
        + r.why.join('; ') + '. Card phase: ' + (r.phase || 'none') + '. If it\u2019s out, set <b>Out on Rental</b>'
        + (r.phase === 'Out on Rental' ? ' is right \u2014 fix the spot; if it\u2019s back, set <b>Rental Check-in</b>.'
          : '; if not, the rented wording on the card is stale (status tags are Melissa\u2019s / Alisa\u2019s to clear).') + '</span>';
      if (r.kind === 'pickup') return ref(r.p) + '<br><span style="font-size:12px;color:#8a6a00">picked up ' + r.when
        + ' (end of rental) \u2014 card still says Out on Rental. Set it to <b>Rental Check-in</b>.</span>';
      if (!r.p) return '<b>' + r.title + '</b> \u2014 ' + r.when
        + '<br><span style="font-size:12px;color:#8a6a00">booked as a rental, but the booking names no serial \u2014 set that piano to <b>Out on Rental</b>.</span>';
      return ref(r.p) + '<br><span style="font-size:12px;color:#9e2020">delivered as a rental ' + r.when + ' \u2014 card says '
        + (r.phase || 'no phase') + '. Set it to <b>Out on Rental</b>'
        + (r.belowSold ? ' (it was filed below SOLD as Delivered \u2014 move its row back up to CURRENTLY RENTED first)' : '') + '.</span>';
    }));
  }

  if (R.missingArrivals.length) {
    sec('\ud83d\ude9a', 'Arrivals with no Piano Log row', R.missingArrivals.length,
      'The moving calendar is picking these up, but no owner cell matches the client \u2014 add a Coming Soon row so they land on the map when they arrive.');
    topUl(R.missingArrivals.map(function (a) {
      return '<b>' + a.name + '</b> \u2014 ' + a.date
        + ' <span style="font-size:12px;color:#6f6a63">\u201c' + a.summary + '\u201d</span>';
    }));
  }

  if (R.activity.dups.length) {
    sec('🗑', 'Marked duplicate yesterday', R.activity.dups.length,
      'Review — restoring is one click in Reports → Marked Duplicates.');
    topUl(R.activity.dups.map(function (d) { return '<b>' + withSer(d.piano) + '</b> — by ' + d.who; }), 'duplicates', '🗑 Marked Duplicates');
  }

  if (R.unplaced.length || R.dupSpots.length) {
    sec('🧹', 'Housekeeping', R.unplaced.length + R.dupSpots.length);
    var h = [];
    if (R.unplaced.length) h.push('<b>' + R.unplaced.length + '</b> pianos not on a numbered spot');
    if (R.dupSpots.length) h.push('<b>' + R.dupSpots.length + '</b> spots with more than one piano: '
      + R.dupSpots.slice(0, 10).map(function (d) { return '#' + d.spot; }).join(', '));
    ul(h);
  }

  // all Store Map reports, numbered + linked, with live counts where we have them
  var RPT_LINKS = [
    ['briefs', '📰 Daily Shop Briefs', null],
    ['queue', '🎹 Shop Queue', null],
    ['tasks', '🧩 Concurrent Work', null],
    ['stalled', '🐢 Sitting Too Long', R.stalled.length],
    ['unplaced', '⚠️ Unplaced Pianos', R.unplaced.length],
    ['dups', '🔁 Duplicate Spot Numbers', R.dupSpots.length],
    ['stage', '🔧 Missing Shop Stage', null],
    ['media', '📸 Media Needed', null],
    ['cabinetry', '🗄 Cabinetry', null],
    ['duplicates', '🗑 Marked Duplicates', null],
    ['waiting', '⏳ Waiting On', R.waiting.length],
    ['activity', '📝 Activity Log', null]
  ];
  sec('📚', 'All Store Map reports', null,
    'Tap any report to open it directly — each has filters, share (↗), and print.');
  H.push('<ol style="margin:0 0 4px;padding-left:22px;font:13px/1.9 Helvetica,Arial;color:#2b2f33">'
    + RPT_LINKS.map(function (r0) {
        return '<li><a href="' + APP_URL + '/#report=' + r0[0] + '" style="color:#9e2020;font-weight:700">'
          + r0[1] + '</a>' + (r0[2] ? ' <span style="color:#8a847b">(' + r0[2] + ')</span>' : '') + '</li>';
      }).join('') + '</ol>');

  H.push('<p style="margin:22px 0 0;padding-top:10px;border-top:1px solid #e4e0d8;'
    + 'font:11.5px Helvetica,Arial;color:#8a847b">Generated from the live Store Map · '
    + '<a href="' + APP_URL + '" style="color:#9e2020">open the map</a> · '
    + R.total + ' active pianos</p>');
  H.push('</div></div>');

  // section order (Walter 10/14). Sections not listed keep their old order
  // after these; the reports list and footer stay last.
  // Exit Prep moved to the very top (Mark 12/4)
  var ORDER = ['Rush fee', 'Exit Prep', 'Morning Standup', 'Clock follow-ups', 'Time off', 'Delivery Forecasting', 'Card notes waiting', 'Data gaps',
               'Paused, waiting', 'Pianos with no phase', 'Housekeeping', 'New in the apps'];
  var LAST = 'All Store Map reports';
  var rank = function (key) {
    if (key.indexOf(LAST) === 0) return 1000;
    for (var oi = 0; oi < ORDER.length; oi++) if (key.indexOf(ORDER[oi]) === 0) return oi;
    return 500;
  };
  if (SEGS.length) {
    SEGS.sort(function (a, b) { return a.start - b.start; });
    var head0 = H.slice(0, SEGS[0].start);
    var chunks = SEGS.map(function (sg, i) {
      return {key: sg.key, i: i, html: H.slice(sg.start, i + 1 < SEGS.length ? SEGS[i + 1].start : H.length)};
    });
    chunks.sort(function (a, b) { return (rank(a.key) - rank(b.key)) || (a.i - b.i); });
    H = head0.concat.apply(head0, chunks.map(function (c) { return c.html; }));
    var tocRank = function (t) { return rank(String(t.label).replace(/^\S+\s+/, '')); };
    TOC = TOC.map(function (t, i) { return {t: t, i: i}; })
      .sort(function (a, b) { return (tocRank(a.t) - tocRank(b.t)) || (a.i - b.i); })
      .map(function (x) { return x.t; });
  }

  // now that every section (and its anchor) is known, splice the jump-links
  // bar in at the top — right after the header, right before Morning Standup
  H.splice(tocInsertAt, 0, smTocHtml_(TOC, '#9e2020', '#faf4f0', '#f0dede'));
  return H.join('');
}
function smTocHtml_(TOC, color, bg, border) {
  if (!TOC.length) return '';
  return '<div style="background:#fff;border:1px solid #e4e0d8;border-radius:8px;padding:12px 16px;margin:0 0 16px">'
    + '<div style="font:700 11px Helvetica,Arial;letter-spacing:1.5px;text-transform:uppercase;'
    + 'color:#8a847b;margin-bottom:8px">Jump to a section</div>'
    + '<div style="display:flex;flex-wrap:wrap;gap:7px">'
    + TOC.map(function (t) {
        return '<a href="#' + t.id + '" style="font:12px Helvetica,Arial;color:' + color
          + ';text-decoration:none;background:' + bg + ';border:1px solid ' + border
          + ';border-radius:999px;padding:4px 10px;white-space:nowrap">' + t.label + '</a>';
      }).join('') + '</div></div>';
}

/* Every briefing is also saved as a Google Doc (Drive REST convert) in a
 * "BLP Shop Briefs" folder, link-shared, and logged to the report sheet's
 * "Brief Log" tab — the Store Map's Daily Briefs report lists those links. */
/* daily scorecard snapshot (Brigham 9/1): the Management 15% of the
 * manager bonus is computed from TRENDS, so the shop's daily state is
 * appended to a 'Scorecard Log' tab each morning — stalled count and
 * waiting-piano check-back hygiene. No human scoring anywhere. */
function scorecardSnapshot_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Scorecard Log');
  if (!sh) {
    sh = ss.insertSheet('Scorecard Log', ss.getSheets().length);
    sh.getRange(1, 1, 1, 5).setValues([['Date', 'Stalled', 'Waiting overdue', 'Waiting missing CB', 'Waiting total']]);
    sh.setFrozenRows(1);
  }
  var today = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var last = sh.getLastRow();
  // Sheets parses the date cell into a Date — normalize before comparing,
  // or every run of the morning trigger would append a duplicate row
  if (last >= 2) {
    var lv = sh.getRange(last, 1).getValue();
    var lday = (lv instanceof Date) ? Utilities.formatDate(lv, 'America/Denver', 'yyyy-MM-dd') : String(lv).slice(0, 10);
    if (lday === today) return {ok: true, dup: true};
  }
  var data = JSON.parse(UrlFetchApp.fetch(APP_URL + '/api/data?scope=active').getContentText());
  var pianos = (data.pianos || []).filter(function (p) { return p.active !== false; });
  var stalled = 0, wOver = 0, wMiss = 0, wTot = 0;
  pianos.forEach(function (p) {
    if (smIsShopwork_(p) && smIsWorkPhase_(p.phase)) {
      var lim = SM_PHASE_DAYS[p.phase], age = smDaysSince_(p.entered);
      if (lim && age !== null && age > lim * 2) stalled++;
    }
    if (/^waiting/i.test(String(p.phase || ''))) {
      wTot++;
      var cb = String(p.checkBack || '').trim();
      if (!cb || isNaN(new Date(cb).getTime())) wMiss++;
      else if (new Date(cb).getTime() < Date.now() - 86400000) wOver++;
    }
  });
  sh.appendRow([today, stalled, wOver, wMiss, wTot]);
  return {ok: true, date: today, stalled: stalled, waitingOverdue: wOver, waitingMissing: wMiss, waitingTotal: wTot};
}
function scoreLogRows_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Scorecard Log');
  if (!sh || sh.getLastRow() < 2) return {ok: true, rows: []};
  var vals = sh.getRange(Math.max(2, sh.getLastRow() - 90), 1, Math.min(90, sh.getLastRow() - 1), 5).getValues();
  return {ok: true, rows: vals.map(function (v) {
    var d0 = v[0];
    var ds = (d0 instanceof Date) ? Utilities.formatDate(d0, 'America/Denver', 'yyyy-MM-dd') : String(d0).slice(0, 10);
    return {date: ds, stalled: Number(v[1]) || 0, wOver: Number(v[2]) || 0,
            wMiss: Number(v[3]) || 0, wTot: Number(v[4]) || 0};
  })};
}

/* mini-QC at phase advancement (Brigham 8/31): every forward phase move
 * records pass / needs-fixes — first-pass rate feeds the manager
 * performance-pay scorecard. Rows live on a 'QC Log' tab. */
function qcLogSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('QC Log');
  if (!sh) {
    sh = ss.insertSheet('QC Log', ss.getSheets().length);
    sh.getRange(1, 1, 1, 6).setValues([['When', 'Serial', 'Phase completed', 'Result', 'Note', 'By']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function miniQc_(req, who) {
  var serial = String(req.serial || '').trim();
  var phase = String(req.phase || '').trim();
  var result = req.result === 'pass' ? 'pass' : 'fix';
  if (!serial || !phase) return {error: 'serial and phase required'};
  qcLogSheet_().appendRow([new Date().toISOString(), serial, phase, result,
    String(req.note || '').slice(0, 200), who || '']);
  return {ok: true, serial: serial, phase: phase, result: result};
}
function qcLogRows_(days) {
  var sh = qcLogSheet_();
  var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 6).getValues();
    var cutoff = Date.now() - Math.min(days || 120, 730) * 86400000;
    for (var i = 0; i < vals.length && out.length < 4000; i++) {
      var v = vals[i];
      if (!v[0] || new Date(v[0]).getTime() < cutoff) continue;
      out.push({when: String(v[0]), serial: String(v[1]), phase: String(v[2]),
                result: String(v[3]), note: String(v[4] || ''), by: String(v[5] || '')});
    }
  }
  return {ok: true, rows: out};
}

/* rewrite an existing Google Doc's content in place (same URL) — used by
 * Claude/console tooling to refresh generated docs like the Korban tuning
 * recommendations without changing the link people already have. */
function docReplace_(req) {
  var id = String(req.docId || '').trim();
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) return {error: 'bad doc id'};
  var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files/'
      + id + '?uploadType=media&fields=id,name', {
    method: 'patch',
    contentType: 'text/html; charset=UTF-8',
    payload: String(req.html || ''),
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()},
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() >= 300) {
    return {error: 'drive ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 140)};
  }
  var f = JSON.parse(res.getContentText());
  return {ok: true, id: f.id, name: f.name};
}

function briefDoc_(subject, html, kind) {
  var it = DriveApp.getFoldersByName('BLP Shop Briefs');
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder('BLP Shop Briefs');
  var meta = {name: subject, mimeType: 'application/vnd.google-apps.document',
              parents: [folder.getId()]};
  var boundary = 'blpbrief' + Date.now();
  var body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'
    + JSON.stringify(meta)
    + '\r\n--' + boundary + '\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n'
    + html + '\r\n--' + boundary + '--';
  var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
    method: 'post',
    contentType: 'multipart/related; boundary=' + boundary,
    payload: body,
    headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()},
  });
  var f = JSON.parse(res.getContentText());
  shareAnyoneWithLink_(f.id);
  var url = f.webViewLink || ('https://docs.google.com/document/d/' + f.id + '/edit');
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Brief Log');
  if (!sh) {
    sh = ss.insertSheet('Brief Log', ss.getSheets().length);
    sh.getRange(1, 1, 1, 4).setValues([['Date', 'Subject', 'Doc URL', 'Kind']]);
    sh.setFrozenRows(1);
  }
  sh.appendRow([new Date().toISOString(), subject, url, kind || 'shop']);
  return url;
}
function briefLog_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Brief Log');
  var out = [];
  if (sh && sh.getLastRow() >= 2) {
    var n = Math.min(60, sh.getLastRow() - 1);
    var vals = sh.getRange(sh.getLastRow() - n + 1, 1, n, 4).getValues();
    for (var i = vals.length - 1; i >= 0; i--) {
      var subj = String(vals[i][1]);
      // rows written before the Kind column existed: sniff the subject
      var kind = String(vals[i][3] || '').toLowerCase();
      if (kind !== 'shop' && kind !== 'admin') kind = /admin/i.test(subj) ? 'admin' : 'shop';
      out.push({date: String(vals[i][0]), subject: subj, url: String(vals[i][2]), kind: kind});
    }
  }
  return {ok: true, briefs: out};
}

/* ---------- Admin Morning Brief — payments, media, delivery logistics ---------- */
function adminBriefHtml_(R) {
  var H = [];
  var TOC = [];
  function sec(icon, title, count, note) {
    var id = smTocId_(title);
    TOC.push({id: id, label: icon + ' ' + title});
    H.push('<h2 id="' + id + '" style="font:700 13px/1.4 Helvetica,Arial,sans-serif;letter-spacing:1.5px;'
      + 'text-transform:uppercase;color:#6f6a63;background:#f4f1ec;border-left:4px solid #2c5d96;'
      + 'margin:22px 0 8px;padding:7px 11px">' + icon + ' ' + title
      + (count != null ? ' <span style="color:#2c5d96">(' + count + ')</span>' : '') + '</h2>');
    if (note) H.push('<p style="margin:0 0 8px;font:12px Helvetica,Arial;color:#8a847b">' + note + '</p>');
  }
  function ul(items) {
    H.push('<ul style="margin:0 0 4px;padding-left:18px;font:13px/1.65 Helvetica,Arial;color:#2b2f33">'
      + items.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>');
  }
  function ref(p) {
    return '<b>' + smName_(p) + '</b> <span style="color:#8a847b">· map #' + smSpot_(p)
      + (p.serial ? ' · ' + p.serial : '') + '</span>';
  }
  H.push('<div style="max-width:760px;margin:0 auto;font-family:Helvetica,Arial,sans-serif">');
  H.push('<div style="text-align:center;background:#f4f7fb;border:1.5px solid #121212;border-bottom:none;'
    + 'border-radius:8px 8px 0 0;padding:16px 18px 12px">'
    + '<img src="' + APP_URL + '/assets/blp-logo.png" alt="Brigham Larson Pianos" '
    +   'style="max-height:30px;max-width:140px">'
    + '<div style="font:700 12px Helvetica,Arial,sans-serif;letter-spacing:3.5px;color:#2c5d96;margin-top:10px">'
    +   'ADMIN MORNING BRIEFING</div>'
    + '<div style="font:700 15px Helvetica,Arial,sans-serif;color:#2b2f33;margin-top:5px">' + R.day + '</div>'
    + '<div style="width:64px;height:3px;background:#c9a227;margin:10px auto 0;border-radius:2px"></div>'
    + '</div>');
  H.push('<div style="border:1.5px solid #121212;border-top:none;border-radius:0 0 8px 8px;padding:16px 18px">');
  var tocInsertAt = H.length;

  // 🚀 rush-fee pianos lead the admin brief too (Mark 12/15)
  if (R.rush && R.rush.length) {
    sec('🚀', 'Rush fee — these go first', R.rush.length,
      'The client paid a rush fee. The shop works these first; delivery planning too.');
    ul(R.rush.map(function (p) {
      return ref(p) + ' <span style="font-size:12px;color:#8a847b">· ' + esc_(p.phase || '—') + ' · '
        + esc_(rushSinceTxt_(p)) + '</span>';
    }));
  }

  // 📋 Exit Prep at the TOP of the admin brief (Mark 12/4): shop work is done,
  // admin closes out + schedules delivery; same list as the shop brief's
  if (R.exitPrep && R.exitPrep.length) {
    sec('📋', 'Exit Prep — with admin now', R.exitPrep.length,
      'Shop work is finished on these. Close out the admin steps and schedule delivery.');
    ul(R.exitPrep.map(function (x) {
      return ref(x.p) + '<br>' + (x.left.length
        ? '<span style="font-size:12px;color:#9e2020">still to do: ' + x.left.join(', ') + '</span>'
        : '<span style="font-size:12px;color:#2f7d4f">all admin steps ticked</span>');
    }));
  }

  // 🆕 temp pianos awaiting approval (Brigham 8/27) — a mover/tech added a
  // piano on the floor; approve or reject from its data card in the app
  if ((R.tempEntries || []).length) {
    sec('🆕', 'Temp pianos awaiting approval', R.tempEntries.length,
      'Open the piano’s card on the map — the amber banner has ✅ Approve / 🗑 Not real. Approving makes it a normal Piano Log row to enrich.');
    ul(R.tempEntries.slice(0, 12).map(function (p) {
      return ref(p) + '<br><span style="font-size:12px;color:#8a6a00">'
        + String(p.tempEntry || '') + ' · spot ' + smSpot_(p) + '</span>';
    }));
  }

  // 🏆 sales matched to a piano by first + last name only (Mark 12/21, Melissa's
  // request 120926terry22): a handoff with no serial is matched to its Piano
  // Log row by the client's name (api/data wonMatch) so it stops showing twice;
  // a partial name match waits here, every morning, for Melissa's ✓ or ✗ on
  // the piano's card (App Setting won_name_matches)
  if ((R.wonNameCheck || []).length) {
    sec('🏆', 'Is this the sold piano?', R.wonNameCheck.length,
      'These sales have no serial, so the Store Map matched each to a Piano Log row by first + last name only. Open the card and tap ✓ Same piano or ✗ Not this piano. ✗ puts the sale back in Coming Soon.');
    ul(R.wonNameCheck.slice(0, 12).map(function (c) {
      var link = APP_URL + '/#piano=' + encodeURIComponent(c.serial || '');
      return '<b>' + esc_(c.lead) + '</b> — ' + esc_(c.closedBy ? c.closedBy + '’s' : 'the') + ' sale ' + esc_(c.sold)
        + (c.sale ? ' (“' + esc_(c.sale) + '”)' : '') + '<br><span style="font-size:12px">matched to '
        + (c.serial ? '<a href="' + link + '">' + esc_(c.piano) + ' · ' + esc_(c.serial) + '</a>' : '<b>' + esc_(c.piano) + '</b> (Piano Log row ' + c.row + ')')
        + ' <span style="color:#8a847b">· owner “' + esc_(c.owner) + '”</span></span>';
    }));
  }

  // 🛠 open time-clock fix requests (Brigham 8/26) — filed from the
  // dashboard's "Request a time fix"; a request leaves this brief the moment
  // someone marks it ✓ Resolved on the Time Clock Adjustments report
  try {
    var cfx = clockFixRows_().rows.filter(function (r) { return r.status === 'open'; });
    if (cfx.length) {
      sec('🛠', 'Time-clock fixes waiting', cfx.length,
        'Fix the punch on Store Map → Reports → ⏰ Day/Piano Clocks and Payroll, then mark it Resolved to clear it from this brief.');
      ul(cfx.slice(0, 12).map(function (r) {
        return '<b>' + String(r.who || '').replace(/<[^>]*>/g, '') + '</b> · ' + r.clock
          + (r.serial ? ' #' + r.serial : '') + ' — ' + String(r.note || '').slice(0, 140)
          + ' <span style="color:#8a847b">(' + r.when + ')</span>';
      }));
    }
  } catch (e) { /* fix list is best-effort in the brief */ }

  // (💡 New app requests & ideas section removed — Mark 11/20; requests stay
  // on Store Map → Reports → 📨 App Requests)

  if (R.noPlan.length || R.adminDrift.length) {
    sec('💰', 'Admin & payments', R.noPlan.length + R.adminDrift.length);
    var a = [];
    if (R.noPlan.length) a.push('<b style="color:#9e2020">' + R.noPlan.length
      + ' queue pianos with no payment plan set</b> (bold = past 25% complete — milestone emails stay off until one is chosen):<br>'
      + '<span style="font-size:12px">' + R.noPlan.slice(0, 15).map(function (x) {
          var nm = esc_(smMakeSerial_(x.p));
          return x.urgent ? '<b>' + nm + '</b>' : nm; }).join('; ') + '</span>');
    R.adminDrift.slice(0, 10).forEach(function (d) {
      a.push(ref(d.p) + '<br><span style="font-size:12px;color:#8a6a00">admin steps not checked: '
        + d.want.join(', ') + '</span>');
    });
    ul(a);
  }

  // 📷 just the pianos that need before or after photos (Mark 11/20)
  if (R.photosNeeded.length) {
    sec('📷', 'Media needed', R.photosNeeded.length);
    ul(R.photosNeeded.map(function (x) {
      return ref(x.p) + ' <span style="font-size:12px;color:#9e2020">— '
        + (x.before && x.after ? 'before + after photos' : x.before ? 'before photos' : 'after photos') + '</span>';
    }));
  }

  if (R.noAddress.length) {
    sec('📍', 'No delivery address found', R.noAddress.length,
      'The Shop Work Map can\'t pin these — add a "City, ST" to the owner cell in the Piano Log.');
    ul(R.noAddress.slice(0, 15).map(function (p) { return ref(p); }));
  }

  if (R.soldPending.length) {
    sec('✓', 'Sold / completed — awaiting delivery', R.soldPending.length,
      'Gold ring on the map. Do not re-sell or re-price these.');
    ul(R.soldPending.map(function (p) { return ref(p); }));
  }

  if (R.missingArrivals.length) {
    sec('🚚', 'Arrivals with no Piano Log row', R.missingArrivals.length,
      'The moving calendar is picking these up, but no owner cell matches the client — add a Coming Soon row so they land on the map when they arrive.');
    ul(R.missingArrivals.map(function (a0) {
      return '<b>' + a0.name + '</b> — ' + a0.date
        + ' <span style="font-size:12px;color:#6f6a63">“' + a0.summary + '”</span>';
    }));
  }

  sec('📚', 'Deep dives', null, 'Tap to open the live report — each has filters, share (↗), and print.');
  ul([
    '<a href="' + APP_URL + '/#report=media" style="color:#2c5d96;font-weight:700">📸 Media Needed</a>',
    '<a href="' + APP_URL + '/#report=waiting" style="color:#2c5d96;font-weight:700">⏳ Waiting On</a>',
    '<a href="' + APP_URL + '/#report=activity" style="color:#2c5d96;font-weight:700">📝 Activity Log</a>',
    '<a href="' + APP_URL + '/#report=briefs" style="color:#2c5d96;font-weight:700">📰 Daily Shop Briefs</a>'
  ]);

  H.push('<p style="margin:22px 0 0;padding-top:10px;border-top:1px solid #e4e0d8;'
    + 'font:11.5px Helvetica,Arial;color:#8a847b">Generated from the live Store Map · '
    + '<a href="' + APP_URL + '" style="color:#2c5d96">open the map</a> · '
    + R.total + ' active pianos</p>');
  H.push('</div></div>');
  H.splice(tocInsertAt, 0, smTocHtml_(TOC, '#2c5d96', '#f0f4fa', '#dbe6f2'));
  return H.join('');
}
function adminAlerts_(R) {
  return R.noPlan.length + R.adminDrift.length + (R.photosNeeded || []).length
    + R.noAddress.length + R.soldPending.length + R.missingArrivals.length + (R.wonNameCheck || []).length;
}
// Requests tab rows filed in the ~26 h before refDate (the brief runs ~6 AM,
// so this is "since yesterday's brief"), newest first
function newRequests_(refDate) {
  var since = new Date((refDate ? new Date(refDate) : new Date()).getTime() - 26 * 3600000);
  var sh = requestsSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var from = Math.max(2, last - 150);
  var vals = sh.getRange(from, 1, last - from + 1, 10).getValues();
  var ICON = {idea: '💡', edit: '✏️', bug: '🐞', question: '❓', training: '🎓', handbook: '📖'};
  var out = [];
  for (var i = vals.length - 1; i >= 0; i--) {
    var d = new Date(vals[i][1]);
    if (!(d > since)) continue;
    var type = String(vals[i][3] || 'request');
    out.push({id: String(vals[i][0]), who: String(vals[i][2] || ''), type: type,
              icon: ICON[type.toLowerCase()] || '📨', text: String(vals[i][4] || ''),
              shot: reqShots_(vals[i][6])[0] || '',
              status: String(vals[i][7] || ''),
              when: Utilities.formatDate(d, 'America/Denver', 'EEE h:mm a')});
  }
  return out;
}

/* Everything the Store Map's My Dashboard needs for one technician,
 * computed from the Time Log (365 days) + the team sheet. Matched by name
 * the same way the Work Clock stores it. */
function techDash_(name) {
  var norm = name.trim().toLowerCase();
  var first = norm.split(/\s+/)[0];
  if (!first) return {ok: false, error: 'no name'};
  var rows = (timeLogRows_(365).rows || []).filter(function (r) {
    var t = r.tech.trim().toLowerCase();
    return t === norm || t.split(/\s+/)[0] === first;
  });

  // per-piano rollup, newest first
  var byPiano = {}, order = [];
  rows.forEach(function (r) {
    if (!r.serial || r.serial === 'MGMT' || r.serial === 'TIDY' || r.serial === 'MAINT' || r.serial === 'KEYS' || r.serial === 'OUTSIDE') return;   // pseudo-serials aren't pianos
    if (!byPiano[r.serial]) { byPiano[r.serial] = {serial: r.serial, piano: r.piano, phases: {}, minutes: 0, last: ''}; order.push(r.serial); }
    var b = byPiano[r.serial];
    b.minutes += r.minutes;
    if (r.phase) b.phases[r.phase] = true;
    if (r.start > b.last) b.last = r.start;
  });
  var pianos = order.map(function (k) {
    var b = byPiano[k];
    return {serial: b.serial, piano: b.piano, phases: Object.keys(b.phases).join(' · '),
            hours: Math.round(b.minutes / 6) / 10, last: b.last};
  }).sort(function (a, b) { return b.last < a.last ? -1 : 1; });

  // PRs: best day, best week, most pianos in a week, longest session
  var perDay = {}, perWeek = {}, weekPianos = {}, longest = null;
  rows.forEach(function (r) {
    var d = Utilities.formatDate(new Date(r.start), 'America/Denver', 'yyyy-MM-dd');
    var w = Utilities.formatDate(new Date(r.start), 'America/Denver', 'YYYY-ww');
    perDay[d] = (perDay[d] || 0) + r.minutes;
    perWeek[w] = (perWeek[w] || 0) + r.minutes;
    if (r.serial !== 'MGMT' && r.serial !== 'TIDY' && r.serial !== 'MAINT' && r.serial !== 'KEYS' && r.serial !== 'OUTSIDE') (weekPianos[w] = weekPianos[w] || {})[r.serial] = true;
    if (!longest || r.minutes > longest.minutes) longest = r;
  });
  function best(map) {
    var bk = null, bv = 0;
    for (var k in map) { if (map[k] > bv) { bv = map[k]; bk = k; } }
    return bk ? {when: bk, minutes: bv} : null;
  }
  var bDay = best(perDay), bWeek = best(perWeek);
  var bWkP = null;
  for (var wk in weekPianos) {
    var n = Object.keys(weekPianos[wk]).length;
    if (!bWkP || n > bWkP.n) bWkP = {when: wk, n: n};
  }
  var today = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
  var prs = {
    bestDayH: bDay ? Math.round(bDay.minutes / 6) / 10 : 0,
    bestDayWhen: bDay ? bDay.when : '',
    bestWeekH: bWeek ? Math.round(bWeek.minutes / 6) / 10 : 0,
    mostPianosWeek: bWkP ? bWkP.n : 0,
    longestSessionH: longest ? Math.round(longest.minutes / 6) / 10 : 0,
    longestSessionPhase: longest ? longest.phase : '',
    todayH: Math.round((perDay[today] || 0) / 6) / 10,
    pianosTouched: pianos.length,
  };

  // anniversary + tenure + work title from the team sheet (start date only leaves here)
  var anniv = null;
  var title = '';
  try {
    var ts = SpreadsheetApp.openById('1j1FP78rRj1jrl2z-_vIg95kN3GuG8TI4dpOheSnIoPc')
      .getSheetByName('Current Team');
    var tv = ts.getRange(2, 1, Math.max(1, ts.getLastRow() - 1), 7).getValues();
    for (var i = 0; i < tv.length; i++) {
      if (String(tv[i][0] || '').trim().toLowerCase() !== first) continue;
      title = String(tv[i][3] || '').trim();   // Position column
      var st = tv[i][6];
      var sd = (st instanceof Date) ? st : null;
      if (!sd) {
        var pm = smParseMonthDay_(st);
        if (pm && pm.y) sd = new Date(pm.y, pm.mo - 1, pm.d);
      }
      if (sd) {
        var now = new Date();
        var next = new Date(now.getFullYear(), sd.getMonth(), sd.getDate());
        if (next < now) next = new Date(now.getFullYear() + 1, sd.getMonth(), sd.getDate());
        anniv = {years: next.getFullYear() - sd.getFullYear(),
                 days: Math.ceil((next - now) / 86400000),
                 date: Utilities.formatDate(next, 'America/Denver', 'MMM d')};
      }
      break;
    }
  } catch (e) {}

  return {ok: true, name: name, title: title, pianos: pianos.slice(0, 250), prs: prs, anniv: anniv};
}

/* The 7:50 AM standup text: today's celebration lines, the safety/standard
 * prompts, and a link to last night's archived brief. Deliberately light —
 * no piano-data fetch, so it answers in a second. */
function briefSms_() {
  var now = new Date();
  var R = {refDate: now, activity: {phases: []}, moves: [], clocked: [],
           queueUp: [], waiting: []};
  // yesterday's clock leader, so the text can name a win
  try {
    var yd = Utilities.formatDate(new Date(now.getTime() - 86400000), 'America/Denver', 'yyyy-MM-dd');
    var per = {};
    (timeLogRows_(3).rows || []).forEach(function (r0) {
      if (Utilities.formatDate(new Date(r0.start), 'America/Denver', 'yyyy-MM-dd') !== yd) return;
      if (!per[r0.tech]) per[r0.tech] = {min: 0, pianos: {}};
      per[r0.tech].min += (r0.minutes || 0);
      per[r0.tech].pianos[r0.serial] = 1;
    });
    R.clocked = Object.keys(per).map(function (t) {
      return {tech: t, hours: Math.round(per[t].min / 6) / 10, pianos: Object.keys(per[t].pianos).length};
    }).sort(function (a, b) { return b.hours - a.hours; });
  } catch (e) {}

  var SU = smStandup_([], R);
  var L = [];
  // kept short (Mark 11/19): every 153 characters is another billed text segment
  L.push('Standup ' + Utilities.formatDate(now, 'America/Denver', 'EEE M/d'));
  (SU.bdays || []).filter(function (b) { return b.off === 0; }).forEach(function (b) {
    L.push('BIRTHDAY: ' + b.name + (b.age ? ' turns ' + b.age : '') + ' - celebrate it!');
  });
  (SU.annivs || []).filter(function (a) { return a.off === 0; }).forEach(function (a) {
    L.push('ANNIVERSARY: ' + a.name + ' - ' + a.years + ' yr' + (a.years > 1 ? 's' : '') + ' at BLP');
  });
  (SU.newFaces || []).filter(function (n) { return n.days <= 7; }).forEach(function (n) {
    L.push('WELCOME: ' + n.name + (n.pos ? ' (' + n.pos + ')' : '') + ', day ' + (n.days + 1));
  });
  // (Work Clock leader line removed with the brief's Work Clock wins — Walter 10/14)
  if (SU.safety) L.push('Safety: ' + SU.safety);
  if (SU.standard) L.push('Standard: ' + SU.standard);

  // last night's shop brief, so the full detail is one tap away
  var url = '';
  try {
    var briefs = (briefLog_().briefs || []).filter(function (b) { return b.kind === 'shop'; });
    if (briefs.length) url = briefs[0].url;
  } catch (e) {}
  // no brief link in the text (Mark 11/19): everyone on this text already gets the
  // shop brief by email (SHOPMGR_TO), so the link only added billed characters

  return {ok: true, text: L.join('\n'), url: url, lines: L.length};
}

function sendShopManagerReportTo_(to, note, dayOffset, opts) {
  opts = opts || {};
  var sendShop = opts.sendShop !== false;
  var sendAdmin = opts.sendAdmin !== false && !note;
  var R = buildShopManagerReport_(dayOffset);
  var alerts = R.blocked.length + R.noCab.length + R.noTrack.length + R.noPhase.length;
  var html = shopManagerHtml_(R);
  if (note) {
    html = '<div style="max-width:760px;margin:0 auto 10px;padding:10px 14px;background:#fdf3ec;'
      + 'border:1px solid #eecfae;border-radius:8px;font:13px Helvetica,Arial;color:#6b5030">'
      + note + '</div>' + html;
  }
  var subject = (note ? '[SAMPLE] ' : '') + 'Shop Manager Briefing — ' + R.day
    + ' · ' + alerts + ' to review';
  var docUrl = '', docErr = '';
  if (sendShop) {
    try { docUrl = briefDoc_(subject, html, 'shop'); } catch (e) { docErr = String(e).slice(0, 200); }
  }
  if (sendShop && docUrl) {
    html = '<div style="max-width:760px;margin:0 auto 10px;text-align:right;font:12px Helvetica,Arial">'
      + '<a href="' + docUrl + '">📄 Open this briefing as a Google Doc</a></div>' + html;
  }
  if (sendShop) {
    MailApp.sendEmail({
      to: to,
      subject: subject,
      htmlBody: html,
      body: 'Shop Manager Briefing ' + R.day + '\n'
        + R.activity.total + ' changes logged, ' + alerts + ' items needing attention.\n'
        + 'Open in HTML for the full briefing.',
      name: 'BLP Store Map',
    });
  }
  // the Admin Morning Brief rides the same build — payments, media, logistics
  var adm = {sent: false};
  if (sendAdmin) {
    try {
      var aHtml = adminBriefHtml_(R);
      var aAlerts = adminAlerts_(R);
      var aSubject = 'Admin Morning Briefing — ' + R.day + ' · ' + aAlerts + ' to review';
      var aDoc = '';
      try { aDoc = briefDoc_(aSubject, aHtml, 'admin'); } catch (e2) {}
      if (aDoc) {
        aHtml = '<div style="max-width:760px;margin:0 auto 10px;text-align:right;font:12px Helvetica,Arial">'
          + '<a href="' + aDoc + '">📄 Open this briefing as a Google Doc</a></div>' + aHtml;
      }
      MailApp.sendEmail({to: ADMIN_TO, subject: aSubject, htmlBody: aHtml,
        body: 'Admin Morning Briefing ' + R.day + ' — ' + aAlerts + ' items. Open in HTML.',
        name: 'BLP Store Map'});
      adm = {sent: true, to: ADMIN_TO, alerts: aAlerts, doc: aDoc};
    } catch (e3) { adm = {sent: false, err: String(e3).slice(0, 160)}; }
  }
  return {ok: true, to: sendShop ? to : '', alerts: alerts, changes: R.activity.total, doc: docUrl, docErr: docErr, admin: adm, shopSent: sendShop};
}
// build + archive today's brief as a Google Doc WITHOUT emailing (for testing
// and for regenerating a doc on demand)
function briefDocOnly_(dayOffset) {
  var R = buildShopManagerReport_(dayOffset);
  var alerts = R.blocked.length + R.noCab.length + R.noTrack.length + R.noPhase.length;
  var subject = 'Shop Manager Briefing — ' + R.day + ' · ' + alerts + ' to review';
  return {ok: true, doc: briefDoc_(subject, shopManagerHtml_(R), 'shop')};
}

function setupShopManagerBriefing() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sendShopManagerReport') ScriptApp.deleteTrigger(t);
  });
  // 6–7 PM Denver the EVENING BEFORE: both briefs land before the team goes
  // home, describing the next working day's standup
  ScriptApp.newTrigger('sendShopManagerReport').timeBased()
    .everyDays(1).atHour(18).nearMinute(30).inTimezone('America/Denver').create();
  return 'Briefings scheduled — evenings ~6:30 PM for the next morning. Shop: '
    + SHOPMGR_TO + ' | Admin: ' + ADMIN_TO;
}
/* 7:45am cadence (Karmel 9/20): shop briefs Mon–Fri, admin briefs Mon–Sat,
 * never Sunday. Both use EMAIL plus a TEXT carrying the doc link. Shop brief
 * texts managers + owners; admin brief texts Melissa + owners (info@ is a
 * mailbox — email only). Replaces the evening send (Brigham 8/28). */
var SHOP_TEXT_NAMES = [];             // shop brief link text OFF (Mark 11/19): the brief is emailed to everyone who'd get it; no text copy
var ADMIN_TEXT_NAMES = ['Karmel'];    // admin brief link: Karmel only (Brigham 10/21)
function morningBriefs() {
  var mb0 = Date.now();
  try { scorecardSnapshot_(); } catch (eSnap) { /* trends resume tomorrow */ }
  reqlogAdd_('TRIGGER morningBriefs: scorecard', Date.now() - mb0);
  var dow = Number(Utilities.formatDate(new Date(), 'America/Denver', 'u'));
  if (dow === 7) return {ok: true, skipped: 'Sunday — no shop/admin brief'};
  // Korban's buffing blocks follow the queue every morning (Mark 10/19): the
  // week's events are rewritten from the live buffing list, so what he taps
  // done drops off and the next job moves up before he reaches 11:00
  if (dow <= 5) {
    try { var rbm = refreshBuffing_({}); reqlogAdd_('TRIGGER morningBriefs: buffing refresh ' + (rbm.updated || 0), Date.now() - mb0); }
    catch (eRb) { /* the calendar keeps Friday's text */ }
  }
  // a dated down payment ticks the "$1000 Queue Payment" step before the
  // Admin Brief reads the steps (Melissa 10/7, 100726terry85)
  try { var dps = dpStepSync_(false); reqlogAdd_('TRIGGER morningBriefs: dp steps ' + ((dps.changed || []).length), Date.now() - mb0); }
  catch (eDp0) {}
  // 💰 payment milestone emails for any piano that crossed a mark since the last one (Mark 10/23)
  try { var pmsw = payMilestoneSweep_(false); reqlogAdd_('TRIGGER morningBriefs: milestone sweep ' + ((pmsw.sent || []).length), Date.now() - mb0); }
  catch (eDp) { /* tomorrow's run catches up */ }
  var sendShop = dow <= 5;
  var sendAdmin = dow <= 6;
  var r = sendShopManagerReportTo_(SHOPMGR_TO, null, 0, {sendShop: sendShop, sendAdmin: sendAdmin});
  reqlogAdd_('TRIGGER morningBriefs: briefs built+sent', Date.now() - mb0);
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'EEE M/d');
  if (sendShop) {
    notifyTeam_(SHOP_TEXT_NAMES,
      '🌅 Shop brief ' + day + ' — ' + r.alerts + ' to review. ' + (r.doc || APP_URL));
  }
  if (r.admin && r.admin.sent) {
    notifyTeam_(ADMIN_TEXT_NAMES,
      '🌅 Admin brief ' + day + ' — ' + r.admin.alerts + ' to review. ' + (r.admin.doc || APP_URL));
  }
  return r;
}
function sendShopManagerReport() {
  // OFF (Walter 10/15): the briefs go out once, from morningBriefs at ~7:45 AM.
  // This old evening send still fired Mon–Thu ~6:30 PM from a trigger owned by
  // another account (this one can't delete it), so everyone got the brief twice.
  return {ok: true, skipped: 'evening brief retired — morningBriefs sends the brief'};
  var hour = Number(Utilities.formatDate(new Date(), 'America/Denver', 'H'));
  // the briefs moved to an evening send. A stale morning trigger still exists
  // under another account (getProjectTriggers can't delete another user's), so
  // ignore any firing before noon rather than double-send. Do not use
  // isManualRun_() here — it returns true in this script, which broke Sunday gates.
  if (hour < 12) return;
  // Stale evening trigger: shop/admin briefs now ride morningBriefs. Never send
  // this old combined brief Friday/Saturday/Sunday.
  var dow = Number(Utilities.formatDate(new Date(), 'America/Denver', 'u'));  // 1=Mon..7=Sun
  if (dow === 5 || dow === 6 || dow === 7) return;   // Fri/Sat/Sun evenings off
  return sendShopManagerReportTo_(SHOPMGR_TO, null, 1);
}

function setCabinetry_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'CABINETRY') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('CABINETRY'); col = last + 1; }
  var val = String(req.cabinetry == null ? '' : req.cabinetry).trim();
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, cabinetry: val};
}

/* ===================== APP UPDATES + TEAM TEXTS =====================
 * Brigham logs app updates on an "App Updates" tab; the 📣 App Updates
 * report shows what's been shared and what hasn't, and one button texts
 * everything since the last share to the chosen audience. */
var UPDATE_AUDIENCES = {
  managers: ['Mark Hales', 'Matthew Wessman', 'Jacob Mower'],
  admins: ['Melissa Terry'],   // Lisa Litton left (Mark 11/3)
};
function appUpdatesSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('App Updates');
  if (!sh) {
    sh = ss.insertSheet('App Updates', ss.getSheets().length);
    sh.getRange(1, 1, 1, 5).setValues([['At', 'Update', 'By', 'Shared at', 'Audience']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function updateAdmin_(g) { return payrollAdmin_(g) || timelogAdmin_(g); }
/* 💵 Pay Rates tab of the payroll spreadsheet (Brigham 10/20): Name as on
 * the clock | Hourly rate | Effective (yyyy-mm-dd) | Source | Note. Several
 * rows per person are allowed (a raise = a new row with its date; the app
 * picks the latest effective row on or before each session). The row named
 * BURDEN holds the employer-tax multiplier (0.079 = 7.9%). Served only to a
 * signed-in owner — never through a GET. */
function payRates_() {
  var sh = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I').getSheetByName('Pay Rates');
  if (!sh) return {ok: true, rates: [], burden: 0, note: 'no Pay Rates tab'};
  var last = sh.getLastRow();
  var vals = last >= 2 ? sh.getRange(2, 1, last - 1, 5).getValues() : [];
  var rates = [], burden = 0;
  vals.forEach(function (v) {
    var name = String(v[0] || '').trim();
    if (!name) return;
    var rate = parseFloat(String(v[1] || '').replace(/[^0-9.]/g, ''));
    var eff = v[2] instanceof Date ? Utilities.formatDate(v[2], 'America/Denver', 'yyyy-MM-dd') : String(v[2] || '').trim().slice(0, 10);
    if (name.toUpperCase() === 'BURDEN') { if (!isNaN(rate)) burden = rate; return; }
    rates.push({name: name, rate: isNaN(rate) ? null : rate, effective: eff, note: String(v[4] || '').trim()});
  });
  return {ok: true, rates: rates, burden: burden};
}
function appUpdateAdd_(req, who) {
  if (!updateAdmin_(req._g)) return {error: 'Only owners, Melissa, or the managers can log app updates (Google sign-in required).'};
  var text = String(req.text || '').trim().slice(0, 400);
  if (!text) return {error: 'write the update first'};
  appUpdatesSheet_().appendRow([new Date().toISOString(), text,
    String((req._g && (req._g.name || req._g.email)) || who || ''), '', '']);
  return {ok: true};
}
function appUpdatesRows_() {
  var sh = appUpdatesSheet_();
  var out = [];
  var last = sh.getLastRow();
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 5).getValues();
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      if (!v[1]) continue;
      out.push({row: i + 2, at: String(v[0] || ''), text: String(v[1]),
                by: String(v[2] || ''), sharedAt: String(v[3] || ''), audience: String(v[4] || '')});
    }
  }
  out.reverse();
  return {ok: true, rows: out.slice(0, 300)};
}
function shareUpdates_(req, who) {
  if (!updateAdmin_(req._g)) return {error: 'Only owners, Melissa, or the managers can text updates.'};
  var audience = String(req.audience || 'team');
  var sh = appUpdatesSheet_();
  var last = sh.getLastRow();
  if (last < 2) return {error: 'no updates logged yet'};
  var vals = sh.getRange(2, 1, last - 1, 5).getValues();
  var unshared = [];
  for (var i = 0; i < vals.length; i++) {
    if (vals[i][1] && !String(vals[i][3] || '').trim()) unshared.push({row: i + 2, text: String(vals[i][1])});
  }
  if (!unshared.length) return {error: 'nothing new since the last share'};
  var names;
  if (audience === 'team') {
    names = teamPhones_().phones.map(function (p) { return p.name; });
  } else {
    names = UPDATE_AUDIENCES[audience] || [];
  }
  if (!names.length) return {error: 'no one to text for audience ' + audience};
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
  var msg = '📣 BLP app updates (' + day + '):';
  for (var j = 0; j < unshared.length; j++) {
    var line = '\n' + (j + 1) + ') ' + unshared[j].text;
    if ((msg + line).length > 1100) {
      msg += '\n…and ' + (unshared.length - j) + ' more — full list: Store Map → Reports → 📣 App Updates';
      break;
    }
    msg += line;
  }
  notifyTeam_(names, msg);
  var nowIso = new Date().toISOString();
  for (var k = 0; k < unshared.length; k++) {
    sh.getRange(unshared[k].row, 4, 1, 2).setValues([[nowIso, audience]]);
  }
  return {ok: true, updates: unshared.length, sent: names.length, audience: audience};
}

/* ===================== 🗒 TASK BOARDS (Brigham 8/28) =====================
 * Per-person kanban ("BLP Kanban"): every team member has a board with
 * To Do / Doing / Done. Rows live on a "Task Boards" tab; the app filters
 * per owner and owners can open anyone's board from the face strip. */
function taskBoardSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Task Boards');
  if (!sh) {
    sh = ss.insertSheet('Task Boards', ss.getSheets().length);
    sh.getRange(1, 1, 1, 12).setValues([['Id', 'Owner', 'Col', 'Text', 'Serial', 'Due', 'From', 'Created', 'Done at', 'Order', 'Notes', 'Snooze until']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function boardColsSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Board Columns');
  if (!sh) {
    sh = ss.insertSheet('Board Columns', ss.getSheets().length);
    sh.getRange(1, 1, 1, 2).setValues([['Owner', 'Cols JSON']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function boardColsAll_() {
  var sh = boardColsSheet_();
  var last = sh.getLastRow();
  var out = {};
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (!vals[i][0]) continue;
      try { out[String(vals[i][0]).toLowerCase()] = JSON.parse(String(vals[i][1] || '[]')); }
      catch (e) {}
    }
  }
  return out;
}
function setBoardCols_(req) {
  var owner = String(req.owner || '').trim();
  if (!owner) return {error: 'owner required'};
  var cols = req.cols;
  if (!cols || !cols.length || cols.length > 30) return {error: 'bad columns'};
  var sh = boardColsSheet_();
  var last = sh.getLastRow();
  var row = -1;
  if (last >= 2) {
    var owners = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < owners.length; i++) {
      if (String(owners[i][0]).toLowerCase() === owner.toLowerCase()) { row = i + 2; break; }
    }
  }
  var json = JSON.stringify(cols).slice(0, 2000);
  if (row < 0) sh.appendRow([owner, json]);
  else sh.getRange(row, 2).setValue(json);
  return {ok: true};
}
function taskBoardRows_() {
  var sh = taskBoardSheet_();
  var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 12).getValues();
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      if (!v[0] || !v[3]) continue;
      out.push({id: String(v[0]), owner: String(v[1] || ''), col: String(v[2] || 'todo'),
        text: String(v[3]).slice(0, 2000), serial: String(v[4] || ''), due: String(v[5] || ''),
        from: String(v[6] || ''), created: String(v[7] || ''), done: String(v[8] || ''),
        order: v[9] === '' || v[9] == null ? null : Number(v[9]),
        notes: String(v[10] || '').slice(0, 2000), snooze: String(v[11] || '')});
    }
  }
  return {ok: true, rows: out, cols: boardColsAll_()};
}
/* When someone touches a board that isn't their own, tell the owner:
 * Brigham & Karmel get a text, everyone else gets an email — each with a
 * link straight to the card (#card=<id>). Best-effort, never blocks the op. */
var TB_TEXT_OWNERS = {'brigham larson': 'Karmel', 'karmel larson': 'Karmel'};   // task-board texts go to Karmel only, incl. Brigham's board (Brigham 10/21)
function tbOwnerEmail_(firstName) {
  try {
    var ts = SpreadsheetApp.openById('1j1FP78rRj1jrl2z-_vIg95kN3GuG8TI4dpOheSnIoPc')
      .getSheetByName('Current Team');
    var tv = ts.getRange(2, 1, Math.max(1, ts.getLastRow() - 1), 31).getValues();
    for (var k = 0; k < tv.length; k++) {
      if (String(tv[k][0] || '').trim().toLowerCase() === String(firstName || '').toLowerCase()) {
        var em = String(tv[k][30] || '').trim();
        if (em.indexOf('@') > 0) return em;
      }
    }
  } catch (e) {}
  return '';
}
function tbNotify_(owner, who, what, cardId, cardText) {
  try {
    owner = String(owner || '').trim();
    if (!owner) return;
    var norm = function (s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); };
    var actorName = String(who || '').replace(/\s*<[^>]*>\s*/, ' ').replace(/\s*\(.*\)\s*$/, '').trim();
    var am = /<([^>]+)>/.exec(String(who || ''));
    var actorEmail = am ? am[1].toLowerCase() : '';
    if (norm(actorName) && norm(actorName) === norm(owner)) return;   // own board
    var link = cardId ? APP_URL + '/#card=' + encodeURIComponent(cardId) : APP_URL + '/#tboard';
    var snippet = cardText ? ' — “' + String(cardText).slice(0, 90)
      + (String(cardText).length > 90 ? '…' : '') + '”' : '';
    var actor = actorName || 'Someone';
    if (TB_TEXT_OWNERS[norm(owner)]) {
      notifyTeam_([TB_TEXT_OWNERS[norm(owner)]],
        '🗒 Task board: ' + actor + ' ' + what + snippet + ' ' + link);
      return;
    }
    var email = tbOwnerEmail_(owner.split(/\s+/)[0]);
    if (!email || email.toLowerCase() === actorEmail) return;
    MailApp.sendEmail({
      to: email,
      subject: '🗒 Your task board — ' + actor + ' ' + what,
      htmlBody: '<div style="font:14px/1.5 Helvetica,Arial,sans-serif;color:#1d2126">'
        + '<p><b>' + actor + '</b> ' + what + ' on your BLP task board.</p>'
        + (cardText ? '<p style="border-left:3px solid #9e2020;padding:6px 12px;background:#f7f8f9">'
            + String(cardText).slice(0, 200) + '</p>' : '')
        + '<p><a href="' + link + '" style="background:#9e2020;color:#fff;padding:10px 18px;'
        + 'border-radius:8px;text-decoration:none;font-weight:700">Open the card</a></p>'
        + '<p style="color:#8a929a;font-size:12px">Brigham Larson Pianos — Store Map</p></div>'});
  } catch (e) { /* notification is best-effort */ }
}
function taskCard_(req, who) {
  var sh = taskBoardSheet_();
  var op = String(req.op || '');
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  if (op === 'add') {
    var text = String(req.text || '').trim().slice(0, 2000);
    if (!text) return {error: 'write the card first'};
    // the Supabase write proxy mirrors adds here and passes the id it
    // already assigned — honoring it keeps sheet and Supabase in step
    var id = /^tc[a-z0-9]{6,20}$/.test(String(req.forceId || '')) ? String(req.forceId)
      : 'tc' + Date.now().toString(36) + Math.floor(Math.random() * 1e4);
    var ord = Number(req.order);
    if (!isFinite(ord)) ord = 0;
    sh.appendRow([id, String(req.owner || name).slice(0, 40), 'todo', text,
      String(req.serial || '').slice(0, 20), String(req.due || '').slice(0, 12),
      String(req.from || (req.owner && req.owner !== name ? name : '')).slice(0, 30),
      new Date().toISOString(), '', ord]);
    tbNotify_(String(req.owner || ''), who, 'added a card to your board', id, text);
    return {ok: true, id: id};
  }
  if (op === 'setcols') return setBoardCols_(req);
  // ops on an existing card — find its row by Id
  var last = sh.getLastRow();
  var ids = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  var row = -1;
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(req.id || '')) { row = i + 2; break; }
  }
  if (row < 0) return {error: 'card not found'};
  // whose board this card sits on + its text, for change notifications
  var rowVals = sh.getRange(row, 2, 1, 6).getValues()[0];
  var rowOwner = String(rowVals[0] || ''), rowText = String(rowVals[2] || ''), rowFrom = String(rowVals[5] || '');
  var tbLink = APP_URL + '/#card=' + encodeURIComponent(String(req.id || ''));
  if (op === 'move') {
    var col = String(req.col || '').slice(0, 24);
    if (!col) return {error: 'bad column'};
    var prevCol = String(rowVals[1] || '');
    sh.getRange(row, 3).setValue(col);
    sh.getRange(row, 9).setValue(col === 'done' ? new Date().toISOString() : '');
    if (req.order !== undefined && isFinite(Number(req.order)))
      sh.getRange(row, 10).setValue(Number(req.order));
    if (col !== prevCol) tbNotify_(rowOwner, who, 'moved a card to ' + col, String(req.id), rowText);
    return {ok: true};
  }
  if (op === 'edit') {
    if (req.text !== undefined) sh.getRange(row, 4).setValue(String(req.text).trim().slice(0, 2000));
    if (req.due !== undefined) sh.getRange(row, 6).setValue(String(req.due).slice(0, 12));
    if (req.serial !== undefined) sh.getRange(row, 5).setValue(String(req.serial).slice(0, 20));
    tbNotify_(rowOwner, who, 'updated a card', String(req.id),
      req.text !== undefined ? String(req.text) : rowText);
    return {ok: true};
  }
  if (op === 'note') {
    var txt = String(req.text || '').trim().slice(0, 300);
    if (!txt) return {error: 'no note'};
    var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
    var line = stamp + ' ' + (name || 'team') + ': ' + txt;
    var prev = String(sh.getRange(row, 11).getValue() || '').trim();
    sh.getRange(row, 11).setValue(prev ? line + '\n' + prev : line);
    tbNotify_(rowOwner, who, 'added a note — ' + txt.slice(0, 80), String(req.id), rowText);
    // the OTHER side of the card hears every note too (Mark 10/14): when the
    // card's owner writes, the person who sent it gets a text — the
    // conversation lives on the card instead of in side texts
    try {
      var normN = function (s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); };
      if (rowFrom && normN(name) === normN(rowOwner) && normN(rowFrom) !== normN(rowOwner)) {
        notifyTeam_([rowFrom], '💬 ' + (name || 'Someone') + ' replied on the card you sent — "' + txt.slice(0, 120) + '" · reply on the card: ' + tbLink);
      }
    } catch (eC) { /* best-effort */ }
    // @mentions (Melissa 8/29): "@brigham" in a note pings that person
    // directly — text for the owners, BLP email for everyone else. The
    // card owner already got the plain note notification above.
    var MENTION_FULL = {brigham: 'Brigham Larson', karmel: 'Karmel Larson'};
    var mSeen = {};
    var mOwnerFirst = String(rowOwner || '').trim().split(/\s+/)[0].toLowerCase();
    var mm, mre = /@([a-z]+)/gi;
    while ((mm = mre.exec(txt))) {
      var mfn = mm[1].toLowerCase();
      if (mSeen[mfn] || mfn === mOwnerFirst) continue;
      mSeen[mfn] = 1;
      tbNotify_(MENTION_FULL[mfn] || mfn, who,
        'mentioned you in a note — ' + txt.slice(0, 120), String(req.id), rowText);
    }
    return {ok: true, line: line};
  }
  if (op === 'snooze') {
    sh.getRange(row, 12).setValue(String(req.until || '').slice(0, 12));
    tbNotify_(rowOwner, who, req.until ? 'snoozed a card until ' + String(req.until).slice(0, 10)
      : 'woke a card up', String(req.id), rowText);
    return {ok: true};
  }
  if (op === 'reassign') {
    var target = String(req.owner || '').trim().slice(0, 40);
    if (!target) return {error: 'who gets it?'};
    var prevOwner = String(sh.getRange(row, 2).getValue() || '');
    var back = !!req.back;   // Done on a card someone sent you → back to THEM (Mark 10/14)
    sh.getRange(row, 2).setValue(target);          // new owner
    sh.getRange(row, 3).setValue(back ? 'back' : 'todo');   // ✅ Back to you, or their To Do
    sh.getRange(row, 7).setValue(name.slice(0, 30));   // from = who handed it over
    sh.getRange(row, 10).setValue(-(Date.now() / 1e6));  // top of their board
    var rnote = back
      ? '\u2705 finished by ' + (name || 'team') + ' \u2014 back to ' + target
      : '\u21aa reassigned from ' + (prevOwner || 'someone') + ' to ' + target
        + (req.note ? ' \u2014 ' + String(req.note).trim().slice(0, 200) : '');
    var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
    var line = stamp + ' ' + (name || 'team') + ': ' + rnote;
    var prev = String(sh.getRange(row, 11).getValue() || '').trim();
    sh.getRange(row, 11).setValue(prev ? line + '\n' + prev : line);
    if (back) {
      try { notifyTeam_([target], '\u2705 ' + (name || 'Someone') + ' finished your card \u201c' + rowText.slice(0, 90) + '\u201d \u2014 it is back on your board under \u2705 Back to you: ' + tbLink); } catch (eB) {}
    } else {
      tbNotify_(target, who, 'sent a card to your board'
        + (req.note ? ' — ' + String(req.note).trim().slice(0, 80) : ''), String(req.id), rowText);
    }
    return {ok: true, line: line};
  }
  if (op === 'del' || op === 'archive') {
    // NEVER delete (Brigham 8/28) — archive: off every board, kept forever
    sh.getRange(row, 3).setValue('archived');
    sh.getRange(row, 9).setValue(new Date().toISOString());
    tbNotify_(rowOwner, who, 'marked a card done (archived)', '', rowText);
    return {ok: true, archived: true};
  }
  if (op === 'setcols') return setBoardCols_(req);
  return {error: 'bad op'};
}

/* ===================== TIME OFF + TRAINING requests =====================
 * Request menu popups. Time Off -> "Time Off" tab + email shop@ + text Mark;
 * dashboards show each person's own time off, the admin Time Off report
 * shows everyone. Training -> "Training Requests" tab + email shop@ + text
 * Mark AND Jacob. Texts go through the sales app's request-notify. */
var TIMEOFF_TAB = 'Time Off';
/* ⏰ Late-clock nudge (Brigham 8/27): weekday evenings after ~6pm, anyone
 * still on the day clock or a piano clock — movers excepted, they work
 * evening deliveries — gets a text asking what time their clock-out
 * should be corrected to. One-time trigger install: run
 * setupLateClockNudge() from the editor. */
/* Run once from the editor (as karmel@). Production triggers for the 6AM
 * report + evening briefs are OWNED BY brigham@ ("Other user" on the
 * Triggers page) — ScriptApp only sees the CURRENT user's triggers, so
 * they were never at risk. This cleans up karmel-owned duplicates (a
 * karmel sendDailyReport would DOUBLE the 6AM email) and installs only
 * what has no owner yet: the Monday digest + the 6pm late-clock nudge. */
function reinstallAllTriggers() {
  var removed = [];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var h = t.getHandlerFunction();
    if (h === 'sendDailyReport' || h === 'sendShopManagerReport') {
      ScriptApp.deleteTrigger(t); removed.push(h);
    }
  });
  setupAdminDigest_();            // Monday 8 AM digest (no owner anywhere)
  setupLateClockNudge();          // 6-7 PM late-clock texts (new)
  var list = ScriptApp.getProjectTriggers().map(function (t) {
    return t.getHandlerFunction();
  });
  Logger.log('removed dupes: ' + (removed.join(', ') || 'none')
    + ' | my triggers now: ' + list.join(', '));
  return 'removed: ' + removed.join(',') + ' | now: ' + list.join(',');
}
/* TEMP (8/27): repair triggers for the EXECUTING user.
 *  mode=ensureall — full production set, delete-then-recreate each:
 *    6AM report, ~6:30PM briefs, Monday 8AM digest, 6PM late-clock nudge.
 *    Does NOT recreate the retired Friday-report sweep.
 *  mode=nudgeonly — just the digest + nudge, leave report/briefs alone. */
function fixTriggers_(mode) {
  if (mode !== 'ensureall' && mode !== 'nudgeonly' && mode !== 'fridayonly'
    && mode !== 'briefsonly' && mode !== 'nofriday' && mode !== 'movernudge') return {error: 'mode?'};
  var mine = ScriptApp.getProjectTriggers();
  var removed = [];
  mine.forEach(function (t) {
    var h = t.getHandlerFunction();
    var kill = mode === 'ensureall'
      ? ['sendDailyReport', 'sendShopManagerReport', 'morningBriefs', 'mondayAdminDigest', 'lateClockNudge', 'fridaySweep', 'moverMorningNudge'].indexOf(h) >= 0
      : mode === 'movernudge' ? h === 'moverMorningNudge'
      : (mode === 'fridayonly' || mode === 'nofriday') ? h === 'fridaySweep'
      : mode === 'briefsonly' ? ['sendShopManagerReport', 'morningBriefs'].indexOf(h) >= 0
      : ['mondayAdminDigest', 'lateClockNudge'].indexOf(h) >= 0;
    if (kill) { ScriptApp.deleteTrigger(t); removed.push(h); }
  });
  if (mode === 'ensureall') {
    ScriptApp.newTrigger('sendDailyReport').timeBased()
      .everyDays(1).atHour(6).inTimezone('America/Denver').create();
  }
  // both morning briefs (emails + texts) — ~7:45am, weekday-gated inside
  if (mode === 'ensureall' || mode === 'briefsonly') {
    ScriptApp.newTrigger('morningBriefs').timeBased()
      .everyDays(1).atHour(7).nearMinute(45).inTimezone('America/Denver').create();
  }
  // movers' 10 AM "still clocked in" text (Walter 10/1)
  if (mode === 'ensureall' || mode === 'movernudge') {
    ScriptApp.newTrigger('moverMorningNudge').timeBased()
      .everyDays(1).atHour(10).inTimezone('America/Denver').create();
  }
  if (mode !== 'fridayonly' && mode !== 'nofriday' && mode !== 'movernudge') {
    ScriptApp.newTrigger('mondayAdminDigest').timeBased()
      .onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(8).inTimezone('America/Denver').create();
    ScriptApp.newTrigger('lateClockNudge').timeBased()
      .everyDays(1).atHour(18).inTimezone('America/Denver').create();
  }
  // Friday-report chaser retired (Karmel 2026-09-20): weekly tech reports now
  // happen Thursdays, so ensureall must not recreate the old Friday/Saturday triggers.
  if (mode === 'fridayonly') {
    ScriptApp.newTrigger('fridaySweep').timeBased()
      .onWeekDay(ScriptApp.WeekDay.FRIDAY).atHour(18).nearMinute(15).inTimezone('America/Denver').create();
    ScriptApp.newTrigger('fridaySweep').timeBased()
      .onWeekDay(ScriptApp.WeekDay.SATURDAY).atHour(10).inTimezone('America/Denver').create();
  }
  var now = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  return {ok: true, mode: mode, removed: removed, triggers: now};
}
// Run this once from the editor (Run ▸ setupMoverMorningNudge) to install
// the movers' 10 AM text — the fixtriggers GET needs the team PIN.
function setupMoverMorningNudge() {
  var r = fixTriggers_('movernudge');
  Logger.log('moverMorningNudge trigger installed (daily, 10-11am Denver): ' + JSON.stringify(r));
  return r;
}
function setupLateClockNudge() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'lateClockNudge') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('lateClockNudge').timeBased()
    .everyDays(1).atHour(18).inTimezone('America/Denver').create();
  Logger.log('lateClockNudge trigger installed (daily, 6-7pm Denver)');
}
var MOVERS_MEMO = null;
var MOVERS_KNOWN = false;   // true once the list came from the roster or its saved copy
function moverFirsts_() {
  // mover first names from the BLP TEAM roster's Position column
  if (MOVERS_MEMO) return MOVERS_MEMO;
  var out = {}, live = false;
  try {
    var r = UrlFetchApp.fetch(
      'https://blpsalesapp.netlify.app/.netlify/functions/team-roster?key=pianoman',
      {muteHttpExceptions: true});
    var rows = (JSON.parse(r.getContentText()).tabs || {})['Current Team'] || [];
    for (var i = 1; i < rows.length; i++) {
      if (/mover/i.test(String(rows[i][2] || ''))) {
        out[String(rows[i][0] || '').trim().toLowerCase()] = 1;
      }
    }
    live = rows.length > 1;
  } catch (e) {}
  // a failed roster read used to come back as "no movers", and the next
  // forgotten-clock sweep stamped Josh and Thayne out at 6:00 PM on 10/5
  // (Walter 10/7). Keep the last good list and fall back to it; with none,
  // MOVERS_KNOWN stays false and the sweeps close nothing this run.
  var props = PropertiesService.getScriptProperties();
  if (live) {
    MOVERS_KNOWN = true;
    try { props.setProperty('MOVERS_LAST', JSON.stringify(out)); } catch (eS) {}
  } else {
    try {
      var saved = JSON.parse(props.getProperty('MOVERS_LAST') || 'null');
      if (saved) { out = saved; MOVERS_KNOWN = true; }
    } catch (eR) {}
  }
  MOVERS_MEMO = out;
  return out;
}
/* Admin first names from the roster's Position column (Mark 10/23: admins
 * never get the piano clock reminder — Melissa was texted after one
 * Management session). "Larson Family / Administrator" counts; a position
 * that also names shop work (technician, rebuilder, tuner, refinisher,
 * intern, shop manager) does not. Last good list kept for a failed read. */
var ADMINS_MEMO = null;
function adminFirsts_() {
  if (ADMINS_MEMO) return ADMINS_MEMO;
  var out = {}, live = false;
  try {
    var r = UrlFetchApp.fetch('https://blpsalesapp.netlify.app/.netlify/functions/team-roster?key=pianoman', {muteHttpExceptions: true});
    var rows = (JSON.parse(r.getContentText()).tabs || {})['Current Team'] || [];
    for (var i = 1; i < rows.length; i++) {
      var pos = String(rows[i][2] || '');
      if (/\badmin/i.test(pos) && !/technician|rebuild|tuner|refinish|intern|shop manager/i.test(pos)) {
        out[String(rows[i][0] || '').trim().toLowerCase()] = 1;
      }
    }
    live = rows.length > 1;
  } catch (e) {}
  var props = PropertiesService.getScriptProperties();
  if (live) { try { props.setProperty('ADMINS_LAST', JSON.stringify(out)); } catch (eS) {} }
  else { try { out = JSON.parse(props.getProperty('ADMINS_LAST') || 'null') || out; } catch (eR) {} }
  ADMINS_MEMO = out;
  return out;
}
/* ---------- Retired Friday-report chaser (Brigham 8/28; retired Karmel 2026-09-20) ----------
 * Weekly tech reports now happen Thursdays. The old Friday/Saturday sweep is
 * disabled; this block remains so old trigger/function references fail safe
 * until the live Apps Script project is cleaned up. */
var FRIDAY_EXCLUDE = ['courtney', 'victoria'];
var FRIDAY_COPY = ['Karmel'];   // Friday report chaser summaries: Karmel only (Brigham 10/21)
function fridayReportStatus_(dayOffset) {
  var when = new Date(Date.now() + (dayOffset || 0) * 86400000);
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var year = Utilities.formatDate(when, 'America/Denver', 'yyyy');
  var sh = null, tabs = ss.getSheets();
  for (var i = 0; i < tabs.length; i++) {
    if (tabs[i].getName().indexOf(year) >= 0) { sh = tabs[i]; break; }
  }
  if (!sh) return {error: 'no ' + year + ' tab'};
  var vals = sh.getDataRange().getValues();
  var today = Utilities.formatDate(when, 'America/Denver', 'M/d/yy');
  var col = -1;
  for (var c = 1; c < vals[0].length; c++) {
    var h = vals[0][c];
    var hs = (h instanceof Date) ? Utilities.formatDate(h, 'America/Denver', 'M/d/yy')
      : String(h || '').trim();
    if (hs === today) { col = c; break; }
  }
  if (col < 0) return {error: 'no column headed ' + today + ' — not a report day'};
  var missing = [], done = [];
  for (var r = 1; r < vals.length; r++) {
    var n = String(vals[r][0] || '').trim();
    if (!n || FRIDAY_EXCLUDE.indexOf(n.toLowerCase()) >= 0) continue;
    (String(vals[r][col] || '').trim() ? done : missing).push(n);
  }
  return {ok: true, missing: missing, done: done,
    dateKey: Utilities.formatDate(when, 'America/Denver', 'yyyy-MM-dd')};
}
function fridaySweep() {
  return {ok: true, disabled: true, reason: 'Friday report sweep retired; weekly tech reports are due Thursday.'};
}
function fridaySweepRun_(send, dayOffset) {
  if (dayOffset === undefined) {
    // manual runs: on a Saturday, chase yesterday's (Friday's) column
    dayOffset = Utilities.formatDate(new Date(), 'America/Denver', 'u') === '6' ? -1 : 0;
  }
  var st = fridayReportStatus_(dayOffset);
  if (!st.ok) return st;
  var now = new Date();
  var log = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I')
    .getSheetByName('Reminder Log');
  // what already went out today (idempotency across sweeps + retries)
  var sentAllIn = false, hourKey = 'friday-h' + Utilities.formatDate(now, 'America/Denver', 'H');
  var hourDone = false;
  var lv = log.getDataRange().getValues();
  for (var i = 1; i < lv.length; i++) {
    var d = String(lv[i][1]).slice(0, 10);
    if (d !== st.dateKey) continue;
    if (String(lv[i][2]) === 'friday-allin') sentAllIn = true;
    if (String(lv[i][2]) === hourKey) hourDone = true;
  }
  if (!send) return {ok: true, dryrun: true, missing: st.missing, done: st.done,
    wouldText: st.missing.length ? st.missing.concat(FRIDAY_COPY) : (sentAllIn ? [] : FRIDAY_COPY)};
  if (st.missing.length) {
    if (hourDone) return {ok: true, skipped: 'this hour already swept', missing: st.missing};
    st.missing.forEach(function (tech) {
      notifyTeam_([tech], '📝 BLP: your Friday report isn’t in yet — please add it '
        + 'before the end of the day. ' + APP_URL + ' → My Dashboard → Friday Report');
      log.appendRow([now.toISOString(), st.dateKey, 'friday-report', tech, '']);
    });
    notifyTeam_(FRIDAY_COPY, '📝 Friday report chaser — still missing: '
      + st.missing.join(', ') + ' (' + st.done.length + ' in). Reminder texts just went out.');
    log.appendRow([now.toISOString(), st.dateKey, hourKey, st.missing.join(', '), '']);
    return {ok: true, texted: st.missing, copied: FRIDAY_COPY};
  }
  if (!sentAllIn) {
    notifyTeam_(FRIDAY_COPY, '🎉 All Friday reports are in — ' + st.done.length
      + ' of ' + st.done.length + '. Nothing left to chase.');
    log.appendRow([now.toISOString(), st.dateKey, 'friday-allin', 'ALL', '']);
    return {ok: true, allIn: true};
  }
  return {ok: true, allIn: true, alreadyAnnounced: true};
}
/* ⏰ PIANO CLOCK REMINDER (Mark 10/21, app request 102126hales57): someone
 * clocked in for the DAY an hour ago but is not on the Work Clock (a piano,
 * MGMT, an Outside project…) gets one text per day punch. Checked every 15
 * minutes by the sales app's piano-nudge-cron (GET fn=pianonudge).
 *   Who: people who used the Work Clock in the last 30 days (so office-only
 *   staff never get it), minus movers and anyone listed in the App Settings
 *   row `piano_nudge_exempt` (comma-separated names).
 *   On the clock = a Work Clock session started from 15 min before the day
 *   punch on, or one still open.
 *   Texts go out unless App Settings `piano_nudge` = off (then every run is a
 *   preview). ?date=YYYY-MM-DD replays a past day as a preview. */
function pianoNudge_(opt) {
  opt = opt || {};
  var tz = 'America/Denver', HOUR = 3600000;
  var live = !opt.date;
  var day = opt.date || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var dow = Number(Utilities.formatDate(new Date(day + 'T12:00:00'), tz, 'u'));
  // ON since 10/21 (Mark approved the wording): a blank or missing App Settings
  // `piano_nudge` means on; "off" (or no/false/0/pause) pauses the texts
  var nudgeSetting = String(appSetting_('piano_nudge', 'on') || 'on');
  var sendOn = !/^(off|no|false|0|pause)/i.test(nudgeSetting);
  var dry = !live || !!opt.dry || !sendOn;
  if (dow === 7) return {ok: true, day: day, skipped: 'Sunday', dry: dry};
  var key = finishKey_;
  // Work Clock sessions (last ~2,500 rows covers well over 30 days)
  var tl = timeLogSheet_(), tlLast = tl.getLastRow(), sessions = {}, users = {};
  var since30 = new Date(day + 'T00:00:00').getTime() - 30 * 86400000;
  if (tlLast >= 2) {
    var tf = Math.max(2, tlLast - 2500);
    tl.getRange(tf, 1, tlLast - tf + 1, 10).getValues().forEach(function (v) {
      if (!v[0] || !v[4] || v[9]) return;
      var st = new Date(v[4]).getTime();
      if (isNaN(st)) return;
      var k = key(v[0]);
      // Management time alone doesn't make someone a Work Clock user (Mark 10/23)
      if (st >= since30 && String(v[1] || '').toUpperCase() !== 'MGMT') users[k] = 1;
      (sessions[k] = sessions[k] || []).push({start: st, end: v[5] ? new Date(v[5]).getTime() : null,
        what: String(v[2] || v[1] || '')});
    });
  }
  var movers = moverFirsts_();
  var admins = adminFirsts_();
  var exempt = {};
  String(appSetting_('piano_nudge_exempt', '') || '').split(',').forEach(function (n) { if (key(n)) exempt[key(n)] = 1; });
  // day punches on that date
  var ps = payrollSheet_(), pLast = ps.getLastRow(), punches = [];
  if (pLast >= 2) {
    var pf = Math.max(2, pLast - 400);
    ps.getRange(pf, 1, pLast - pf + 1, 8).getValues().forEach(function (v) {
      if (!v[0] || !v[2] || v[7]) return;
      var st = new Date(v[2]);
      if (isNaN(st) || Utilities.formatDate(st, tz, 'yyyy-MM-dd') !== day) return;
      punches.push({tech: String(v[0]), start: st.getTime(), end: v[3] ? new Date(v[3]).getTime() : null});
    });
  }
  var props = PropertiesService.getScriptProperties();
  var sentKey = 'pnudge_' + day, sent = {};
  try { sent = JSON.parse(props.getProperty(sentKey) || '{}'); } catch (eS) { sent = {}; }
  var now = Date.now(), out = {texted: [], wouldText: [], fine: [], notChecked: [], textedMid: [], wouldTextMid: [], headsUp: []};
  var dirty = false;
  /* MANAGER HEADS-UP (Mark 11/18): when someone gets TWO OR MORE reminder texts
   * on the same day, the manager is told that day at 3:45 PM — one text naming
   * each of them with the times — so it can be sorted out the next morning
   * (Cameron was reminded three times in a week and nobody knew). Both kinds of
   * reminder count. A second reminder that goes out after 3:45 sends the
   * heads-up for that person right then. App Settings: piano_nudge_headsup = off
   * pauses it, piano_nudge_headsup_to names who gets it (default Mark Hales),
   * piano_nudge_headsup_time sets the time (default 15:45). */
  var huOn = !/^(off|no|false|0|pause)/i.test(String(appSetting_('piano_nudge_headsup', 'on') || 'on'));
  var huTo = String(appSetting_('piano_nudge_headsup_to', 'Mark Hales') || 'Mark Hales').trim() || 'Mark Hales';
  var huAt = /^(\d{1,2}):(\d{2})$/.exec(String(appSetting_('piano_nudge_headsup_time', '15:45') || '15:45').trim()) || ['', '15', '45'];
  var huMinute = Number(huAt[1]) * 60 + Number(huAt[2]);
  var notYetMsg = function (first, at, lang) { return t_(lang,
      '⏰ Clock in reminder: Hi ' + first + ', you clocked in for the day at ' + at + ', but you’re not clocked in to a piano yet. Open the Store Map and clock in to the piano you’re working on (or MGMT / an Outside project): ' + APP_URL
        + '\nIf you need to submit a piano clock correction, click here: ' + APP_URL + '/#fixclock=piano',
      '⏰ Clock in — recordatorio: Hola ' + first + ', marcaste tu entrada del día a las ' + at + ', pero todavía no estás registrado en un piano. Abre el Store Map y regístrate en el piano en que trabajas (o MGMT / un proyecto externo): ' + APP_URL
        + '\nSi necesitas enviar una corrección del reloj de piano, haz clic aquí: ' + APP_URL + '/#fixclock=piano'); };
  punches.forEach(function (pu) {
    var k = key(pu.tech), first = String(pu.tech).trim().split(/\s+/)[0];
    var at = Utilities.formatDate(new Date(pu.start), tz, 'h:mm a');
    var row = {tech: pu.tech, dayIn: at, lang: teamLang_(pu.tech)};
    if (!users[k]) { row.why = 'not a Work Clock user (no piano clock in 30 days)'; out.notChecked.push(row); return; }
    if (movers[first.toLowerCase()]) { row.why = 'mover'; out.notChecked.push(row); return; }
    if (admins[first.toLowerCase()]) { row.why = 'admin (roster position)'; out.notChecked.push(row); return; }
    if (exempt[k]) { row.why = 'on the piano_nudge_exempt list'; out.notChecked.push(row); return; }
    var check = pu.start + HOUR;
    if (live && now < check) { row.why = 'not an hour in yet'; out.notChecked.push(row); return; }
    if (live && now > check + 2.5 * HOUR) { row.why = 'past the reminder window'; out.notChecked.push(row); return; }
    var C = live ? now : check;
    if (pu.end && pu.end <= check) { row.why = 'clocked out of the day within the hour'; out.notChecked.push(row); return; }
    var on = (sessions[k] || []).filter(function (se) {
      return (se.start >= pu.start - 15 * 60000 && se.start <= C)
        || (se.start < pu.start && (se.end === null || se.end > check));
    })[0];
    if (on) { row.piano = on.what; row.pianoAt = Utilities.formatDate(new Date(on.start), tz, 'h:mm a'); out.fine.push(row); return; }
    var sk = k + '|' + pu.start;
    if (sent[sk]) { row.why = 'already reminded'; out.notChecked.push(row); return; }
    var lang = row.lang;
    if (dry) { out.wouldText.push(row); return; }
    var msg = notYetMsg(first, at, lang);
    notifyTeam_([pu.tech], msg);
    sent[sk] = new Date().toISOString(); dirty = true;
    out.texted.push(row);
    logAct_('Store Map (piano clock reminder)', 'Reminder texted', pu.tech, 'day clock in ' + at + ', no piano clock after an hour');
  });
  /* MID-DAY CHECK (Mark 11/18): the reminder above looks once, an hour after
   * the day clock-in. Someone who stops their piano clock later and never starts
   * another (Jacob 10/22: off the Baldwin at 1:26, on the day clock till 4:12)
   * was never checked again. Live runs only: anyone still on the day clock whose
   * last work clock ended a full hour ago (piano_nudge_midday_minutes, default
   * 60) gets one text per gap — not again until they have clocked into something
   * and stopped again — at most piano_nudge_midday_max (default 2) a day.
   * MGMT / Outside sessions count as being on a clock. piano_nudge_midday = off
   * pauses just this check. */
  var midSetting = String(appSetting_('piano_nudge_midday', 'on') || 'on');
  var midOn = !/^(off|no|false|0|pause)/i.test(midSetting);
  var midMin = Math.max(30, Number(appSetting_('piano_nudge_midday_minutes', '60')) || 60);
  var midMax = Math.max(1, Number(appSetting_('piano_nudge_midday_max', '2')) || 2);
  var neverAt = /^(\d{1,2}):(\d{2})$/.exec(String(appSetting_('piano_nudge_never_time', '13:00') || '13:00').trim()) || ['', '13', '00'];
  var neverMinute = Number(neverAt[1]) * 60 + Number(neverAt[2]);
  if (live && (midOn || (dry && opt.midPreview))) punches.forEach(function (pu) {   // midPreview: a dry look even while it is switched off
    if (pu.end) return;                                   // off the day clock (lunch, gone home)
    var k = key(pu.tech), first = String(pu.tech).trim().split(/\s+/)[0];
    if (!users[k] || movers[first.toLowerCase()] || admins[first.toLowerCase()] || exempt[k]) return;
    var mine = (sessions[k] || []).filter(function (se) {
      return se.start >= pu.start - 15 * 60000 || se.end === null || se.end > pu.start; });
    if (!mine.length) {
      // never on a work clock today (Mark 11/18: Cameron 11/17, reminded at 9:00 and
      // on the day clock till 4:03 with no piano clock): still nothing by 1:00 PM
      // (piano_nudge_never_time) and at least two hours into the day → the same
      // "not clocked in to a piano yet" text again, once. Counts toward the cap
      // and toward the manager's same-day heads-up.
      var nvKey = k + '|mid|never';
      var nowMinMid = Number(Utilities.formatDate(new Date(now), tz, 'H')) * 60 + Number(Utilities.formatDate(new Date(now), tz, 'm'));
      if (nowMinMid < neverMinute || now - pu.start < 2 * HOUR || sent[nvKey]) return;
      var atIn = Utilities.formatDate(new Date(pu.start), tz, 'h:mm a');
      var nrow = {tech: pu.tech, dayIn: atIn, lang: teamLang_(pu.tech), never: true};
      if (dry) { out.wouldTextMid.push(nrow); return; }
      notifyTeam_([pu.tech], notYetMsg(first, atIn, nrow.lang));
      sent[nvKey] = new Date().toISOString(); dirty = true;
      out.textedMid.push(nrow);
      logAct_('Store Map (piano clock reminder)', 'Reminder texted', pu.tech, 'day clock in ' + atIn + ', still no piano clock by ' + neverAt[1] + ':' + neverAt[2]);
      return;
    }
    if (mine.some(function (se) { return se.end === null; })) return;   // on a clock right now
    var lastEnd = Math.max.apply(null, mine.map(function (se) { return se.end; }));
    if (now - lastEnd < midMin * 60000) return;
    var gk = k + '|mid|' + lastEnd;
    if (sent[gk]) return;                                 // this gap already got its text
    var stopped = Utilities.formatDate(new Date(lastEnd), tz, 'h:mm a');
    var mrow = {tech: pu.tech, stoppedAt: stopped, lang: teamLang_(pu.tech)};
    var midToday = Object.keys(sent).filter(function (x) { return x.indexOf(k + '|mid|') === 0; }).length;
    if (midToday >= midMax) { mrow.why = 'already had ' + midMax + ' mid-day reminders today'; out.notChecked.push(mrow); return; }
    if (dry) { out.wouldTextMid.push(mrow); return; }
    var mmsg = t_(mrow.lang,
      '\u23f0 Clock in reminder: Hi ' + first + ', your piano clock stopped at ' + stopped + ' but you\u2019re still clocked in for the day. Open the Store Map and clock in to what you\u2019re working on (a piano, MGMT, or an Outside project): ' + APP_URL
        + '\nIf you need to submit a piano clock correction, click here: ' + APP_URL + '/#fixclock=piano',
      '\u23f0 Clock in \u2014 recordatorio: Hola ' + first + ', tu reloj de piano se detuvo a las ' + stopped + ' pero sigues con la entrada del d\u00eda marcada. Abre el Store Map y reg\u00edstrate en lo que est\u00e1s trabajando (un piano, MGMT o un proyecto externo): ' + APP_URL
        + '\nSi necesitas enviar una correcci\u00f3n del reloj de piano, haz clic aqu\u00ed: ' + APP_URL + '/#fixclock=piano');
    notifyTeam_([pu.tech], mmsg);
    sent[gk] = new Date().toISOString(); dirty = true;
    out.textedMid.push(mrow);
    logAct_('Store Map (piano clock reminder)', 'Reminder texted', pu.tech, 'piano clock stopped at ' + stopped + ', still on the day clock an hour later');
  });
  // the 3:45 PM heads-up: everyone with 2+ reminders TODAY who has not been reported yet today
  if (live && (huOn || (dry && opt.headsupPreview))) {
    var nowMin = Number(Utilities.formatDate(new Date(now), tz, 'H')) * 60 + Number(Utilities.formatDate(new Date(now), tz, 'm'));
    if (nowMin >= huMinute || (dry && opt.headsupPreview)) {
      var todayBy = {}, names = {}, lines = [];
      punches.forEach(function (pu) { names[key(pu.tech)] = String(pu.tech).trim().split(/\s+/)[0]; });
      Object.keys(sent).forEach(function (mk) {
        var bar = mk.indexOf('|');
        if (bar <= 0 || mk.indexOf('hu|') === 0 || !sent[mk]) return;
        (todayBy[mk.slice(0, bar)] = todayBy[mk.slice(0, bar)] || []).push(String(sent[mk]));
      });
      Object.keys(todayBy).forEach(function (pk) {
        var times = todayBy[pk].sort();
        if (pk === key(huTo) || times.length < 2 || sent['hu|' + pk] === String(times.length)) return;   // not the manager; not already reported at this count
        var nm = names[pk] || (String(pk).split(/\s+/)[0].charAt(0).toUpperCase() + String(pk).split(/\s+/)[0].slice(1));
        var list = times.map(function (t) { return Utilities.formatDate(new Date(t), tz, 'h:mm a'); }).join(', ');
        lines.push({key: pk, who: nm, count: times.length, text: nm + ' was reminded to clock in to a piano ' + times.length + ' times today (' + list + ').'});
      });
      lines.sort(function (x, y) { return y.count - x.count; });
      out.headsUp = lines.map(function (l) { return {who: l.who, count: l.count, to: huTo, would: !!dry}; });
      if (!dry && lines.length) {
        notifyTeam_([huTo], '\u23f0 Heads-up: ' + lines.map(function (l) { return l.text; }).join('\n'));
        lines.forEach(function (l) { sent['hu|' + l.key] = String(l.count); });
        dirty = true;
        logAct_('Store Map (piano clock reminder)', 'Manager heads-up texted', huTo, lines.map(function (l) { return l.who + ' \u00d7' + l.count; }).join(', '));
      }
    }
  }
  if (dirty) { try { props.setProperty(sentKey, JSON.stringify(sent)); } catch (eW) {} }
  // tidy: drop reminder keys older than a week
  try {
    var cut = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), tz, 'yyyy-MM-dd');
    Object.keys(props.getProperties()).forEach(function (pk) { if (/^pnudge_\d{4}-\d{2}-\d{2}$/.test(pk) && pk.slice(7) < cut) props.deleteProperty(pk); });
  } catch (eT) {}
  return {ok: true, day: day, dry: dry, sending: sendOn, setting: nudgeSetting,
    spanishTeam: String(appSetting_('spanish_team', SPANISH_TEAM_DEFAULT) || ''), spanishFromSettings: appSetting_('spanish_team', '') !== '', texted: out.texted, wouldText: out.wouldText, fine: out.fine, notChecked: out.notChecked,
    midday: midSetting, middayMinutes: midMin, textedMid: out.textedMid, wouldTextMid: out.wouldTextMid, headsUp: out.headsUp};
}

function lateClockNudge(e) {
  var dry = e && e.dry;
  var now = new Date();
  var dow = Number(Utilities.formatDate(now, 'America/Denver', 'u'));
  if (dow > 6 && !dry) return;                       // Sundays stay quiet
  var hour = Number(Utilities.formatDate(now, 'America/Denver', 'H'));
  // 6 PM: release Korban's held DHRT tuning slot for TOMORROW — Wednesday for
  // Thursday's, Thursday for Friday's (Mark 11/12, split 12/3) — rides this daily
  // 6 PM trigger, once per day (the date stamp is set before the run, so a
  // second pass that evening can never book twice)
  if (!dry && (dow === 3 || dow === 4) && hour >= 18) {
    try {
      var hp = PropertiesService.getScriptProperties(), hk = Utilities.formatDate(now, 'America/Denver', 'yyyy-MM-dd');
      if (hp.getProperty('heldTuningsRun') !== hk) {
        hp.setProperty('heldTuningsRun', hk);
        var fh = fillHeldTunings_({});
        Logger.log('fillHeldTunings_: ' + JSON.stringify(fh));
      }
    } catch (eH) { Logger.log('fillHeldTunings_ failed: ' + eH); }
  }
  // Movers work past 6 (Mark 9/16). The 6pm pass still skips the late crew,
  // but if one of them is on the clock it books a ONE-SHOT evening pass
  // tonight just for them, so they get a reminder instead of being silently
  // stamped by the forgotten-clock sweep next morning. No new installed
  // trigger needed. The late crew is the same list the sweep uses — movers by
  // roster Position PLUS Melissa (Walter 9/24) — so she is no longer texted at
  // 6 while still working. Two evening passes since 10/30 (Mark): Melissa
  // keeps hers at 8pm (her 8:00 PM stamp); movers moved to 9pm with their
  // 11 PM stamp. Each text quotes the stamp that person actually gets.
  var evening = !dry && hour >= 19;
  var moverPass = evening && hour >= 21;     // 9pm one-shot: movers
  var crewPass = evening && !moverPass;      // 8pm one-shot: Melissa
  var props = PropertiesService.getScriptProperties();
  if (!dry) {   // clear spent one-shots (a project is capped at 20 triggers) —
    // the 8pm pass must not delete tonight's still-pending 9pm one
    var keys = moverPass ? ['lateNudgeOneShot'] : crewPass ? ['lateNudgeOneShot8'] : ['lateNudgeOneShot', 'lateNudgeOneShot8'];
    keys.forEach(function (pk) {
      try {
        var oldId = props.getProperty(pk);
        if (oldId) {
          ScriptApp.getProjectTriggers().forEach(function (t) {
            if (t.getUniqueId() === oldId) { try { ScriptApp.deleteTrigger(t); } catch (eD) {} }
          });
          props.deleteProperty(pk);
        }
      } catch (eP) {}
    });
  }
  var movers = lateCrew_();
  var firstOf = function (n) { return String(n || '').trim().split(/\s+/)[0].toLowerCase(); };
  var late = {}, moversOpen = {};
  var add = function (tech, line) {
    var bucket = movers[firstOf(tech)] ? moversOpen : late;
    (bucket[tech] = bucket[tech] || []).push(line);
  };
  try {
    (timeClockState_().open || []).forEach(function (o) {
      add(o.tech, (o.serial === 'MGMT' ? '\ud83e\uddd1\u200d\ud83d\udcbc ' : o.serial === 'TIDY' ? '\ud83e\uddf9 ' : o.serial === 'MAINT' ? '\ud83d\udd27 ' : '\ud83c\udfb9 ')
        + (o.piano || o.serial) + (o.phase ? ' (' + o.phase + ')' : ''));
    });
  } catch (e1) {}
  try {
    (payrollState_().open || []).forEach(function (o) {
      add(o.tech, '\ud83d\udd54 day clock (since '
        + Utilities.formatDate(new Date(o.start), 'America/Denver', 'h:mm a') + ')');
    });
  } catch (e2) {}
  var moverOnly = moverFirsts_();
  var crewOpen = {}, onlyMovers = {};   // the late crew split: Melissa (8pm) / movers (9pm)
  Object.keys(moversOpen).forEach(function (n) { (moverOnly[firstOf(n)] ? onlyMovers : crewOpen)[n] = moversOpen[n]; });
  if (dry) {
    return {ok: true, hour: hour,
            wouldText: Object.keys(late).map(function (n) { return {name: n, open: late[n]}; }),
            crewAt8pm: Object.keys(crewOpen).map(function (n) { return {name: n, open: crewOpen[n]}; }),
            moversAt9pm: Object.keys(onlyMovers).map(function (n) { return {name: n, open: onlyMovers[n]}; })};
  }
  var group = moverPass ? onlyMovers : crewPass ? crewOpen : late;
  var passLbl = moverPass ? ' (movers, 9pm)' : crewPass ? ' (late crew, 8pm)' : '';
  var names = Object.keys(group);
  names.forEach(function (n) {
    var msg = moverPass
      ? '\u23f0 BLP Store Map: it\u2019s after 9pm and you\u2019re still clocked in \u2014 ' + group[n].join(' + ')
        + '. Still out on a job? Ignore this. Finished? Open the Store Map and clock out \u2014 otherwise your day gets '
        + 'recorded as ending at ' + moverFinishLabel_() + '. Wrong time already saved? Send a fix: ' + APP_URL + '/#fixclock'
      : crewPass
      ? '\u23f0 BLP Store Map: it\u2019s after 8pm and you\u2019re still clocked in \u2014 ' + group[n].join(' + ')
        + '. Still out on a job? Ignore this. Finished? Open the Store Map and clock out \u2014 otherwise your day gets '
        + 'recorded as ending at 8:00 PM. Wrong time already saved? Send a fix: ' + APP_URL + '/#fixclock'
      : '\u23f0 BLP Store Map: it\u2019s after 6pm and you\u2019re still clocked in \u2014 ' + group[n].join(' + ')
        + '. If you\u2019ve gone home, open the Store Map and clock out, then submit a '
        + 'time-fix request with the time you actually finished: ' + APP_URL + '/#fixclock';
    notifyTeam_([n], msg);
    logAct_('Store Map (auto)', 'Late clock nudge' + passLbl, n, group[n].join(' + ').slice(0, 140));
  });
  // 6pm pass: book tonight's 8pm pass (Melissa) and/or 9pm pass (movers) for
  // whoever of the late crew is still on the clock
  var booked = 0, bookedLbl = [];
  if (!evening) {
    [[crewOpen, 20, 'lateNudgeOneShot8', '8pm'], [onlyMovers, 21, 'lateNudgeOneShot', '9pm']].forEach(function (b) {
      var n = Object.keys(b[0]).length;
      if (!n) return;
      try {
        var at = new Date(Utilities.formatDate(now, 'America/Denver', "yyyy-MM-dd'T'" + b[1] + ":00:00XXX"));
        if (at > now) {
          var t2 = ScriptApp.newTrigger('lateClockNudge').timeBased().at(at).create();
          props.setProperty(b[2], t2.getUniqueId());
          booked += n; bookedLbl.push(b[3]);
        }
      } catch (eT) { /* trigger quota or permissions — the 6pm pass still went out */ }
    });
  }
  // summary text to Brigham + Karmel — standing rule (Brigham 8/28): every
  // batch of team texts gets a summary to both.
  if (names.length || booked) {
    var sum = '\u23f0 Late-clock sweep' + passLbl + ': texted ' + names.length
      + (names.length ? ' \u2014 ' + names.map(function (n) {
          return n.split(/\s+/)[0] + ' (' + group[n].join(' + ') + ')'; }).join('; ') : '')
      + (booked ? ' \u00b7 ' + booked + ' late crew still in \u2014 ' + bookedLbl.join(' + ') + ' pass booked' : '');
    notifyTeam_(['Karmel'], sum.slice(0, 1100));   // late-clock summary: Karmel only (Brigham 10/21)
  }
  return {ok: true, texted: names, moverPass: moverPass, crewPass: crewPass, eveningBooked: booked, passes: bookedLbl};
}

/* Movers' morning text (Walter 10/1, 093026terry70): since 10/29 movers are
 * auto-closed at their flat time (11 PM since 10/30) like everyone else, so this is a
 * backstop only — a mover still clocked in from a previous day
 * (day clock or piano clock) gets ONE text at 10 AM: clock out, clock in for
 * today, and send a time-clock fix with the real finish time. Mon–Sat; the
 * Monday pass covers Saturday night. Installed trigger: moverMorningNudge
 * daily at 10 (fixTriggers_ 'ensureall' / 'movernudge').
 * Dry run: ?fn=movernudge · live: &send=1&key=<pin>. */
function moverMorningNudge(e) {
  var dry = e && e.dry;
  var now = new Date();
  var dow = Number(Utilities.formatDate(now, 'America/Denver', 'u'));
  if (dow === 7 && !dry) return {ok: true, skipped: 'Sunday'};
  var movers = moverFirsts_();
  var todayStr = Utilities.formatDate(now, 'America/Denver', 'yyyy-MM-dd');
  var firstOf = function (n) { return String(n || '').trim().split(/\s+/)[0].toLowerCase(); };
  var since = function (iso) { return Utilities.formatDate(new Date(iso), 'America/Denver', 'EEE M/d h:mm a'); };
  var open = {}, skipped = [];
  var add = function (tech, start, line) {
    if (!start || Utilities.formatDate(new Date(start), 'America/Denver', 'yyyy-MM-dd') === todayStr) return;
    if (!movers[firstOf(tech)]) { skipped.push(tech); return; }
    (open[tech] = open[tech] || []).push(line + ' since ' + since(start));
  };
  try {
    (payrollState_().open || []).forEach(function (o) { add(o.tech, o.start, '\ud83d\udd54 day clock'); });
  } catch (e1) {}
  try {
    (timeClockState_().open || []).forEach(function (o) {
      add(o.tech, o.start, (o.serial === 'MGMT' ? '\ud83e\uddd1\u200d\ud83d\udcbc ' : o.serial === 'TIDY' ? '\ud83e\uddf9 ' : '\ud83c\udfb9 ') + (o.piano || o.serial));
    });
  } catch (e2) {}
  var names = Object.keys(open);
  if (dry) return {ok: true, dry: true, wouldText: names.map(function (n) { return {name: n, open: open[n]}; }),
                   openButNotMovers: skipped};
  names.forEach(function (n) {
    notifyTeam_([n], '\u23f0 BLP Store Map: you\u2019re still clocked in from last night \u2014 ' + open[n].join(' + ')
      + '. Please open the Store Map and clock out now, clock in again for today, and send a time-clock fix '
      + 'with the time you actually finished: ' + APP_URL + '/#fixclock');
    logAct_('Store Map (auto)', 'Mover morning nudge', n, open[n].join(' + ').slice(0, 140));
  });
  if (names.length) {   // standing rule (Brigham 8/28): every batch of team texts gets a summary to both
    notifyTeam_(['Karmel'], ('\u23f0 Mover morning nudge (10am): texted ' + names.length + ' \u2014 '
      + names.map(function (n) { return n.split(/\s+/)[0] + ' (' + open[n].join(' + ') + ')'; }).join('; ')).slice(0, 1100));
  }
  return {ok: true, texted: names};
}

function lateNudgesRecent_() {
  var out = [];
  try {
    var sh = SpreadsheetApp.openById(PIANO_LOG_ID).getSheetByName('ACTIVITY LOG');
    if (!sh || sh.getLastRow() < 2) return out;
    var from = Math.max(2, sh.getLastRow() - 400);
    var vals = sh.getRange(from, 1, sh.getLastRow() - from + 1, 5).getValues();
    var cutoff = Date.now() - 20 * 3600 * 1000;
    for (var i = vals.length - 1; i >= 0; i--) {
      if (String(vals[i][2]) !== 'Late clock nudge') continue;
      var when = vals[i][0] instanceof Date ? vals[i][0].getTime() : Date.parse(vals[i][0]);
      if (!(when > cutoff)) continue;
      out.push({who: String(vals[i][3] || ''), detail: String(vals[i][4] || '').slice(0, 100)});
    }
  } catch (e) {}
  return out;
}
/* ===================== BILINGUAL TEAM TEXTS (Mark 9/16) =====================
 * Two signals, cheapest first:
 *   1. the language the person FILED in — the app sends `lang` with a clock
 *      fix or time-off request and it is kept on the request row, so a
 *      request written in Spanish is answered in Spanish with no list to
 *      maintain and no new hire to remember;
 *   2. the App Settings row `spanish_team` — comma-separated names, for
 *      people who file in English but would rather read Spanish, and for
 *      texts that have no request behind them (a voided punch). Edit it in
 *      the sheet; no code change, same as `exit_prep_notify`.
 * Anyone not matched gets English exactly as before. */
var SPANISH_TEAM_DEFAULT = 'Doris Arancibia, Lupita Chavoya, Guadalupe Chavoya, Marcelo, Carlos Bombela Perez, Carolina Vasquez';   // Marcelo, Carlos and Carolina added 10/21 (Mark)
/* "Doris Arancibia (Shop)" and "doris arancibia" must match, and so must
 * "Lupita" against "Chavoya, Lupita" — accents stripped so a name typed
 * either way in the Settings row still lines up. */
function langNorm_(n) {
  return String(n || '').replace(/<[^>]*>/g, '').replace(/\([^)]*\)/g, ' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function teamLang_(name, hint) {
  if (String(hint || '').toLowerCase().indexOf('es') === 0) return 'es';
  if (String(hint || '').toLowerCase().indexOf('en') === 0) return 'en';
  var who = langNorm_(name);
  if (!who) return 'en';
  var sorted = function (x) { return x.split(' ').sort().join(' '); };   // "Chavoya, Lupita" == "Lupita Chavoya"
  var first = who.split(' ')[0], whoSorted = sorted(who);
  var list = String(appSetting_('spanish_team', SPANISH_TEAM_DEFAULT) || '').split(',');
  for (var i = 0; i < list.length; i++) {
    var n = langNorm_(list[i]);
    if (!n) continue;
    if (n === who || sorted(n) === whoSorted || n.split(' ')[0] === first) return 'es';
  }
  return 'en';
}
function t_(lang, en, es) { return lang === 'es' ? es : en; }

/* 💬 a task-board card's Text button on a COMPUTER (Brigham 10/13,
 * 101326larson15): the phone's sms: link does nothing on a desktop browser,
 * so the computer sends it through the shop texting number instead. Says who
 * it's from; a reply comes back to the shop number and sms-inbound passes it
 * to the sender's phone (replyTo thread). Sent now, not held for quiet
 * hours — a person chose to send it. Google sign-in required. */
function cardText_(req, who) {
  var g = req._g || {};
  var from = String(g.name || '').trim();
  if (!from) return {error: 'Sign in with Google to send texts from a computer.'};
  var names = (Array.isArray(req.names) ? req.names : []).map(function (n) { return String(n || '').trim(); })
    .filter(Boolean).slice(0, 30);
  var body = String(req.message || '').trim().slice(0, 900);
  if (!names.length || !body) return {error: 'pick who gets it and write a message'};
  var first = from.split(/\s+/)[0];
  // replies to this text come back here and sms-inbound hands them to the
  // sender's phone (replyTo thread, Walter 10/14) — so "just reply" is true
  var msg = '\ud83d\udcac From ' + first + ':\n' + body + '\n(Just reply to this text \u2014 it goes to ' + first + '.)';
  var sent = [], failed = [];
  names.forEach(function (n) {
    try {
      var r = UrlFetchApp.fetch('https://blpsalesapp.netlify.app/.netlify/functions/request-notify', {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        payload: JSON.stringify({key: 'pianoman', name: n, message: msg, now: true,
          replyTo: from, thread: String(req.card || '').slice(0, 120)})});
      var j = {}; try { j = JSON.parse(r.getContentText()); } catch (eJ) {}
      if (j.sent) sent.push(n); else failed.push(n + (j.reason ? ' (' + j.reason + ')' : ''));
    } catch (e) { failed.push(n); }
  });
  logAct_(who, 'Card text sent', String(req.card || '').slice(0, 60), 'to ' + sent.join(', ') + (failed.length ? ' · not sent: ' + failed.join(', ') : ''));
  return {ok: sent.length > 0, sent: sent, failed: failed, error: sent.length ? undefined : 'not sent: ' + failed.join(', ')};
}
/* Brigham gets NO automated texts from the bridge (Brigham 2026-10-21): anything
 * addressed to him goes to Karmel instead (never doubled when she is already on
 * the list). The new-lead alert he still wants comes from the Sales App, not here. */
var TEXT_REDIRECT = {'brigham': 'Karmel', 'brigham larson': 'Karmel'};
function textRoute_(names) {
  var out = [], seen = {};
  (names || []).forEach(function (n) {
    var k = String(n || '').trim().toLowerCase();
    var to = TEXT_REDIRECT[k] || n;
    var tk = String(to || '').trim().toLowerCase();
    if (!tk || seen[tk]) return;
    seen[tk] = 1; out.push(to);
  });
  return out;
}
function notifyTeam_(names, message) {
  names = textRoute_(names);
  // -background: Netlify answers 202 at once and sends in the background, so a
  // user action that texts a manager (clock-fix request → Mark/Melissa) no
  // longer waits on the token + phone sheet + Twilio round trip (Avery 10/9,
  // request 100926moore07 — "taking forever, never said it was sent")
  for (var i = 0; i < names.length; i++) {
    try {
      UrlFetchApp.fetch('https://blpsalesapp.netlify.app/.netlify/functions/request-notify-background', {
        method: 'post', contentType: 'application/json',
        payload: JSON.stringify({key: 'pianoman', name: names[i], message: message}),
        muteHttpExceptions: true});
    } catch (e) { /* text best-effort */ }
  }
}
function timeOffSheet_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName(TIMEOFF_TAB);
  if (!sh) {
    sh = ss.insertSheet(TIMEOFF_TAB, ss.getSheets().length);
    sh.getRange(1, 1, 1, 7).setValues([['Requested at', 'Who', 'Start', 'End', 'Times', 'Notes', 'Status']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
/* 💸 Reimbursements (Melissa 9/24, 092426terry55): one row per request on the
 * "Reimbursements" tab of Melissa's Payroll Preparation sheet (the sheet she
 * linked in the request), receipt photo in a "Reimbursement Receipts" Drive
 * folder, text to Melissa. Melissa marks Status / Paid in payroll on the tab. */
var REIMB_SHEET_ID = '1ShvkhoHKNj6JFSd1y3wLUlNgXyRcBUHnh_7E6tNjqEQ';
var REIMB_TYPES = ['Mileage', 'Gas', 'Parts & supplies', 'Tools', 'Shipping / postage', 'Meals (travel or team)', 'Other'];
function reimbSheet_() {
  var ss = SpreadsheetApp.openById(REIMB_SHEET_ID);
  var sh = ss.getSheetByName('Reimbursements');
  if (!sh) {
    sh = ss.insertSheet('Reimbursements', ss.getSheets().length);
    sh.getRange(1, 1, 1, 10).setValues([['Submitted', 'Name', 'Type', 'Date', 'Miles', 'Amount', 'What for', 'Receipt', 'Status', 'Paid in payroll']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function reimbReceiptFolder_() {
  var it = DriveApp.getFoldersByName('Reimbursement Receipts');
  return it.hasNext() ? it.next() : DriveApp.createFolder('Reimbursement Receipts');
}
function reimburseAdd_(req, who) {
  var tech = clockTech_(req);
  if (!tech) return {error: 'sign in first — reimbursements are filed under your name'};
  var type = String(req.type || '').trim();
  if (REIMB_TYPES.indexOf(type) < 0) return {error: 'pick what the reimbursement is for'};
  var date = String(req.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return {error: 'pick the date'};
  var miles = Math.round((Number(req.miles) || 0) * 10) / 10;
  var amount = Math.round((Number(req.amount) || 0) * 100) / 100;
  if (!(amount > 0)) return {error: 'enter the amount'};
  var note = String(req.note || '').trim().slice(0, 200);
  if (!note) return {error: 'say what it was for'};
  var sh = reimbSheet_();
  // a re-tap on Send within 10 minutes is the same request
  try {
    var last = sh.getLastRow();
    if (last >= 2) {
      var from = Math.max(2, last - 30), recent = sh.getRange(from, 1, last - from + 1, 7).getValues();
      for (var i = recent.length - 1; i >= 0; i--) {
        var v = recent[i];
        if (String(v[1]) === tech && String(v[2]) === type && Number(v[5]) === amount && String(v[6] || '') === note
            && (Date.now() - new Date(v[0]).getTime()) < 600000) return {ok: true, duplicate: true, tech: tech, type: type, amount: amount, row: from + i};
      }
    }
  } catch (eD) {}
  var receiptUrl = '';
  if (req.receipt) {
    try {
      var name = (tech + ' ' + date + ' ' + type + ' $' + amount.toFixed(2)).replace(/[\/\\:*?"<>|]/g, '-') + '.jpg';
      var blob = Utilities.newBlob(Utilities.base64Decode(String(req.receipt)), String(req.mime || 'image/jpeg'), name);
      var file = reimbReceiptFolder_().createFile(blob);
      receiptUrl = file.getUrl();
    } catch (eR) { receiptUrl = 'photo failed: ' + String(eR).slice(0, 60); }
  }
  sh.appendRow([new Date().toISOString(), tech, type, date, miles || '', amount, note, receiptUrl, 'requested', '']);
  var msg = '💸 Reimbursement request — ' + tech + ': $' + amount.toFixed(2) + ' ' + type
    + (miles ? ' (' + miles + ' mi)' : '') + ', ' + date + ' — ' + note + (receiptUrl && receiptUrl.indexOf('http') === 0 ? ' · receipt: ' + receiptUrl : ' · no receipt');
  if (!req.silent) {
    try {
      MailApp.sendEmail('melissa@brighamlarsonpianos.com', msg.slice(0, 120), msg
        + '\n\nFiled from the Store Map dashboard by ' + who
        + '.\nAll requests: Payroll Preparation sheet → Reimbursements tab.');
    } catch (e) {}
    notifyTeam_(['Melissa'], msg.slice(0, 600));
  }
  return {ok: true, tech: tech, type: type, amount: amount, miles: miles, note: note, receipt: receiptUrl.indexOf('http') === 0 ? receiptUrl : ''};
}
function timeOffAdd_(req, who) {
  var tech = clockTech_(req);
  if (!tech) return {error: 'sign in first — time off is filed under your name'};
  var start = String(req.start || '').slice(0, 10);
  var end = String(req.end || start).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return {error: 'pick a start date'};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) end = start;
  var times = String(req.times || '').slice(0, 120);
  var note = String(req.note || '').slice(0, 500);
  var tsh = timeOffSheet_();
  // Ricardo 9/15 (3 copies of one request): an identical request from the
  // same person within 10 minutes is a re-tap on Send, not a new request
  try {
    var lastT = tsh.getLastRow();
    if (lastT >= 2) {
      var fromT = Math.max(2, lastT - 40), recentT = tsh.getRange(fromT, 1, lastT - fromT + 1, 7).getValues();
      var dd = function (x) { return (x instanceof Date) ? Utilities.formatDate(x, 'America/Denver', 'yyyy-MM-dd') : String(x || '').slice(0, 10); };
      for (var ti = recentT.length - 1; ti >= 0; ti--) {
        var tv = recentT[ti];
        if (String(tv[1]) === tech && dd(tv[2]) === start && dd(tv[3]) === end && String(tv[4] || '') === times
            && String(tv[5] || '') === note && (Date.now() - new Date(tv[0]).getTime()) < 600000) {
          return {ok: true, duplicate: true, tech: tech, start: start, end: end, row: fromT + ti};
        }
      }
    }
  } catch (eD) { /* dedupe is best-effort */ }
  tsh.appendRow([new Date().toISOString(), tech, start, end, '', note, 'requested']);
  // Times stays text: written into a plain-text cell, so "8-10" never becomes Aug 10 (Mark 11/18)
  if (times) { try { tsh.getRange(tsh.getLastRow(), 5).setNumberFormat('@').setValue(times); } catch (eTm) {} }
  var span = start === end ? start : start + ' → ' + end;
  var msg = 'Time off request — ' + tech + ': ' + span
    + (times ? ' (' + times + ')' : '') + (note ? ' — ' + note : '');
  if (!req.silent) {
    try {
      MailApp.sendEmail('shop@brighamlarsonpianos.com', '🏖 ' + msg,
        msg + '\n\nFiled from the Store Map by ' + who
        + '.\nAll requests: Store Map → Reports → 🏖 Time Off (or the report sheet\u2019s Time Off tab).');
    } catch (e) { /* email best-effort */ }
    // routed by role (Brigham 9/1): shop side → Mark, admins → Melissa
    notifyTeam_([roleSide_(tech) === 'admin' ? 'Melissa' : 'Mark Hales'], '🏖 ' + msg);
  }
  return {ok: true, tech: tech, start: start, end: end};
}
/* which approval lane a team member belongs to (Brigham 9/1):
 * Position on the Current Team sheet — /admin/ → Melissa's lane,
 * everyone else (rebuilders, refinishers, techs, tuners, interns,
 * movers) → Mark's lane. Owners can act on either lane. */
function roleSide_(name) {
  try {
    var ts = SpreadsheetApp.openById('1j1FP78rRj1jrl2z-_vIg95kN3GuG8TI4dpOheSnIoPc')
      .getSheetByName('Current Team');
    var tv = ts.getRange(2, 1, Math.max(1, ts.getLastRow() - 1), 4).getValues();
    var n = String(name || '').toLowerCase().trim();
    var nf = n.split(/\s+/)[0], nl = n.split(/\s+/).slice(-1)[0];
    for (var i = 0; i < tv.length; i++) {
      var f = String(tv[i][0] || '').trim().toLowerCase();
      var l = String(tv[i][1] || '').trim().toLowerCase();
      if (!f) continue;
      if (n === (f + ' ' + l).trim() || n === f || (nf === f && nl === l)) {
        return /admin/i.test(String(tv[i][3] || '')) ? 'admin' : 'shop';
      }
    }
  } catch (e) { /* roster unreadable — default to shop lane */ }
  return 'shop';
}

/* approve / deny a time-off request (Brigham 9/1): Mark (lead manager),
 * Melissa and the owners. Writes the decision into the status column and
 * texts the requester. */
function timeOffStatus_(req, who) {
  var m = /<([^>]+)>/.exec(String(who || ''));
  var email = m ? m[1].toLowerCase() : '';
  var ALLOW = ['brigham@brighamlarsonpianos.com', 'karmel@brighamlarsonpianos.com',
               'markhales.blp@gmail.com', 'melissa@brighamlarsonpianos.com'];
  if (ALLOW.indexOf(email) < 0) return {error: 'only Mark, Melissa or the owners can approve time off'};
  var isOwnerAcct = email.indexOf('@brighamlarsonpianos.com') > 0
    && (email.indexOf('brigham@') === 0 || email.indexOf('karmel@') === 0);
  var row = Number(req.row) || 0;
  var status = req.status === 'approved' ? 'approved' : req.status === 'denied' ? 'denied'
    : req.status === 'duplicate' ? 'duplicate' : '';   // duplicate = archive a re-sent copy, no text
  if (!status) return {error: 'status must be approved, denied or duplicate'};
  var sh = timeOffSheet_();
  if (row < 2 || row > sh.getLastRow()) return {error: 'no such request'};
  var v = sh.getRange(row, 1, 1, 7).getValues()[0];
  if (!v[1]) return {error: 'no such request'};
  v[4] = sh.getRange(row, 5).getDisplayValue() || v[4];   // Times as typed — "8-10", never Sheets' Aug 10 (Mark 11/18)
  var d = function (x) { return (x instanceof Date)
    ? Utilities.formatDate(x, 'America/Denver', 'yyyy-MM-dd') : String(x || ''); };
  var tech = String(v[1]), span = d(v[2]) + (d(v[3]) && d(v[3]) !== d(v[2]) ? ' → ' + d(v[3]) : '');
  // Idempotent (same lesson as clock fixes, 9/15): a request already decided
  // or archived is left alone and NOT re-texted — a retried POST or a second
  // click changes nothing
  var curStatus = String(v[6] || 'requested').trim();
  if (curStatus && curStatus !== 'requested') {
    return {ok: true, tech: tech, span: span, status: curStatus, already: true, texted: false};
  }
  // lane check (Brigham 9/1): Mark approves shop-side requests, Melissa
  // approves the admins'; the owners can approve either lane
  if (!isOwnerAcct) {
    var side = roleSide_(tech);
    if (email === 'markhales.blp@gmail.com' && side !== 'shop') {
      return {error: tech + ' is on the admin side — Melissa approves this one'};
    }
    if (email === 'melissa@brighamlarsonpianos.com' && side !== 'admin') {
      return {error: tech + ' is on the shop side — Mark approves this one'};
    }
  }
  var first = String(who || '').split(' ')[0] || 'a manager';
  var stamp = status + ' by ' + first + ' ' + Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
  if (status === 'duplicate') {   // Ricardo 9/15 ×3 — archive the copy silently
    sh.getRange(row, 7).setValue('duplicate · ' + first + ' ' + Utilities.formatDate(new Date(), 'America/Denver', 'M/d'));
    return {ok: true, tech: tech, span: span, status: 'duplicate'};
  }
  sh.getRange(row, 7).setValue(stamp);
  // Re-sent copies of the same request (same person, dates, times and note)
  // are archived with the decision, silently: one request, one text.
  var archived = 0;
  try {
    var lastR = sh.getLastRow();
    if (lastR >= 2) {
      var all = sh.getRange(2, 1, lastR - 1, 7).getValues();
      for (var i = 0; i < all.length; i++) {
        var r2 = i + 2, w = all[i];
        if (r2 === row || !w[1]) continue;
        var st2 = String(w[6] || 'requested').trim();
        if (st2 && st2 !== 'requested') continue;
        if (String(w[1]) === tech && d(w[2]) === d(v[2]) && d(w[3]) === d(v[3])
            && String(w[4] || '').trim() === String(v[4] || '').trim()
            && String(w[5] || '').trim() === String(v[5] || '').trim()) {
          sh.getRange(r2, 7).setValue('duplicate · ' + first + ' ' + Utilities.formatDate(new Date(), 'America/Denver', 'M/d'));
          archived++;
        }
      }
    }
  } catch (eS) { /* best-effort */ }
  // one text per decision per hour, whatever path delivers it
  var texted = false;
  var cache = CacheService.getScriptCache();
  var tkey = ('totxt:' + tech + '|' + span + '|' + status).slice(0, 240);
  var alreadyTexted = false;
  try { alreadyTexted = !!cache.get(tkey); } catch (eC) {}
  if (!alreadyTexted) {
    try {
      var toLang = teamLang_(tech, '');
      var detail = ' — ' + span + (v[4] ? ' (' + v[4] + ')' : '') + ' (' + first + '). ';
      notifyTeam_([tech], t_(toLang,
        // no "Enjoy!" on an approval (Mark 11/30) — the text ends at the dates
        (status === 'approved' ? '✅ Time off APPROVED' + detail.trim()
          : '❌ Time off DENIED' + detail + 'Talk to ' + first + ' if you have questions.'),
        (status === 'approved' ? '✅ Tiempo libre APROBADO' + detail.trim()
          : '❌ Tiempo libre DENEGADO' + detail + 'Habla con ' + first + ' si tienes preguntas.')));
      texted = true;
      try { cache.put(tkey, '1', 3600); } catch (eP) {}
    } catch (eN) { /* text best-effort */ }
  }
  // 📅 "<Name> out" on their own calendar (Mark 11/2, 110226hales70)
  var calRes = null;
  if (status === 'approved') {
    try { calRes = timeOffCalEvent_(tech, d(v[2]), d(v[3]) || d(v[2]), String(v[4] || ''), first); }
    catch (eCal) { calRes = {error: String(eCal && eCal.message || eCal)}; }
  }
  return {ok: true, tech: tech, span: span, status: stamp, texted: texted, archived: archived, calendar: calRes};
}
/* Approved time off → an event on the person's OWN calendar (Mark 11/2,
 * 110226hales70): a whole day (or days) is an all-day "Mark out"; a partial
 * day whose Times read as a clean range ("2-3:30", "8-noon", "1:00–3:00 PM")
 * is a timed "Mark out 2:00–3:30 PM"; any other Times text ("get off at
 * 4pm", "I will work 7 am - 12:30 pm") is all-day with the words in the
 * title, so nothing is guessed. Only calendars on the Tech Calendars tab;
 * the same title on the same day is never made twice. The request's note is
 * private and stays off the event. */
function timeOffCalEvent_(tech, startYmd, endYmd, times, approver) {
  var map = techCalMap_();
  var key = String(tech || '').toLowerCase().trim(), firstKey = key.split(/\s+/)[0];
  var calId = map[key] || map[firstKey];
  if (!calId) return {skipped: 'no calendar for ' + tech + ' on the Tech Calendars tab'};
  var cal = calById_(calId);
  if (!cal) return {skipped: 'no access to ' + calId};
  var firstName = String(tech).trim().split(/\s+/)[0];
  firstName = firstName.charAt(0).toUpperCase() + firstName.slice(1);
  var desc = 'Approved time off (' + startYmd + (endYmd !== startYmd ? ' → ' + endYmd : '') + ')'
    + (times ? ' · ' + times : '') + ' · approved by ' + approver + ' via the Store Map';
  var day = function (ymd) { return new Date(ymd + 'T00:00:00'); };
  var exists = function (title, from, to) {
    try { return cal.getEvents(from, to).some(function (ev) { return String(ev.getTitle() || '') === title; }); } catch (e) { return false; }
  };
  var t = String(times || '').trim();
  // a clean clock range, and not a description of hours WORKED
  // a range may START at noon too ("Noon-4", Mark 11/23 — it became an all-day "Mark out")
  var rng = t && !/\bwork/i.test(t) ? /^\s*(noon|\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(noon|\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*$/i.exec(t) : null;
  if (rng && startYmd === endYmd) {
    var hr = function (h, mm, ap, other) {
      if (String(h).toLowerCase() === 'noon') return {h: 12, m: 0};
      h = Number(h); mm = Number(mm || 0); ap = (ap || other || '').toLowerCase();
      if (ap === 'pm' && h < 12) h += 12; else if (ap === 'am' && h === 12) h = 0;
      else if (!ap && h >= 1 && h <= 6) h += 12;   // shop hours: a bare 2 is 2 PM
      return {h: h, m: mm};
    };
    var a1 = hr(rng[1], rng[2], rng[3], rng[6]), a2 = hr(rng[4], rng[5], rng[6], '');
    if (a2.h * 60 + a2.m > a1.h * 60 + a1.m) {
      var s1 = day(startYmd); s1.setHours(a1.h, a1.m, 0, 0);
      var s2 = day(startYmd); s2.setHours(a2.h, a2.m, 0, 0);
      var lbl = Utilities.formatDate(s1, 'America/Denver', 'h:mm') + '–' + Utilities.formatDate(s2, 'America/Denver', 'h:mm a');
      var title = firstName + ' out ' + lbl;
      if (exists(title, day(startYmd), new Date(day(startYmd).getTime() + 86400000))) return {ok: true, already: true, title: title, cal: calId};
      cal.createEvent(title, s1, s2, {description: desc});
      return {ok: true, title: title, cal: calId};
    }
  }
  var titleAll = firstName + ' out' + (t ? ' (' + t.slice(0, 40) + ')' : '');
  var endExcl = new Date(day(endYmd).getTime() + 86400000);
  if (exists(titleAll, day(startYmd), endExcl)) return {ok: true, already: true, title: titleAll, cal: calId};
  if (startYmd === endYmd) cal.createAllDayEvent(titleAll, day(startYmd), {description: desc});
  else cal.createAllDayEvent(titleAll, day(startYmd), endExcl, {description: desc});
  return {ok: true, title: titleAll, cal: calId};
}
/* A person's OWN time-off request (Mark 12/3): change it while it still waits
 * on approval, or withdraw it — waiting or approved — without a manager.
 *   {op:'edit', row, expectStart, start, end, times, note}   waiting requests only
 *   {op:'withdraw', row, expectStart}                         waiting or approved, not yet past
 * Own rows only: the signed-in name must be the row's Who, and the row must
 * still start on expectStart, so a shifted sheet can never touch another row.
 * Withdrawing an approved request takes its "<Name> out" block off the
 * person's calendar; the status no longer starts with "approved", so the
 * Planner, Approve and the day board stop counting it. The lane's manager
 * (Mark, or Melissa for admins) gets one text for a withdrawal, and for an
 * edit that changes the dates or times. Doing the same thing twice changes
 * nothing and texts nobody — a retried request is safe. */
function timeOffMine_(req, who) {
  var tech = clockTech_(req);
  if (!tech) return {error: 'sign in first — time off is filed under your name'};
  var sh = timeOffSheet_(), row = Number(req.row) || 0;
  if (row < 2 || row > sh.getLastRow()) return {error: 'no such request'};
  var v = sh.getRange(row, 1, 1, 7).getValues()[0];
  var d = function (x) { return (x instanceof Date)
    ? Utilities.formatDate(x, 'America/Denver', 'yyyy-MM-dd') : String(x || '').slice(0, 10); };
  if (!v[1] || String(v[1]).trim().toLowerCase() !== tech.toLowerCase()) return {error: 'that is not your request — close this and open it again'};
  if (!req.expectStart || d(v[2]) !== String(req.expectStart)) return {error: 'that request changed — close this and open it again'};
  var s0 = d(v[2]), e0 = d(v[3]) || s0;
  var t0 = String(sh.getRange(row, 5).getDisplayValue() || v[4] || '').trim();
  var status = String(v[6] || 'requested').trim() || 'requested';
  var spanOf = function (a, b, t) { return (b && b !== a ? a + ' → ' + b : a) + (t ? ' (' + t + ')' : ''); };
  var first = tech.split(/\s+/)[0];
  var mgr = [roleSide_(tech) === 'admin' ? 'Melissa' : 'Mark Hales'];
  var cache = CacheService.getScriptCache();
  var textOnce = function (key, message) {   // one text per change per hour, whatever delivers it
    var k = ('tomine:' + key).slice(0, 240), sent = false;
    try { sent = !!cache.get(k); } catch (eC) {}
    if (sent) return false;
    try { notifyTeam_(mgr, message); cache.put(k, '1', 3600); return true; } catch (eN) { return false; }
  };
  if (req.op === 'withdraw') {
    if (/^withdrawn/i.test(status)) return {ok: true, already: true, withdrawn: true, tech: tech, span: spanOf(s0, e0, t0), status: status};
    var wasApproved = /^approved/i.test(status);
    if (!wasApproved && status !== 'requested') return {error: 'this request is already closed (' + status + ')'};
    var today = Utilities.formatDate(new Date(), 'America/Denver', 'yyyy-MM-dd');
    if (wasApproved && e0 < today) return {error: 'that time off has already passed'};
    var st = 'withdrawn by ' + first + ' ' + Utilities.formatDate(new Date(), 'America/Denver', 'M/d') + (wasApproved ? ' (was approved)' : '');
    sh.getRange(row, 7).setValue(st);
    var calRes = null;
    if (wasApproved) {
      try { calRes = timeOffCalRemove_(tech, s0, e0); } catch (eCal) { calRes = {error: String(eCal && eCal.message || eCal).slice(0, 120)}; }
    }
    var texted = textOnce(tech + '|' + s0 + '|' + e0 + '|withdraw',
      '🏖 Time off WITHDRAWN — ' + tech + ': ' + spanOf(s0, e0, t0)
        + (wasApproved ? '. It was approved — ' + first + ' is back on the schedule for those days.' : '. It was still waiting on approval.'));
    return {ok: true, withdrawn: true, wasApproved: wasApproved, tech: tech, span: spanOf(s0, e0, t0), status: st, texted: texted, calendar: calRes};
  }
  if (req.op === 'edit') {
    if (status !== 'requested') return {error: /^approved/i.test(status)
      ? 'this one is already approved — withdraw it and send a new request' : 'this request is already closed (' + status + ')'};
    var start = String(req.start || '').slice(0, 10), end = String(req.end || start).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return {error: 'pick a start date'};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) end = start;
    var times = String(req.times || '').trim().slice(0, 120), note = String(req.note || '').slice(0, 500);
    var sameWhen = start === s0 && end === e0 && times === t0;
    if (sameWhen && note.trim() === String(v[5] || '').trim()) return {ok: true, unchanged: true, tech: tech, span: spanOf(s0, e0, t0)};
    sh.getRange(row, 3, 1, 2).setValues([[start, end]]);
    try { sh.getRange(row, 5).setNumberFormat('@').setValue(times); } catch (eTm) {}   // Times stays text ("8-10" is not Aug 10)
    sh.getRange(row, 6).setValue(note);
    var textedE = sameWhen ? false : textOnce(tech + '|' + s0 + '|' + e0 + '|' + t0 + '>' + start + '|' + end + '|' + times,
      '🏖 Time off request CHANGED — ' + tech + ': was ' + spanOf(s0, e0, t0) + ', now ' + spanOf(start, end, times) + '. Still waiting on your approval.');
    return {ok: true, tech: tech, was: spanOf(s0, e0, t0), span: spanOf(start, end, times), texted: textedE};
  }
  return {error: 'op must be edit or withdraw'};
}
/* Takes the "<Name> out" block(s) an approval made off the person's own
 * calendar — only events whose note says they are that approved time off. */
function timeOffCalRemove_(tech, startYmd, endYmd) {
  var map = techCalMap_();
  var key = String(tech || '').toLowerCase().trim(), firstKey = key.split(/\s+/)[0];
  var calId = map[key] || map[firstKey];
  if (!calId) return {skipped: 'no calendar for ' + tech + ' on the Tech Calendars tab'};
  var cal = calById_(calId);
  if (!cal) return {skipped: 'no access to ' + calId};
  var firstName = String(tech).trim().split(/\s+/)[0].toLowerCase();
  var from = new Date(startYmd + 'T00:00:00'), to = new Date(new Date(endYmd + 'T00:00:00').getTime() + 86400000);
  var removed = [];
  cal.getEvents(from, to).forEach(function (ev) {
    var t = String(ev.getTitle() || ''), ds = String(ev.getDescription() || '');
    if (ds.indexOf('Approved time off (' + startYmd) !== 0) return;
    if (t.toLowerCase().indexOf(firstName + ' out') !== 0) return;
    removed.push(t);
    ev.deleteEvent();
  });
  return {ok: true, removed: removed};
}
/* Same people as the map's canApproveTimeOff(): owners, Mark, Melissa. */
function timeOffApprover_(g) {
  if (!g || !g.email) return false;
  var email = String(g.email).toLowerCase();
  return OWNER_EMAILS.indexOf(email) >= 0
    || email === 'markhales.blp@gmail.com'
    || email === 'melissa@brighamlarsonpianos.com';
}
/* Requester match follows myTimeOffLines() / clockName(): the verified
 * Google name (email only when the token has no name), trimmed and
 * lowercased, equals the row's Who. */
function timeOffNoteOk_(g, who) {
  if (timeOffApprover_(g)) return true;
  if (!g) return false;
  var me = String(g.name || g.email || '').trim().toLowerCase();
  return !!me && String(who || '').toLowerCase() === me;
}
/* Pass the verified Google user (or null) to hide notes the caller may not
 * see. Called with no argument — the shop briefing — notes stay, so that
 * email is unchanged. */
function timeOffRows_(viewer) {
  var gate = arguments.length > 0;
  var sh = timeOffSheet_();
  var out = [];
  var last = sh.getLastRow();
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, 7).getValues();
    // Times as SHOWN (Mark 11/18): Sheets turns a typed "8-10" into the date
    // Aug 10, and String() of that Date put "time off Mon Aug 10 2026 00:00:00
    // GMT-0600…" on Hunter's clock-board tile — the displayed text is what was typed
    var timesShown = sh.getRange(2, 5, last - 1, 1).getDisplayValues();
    var d = function (x) { return (x instanceof Date)
      ? Utilities.formatDate(x, 'America/Denver', 'yyyy-MM-dd') : String(x || ''); };
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i];
      if (!v[1]) continue;
      var note = String(v[5] || '');
      if (gate && !timeOffNoteOk_(viewer, String(v[1]))) note = '';
      out.push({row: i + 2, at: String(v[0] || ''), who: String(v[1]), start: d(v[2]), end: d(v[3]),
                times: String((timesShown[i] && timesShown[i][0]) || v[4] || ''), note: note, status: String(v[6] || 'requested')});
    }
  }
  out.reverse();
  return {ok: true, rows: out.slice(0, 500)};
}
/* Approved time off (Mark 10/23): whole-day rows of the Time Off tab with
 * status approved, keyed by first name → {yyyy-MM-dd: 'all day' | times}.
 * A row with a Times value is a partial day — listed, never clears the day. */
function approvedTimeOff_(fromYmd, toYmd) {
  var rows = (timeOffRows_().rows || []), out = {};
  rows.forEach(function (r) {
    if (!/^approved/i.test(String(r.status || ''))) return;
    var s = String(r.start || ''), e = String(r.end || '') || s;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e)) e = s;
    if (e < fromYmd || s > toYmd) return;
    var k = String(r.who || '').trim().toLowerCase().split(/\s+/)[0];
    if (!k) return;
    var d = new Date(s + 'T12:00:00'), end = new Date(e + 'T12:00:00');
    for (var n = 0; d <= end && n < 60; d.setDate(d.getDate() + 1), n++) {
      var ymd = Utilities.formatDate(d, 'America/Denver', 'yyyy-MM-dd');
      if (ymd < fromYmd || ymd > toYmd) continue;
      // "Whole day" / "all day" / "full day" typed in Times is still a whole day (Mark 11/23)
      var tms = String(r.times || '').trim();
      var whole = !tms || /^(whole|all|full)\s*day\b|^day\s*off$/i.test(tms);
      var prevT = (out[k] || {})[ymd];
      (out[k] = out[k] || {})[ymd] = (whole || prevT === 'all day') ? 'all day' : tms;
    }
  });
  return out;
}
function trainReqAdd_(req, who) {
  var tech = clockTech_(req);
  if (!tech) return {error: 'sign in first'};
  var topic = String(req.topic || 'Other').slice(0, 80);
  var note = String(req.note || '').slice(0, 500);
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Training Requests');
  if (!sh) {
    sh = ss.insertSheet('Training Requests', ss.getSheets().length);
    sh.getRange(1, 1, 1, 4).setValues([['Requested at', 'Who', 'Topic', 'Notes']]);
    sh.setFrozenRows(1);
  }
  try {   // same dedupe as time off: identical request within 10 min = re-tap
    var lastQ = sh.getLastRow();
    if (lastQ >= 2) {
      var fromQ = Math.max(2, lastQ - 40), recentQ = sh.getRange(fromQ, 1, lastQ - fromQ + 1, 4).getValues();
      for (var qi = recentQ.length - 1; qi >= 0; qi--) {
        var qv = recentQ[qi];
        if (String(qv[1]) === tech && String(qv[2]) === topic && String(qv[3] || '') === note
            && (Date.now() - new Date(qv[0]).getTime()) < 600000) return {ok: true, duplicate: true, tech: tech, topic: topic};
      }
    }
  } catch (eD) { /* best-effort */ }
  sh.appendRow([new Date().toISOString(), tech, topic, note]);
  var msg = 'Training request — ' + tech + ' wants training on: ' + topic + (note ? ' — ' + note : '');
  if (!req.silent) {
    try {
      MailApp.sendEmail('shop@brighamlarsonpianos.com', '🎓 ' + msg,
        msg + '\n\nFiled from the Store Map by ' + who + '.');
    } catch (e) { /* email best-effort */ }
    notifyTeam_(['Mark Hales', 'Jacob Mower'], '🎓 ' + msg);
  }
  return {ok: true, tech: tech, topic: topic};
}

/* Shop Board roster overrides: the "Roster" tab on the report sheet
 * (Name | Status | Updated) — active adds a name, inactive hides it from
 * the Shop Manager's Shop Board / Weekly Review / cleaning rotation. */
function shopRosterTab_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Roster');
  if (!sh) {
    sh = ss.insertSheet('Roster', ss.getSheets().length);
    sh.getRange(1, 1, 1, 3).setValues([['Name', 'Status', 'Updated']]);
    sh.setFrozenRows(1);
  }
  return sh;
}
function shopRosterList_() {
  var sh = shopRosterTab_();
  var out = [];
  if (sh.getLastRow() >= 2) {
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (!String(vals[i][0]).trim()) continue;
      out.push({name: String(vals[i][0]).trim(),
                status: /inactive/i.test(String(vals[i][1])) ? 'inactive' : 'active'});
    }
  }
  return {ok: true, roster: out};
}
function shopRosterSet_(tech, status) {
  if (!tech) return {error: 'missing tech'};
  status = /inactive/i.test(status) ? 'inactive' : 'active';
  var sh = shopRosterTab_();
  var today = new Date().toISOString().slice(0, 10);
  if (sh.getLastRow() >= 2) {
    var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][0]).trim().toLowerCase() === tech.trim().toLowerCase()) {
        sh.getRange(i + 2, 2, 1, 2).setValues([[status, today]]);
        return {ok: true, tech: tech.trim(), status: status, updated: true};
      }
    }
  }
  sh.appendRow([tech.trim(), status, today]);
  return {ok: true, tech: tech.trim(), status: status, added: true};
}

/* Plate lifecycle per piano ('PLATE STATUS' col, header row 2): plates leave
 * for Curtis Harper's shop and come back — the Concurrent Work report's
 * plating view shows where each plate is. */
// 'Removed' retired (Mark 11/9): off the piano = in storage or at Curtis Harper
var PLATE_STATUSES = ['', 'In piano', 'Plate storage — BEFORE',
                      'At Curtis Harper', 'Plate storage — AFTER', 'Back in piano', 'Not needed'];   // Not needed: Mark 11/20
/* Color selections (Brigham 8/26): admin-entered refinish/plating color+sheen —
 * a first pick, then the FINAL after the client approves. Header-created cols. */
function setColor_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var hdrName = req.which === 'final' ? 'COLOR FINAL APPROVED' : 'COLOR FIRST PICK';
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === hdrName) { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue(hdrName); col = last + 1; }
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 80);
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, which: req.which, value: val};
}
/* Phase notes (Brigham 8/26): tech notes left when advancing a phase, shown on
 * the data card — appended newest-first into a header-created PHASE NOTES col. */
function phaseNote_(req, who) {
  var note = String(req.note || '').trim().slice(0, 300);
  if (!note) return {error: 'no note'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'PHASE NOTES') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('PHASE NOTES'); col = last + 1; }
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
  var line = stamp + ' ' + name + (req.phase ? ' (' + String(req.phase) + ')' : '') + ': ' + note;
  var prev = String(sh.getRange(found.row, col).getValue() || '').trim();
  sh.getRange(found.row, col).setValue(prev ? line + '\n' + prev : line);
  return {ok: true, row: found.row, summary: found.summary};
}
/* ── Restoration Contracts tab: read by HEADER TEXT, match by the CLIENT ──
 * (Melissa 11/8, 110726terry17). Two things went wrong on David Brown's card:
 *  1. the form reply was matched by "any last name that appears anywhere in
 *     the owner cell" — his cell says "Pickup @ parents' house", so Chris
 *     HOUSE's contract came up. Matching is now serial → e-mail → phone →
 *     first AND last name, and names are only looked for on the cell's name
 *     lines (never in a pickup / delivery / address line).
 *  2. every column was a fixed number, and the form has since gained
 *     questions, so "Hardware" and "Pay plan" were showing initials from the
 *     neighbouring columns. Columns are now found by their header text; a
 *     renamed header shows as blank instead of as the wrong answer.
 * The bank / card columns are never looked up, so they can never be read. */
function rcCols_(hdr) {
  var H = (hdr || []).map(function (x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim(); });
  var at = function (re) { for (var i = 0; i < H.length; i++) { if (re.test(H[i])) return i; } return -1; };
  return {
    email: at(/^email address$/i), name: at(/^first and last name/i), phone: at(/^phone number$/i),
    notes0: at(/^any other information that blp should know/i),
    make: at(/^what is the piano.s make/i), model: at(/^what is the piano.s model/i),
    type: at(/^what type of piano/i), serial: at(/^what is the piano.s serial number/i),
    finishNow: at(/^what is the piano.s finish right now/i),
    bench: at(/^bench:/i), benchDesc: at(/^if the piano.s bench/i),
    sentimental: at(/^sentimental components$/i),
    refinish: at(/^scope of work\W+refinishing/i), internal: at(/^what type of internal work/i),
    color: at(/^what color would you like your piano/i), decal: at(/^decal$/i),
    interior: at(/^scope of work\W+internal restoration/i),
    tuning: at(/^would you like to add a piano tuning/i),
    notes1: at(/^\(optional\) do you have any other notes/i),
    hardware: at(/^desired hardware color/i), keytops: at(/^desired plan for white keytops/i),
    payPlan1: at(/^choose payment plan/i), payPlan2: at(/^what payment plan would you like/i),
    notes2: at(/^\(optional\) would you like to share any other notes/i),
    docs: [
      ['Restoration Contract', at(/^merged doc url\W+restoration contract generator/i), at(/^link to merged doc\W+restoration contract generator/i)],
      ['Shopwork Agreement', at(/^merged doc url\W+shopwork agreement generator/i), at(/^link to merged doc\W+shopwork agreement generator/i)],
      ['Contract', at(/^merged doc url\W+restoration contracts$/i), at(/^link to merged doc\W+restoration contracts$/i)]]
  };
}
function rcV_(row, i) { return (i >= 0 && row && row[i] != null) ? String(row[i]).trim() : ''; }
var RC_NAME_STOP = {and: 1, the: 1, rebuild: 1, agreement: 1, agreements: 1, contract: 1, contracts: 1,
  refinish: 1, refinishing: 1, player: 1, square: 1, grand: 1, upright: 1, piano: 1, shopwork: 1, restoration: 1};
function rcWords_(s) {
  return String(s || '').toLowerCase().replace(/[’'`]/g, '').split(/[^a-zà-ɏ]+/)
    .filter(function (w) { return w.length > 1 && !RC_NAME_STOP[w]; });
}
/* The words on the owner cell's NAME lines. A pickup / delivery / address
 * line is skipped whole; on any other line only the text before the first
 * digit counts, and an e-mail address is never split into "words". */
function rcOwnerWords_(ownerCell) {
  var out = {};
  String(ownerCell || '').split(/\r?\n/).forEach(function (ln) {
    if (/^\s*(pick\s*-?\s*up|deliver|address|ship)/i.test(ln)) return;
    ln = ln.replace(/\S*@\S*/g, ' ').replace(/\d[\s\S]*$/, '');
    rcWords_(ln).forEach(function (w) { out[w] = 1; });
  });
  return out;
}
/* Is this person (a form name, or an Agreements folder name like
 * "Ray & Ruth Little - rebuild") named in that set of words? The last name
 * must be there as a whole word AND one of the other names must be too
 * (Chris ↔ Christopher counts). */
function rcNameIn_(name, words) {
  var t = rcWords_(name);
  if (t.length < 2) return false;
  var last = t[t.length - 1];
  if (!words[last]) return false;
  for (var i = 0; i < t.length - 1; i++) {
    var f = t[i];
    for (var w in words) {
      if (w === last && f !== last) continue;
      if (w === f || (w.length >= 3 && f.length >= 3 && (w.indexOf(f) === 0 || f.indexOf(w) === 0))) return true;
    }
  }
  return false;
}
function rcOwnerEmails_(cell) {
  return String(cell || '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) || [];
}
function rcOwnerPhones_(cell) {
  return (String(cell || '').match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g) || [])
    .map(function (p) { return p.replace(/\D/g, '').slice(-10); });
}
/* The form reply for one card: serial first, then the client's e-mail,
 * phone, name. Newest reply wins within a kind (a re-submitted form). A
 * reply that names a DIFFERENT serial is only used when nothing else fits,
 * and says so. */
function rcFindRow_(v, C, serialDigits, ownerCell) {
  var em = rcOwnerEmails_(ownerCell), ph = rcOwnerPhones_(ownerCell), words = rcOwnerWords_(ownerCell);
  var best = null, bestRank = 99, how = '';
  for (var i = v.length - 1; i >= 1; i--) {
    var row = v[i], rank = 99, h = '';
    var rs = rcV_(row, C.serial).replace(/\D/g, '');
    if (serialDigits && rs && rs === serialDigits) { rank = 1; h = 'serial'; }
    else {
      var re = rcV_(row, C.email).toLowerCase();
      var rp = rcV_(row, C.phone).replace(/\D/g, '').slice(-10);
      if (re && em.indexOf(re) >= 0) { rank = 2; h = 'e-mail'; }
      else if (rp.length === 10 && ph.indexOf(rp) >= 0) { rank = 3; h = 'phone'; }
      else if (rcNameIn_(rcV_(row, C.name), words)) { rank = 4; h = 'name'; }
      if (rank < 99 && serialDigits.length >= 4 && rs.length >= 4) { rank += 10; h += ', but the form names serial ' + rs; }
    }
    if (rank < bestRank) { best = row; bestRank = rank; how = h; }
  }
  return best ? {row: best, how: how} : null;
}
/* The client's own folder in the admin Drive's AGREEMENTS (Melissa 11/8):
 * that is where the SIGNED copy lives, next to a shortcut to the original.
 * Folder names are the client's name plus an optional word ("David Brown
 * agreement", "Sharon Allen rebuild"). The list is remembered for 15
 * minutes; a miss re-reads it once, so a folder made a minute ago is found. */
var AGREEMENT_PARENTS = ['1Kd1GujS-TkekfkF5RNOTkEtqbK7NENVN',    // Agreements: Rebuild
                         '1vCnMkTHL3tWxQWwc0v9c8GlLBw0ZHdcQ'];   // Agreements: Refinishing
function agreementFolders_(fresh) {
  var cc = CacheService.getScriptCache(), hit = null;
  if (!fresh) { try { hit = JSON.parse(cc.get('agrFolders') || 'null'); } catch (eG) {} }
  if (hit && hit.list) return hit;
  var list = [], errs = [];
  AGREEMENT_PARENTS.forEach(function (pid) {
    try {
      var it = DriveApp.getFolderById(pid).getFolders(), n = 0;
      while (it.hasNext() && n < 700) { var f = it.next(); list.push([f.getId(), String(f.getName()).slice(0, 80)]); n++; }
    } catch (eF) { errs.push(String(eF).slice(0, 90)); }
  });
  var out = {t: Date.now(), list: list, errs: errs};
  try { if (list.length) cc.put('agrFolders', JSON.stringify(out), 900); } catch (eP) {}
  return out;
}
function clientFolders_(names, ownerCell) {
  var words = rcOwnerWords_(ownerCell);
  (names || []).forEach(function (n) { rcWords_(n).forEach(function (w) { words[w] = 1; }); });
  var pick = function (af) { return af.list.filter(function (f) { return rcNameIn_(f[1], words); }); };
  var af = agreementFolders_(false), got = pick(af);
  if (!got.length && Date.now() - Number(af.t || 0) > 60000) { af = agreementFolders_(true); got = pick(af); }
  return {folders: got.slice(0, 4).map(function (f) {
            return {name: f[1], url: 'https://drive.google.com/drive/folders/' + f[0]}; }),
          scanned: af.list.length, errs: af.errs || []};
}
function ownerContracts_(req) {
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var ctSerial = String(req.serial || '').replace(/\D/g, '');
  var ownerCell = String(req.owner || '');   // the card's owner cell — name, phone, e-mail lines
  var ctSh = ss.getSheetByName('Restoration Contracts');
  var ctV = ctSh ? ctSh.getDataRange().getValues() : [];
  var C = rcCols_(ctV[0] || []);
  var m = (C.name >= 0 && ctV.length > 1) ? rcFindRow_(ctV, C, ctSerial, ownerCell) : null;
  var sel = null;
  if (m) {
    var hit = m.row, V = function (i) { return rcV_(hit, i); };
    var when0 = hit[0];
    sel = {when: (when0 instanceof Date) ? Utilities.formatDate(when0, 'America/Denver', 'M/d/yyyy')
                                         : String(when0 || '').split(' ')[0],
      name: V(C.name), matchedBy: m.how,
      piano: [V(C.make), V(C.model)].filter(String).join(' '),
      type: V(C.type), serial: V(C.serial), finishNow: V(C.finishNow),
      refinish: V(C.refinish), internal: V(C.internal) || V(C.interior), color: V(C.color),
      decal: V(C.decal), hardware: V(C.hardware), keytops: V(C.keytops),
      bench: V(C.bench), benchDesc: V(C.benchDesc), sentimental: V(C.sentimental),
      tuningAddon: V(C.tuning), payPlan: V(C.payPlan1) || V(C.payPlan2),
      notes: [V(C.notes0), V(C.notes1), V(C.notes2)].filter(String).join(' · ').slice(0, 400),
      docs: C.docs.map(function (d) {
        var u = V(d[1]) || V(d[2]);
        return [/^https?:\/\//i.test(u) ? u : '', d[0]];
      }).filter(function (d) { return d[0]; })};
  }
  var cf = {folders: [], scanned: 0, errs: []};
  try { cf = clientFolders_(sel ? [sel.name] : [], ownerCell); } catch (eCf) { cf.errs = [String(eCf).slice(0, 90)]; }
  // files: [] stays for app copies older than v685, which list it
  return {ok: true, found: !!sel, selections: sel, folders: cf.folders, folderErr: (cf.errs || []).join(' · '), files: []};
}

/* 📜→🧾 CONTRACT SYNC (Brigham 9/4): every new Shopwork Agreement form
 * response (Restoration Contracts tab) auto-fills the matching piano's
 * Scope of Work — the whole shop sees the contractual scope on the card.
 *   • COLOR FIRST PICK  ← owner's color choice (only if the field is empty)
 *   • TRACK             ← +Refinish when the contract includes refinishing
 *   • SCOPE NOTES       ← compact contract block (prepended, kept once)
 *   • 📝 general notes   ← one 'contract applied' line
 * Rows are stamped in a 'Synced to card' column; unmatched rows stay
 * unstamped so they sync automatically once the piano reaches the log.
 * Payment/banking columns (46-56) are never read. */
function contractSync_(refresh) {
  // one at a time (Walter 10/16): the sales-app cron retried on every slow
  // answer, so three 25 s runs stacked up inside a minute at 8 AM
  var cc = CacheService.getScriptCache();
  if (cc.get('csyncBusy')) return {ok: true, skipped: 'another contract sync is already running', synced: [], alreadyDone: 0};
  cc.put('csyncBusy', '1', 90);
  try { return contractSyncLocked_(refresh); } finally { try { cc.remove('csyncBusy'); } catch (eC) {} }
}
function contractSyncLocked_(refresh) {
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var cs = ss.getSheetByName('Restoration Contracts');
  if (!cs) return {error: 'no Restoration Contracts tab'};
  var v = cs.getDataRange().getValues();
  var hdr = v[0] || [];
  // columns by header text — the form's column numbers moved (11/9)
  var C = rcCols_(hdr);
  if (C.serial < 0 || C.name < 0) return {error: 'Restoration Contracts tab: the serial / name question was not found by its header'};
  var mCol = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim() === 'Synced to card') { mCol = c + 1; break; }
  }
  if (mCol < 0) { mCol = hdr.length + 1; cs.getRange(1, mCol).setValue('Synced to card'); }
  var sh = pianoSheet_(ss);
  var pHdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
  function pCol(name) {
    for (var i = 0; i < pHdr.length; i++) {
      if (String(pHdr[i] || '').trim().toUpperCase() === name) return i + 1;
    }
    return -1;
  }
  var colorCol = pCol('COLOR FIRST PICK'), scopeCol = pCol('SCOPE NOTES'), trackCol = pCol('TRACK');
  if (scopeCol < 0) { scopeCol = sh.getLastColumn() + 1; sh.getRange(2, scopeCol).setValue('SCOPE NOTES'); }
  if (colorCol < 0) { colorCol = sh.getLastColumn() + 1; sh.getRange(2, colorCol).setValue('COLOR FIRST PICK'); }
  var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'M/d/yy');
  // the Piano Log's serials ONCE (Walter 10/16) — this used to call
  // findPiano_ (two full-column reads) for every unmatched contract row on
  // every run, 23–26 s of bridge time every 10 min with ~10 rows waiting
  var byDigits = {};
  try {
    var lastP = sh.getLastRow();
    var cols = sh.getRange(1, 2, lastP, 3).getValues();   // B owner · C serial · D summary
    var soldAt = lastP + 1;
    for (var q = 0; q < lastP; q++) {
      if (String(cols[q][0] || '').trim().toUpperCase() === 'SOLD' && !String(cols[q][1] || '').trim()) { soldAt = q + 1; break; }
    }
    for (var q2 = 1; q2 < soldAt - 1; q2++) {
      var sv = String(cols[q2][1] || '').trim().toLowerCase();
      if (sv && !byDigits[sv]) byDigits[sv] = {row: q2 + 1, summary: String(cols[q2][2] || '')};
    }
  } catch (eB) { return {error: 'Piano Log read failed: ' + String(eB).slice(0, 100)}; }
  var synced = [], skipped = 0;
  for (var r = 1; r < v.length; r++) {
    if (!refresh && String(v[r][mCol - 1] || '').trim()) { skipped++; continue; }
    var digits = rcV_(v[r], C.serial).replace(/\D/g, '');
    if (digits.length < 3) { continue; }              // no usable serial — retry forever, harmless
    var f = byDigits[digits] || null;
    if (!f) continue;                                 // piano not in log yet — retry next run
    var S9 = function (i) { return rcV_(v[r], i); };
    var refin = S9(C.refinish), color = S9(C.color), hardware = S9(C.hardware), interior = S9(C.interior) || S9(C.internal);
    var bench = S9(C.bench), benchD = S9(C.benchDesc), senti = S9(C.sentimental), tune = S9(C.tuning);
    var oNotes = [S9(C.notes0), S9(C.notes1), S9(C.notes2)].filter(String).join(' · ');
    // color → COLOR FIRST PICK (seed only; the shop refines from here)
    if (colorCol > 0 && color && !String(sh.getRange(f.row, colorCol).getValue() || '').trim()) {
      sh.getRange(f.row, colorCol).setValue(color.slice(0, 80));
    }
    // refinishing on the contract → Refinish track token
    if (trackCol > 0 && /^yes/i.test(refin)) {
      var tks = String(sh.getRange(f.row, trackCol).getValue() || '');
      if (!/refinish/i.test(tks)) {
        sh.getRange(f.row, trackCol).setValue(tks ? tks + ', Refinish' : 'Refinish');
      }
    }
    // scope block — the FULL contract detail (Brigham 9/4: everything except
    // pricing shows right on the card). Every line starts with 📜 so the
    // card pins the whole block above the editable instructions.
    var line = function (label, val) {
      val = String(val || '').replace(/\s*\n+\s*/g, ' ').trim();
      return val ? (label + ': ' + val.slice(0, 300)) : '';
    };
    var decal9 = S9(C.decal), finishNow9 = S9(C.finishNow);
    var L = [line('Refinishing', refin), line('Internal work', interior),
      line('Current finish', finishNow9), line('Color', color),
      line('Hardware', hardware), line('Decals', decal9),
      line('Bench', bench + (benchD ? ' — ' + benchD : '')),
      (senti && !/^n\/?a$/i.test(senti)) ? ('⚠ Sentimental: ' + senti.replace(/\s*\n+\s*/g, ' ').slice(0, 300)) : '',
      line('Tuning before delivery', tune), line('Owner notes', oNotes)].filter(String);
    var when0 = v[r][0];
    var whenStr = (when0 instanceof Date)
      ? Utilities.formatDate(when0, 'America/Denver', 'M/d/yy')
      : String(when0 || '').split(' ')[0];
    var block = '📜 Contract ' + whenStr + ' — ' + S9(C.name) + '\n📜 ' + L.join('\n📜 ');
    var prevScope = String(sh.getRange(f.row, scopeCol).getValue() || '').trim();
    var hadBlock = prevScope.indexOf('📜') >= 0;
    if (!hadBlock || refresh) {
      // keep any hand-typed instructions, replace only the 📜 lines
      var keep = prevScope.split('\n').filter(function (l2) {
        return l2.trim().indexOf('📜') !== 0;
      }).join('\n').trim();
      sh.getRange(f.row, scopeCol).setValue((block + (keep ? '\n' + keep : '')).slice(0, 4500));
      if (!hadBlock) {
        addPianoNote_(sh, f.row, 'Contract sync', block.slice(0, 280));
        logAct_('Contract sync', 'Scope of Work from contract', f.summary || digits, L.join(' · ').slice(0, 150));
      }
    }
    cs.getRange(r + 1, mCol).setValue('✓ ' + stamp);
    synced.push({serial: digits, piano: f.summary});
    if (synced.length >= 12) break;   // stay well inside the execution limit
  }
  return {ok: true, synced: synced, alreadyDone: skipped};
}

/* Bench location (Brigham 8/27): where the piano's bench is right now —
 * spot #, shelf, "with the piano"… — header-created BENCH LOCATION col. */
function setBench_(req, who) {
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 80);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'BENCH LOCATION') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('BENCH LOCATION'); col = last + 1; }
  sh.getRange(found.row, col).setValue(val);
  logAct_(who, 'Bench location', found.summary || req.serial, val || '(cleared)');
  return {ok: true, row: found.row, summary: found.summary, benchLoc: val};
}
/* Plate hardware location (Hunter 9/4): where this piano's bag/bin of
 * plate screws, bolts and action holders lives while the plate is out —
 * header-created PLATE HW LOCATION col. */
function setPlateHwLoc_(req, who) {
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 80);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'PLATE HW LOCATION') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('PLATE HW LOCATION'); col = last + 1; }
  sh.getRange(found.row, col).setValue(val);
  logAct_(who, 'Plate hardware location', found.summary || req.serial, val || '(cleared)');
  return {ok: true, row: found.row, summary: found.summary, plateHw: val};
}
function setPlateTemp_(req, who) {
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 90);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'PLATE TEMP SPOT') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('PLATE TEMP SPOT'); col = last + 1; }
  sh.getRange(found.row, col).setValue(val);
  logAct_(who, 'Plate temp spot', found.summary || req.serial, val || '(cleared)');
  return {ok: true, row: found.row, summary: found.summary, plateTemp: val};
}
/* Keytop status (Brigham 8/27): Evaluate / In Key Queue #n / In Process /
 * Done — header-created KEYTOP STATUS col, shown in the card's Concurrent
 * section and the Concurrent Work report's keys category. */
var KEYTOP_STATES = ['Evaluate', 'In Key Queue', 'In Progress', 'Done', 'Not needed'];   // Not needed: Mark 11/20
function setKeyStatus_(req, who) {
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 40);
  if (val && !KEYTOP_STATES.some(function (s) {
    return val === s || val.indexOf(s + ' #') === 0;
  })) return {error: 'bad keytop status: ' + val};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'KEYTOP STATUS') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('KEYTOP STATUS'); col = last + 1; }
  sh.getRange(found.row, col).setValue(val);
  logAct_(who, 'Keytop status', found.summary || req.serial, val || '(cleared)');
  return {ok: true, row: found.row, summary: found.summary, keytopStatus: val};
}
/* Ordered/Received date marks for bass strings + decals (Brigham 8/27) —
 * written into the SAME fixed cells the Concurrent Work report reads. */
// by HEADER (Mark 11/9): these were fixed columns AM / AN; a column deleted
// before 11/5 and four inserted after it sent the 11/5 Decals picks into
// PARTS NEEDED and left the card reading a blank column. Never create —
// a renamed header refuses the save instead of writing somewhere else.
var TASK_CELL_HEADERS = {bass: 'BASS STRINGS', decals: 'DECALS', parts: 'PARTS NEEDED'};   // parts: 11/9 repair of the 11/5 Decals picks
function setTaskCell_(req, who) {
  var hname = TASK_CELL_HEADERS[String(req.which || '')];
  if (!hname) return {error: 'bad task cell: ' + req.which};
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 200);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var thdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0], col = -1;
  for (var tc = 0; tc < thdr.length; tc++) { if (String(thdr[tc] || '').trim().toUpperCase() === hname) { col = tc + 1; break; } }
  if (col < 0) return {error: 'Piano Log column "' + hname + '" not found — nothing saved'};
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  sh.getRange(found.row, col).setValue(val);
  logAct_(who, req.which === 'decals' ? 'Decals' : req.which === 'parts' ? 'Parts needed' : 'Bass strings',
    found.summary || req.serial, val || '(cleared)');
  return {ok: true, row: found.row, summary: found.summary, value: val};
}
/* IMPORTANT note (Brigham 8/27): red banner pinned in the card's sticky
 * header so unique instructions can't be missed — header-created col. */
function setImportant_(req, who) {
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 200);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'IMPORTANT NOTES') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('IMPORTANT NOTES'); col = last + 1; }
  sh.getRange(found.row, col).setValue(val);
  logAct_(who, 'Important note', found.summary || req.serial, val || '(cleared)');
  return {ok: true, row: found.row, summary: found.summary, importantNote: val};
}
/* General per-piano note (Brigham 8/27) — lands in the ACTIVITY LOG, shown
 * in the card's Activity & Notes section. */
/* NOTES vs ACTIVITY LOG (Brigham 8/27): notes are typed BY people and live
 * in the piano's own PIANO NOTES cell; the activity log is the automatic
 * record of what the app did. A note also leaves an activity breadcrumb,
 * but the note itself is the thing that persists on the card. */
function notesCol_(sh) {
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'PIANO NOTES') return c + 1;
  }
  sh.getRange(2, last + 1).setValue('PIANO NOTES');
  return last + 1;
}
// prepend "M/d Name: text" newest-first, same shape as PHASE NOTES
function addPianoNote_(sh, row, who, text) {
  var col = notesCol_(sh);
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  var stamp = Utilities.formatDate(new Date(), 'America/Denver', 'M/d');
  var line = stamp + ' ' + (name || 'team') + ': ' + text;
  var prev = String(sh.getRange(row, col).getValue() || '').trim();
  sh.getRange(row, col).setValue(prev ? line + '\n' + prev : line);
  return line;
}
function pianoNote_(req, who) {
  var note = String(req.note || '').trim().slice(0, 300);
  if (!note) return {error: 'no note'};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var line = addPianoNote_(sh, found.row, who, note);
  logAct_(who, 'Note added', found.summary || req.serial, note);
  return {ok: true, row: found.row, summary: found.summary, line: line};
}
/* A tag was printed — activity-log breadcrumb, with the note if there was
 * one, so the card shows who put which tag on the piano and when. */
function tagPrinted_(req, who) {
  var kind = String(req.kind || 'tag').slice(0, 20);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var note = String(req.note || '').trim().slice(0, 200);
  logAct_(who, kind === 'bench' ? 'Bench tag printed' : 'Shop tag printed',
    found.summary || req.serial, note ? 'note: ' + note : '(no note)');
  return {ok: true, row: found.row, summary: found.summary};
}
/* Bench tag note (Brigham 8/27): optional admin line printed on the bench
 * hang tag — header-created BENCH NOTE col. */
function setBenchNote_(req, who) {
  var val = String(req.value == null ? '' : req.value).trim().slice(0, 160);
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'BENCH NOTE') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('BENCH NOTE'); col = last + 1; }
  var prevVal = String(sh.getRange(found.row, col).getValue() || '').trim();
  sh.getRange(found.row, col).setValue(val);
  // a bench note is a team-typed note — it belongs in the notes area too
  if (val && val !== prevVal) addPianoNote_(sh, found.row, who, 'Bench tag: ' + val);
  logAct_(who, 'Bench tag note', found.summary || req.serial, val || '(cleared)');
  return {ok: true, row: found.row, summary: found.summary, benchNote: val};
}
/* PLATE SCREWS + VISIBLE HARDWARE (Mark 11/18). The card's "Plate hardware"
 * row is "Plate screws" now, with three choices; "In buffing queue" stays the
 * STORED value and shows as "In hardware queue". The five older choices are
 * folded in on the way in, so a stale page still saves something valid.
 * Visible hardware (pedals, hinges, cabinet hardware) has its own column. */
var PLATE_HW_STATUSES = ['', 'In piano', 'In buffing queue', 'Buffed', 'Not needed'];   // Not needed: Mark 11/20
var PLATE_HW_MIGRATE = {'Needs buffing': 'In buffing queue', 'Buffing': 'In buffing queue', 'Installed': 'Buffed', 'In hardware queue': 'In buffing queue'};
/* The old Task Status tab follows the card (Mark 12/18: "if we're still using
 * it, it should be in sync"). Called after a Visible hardware or Plate screws
 * status save; the card stays the source of truth.
 *   Visible hardware → the electroplating row (two steps):
 *     Out for plating → step 1 "Submitted" on, step 2 off
 *     Done            → step 2 "Done" on — only on a row that was submitted
 *     blank / In piano / In hardware queue → step 2 off
 *     Not needed      → left alone
 *   Plate screws → the "plate screws (buffing list)" row (one step):
 *     Buffed → step 2 "Done" on; blank / In piano / In buffing queue → off;
 *     Not needed → left alone
 * Returns a short word for the save result (which steps changed). */
var PLATING_TASK_NAME = 'pedals/cabinetry hardware electroplating and polishing';
var SCREWS_TASK_NAME = 'plate screws (buffing list)';   // the row Korban's Hardware Queue stamps and the brief reads
function hwTaskSync_(serial, which, status, who) {
  serial = String(serial || '').trim();
  status = String(status || '').trim();
  if (!serial) return 'no serial';
  if (/^not needed$/i.test(status)) return 'left alone';
  var key = 'pianoman';
  var task = which === 'screws' ? SCREWS_TASK_NAME : PLATING_TASK_NAME;
  var g = UrlFetchApp.fetch(TASKS_URL + '?key=' + key + '&serial=' + encodeURIComponent(serial), {muteHttpExceptions: true});
  var rows = (JSON.parse(g.getContentText() || '{}').rows) || [];
  var row = rows.filter(function (r) { return smTaskId_(r.task) === smTaskId_(task) && !r.part; })[0] || null;
  var by = String(who || 'Store Map').replace(/\s*<[^>]*>\s*/g, '').trim() || 'Store Map';
  var did = [];
  var set = function (step, label, on) {
    var r = UrlFetchApp.fetch(TASKS_URL, {method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({key: key, serial: serial, task: task, part: '', step: step, label: label, on: on, by: by})});
    var j = {}; try { j = JSON.parse(r.getContentText() || '{}'); } catch (eJ) {}
    if (!j.ok) throw new Error(j.error || ('HTTP ' + r.getResponseCode()));
    did.push('step ' + step + (on ? ' on' : ' off'));
  };
  if (which === 'screws') {
    if (status === 'Buffed') { if (!(row && row.step2At)) set(2, 'Done', true); }
    else if (row && row.step2At) set(2, 'Done', false);
  } else {
    if (status === 'Out for plating') {
      if (!(row && row.step1At)) set(1, 'Submitted', true);
      if (row && row.step2At) set(2, 'Done', false);
    } else if (status === 'Done') {
      if (row && row.step1At && !row.step2At) set(2, 'Done', true);
    } else if (row && row.step2At) set(2, 'Done', false);
  }
  return did.length ? did.join(', ') : 'already in sync';
}
var VISIBLE_HW_STATUSES = ['', 'In piano', 'In hardware queue', 'Out for plating', 'Done', 'Not needed'];   // Not needed: Mark 11/20
var VISIBLE_HW_MIGRATE = {'In buffing queue': 'In hardware queue', 'Buffed': 'Done'};
// 🎨 finish choices on the card (Melissa 9/16, request 091626terry44): the
// color the plating shop should do (Korban orders by it) and the keytop
// material Marcelo should fit. Header-created Piano Log columns.
var CARD_FIELDS = {
  // AL REQUESTED TRIM COLOR is the one admin source for the plating finish
  // (Mark 11/6: 'trim is the same thing as hardware finish'); the old
  // card-only PLATE HARDWARE FINISH column stays in the sheet, unused.
  // noCreate: if the header is ever renamed, refuse rather than add a stray column.
  plateFinish:    {header: 'REQUESTED TRIM COLOR', noCreate: true, values: ['', 'Brass', 'Nickel', 'Copper', 'No electroplating'], label: 'Plating finish (Requested trim color)'},
  // two ivory choices (Melissa 9/25, 092526terry62); plain 'Ivory' stays valid
  // for the rows saved before the split
  // AM REQUESTED WHITE KEYTOP PLAN is the one admin source for the keys pick (Mark 11/6); KEYTOP MATERIAL stays unused
  keytopMaterial: {header: 'REQUESTED WHITE KEYTOP PLAN', noCreate: true, values: ['', 'White Acrylic', 'Off-white Acrylic', 'Ivory - clean & leave as is', 'Ivory - replace damaged keys', 'Ivory', 'No key service'], label: 'Keytop material'}
};
function setCardField_(req) {
  var def = CARD_FIELDS[String(req.field || '')];
  if (!def) return {error: 'unknown card field'};
  var val = String(req.value == null ? '' : req.value).replace(/\s+/g, ' ').trim();
  // Other… on the card: a typed one-time choice for this piano (Melissa 9/28,
  // 092826terry67) — any short text, saved as typed
  var typed = req.other === true && val && val.length <= 120 && !/^[=+@-]/.test(val);
  if (def.values.indexOf(val) < 0 && !typed) return {error: 'bad ' + def.label + ': ' + val};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === def.header) { col = c + 1; break; }
  }
  if (col < 0 && def.noCreate) return {error: def.header + ' column missing from the Piano Log'};
  if (col < 0) { sh.getRange(2, last + 1).setValue(def.header); col = last + 1; }
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, field: String(req.field), value: val, label: def.label};
}
// Plate bolts / screws / hardware buffing — a concurrent task on the card,
// tracked in a header-created PLATE HARDWARE STATUS column (Korban 9/11).
function setPlateHw_(req) {
  var r = setHwStatus_(req, 'PLATE HARDWARE STATUS', PLATE_HW_STATUSES, req.plateHwStatus, PLATE_HW_MIGRATE);
  if (r.ok) r.plateHwStatus = r.status;
  return r;
}
/* One writer for both hardware status columns (header-created). `unless`
 * (optional list) leaves the cell alone when it already holds one of those
 * values — the CAP mini-QC pass sets "in queue" but never pulls a piano back
 * from Buffed / Out for plating / Done. */
function setHwStatus_(req, header, allowed, raw, migrate) {
  var val = String(raw == null ? '' : raw).trim();
  if (migrate && migrate[val]) val = migrate[val];
  if (allowed.indexOf(val) < 0) return {error: 'bad ' + header.toLowerCase() + ': ' + val};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === header) { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue(header); col = last + 1; }
  var cur = String(sh.getRange(found.row, col).getValue() || '').trim();
  if (migrate && migrate[cur]) cur = migrate[cur];
  var unless = Array.isArray(req.unless) ? req.unless.map(function (x) { return String(x); }) : [];
  if (unless.indexOf(cur) >= 0) return {ok: true, skipped: true, row: found.row, summary: found.summary, status: cur};
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, status: val, previous: cur};
}
/* ONE-TIME (Mark 11/18): fold the retired Plate hardware choices into the three
 * Plate screws ones — Needs buffing / Buffing → In buffing queue, Installed →
 * Buffed — in every row of the PLATE HARDWARE STATUS column. dryrun lists only. */
function plateHwMigrate_(dry) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var hdr = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0], col = -1;
  for (var c = 0; c < hdr.length; c++) if (String(hdr[c] || '').trim().toUpperCase() === 'PLATE HARDWARE STATUS') { col = c + 1; break; }
  if (col < 0) return {error: 'no PLATE HARDWARE STATUS column'};
  var last = sh.getLastRow();
  var rng = sh.getRange(3, col, last - 2, 1), vals = rng.getValues(), serials = sh.getRange(3, 3, last - 2, 1).getValues();
  var changes = [], counts = {};
  for (var i = 0; i < vals.length; i++) {
    var cur = String(vals[i][0] || '').trim(), to = PLATE_HW_MIGRATE[cur];
    if (!to || cur === 'In hardware queue') continue;
    counts[cur + ' \u2192 ' + to] = (counts[cur + ' \u2192 ' + to] || 0) + 1;
    changes.push({row: i + 3, serial: String(serials[i][0] || ''), from: cur, to: to});
    vals[i][0] = to;
  }
  if (!dry && changes.length) rng.setValues(vals);
  return {ok: true, dryrun: !!dry, changed: changes.length, counts: counts, changes: changes.slice(0, 80)};
}
function setPlateStatus_(req) {
  var val = String(req.plateStatus == null ? '' : req.plateStatus).trim();
  if (PLATE_STATUSES.indexOf(val) < 0) return {error: 'bad plate status: ' + val};
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'PLATE STATUS') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('PLATE STATUS'); col = last + 1; }
  var prevPlate = String(sh.getRange(found.row, col).getValue() || '').trim();
  sh.getRange(found.row, col).setValue(val);
  var out = {ok: true, row: found.row, summary: found.summary, plateStatus: val, previousPlate: prevPlate};
  // Back in piano ⇒ the plate has left storage (Walter 9/28): free its rack
  // slat (the "12p" token on the CABINETRY cell) and clear any written-in temp
  // spot, so the rack and the Plate Queue stop showing a plate that is gone.
  // At Curtis Harper too (Walter 10/13): Conover 4329 went to Curtis and kept
  // showing lilac on rack slat 5p until it was removed by hand.
  if (val === 'Back in piano' || val === 'In piano' || val === 'At Curtis Harper') {
    try {
      var freed = [], tempCleared = false;
      var cabCol = -1, tmpCol = -1;
      for (var c2 = 0; c2 < hdr.length; c2++) {
        var h = String(hdr[c2] || '').trim().toUpperCase();
        if (h === 'CABINETRY') cabCol = c2 + 1;
        if (h === 'PLATE TEMP SPOT') tmpCol = c2 + 1;
      }
      if (cabCol > 0) {
        var cab = String(sh.getRange(found.row, cabCol).getValue() || '');
        var toks = cab.split(',').map(function (t) { return t.trim(); }).filter(Boolean);
        var keep = toks.filter(function (t) { if (/^\d+p$/i.test(t)) { freed.push(t.toUpperCase()); return false; } return true; });
        if (freed.length) sh.getRange(found.row, cabCol).setValue(keep.join(', '));
      }
      if (tmpCol > 0 && String(sh.getRange(found.row, tmpCol).getValue() || '').trim()) {
        sh.getRange(found.row, tmpCol).setValue(''); tempCleared = true;
      }
      if (freed.length || tempCleared) {
        out.freedSlats = freed; out.tempCleared = tempCleared;
        logAct_(String((req._g && (req._g.name || req._g.email)) || req.who || 'Store Map'), 'Plate storage freed', found.summary || req.serial,
          (freed.length ? 'slat ' + freed.join(', ') : '') + (freed.length && tempCleared ? ' + ' : '') + (tempCleared ? 'temp spot' : '') + (val === 'At Curtis Harper' ? ' — plate went to Curtis Harper' : ' — plate back in piano'));
      }
    } catch (ePS) { out.storageNote = 'plate storage not cleared: ' + String(ePS).slice(0, 120); }
  }
  // Plate ↔ phase (Mark 11/9). A: At Curtis Harper ⇒ phase Waiting on Curtis
  // Harper (waiting note remembers the phase it left). C: the plate coming
  // BACK from Curtis (AFTER / Back in piano) ⇒ phase Restringing, always —
  // nothing on a restoration can physically advance past restringing while
  // the plate is out, whatever else (keytops, screws) got done meanwhile.
  // Never on a For Sale / Sale Pending / Sold / Delivered / Post Sale QC
  // piano. _fromPhase: called by setPhase_ (Rule B) — no echo back.
  // D (Mark 11/9): leaving Curtis for BEFORE storage or blank = the plate never
  // went / came back unrefinished — the phase goes back to the one the waiting
  // note recorded ("… — was X"); no record → left alone, said on the card.
  // In piano after Curtis can only mean it's back → Restringing, like C.
  var fromCurtis = /^at curtis/i.test(prevPlate) && val !== 'At Curtis Harper';
  if (!req._fromPhase && (val === 'At Curtis Harper' || fromCurtis)) {
    try {
      var pcol = phaseCol_(sh);
      var curPh = String(sh.getRange(found.row, pcol).getValue() || '').trim();
      if (!/^(for sale|sale pending|sold|delivered|post sale qc)$/i.test(curPh)) {
        var toPh = '';
        if (val === 'At Curtis Harper') toPh = 'Waiting on Curtis Harper';
        else if (val === 'Plate storage — AFTER' || val === 'Back in piano' || val === 'In piano') toPh = 'Restringing';
        else if (curPh === 'Waiting on Curtis Harper') {
          // BEFORE storage / blank: back to the phase it left, if the note says
          var wn = '', wcol = -1, hdrW = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0];
          for (var cw = 0; cw < hdrW.length; cw++) if (String(hdrW[cw] || '').trim().toUpperCase() === 'WAITING NOTE') { wcol = cw + 1; break; }
          if (wcol > 0) wn = String(sh.getRange(found.row, wcol).getValue() || '');
          var mWas = /—\s*was\s+(.+?)\s*$/i.exec(wn);
          var was = mWas ? String(mWas[1]).trim() : '';
          if (was && PHASE_MIGRATE[was]) was = PHASE_MIGRATE[was];
          if (was && PHASE_VALUES.indexOf(was) >= 0) toPh = was;
          else out.phaseNote = 'phase left as Waiting on Curtis Harper — no record of the phase before; set it by hand';
        }
        if (toPh && curPh !== toPh) {
          var r2 = setPhase_({serial: req.serial, row: found.row, phase: toPh, _fromPlate: true, _g: req._g, who: req.who,
            note: toPh === 'Waiting on Curtis Harper' ? ('Plate at Curtis Harper' + (curPh ? ' — was ' + curPh : '')) : ''});
          if (r2.ok) {
            out.phaseSet = toPh; out.phaseWas = curPh;
            logAct_(String((req._g && (req._g.name || req._g.email)) || req.who || 'Store Map'), 'Phase change', found.summary || req.serial,
              (curPh || '(none)') + ' → ' + toPh + (val === 'At Curtis Harper' ? ' — plate went to Curtis Harper' : ' — plate back from Curtis Harper'));
          } else out.phaseNote = 'phase not changed: ' + String(r2.error || '').slice(0, 120);
        }
      } else out.phaseNote = 'phase left as ' + curPh;
    } catch (ePh) { out.phaseNote = 'phase not changed: ' + String(ePh).slice(0, 120); }
  }
  return out;
}

/* Make a Drive file readable by anyone with the link (REST — DriveApp's
 * setSharing silently failed under this script's grants, which left the
 * nightly brief docs locked until Brigham shared them by hand). */
function shareAnyoneWithLink_(fileId) {
  try {
    UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + fileId + '/permissions', {
      method: 'post', contentType: 'application/json',
      payload: JSON.stringify({role: 'reader', type: 'anyone'}),
      headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()},
      muteHttpExceptions: true,
    });
  } catch (e) { /* sharing is best-effort — the doc itself still exists */ }
}
/* Find-or-create a Drive folder by name via REST (web-app safe). */
function driveFolderIdByName_(name) {
  var token = ScriptApp.getOAuthToken();
  var q = encodeURIComponent("name='" + name + "' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  var r = JSON.parse(UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&fields=files(id)',
    {headers: {Authorization: 'Bearer ' + token}}).getContentText());
  if (r.files && r.files.length) return r.files[0].id;
  var c = JSON.parse(UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify({name: name, mimeType: 'application/vnd.google-apps.folder'}),
    headers: {Authorization: 'Bearer ' + token}}).getContentText());
  return c.id;
}
/* One-shot / rerunnable sweep: link-share every archived brief doc. */
function shareAllBriefs_() {
  var ss = SpreadsheetApp.openById('11RoeVRETag5rZYX6_tEH-rf6x8JL0JeZU0P5AT0WI-I');
  var sh = ss.getSheetByName('Brief Log');
  var n = 0;
  if (sh && sh.getLastRow() >= 2) {
    var vals = sh.getRange(2, 3, sh.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < vals.length; i++) {
      var m = /\/document\/d\/([\w-]+)/.exec(String(vals[i][0] || ''));
      if (m) { shareAnyoneWithLink_(m[1]); n++; }
    }
  }
  return {ok: true, shared: n};
}

function setClientReports_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'CLIENT REPORTS') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('CLIENT REPORTS'); col = last + 1; }
  var val = req.enabled ? 'Yes' : 'No';
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary, clientReports: val};
}

function setDone_(req) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var done = [];
  (req.phases || []).forEach(function (p) {
    p = String(p).trim();
    if (PHASE_VALUES.indexOf(p) >= 0 && done.indexOf(p) < 0) done.push(p);
  });
  var last = sh.getLastColumn();
  var hdr = sh.getRange(2, 1, 1, last).getValues()[0];
  var col = -1;
  for (var c = 0; c < hdr.length; c++) {
    if (String(hdr[c] || '').trim().toUpperCase() === 'PHASES DONE') { col = c + 1; break; }
  }
  if (col < 0) { sh.getRange(2, last + 1).setValue('PHASES DONE'); col = last + 1; }
  var prev = String(sh.getRange(found.row, col).getValue() || '');
  var val = done.join(', ');
  sh.getRange(found.row, col).setValue(val);
  return {ok: true, row: found.row, summary: found.summary,
          previous: prev, done: val};
}

/**
 * Generic team request (Touch Up / Priority Scheduling …) —
 * emails Brigham with the piano + notes and lands in the activity log.
 */
function teamRequest_(req, who) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  // serial optional: top-bar requests aren't tied to a piano
  var found = String(req.serial || '').trim()
    ? findPiano_(sh, req.serial, req.row)
    : {summary: String(req.pianoText || '').trim() || '(no specific piano)', location: '', row: 0};
  if (found.error) return found;
  var kind = String(req.kind || 'Team').slice(0, 40);
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  var logUrl = 'https://pianologapp.netlify.app/#piano=' + encodeURIComponent(req.serial);
  // the regular Touch Up goes to Doris (Walter 10/7): a row on her refinishing
  // sheet, shown in the app's Refinishing Queue. Curtis touch-ups stay on the Curtis
  // Harper request. No email to Brigham for touch-ups (Walter 10/7); other
  // team requests (Priority Scheduling…) still email him.
  var doris = /^touch ?up$/i.test(kind) ? touchUpToDoris_(req, found, name, sh, !!req.dryrun) : null;
  if (req.dryrun) return {ok: true, dryrun: true, summary: found.summary, doris: doris};
  if (doris) return {ok: true, summary: found.summary, doris: doris};
  MailApp.sendEmail({
    to: PRICE_REQUEST_TO,
    subject: '📌 ' + kind + ' request: ' + (found.summary || 'piano') + ' — SN ' + req.serial,
    htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px">'
      + '<h2 style="margin:0 0 8px">' + esc_(kind) + ' request from the Store Map</h2>'
      + '<p style="font-size:15px;margin:6px 0"><b>' + esc_(found.summary || 'Piano') + '</b><br>'
      + 'Serial ' + esc_(req.serial) + (found.location ? ' · Spot ' + esc_(found.location) : '') + '</p>'
      + (req.notes && String(req.notes).trim()
         ? '<p style="font-size:14px;white-space:pre-wrap;border-left:3px solid #9e2020;padding-left:10px">'
           + esc_(String(req.notes).trim()) + '</p>' : '')
      + '<p style="font-size:13px;color:#555">Requested by ' + esc_(name || 'the team') + '.</p>'
      + '<p style="font-size:13px"><a href="' + APP_URL + '" style="color:#9e2020">Store Map</a> · '
      + '<a href="' + logUrl + '" style="color:#9e2020">Piano Log</a></p></div>',
    body: kind + ' request: ' + (found.summary || 'piano') + ' SN ' + req.serial
      + (req.notes ? '\n\n' + String(req.notes).trim() : '') + '\n\nRequested by ' + (name || 'the team'),
    name: 'BLP Store Map',
  });
  var outTR = {ok: true, summary: found.summary, sentTo: PRICE_REQUEST_TO};
  if (doris) outTR.doris = doris;
  return outTR;
}

var REFINISH_SHEET_ID = '1bfF4pmuGv7TefVlDG4lo_04gRjiX9QYerK4o9qih6kc';   // Doris's refinishing sheet (first tab)
/* Touch Up → Doris: a "Touch-up" row on her refinishing list (no calendar
 * event since 10/7 — the queue is the to-do), laid out like the rows already
 * there: blank | brand | serial | spot | (level) | request | notes.
 * Row order = priority. Since 10/15 (Walter) a touch-up goes at the TOP — just
 * under the header, after the touch-ups already there (first come, first
 * served) — instead of behind every refinishing job. */
function refinishTouchupSlot_(tab) {
  var vals = tab.getRange(1, 1, Math.max(tab.getLastRow(), 1), 6).getValues();
  var hdr = -1;
  for (var i = 0; i < vals.length; i++) if (String(vals[i][1] || '').trim().toLowerCase() === 'brand') { hdr = i; break; }
  if (hdr < 0) return -1;
  var pos = hdr + 1;   // 0-based index of the first data row
  while (pos < vals.length && /touch/i.test(String(vals[pos][5] || ''))) pos++;
  return pos + 1;      // 1-based sheet row to insert at
}
/* one-off / repair: touch-ups that sit below refinishing jobs move up into
 * the top touch-up group, keeping their order (Walter 10/15: Merrill 38180) */
function touchupsFirst_(dry) {
  var ss = SpreadsheetApp.openById(REFINISH_SHEET_ID);
  var tab = ss.getSheets().filter(function (t) { return t.getSheetId() === 0; })[0] || ss.getSheets()[0];
  var moved = [];
  for (var guard = 0; guard < 50; guard++) {
    var slot = refinishTouchupSlot_(tab);
    if (slot < 0) return {error: 'no Brand header row found'};
    var vals = tab.getRange(1, 1, tab.getLastRow(), 6).getValues();
    var next = -1;
    for (var r = slot - 1; r < vals.length; r++) if (/touch/i.test(String(vals[r][5] || '')) && String(vals[r][2] || '').trim()) { next = r + 1; break; }
    if (next < 0) break;
    moved.push({from: next, to: slot, piano: String(vals[next - 1][1] || '').trim() + ' ' + String(vals[next - 1][2] || '').trim()});
    if (dry) break;
    tab.moveRows(tab.getRange(next + ':' + next), slot);
    SpreadsheetApp.flush();
  }
  return {ok: true, dry: !!dry, moved: moved};
}
function touchUpToDoris_(req, found, name, sh, dry) {
  var tz = 'America/Denver', res = {};
  var notes = String(req.notes || '').trim();
  // queue only (Walter 10/7): no calendar event — the touch-up is a row on
  // Doris's refinishing sheet, which the app's Refinishing Queue shows.
  // requester names who asked when the bridge is called with the PIN.
  if (req.requester) name = String(req.requester).slice(0, 40);
  try {
    var ss = SpreadsheetApp.openById(REFINISH_SHEET_ID);
    var tab = ss.getSheets().filter(function (t) { return t.getSheetId() === 0; })[0] || ss.getSheets()[0];
    var make = found.row ? String(sh.getRange(found.row, 6).getValue() || '').trim() : '';
    var brand = make || String(found.summary || '').split('/')[0].trim();
    var row = ['', brand, String(req.serial || ''), String(found.location || ''), '', 'Touch-up',
      (notes || 'touch-up') + ' [' + (name || 'team') + ' ' + Utilities.formatDate(new Date(), tz, 'M/d') + ']'];
    var slot = refinishTouchupSlot_(tab);
    if (!dry) {
      if (slot > 0) {
        tab.insertRowBefore(slot);
        var wc = Math.max(tab.getLastColumn(), row.length);
        // look like a data row, not like the header above it
        try { tab.getRange(slot + 1, 1, 1, wc).copyTo(tab.getRange(slot, 1, 1, wc), {formatOnly: true}); } catch (eF) {}
        tab.getRange(slot, 1, 1, row.length).setValues([row]); res.sheetRow = slot;
      }
      else { tab.appendRow(row); res.sheetRow = tab.getLastRow(); }   // no header found — the old way
    } else res.slot = slot;
    res.sheet = ss.getName() + ' → ' + tab.getName();
  } catch (eS) {
    res.sheetError = /permission|access|not found/i.test(String(eS))
      ? "the refinishing sheet isn't shared with the bridge account (karmel@) as an editor" : String(eS).slice(0, 120);
  }
  return res;
}

// "please set a price" email to Brigham, from the For Sale popup
function requestPrice_(req, who) {
  var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
  var found = findPiano_(sh, req.serial, req.row);
  if (found.error) return found;
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  var logUrl = 'https://pianologapp.netlify.app/#piano=' + encodeURIComponent(req.serial);
  MailApp.sendEmail({
    to: PRICE_REQUEST_TO,
    subject: '💲 Price needed: ' + (found.summary || 'piano') + ' — SN ' + req.serial,
    htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px">'
      + '<h2 style="margin:0 0 8px">A piano was set to <span style="color:#2e7d4f">For Sale</span> and needs a price</h2>'
      + '<p style="font-size:15px;margin:6px 0"><b>' + esc_(found.summary || 'Piano') + '</b><br>'
      + 'Serial ' + esc_(req.serial) + (found.location ? ' · Spot ' + esc_(found.location) : '') + '</p>'
      + '<p style="font-size:13px;color:#555">Requested by ' + esc_(name || 'the team') + ' via the Store Map.</p>'
      + '<p style="font-size:14px">Set it from the piano’s card on the '
      + '<a href="' + APP_URL + '" style="color:#9e2020">Store Map</a> (Add price button) '
      + 'or in the <a href="' + logUrl + '" style="color:#9e2020">Piano Log</a> PRICE column.</p></div>',
    body: 'Price needed: ' + (found.summary || 'piano') + ' SN ' + req.serial
      + (found.location ? ' at spot ' + found.location : '')
      + '. Set it on ' + APP_URL + ' or in the Piano Log.',
    name: 'BLP Store Map',
  });
  // …and text Brigham (8/27) — he can answer straight from the text: the SMS
  // gateway turns "<serial> <price>" into the same setprice write the app
  // does, which lands in the Piano Log and flows into the price tag.
  try {
    notifyTeam_(['Brigham'], '💲 Price needed: ' + (found.summary || 'piano')
      + ' · SN ' + req.serial + (found.location ? ' · spot ' + found.location : '')
      + ' (asked by ' + (name || 'the team') + '). Reply with the price and I\'ll set it — '
      + 'e.g. "' + req.serial + ' 12995".');
  } catch (eT) { /* email already sent; the text is a bonus */ }
  return {ok: true, summary: found.summary, sentTo: PRICE_REQUEST_TO, texted: true};
}

// new / changed price → email info@ with the Price Tag Maker link, already
// filled in with the piano, serial and price. The quick PDF tag that used to
// ride along is gone (Mark 10/30, 102426terry08): it looked nothing like the
// real tag and the email said to put it on the piano, so Melissa wasn't sure
// which one belonged on the floor. The Price Tag Maker one is the tag.
function sendTagEmail_(found, serial, prev, price, who) {
  var name = String(who || '').replace(/\s*<[^>]*>\s*/, '').replace(/\s*\(.*\)\s*$/, '');
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'MMMM d, yyyy');
  var verb = prev ? 'updated' : 'added';
  var makerUrl = 'https://blppricetags.netlify.app/?serial=' + encodeURIComponent(serial)
    + '&price=' + encodeURIComponent(price.replace(/\.\d{2}\s*$/, '').replace(/[^0-9]/g, ''))
    + '&model=' + encodeURIComponent(found.summary || '');
  MailApp.sendEmail({
    to: TAG_ALERT_TO,
    subject: '🏷 Price ' + verb + ': ' + (found.summary || 'piano') + ' — now ' + price,
    htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px">'
      + '<h2 style="margin:0 0 8px">A sale price was ' + verb + '</h2>'
      + '<p style="font-size:15px;margin:6px 0"><b>' + esc_(found.summary || 'Piano') + '</b><br>'
      + 'Serial ' + esc_(serial) + (found.location ? ' · Spot ' + esc_(found.location) : '') + '<br>'
      + (prev ? esc_(prev) + ' → ' : '') + '<b style="color:#2e7d4f;font-size:17px">' + esc_(price) + '</b></p>'
      + '<p style="margin:18px 0"><a href="' + makerUrl + '" style="background:#9e2020;color:#fff;text-decoration:none;'
      + 'padding:11px 18px;border-radius:8px;font-weight:bold;font-size:15px;display:inline-block">🏷 Print the price tag</a></p>'
      + '<p style="font-size:13px;color:#555">Opens the Price Tag Maker with this piano, serial and price already filled in '
      + '— print it and put it on the piano' + (prev ? ' in place of the old tag' : '') + '.</p>'
      + '<p style="font-size:12px;color:#777">Changed by ' + esc_(name || 'the team') + ' via the Store Map · ' + esc_(day) + '</p></div>',
    body: 'Price ' + verb + ' for ' + (found.summary || 'piano') + ' SN ' + serial + ': ' + price
      + '. Print the price tag from the Price Tag Maker: ' + makerUrl,
    name: 'BLP Store Map',
  });
}

// One-shot repair: helper tabs (ACTIVITY LOG / PHOTO LOG) must never sit at
// index 0 — the Store Map, Piano Log app, and Shop app all read the
// spreadsheet's FIRST tab via CSV export. Moves them to the end.
function fixTabs_() {
  var ss = SpreadsheetApp.openById(PIANO_LOG_ID);
  var moved = [];
  ['ACTIVITY LOG', PHOTO_LOG_TAB].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh) {
      ss.setActiveSheet(sh);
      ss.moveActiveSheet(ss.getSheets().length);
      moved.push(name);
    }
  });
  var main = pianoSheet_(ss);
  return {ok: true, moved: moved, firstTab: ss.getSheets()[0].getName(),
          pianoGid: main.getSheetId()};
}

/* ---------- shop queue reorder (Custom Shopwork row order = the queue) ----
   Serial-anchored: "move piano S before/after piano T". Both rows are located
   by exact serial match above the SOLD divider at execution time — never by
   remembered row numbers, which shift constantly as pianos come and go. The
   map app computes the anchor from live queue positions; all other queue
   numbers adjust organically because they derive from row order. */
function queueMove_(req) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = pianoSheet_(SpreadsheetApp.openById(PIANO_LOG_ID));
    var last = sh.getLastRow();
    var serials = sh.getRange(1, 3, last, 1).getValues();
    var owners = sh.getRange(1, 2, last, 1).getValues();
    var soldRow = last + 1;
    for (var i = 0; i < last; i++) {
      if (String(owners[i][0] || '').trim().toUpperCase() === 'SOLD'
          && !String(serials[i][0] || '').trim()) { soldRow = i + 1; break; }
    }
    var findUnique = function (serial) {
      var want = String(serial || '').trim().toLowerCase();
      if (!want) return {error: 'serial required'};
      var m = [];
      for (var r = 1; r < soldRow; r++) {
        if (String(serials[r - 1][0] || '').trim().toLowerCase() === want) m.push(r);
      }
      if (!m.length) return {error: 'serial ' + serial + ' not found above the SOLD section'};
      if (m.length > 1) return {error: 'serial ' + serial + ' appears in rows ' + m.join(', ') + ' — fix in the Piano Log first'};
      return {row: m[0]};
    };
    if (String(req.serial || '').trim().toLowerCase() ===
        String(req.anchor_serial || '').trim().toLowerCase()) {
      return {ok: true, moved: false};
    }
    var src = findUnique(req.serial);
    if (src.error) return src;
    var anc = findUnique(req.anchor_serial);
    if (anc.error) return {error: 'anchor piano: ' + anc.error};
    var summary = String(sh.getRange(src.row, 4).getValue() || '');
    var dest = anc.row + (req.where === 'after' ? 1 : 0);
    sh.moveRows(sh.getRange(src.row, 1), dest);
    SpreadsheetApp.flush();
    return {ok: true, moved: true, summary: summary,
            from_row: src.row, anchor_row: anc.row};
  } finally {
    lock.releaseLock();
  }
}

/** One-time: run me from the editor to grant the Drive scope briefDoc_ needs. */
function authorizeBriefDoc() {
  Logger.log(DriveApp.getRootFolder().getName());
}

/* ===================== 🎯 BRIGHAM'S TOP 10 — daily one-page brief (Brigham 9/22)
 * Pulls the ranked lists from the Store Map (/api/top10 — one scoring pass
 * shared with the app's 🎯 Top 10 view), lays them out as ONE printable page
 * (three lists: SHOP · SALES · ADMIN NEEDS YOU) in a Google Doc that keeps the
 * SAME link every day (refreshed in place — Script Property TOP10_DOC_ID), and
 * emails Brigham a short note with the link at 6:15 AM Mon–Sat.
 * The look lives in top10Html_ below — refine it there and every morning's
 * doc picks it up. Run setupTop10Brief() once to install the trigger;
 * run top10Brief() any time to send one by hand. */
var TOP10_API = APP_URL + '/api/top10';
var TOP10_TO = 'brigham@brighamlarsonpianos.com';
var TOP10_CC = 'karmel@brighamlarsonpianos.com';

function top10Html_(d) {
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'EEEE, MMMM d, yyyy');
  var list = function (title, icon, rows) {
    var H = [];
    H.push('<td style="vertical-align:top;width:33%;padding:0 8px 0 0">');
    H.push('<div style="font:700 11px/1.3 Helvetica,Arial,sans-serif;letter-spacing:2px;color:#9e2020;border-bottom:2px solid #9e2020;padding-bottom:4px;margin-bottom:6px">'
      + icon + ' ' + title + '</div>');
    if (!rows.length) H.push('<div style="font:11px Helvetica,Arial;color:#8a929a;padding:6px 0">Nothing waiting.</div>');
    rows.forEach(function (x) {
      H.push('<div style="display:flex;gap:6px;padding:5px 0;border-bottom:1px solid #eee9e1;font-family:Helvetica,Arial,sans-serif">'
        + '<span style="display:inline-block;min-width:18px;height:18px;line-height:18px;border-radius:9px;background:' + (x.rank <= 4 ? '#9e2020' : '#3a4046') + ';color:#fff;font-size:10px;font-weight:800;text-align:center">' + x.rank + '</span>'
        + '<span><span style="font-size:11px;font-weight:700;line-height:1.3">' + (x.link ? '<a href="' + esc_(x.link) + '" style="color:#121212;text-decoration:none">' : '') + esc_(x.title) + (x.link ? '</a>' : '') + '</span>'
        + (x.why ? '<br><span style="font-size:9.5px;color:#5f6770;line-height:1.35">' + esc_(x.why) + '</span>' : '') + '</span></div>');
    });
    H.push('</td>');
    return H.join('');
  };
  return '<div style="max-width:1040px;margin:0 auto;font-family:Helvetica,Arial,sans-serif;color:#121212">'
    + '<table style="width:100%;border-collapse:collapse;margin-bottom:8px"><tr>'
    + '<td style="font-family:Georgia,serif;letter-spacing:4px;font-size:16px">BRIGHAM LARSON <b>PIANOS</b></td>'
    + '<td style="text-align:right;font-size:11px;color:#5f6770">' + day + '<br><a href="' + APP_URL + '/#view=top10" style="color:#9e2020">open the live list in the Store Map ↗</a></td></tr></table>'
    + '<div style="font-size:20px;font-weight:800;letter-spacing:1px;margin:0 0 2px">🎯 BRIGHAM\'S TOP 10 — TODAY</div>'
    + '<div style="font-size:10.5px;color:#5f6770;margin-bottom:10px">Everything waiting on you, ranked · '
    + (d.totals ? d.totals.askOpen + ' open Ask-Brigham questions · ' + d.totals.myCards + ' cards on your board' : '') + '</div>'
    + '<table style="width:100%;border-collapse:collapse;table-layout:fixed"><tr>'
    + list('SHOP', '🔧', d.shop || []) + list('SALES', '💼', d.sales || []) + list('ADMIN NEEDS YOU', '🗂', d.admin || [])
    + '</tr></table>'
    + '<div style="font-size:9px;color:#8a929a;margin-top:10px;border-top:1px solid #eee9e1;padding-top:4px">Built from the Piano Log, the task boards and the mini-QC queue at '
    + Utilities.formatDate(new Date(), 'America/Denver', 'h:mm a') + '. Same list as Store Map → ☰ → 🎯 Brigham\'s Top 10. Reply to this email with anything the ranking got wrong.</div>'
    + '</div>';
}

// create once, then refresh the same Google Doc in place so the link is stable
function top10Doc_(html) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('TOP10_DOC_ID');
  var token = ScriptApp.getOAuthToken();
  if (id) {
    var up = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media', {
      method: 'patch', contentType: 'text/html; charset=UTF-8', payload: html,
      headers: {Authorization: 'Bearer ' + token}, muteHttpExceptions: true});
    if (up.getResponseCode() < 300) return 'https://docs.google.com/document/d/' + id + '/edit';
    // doc was deleted or moved out of reach — fall through and make a new one
  }
  var it = DriveApp.getFoldersByName('BLP Shop Briefs');
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder('BLP Shop Briefs');
  var meta = {name: "Brigham's Top 10 — daily brief", mimeType: 'application/vnd.google-apps.document', parents: [folder.getId()]};
  var boundary = 'blptop10' + Date.now();
  var body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta)
    + '\r\n--' + boundary + '\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n' + html + '\r\n--' + boundary + '--';
  var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: body,
    headers: {Authorization: 'Bearer ' + token}});
  var f = JSON.parse(res.getContentText());
  props.setProperty('TOP10_DOC_ID', f.id);
  try { shareAnyoneWithLink_(f.id); } catch (e) {}
  return 'https://docs.google.com/document/d/' + f.id + '/edit';
}

function top10Brief() {
  var dow = Number(Utilities.formatDate(new Date(), 'America/Denver', 'u'));
  if (dow === 7) return {ok: true, skipped: 'Sunday'};
  var res = UrlFetchApp.fetch(TOP10_API, {muteHttpExceptions: true, followRedirects: true});
  if (res.getResponseCode() >= 300) throw new Error('Store Map /api/top10 answered ' + res.getResponseCode());
  var d = JSON.parse(res.getContentText());
  if (d.error && !d.shop) throw new Error(d.error);
  var url = top10Doc_(top10Html_(d));
  var day = Utilities.formatDate(new Date(), 'America/Denver', 'EEE M/d');
  var lead = (d.shop && d.shop[0]) ? d.shop[0].title : 'nothing urgent in the shop';
  MailApp.sendEmail({
    to: TOP10_TO, cc: TOP10_CC, name: 'BLP Store Map',
    subject: '🎯 Top 10 for ' + day + ' — ' + lead.slice(0, 70),
    htmlBody: '<div style="font-family:Helvetica,Arial,sans-serif;max-width:560px">'
      + '<h2 style="margin:0 0 6px">🎯 Your Top 10 for ' + day + '</h2>'
      + '<p style="margin:0 0 12px;font-size:14px;color:#3a4046">Shop · Sales · Admin needs you — one page, ranked. '
      + 'First up: <b>' + esc_(lead) + '</b>.</p>'
      + '<p style="margin:0 0 14px"><a href="' + url + '" style="display:inline-block;background:#9e2020;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:700">Open today\'s one-pager ↗</a></p>'
      + '<p style="font-size:12px;color:#8a929a;margin:0">Print it or open the live list in the Store Map (☰ → 🎯 Brigham\'s Top 10). Same link every day.</p></div>',
  });
  try { logAct_('Store Map', 'Top 10 brief sent', 'brief', url); } catch (e) {}
  return {ok: true, doc: url};
}

function setupTop10Brief() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'top10Brief') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('top10Brief').timeBased().everyDays(1).atHour(6).nearMinute(15).inTimezone('America/Denver').create();
  return {ok: true};
}
