/* ---------- 📝 Weekly report — inside the Store Map (Mark 12/4) ----------
 * The technicians live in the Store Map, and the weekly report now asks them
 * to advance piano cards — so the report form moved here from the Shop App
 * (its tile on My Dashboard used to open the Shop App in a new tab with its
 * own Google sign-in). Same form, same rules, same sheet:
 *   · submits to the sales app's weekly-report endpoint, which never writes
 *     the same report twice and already accepts Store Map sign-ins
 *   · which week the form is for, last week's carry-overs, finished pianos
 *     staying off the list, Korban's calendar + Hardware Queue fill, the
 *     phase-advance check and Marcelo's keytop version are ported line for
 *     line from BLPShop/index.html — a rule change goes in BOTH while the
 *     Shop App form stays up as the fallback
 *   · "Open its card" opens the card right here; a "Back to my report" pill
 *     brings the form back and looks at the cards again
 * Drafts are saved per device and per app: a draft started in the Shop App
 * does not show here. English/Spanish wording comes from the Shop App's own
 * translations (the form is marked notranslate so Google leaves it alone). */
const WR_API = 'https://blpsalesapp.netlify.app/.netlify/functions/weekly-report';
const WR_ROSTER_URL = 'https://script.google.com/macros/s/AKfycby9WPjupHsyTV0TvujoE8ZL9Qq7x2_E8Qu2HSQQe0hQFkN3_jwttZICwqnRxg-foRksfA/exec?action=roster';
const WR_HW_API = 'https://blpsalesapp.netlify.app/.netlify/functions/buffing-list';
const WR_CLOCK_API = 'https://blpsalesapp.netlify.app/.netlify/functions/clock-history';
const WR_KT_API = 'https://blpsalesapp.netlify.app/.netlify/functions/keytop-reminder';
const WR_ACTIVE_WEEKS = 8;
const WR_CAL_SEED_TECHS = ['korban'];
const WR_PA_SKIP_TECHS = ['doris'];
const WR_PA_KEYTOP_TECHS = ['marcelo'];
// ✓ Completed → the reminder to advance the piano card (Mark 10/23), first names
const WR_CL_NUDGE_TECHS = ['Curtis', 'Jake', 'McKinly', 'Korban', 'Matthew', 'Garrett', 'Jacob', 'Mark', 'Myrrhanda', 'Hunter', 'Alex', 'Sadie', 'Avery', 'Lupita', 'Guadalupe'];
const WR_PA_IDLE = /^(waiting|in queue|paused|for sale|sale pending|sold|delivered|out on rental|rental|post sale|player piano work)/i;
const WR_PA_WHY = [
  ['My part is done — the phase itself is not finished', 'Mi parte está lista — la fase todavía no termina'],
  ['Waiting on a part, a decision or another department', 'Esperando una pieza, una decisión u otro departamento'],
  ['A manager asked me to leave it in this phase', 'Un gerente me pidió dejarlo en esta fase'],
];
const WR_PA_WHY_KT = [
  ['I will take the photo and mark it done tomorrow morning', 'Tomaré la foto y lo marcaré mañana temprano'],
  ['The keytop work on this piano is not finished yet', 'El trabajo de teclas de este piano todavía no termina'],
  ['The keytop work on this piano is not mine', 'El trabajo de teclas de este piano no es mío'],
];
const WR_T = {
  title: ['Weekly report (due Thursday)', 'Reporte semanal (para el jueves)'],
  greet_am: ['Good morning, %1', 'Buenos días, %1'],
  greet_pm: ['Good afternoon, %1', 'Buenas tardes, %1'],
  sub: ['Week of %1 – %2 · goes into the report spreadsheet', 'Semana del %1 – %2 · va a la hoja de reportes'],
  loading: ['Loading your report…', 'Cargando tu reporte…'],
  load_fail: ['The report sheet did not answer, so your name and last week’s report could not be read.', 'La hoja de reportes no respondió, así que no se pudo leer tu nombre ni el reporte de la semana pasada.'],
  load_warn: ['The report sheet did not answer just now — last week’s report and carry-overs are not showing. You can still write and submit.', 'La hoja de reportes no respondió — no se muestran el reporte ni los pendientes de la semana pasada. Aun así puedes escribir y enviar.'],
  retry: ['Try again', 'Intentar otra vez'],
  ph_pianos: ['Which pianos did you work on this week?', '¿En qué pianos trabajaste esta semana?'],
  ph_pianos_hint: ['tap ↗ to open in the Piano Log', 'toca ↗ para abrirlo en el Piano Log'],
  ph_items: ['Work items — mark each Completed or Continue next week, add notes', 'Tareas — marca cada una Terminado o Continuar la próxima semana, agrega notas'],
  ph_notes: ['Anything else? (general notes)', '¿Algo más? (notas generales)'],
  ph_sheet: ['This is what goes on the sheet', 'Esto es lo que va a la hoja'],
  extra_ph: ['Anything not tied to one piano — shop help, blockers, parts to order…', 'Lo que no sea de un piano en particular — ayuda en el taller, bloqueos, piezas por pedir…'],
  draft_note: ['Draft saves automatically on this device.', 'El borrador se guarda automáticamente en este dispositivo.'],
  draft_saved: ['Draft saved %1 (this device).', 'Borrador guardado %1 (este dispositivo).'],
  copy_sheet: ['Copy for spreadsheet', 'Copiar para la hoja'],
  copied: ['Copied ✓', 'Copiado ✓'],
  submit: ['Submit weekly report', 'Enviar reporte semanal'],
  submitting: ['Submitting…', 'Enviando…'],
  pa_checking: ['Checking the piano cards…', 'Revisando las tarjetas de los pianos…'],
  pa_head: ['<b>Before you submit…</b> these pianos are marked ✓ Completed, but their card has not moved on. Advance each one on its card, or pick why it stays.', '<b>Antes de enviar…</b> estos pianos están marcados ✓ Terminado, pero su tarjeta no ha avanzado. Avanza cada uno en su tarjeta, o elige por qué se queda.'],
  pa_still: ['still in', 'sigue en'],
  // Mark 12/10 (Alex, Emerson 67052): he had moved it Restringing → Chip Tuning that
  // day, read "still in Chip Tuning" as the restringing, and answered "I already advanced it"
  pa_moved: ['you moved it on from %1 to <b>%2</b> this week — is the %2 work done too?', 'esta semana lo pasaste de %1 a <b>%2</b> — ¿también está terminado el trabajo de %2?'],
  pa_keytops: ['Keytops are not marked <b>Done</b> on the card — take the keytop photo and set Keytops → Done', 'Las teclas no están marcadas <b>Done</b> en la tarjeta — toma la foto y pon Keytops → Done'],
  pa_open: ['Open its card →', 'Abrir su tarjeta →'],
  pa_pick: ['…or pick why it stays as it is', '…o elige por qué se queda así'],
  pa_other: ['Other — write it', 'Otra — escríbela'],
  pa_other_ph: ['why is it staying?', '¿por qué se queda?'],
  pa_recheck: ['↻ I updated the cards — check again', '↻ Ya actualicé las tarjetas — revisar otra vez'],
  pa_clear: ['<b>All set</b> — every completed piano has moved on. Tap <b>Submit weekly report</b>.', '<b>Listo</b> — todos los pianos terminados ya avanzaron. Toca <b>Enviar reporte semanal</b>.'],
  pa_kt_note: ['You will get a reminder at tomorrow’s clock-in for the keytop photo.', 'Mañana al registrar tu entrada recibirás un recordatorio de la foto de las teclas.'],
  back_pill: ['📝 Back to my weekly report', '📝 Volver a mi reporte semanal'],
  pick_first: ['Pick your name first.', 'Primero elige tu nombre.'],
  add_first: ['Add at least one work item or a note first.', 'Agrega al menos una tarea o una nota primero.'],
  submitted_ok: ['<b>Submitted.</b> Your report is on the sheet in the %1 column.', '<b>Enviado.</b> Tu reporte está en la hoja, en la columna %1.'],
  submitted_upd: ['<b>Updated.</b> Your report for %1 on the sheet now shows these changes.', '<b>Actualizado.</b> Tu reporte de %1 en la hoja ahora muestra estos cambios.'],
  submitted_dup: ['Already on the sheet for %1 — nothing was added twice.', 'Ya está en la hoja para %1 — no se agregó dos veces.'],
  submit_fail: ['Submission failed (%1). Your draft is safe on this device — use <b>Copy for spreadsheet</b> as a fallback.', 'No se pudo enviar (%1). Tu borrador está a salvo en este dispositivo — usa <b>Copiar para la hoja</b> como alternativa.'],
  submit_slow: ['The sheet is slow to answer. Your report may already be in — press Submit again; it will not be added twice.', 'La hoja tarda en responder. Tu reporte puede que ya esté — presiona Enviar otra vez; no se agregará dos veces.'],
  already: ['A report from you is already on the sheet for %1. Submitting again from this device <b>replaces</b> it with your updated report — it is never added twice.', 'Ya hay un reporte tuyo en la hoja para %1. Enviar otra vez desde este dispositivo lo <b>reemplaza</b> con tu reporte actualizado — nunca se agrega dos veces.'],
  already_other: ['A report from you is already on the sheet for %1, sent from another device or the Shop App. Submitting here <b>adds</b> to it — it does not replace it.', 'Ya hay un reporte tuyo en la hoja para %1, enviado desde otro dispositivo o la Shop App. Enviar aquí lo <b>agrega</b> — no lo reemplaza.'],
  add_piano_ph: ['+ add piano (make + serial)', '+ agregar piano (marca + serie)'],
  add_btn: ['Add', 'Agregar'],
  chip_add_title: ['Add to this week’s work items', 'Agregar a las tareas de esta semana'],
  items_count: ['%1 item%2', '%1 tarea%2'],
  done_btn: ['✓ Completed', '✓ Terminado'],
  carry_btn: ['⟳ Continue next week', '⟳ Continuar la próxima semana'],
  cl_nudge: ['Please make sure you’ve advanced the piano card to the next phase / mini-QC by completing the checklist or changing the Shop phase.', 'Asegúrate de haber avanzado la tarjeta del piano a la siguiente fase / mini-QC completando la lista de verificación o cambiando la fase del taller.'],
  pick_status: ['Pick ✓ Completed or ⟳ Continue next week for each piano before submitting:', 'Elige ✓ Terminado o ⟳ Continuar la próxima semana para cada piano antes de enviar:'],
  days_ph: ['Estimate # of days', 'Estima # de días'],
  notes_ph: ['notes — what happened, what’s left…', 'notas — qué se hizo, qué falta…'],
  last_note: ['Last week:', 'La semana pasada:'],
  no_items: ['No work items yet — tap a piano above or “+ add piano”.', 'Aún no hay tareas — toca un piano arriba o “+ agregar piano”.'],
  chars: ['%1 characters', '%1 caracteres'],
  lastweek_head: ['Your report last week (%1):', 'Tu reporte de la semana pasada (%1):'],
  lastweek_none: ['No report on file for you last week (%1).', 'No hay reporte tuyo de la semana pasada (%1).'],
  who_pick: ['— select your name —', '— elige tu nombre —'],
  who_which: ['Which technician are you?', '¿Qué técnico eres?'],
  who_acting: ['Reporting as', 'Reportando como'],
  src_carried: ['carried from last week', 'pendiente de la semana pasada'],
  fallback: ['Trouble with this form? The Shop App form still works ↗', '¿Problemas con este formulario? El de la Shop App sigue funcionando ↗'],
};
const wrEs = () => { try { return es(); } catch (e) { return false; } };
const wt = (k, ...args) => {
  let s = (WR_T[k] || [k, k])[wrEs() ? 1 : 0];
  args.forEach((a, i) => { s = s.split('%' + (i + 1)).join(a); });
  return s;
};

const WR = {entries: [], live: false, at: 0, roster: [], me: '', pick: false, ov: null,
  needPick: false, paBusy: false, calBusy: false, calDone: {}, sending: false};

/* ---------- dates (the Shop App's, unchanged) ---------- */
const wrIso = d => d.toISOString().slice(0, 10);
function wrThisFriday(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + ((5 - x.getDay() + 7) % 7)); return x; }
function wrReportFriday(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 2) % 7)); return x; }
const wrWeekKey = isoD => { if (!isoD) return null; const d = new Date(isoD + 'T12:00:00'); if (isNaN(d)) return null;
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return wrIso(d); };
function wrMondayOf(fri) { const m = new Date(fri); m.setDate(m.getDate() - 4); return m; }
/* The days a report covers (Mark 12/16). Everyone: Monday–Friday of the report
 * week. Calendar-seeded tuners (Korban): the PREVIOUS Friday through Thursday —
 * his report is due Thursday, so Friday's tunings (often booked late, e.g. a 1st
 * Tuning after a DHRT pass) land on next week's report once they're done instead
 * of being reported ahead or never. Still one week's pianos, no carry-overs.
 * {start: first day 00:00, last: last day 00:00, endEx: the day after the last} */
function wrSpan(fri) {
  const f = new Date(fri); f.setHours(0, 0, 0, 0);
  const at = n => { const d = new Date(f); d.setDate(d.getDate() + n); return d; };
  return wrCalSeed() ? {start: at(-7), last: at(-1), endEx: f} : {start: at(-4), last: f, endEx: at(1)};
}
function wrFmtShort(s) { if (!s) return '—'; const [y, m, d] = String(s).split('-'); return d ? `${+m}/${+d}/${String(y).slice(2)}` : s; }
function wrFmtLong(d) { return d.toLocaleDateString(wrEs() ? 'es-MX' : 'en-US', {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'}); }
const wrFirst = () => String(WR.me || '').trim().split(/\s+/)[0].toLowerCase();
const wrCalSeed = () => WR_CAL_SEED_TECHS.includes(wrFirst());
const wrMine = wk => WR.entries.some(e => e.tech === WR.me && wrWeekKey(e.date) === wk);
/* The week the FORM is for (Mark 11/20, Korban's report). Mon–Thu: this week.
 * Fri, Sat and Sun: the week that is ending, until that week's report is on
 * file — then NEXT week. A calendar-seeded tech (Mark 11/30) whose previous
 * week has no report on file reports that week first, Mon–Thu. */
function wrFri() {
  const day = new Date().getDay();
  if (day >= 1 && day <= 4) {
    const tf = wrThisFriday();
    if (wrCalSeed() && WR.live) {
      const prev = new Date(tf); prev.setDate(prev.getDate() - 7);
      if (!wrMine(wrWeekKey(wrIso(prev)))) return prev;
    }
    return tf;
  }
  const fri = wrReportFriday();
  if (!WR.me || !wrMine(wrWeekKey(wrIso(fri)))) return fri;
  const next = new Date(fri); next.setDate(next.getDate() + 7); return next;
}

/* ---------- report history: this year's tab of the report sheet ---------- */
const wrCleanTech = s => String(s || '').split('\n')[0].trim().slice(0, 24);
const wrJson = (u, o, ms) => fetchT(u, o || {}, ms || 12000).then(r => r.json());
async function wrLoad(force) {
  if (!force && WR.live && Date.now() - WR.at < 120000) return;
  const now = new Date(), year = now.getFullYear();
  // early in the year last week's report (and the carry-overs) sit on last year's tab
  const years = now.getMonth() < 2 ? [year - 1, year] : [year];
  const out = []; let live = false;
  await Promise.all(years.map(async y => {
    try {
      const j = await wrJson(`${WR_API}?year=${y}`, null, 20000);
      if (!j || !j.ok || !Array.isArray(j.values) || j.values.length < 2) return;
      const rows = j.values.map(r => r.map(c => String(c == null ? '' : c)));
      const dates = rows[0].slice(1);
      for (const row of rows.slice(1)) {
        const tech = wrCleanTech(row[0]); if (!tech) continue;
        row.slice(1).forEach((cell, i) => {
          cell = (cell || '').trim();
          if (!cell || /^n\/?a$/i.test(cell)) return;
          const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec((dates[i] || '').trim());
          const isoD = m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}` : null;
          out.push({tech, date: isoD, year: y, text: cell});
        });
      }
      if (y === year) live = true;
    } catch (e) { /* that tab did not answer */ }
  }));
  if (!live && WR.live) return;   // keep what an earlier read gave us
  WR.entries = out.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.tech.localeCompare(b.tech));
  WR.live = live; WR.at = Date.now();
  // the roster: everyone with a report this year or in the last eight weeks
  const cutoff = new Date(wrThisFriday()); cutoff.setDate(cutoff.getDate() - WR_ACTIVE_WEEKS * 7);
  const active = new Set(WR.entries.filter(e => e.date && e.date >= wrIso(cutoff)).map(e => e.tech));
  WR.entries.filter(e => e.year === year).forEach(e => active.add(e.tech));
  WR.roster = [...active].sort();
}
// Roster-tab adds and removals from the Shop Manager — someone who has not filed yet
async function wrTeamRoster() {
  try {
    const out = await wrJson(WR_ROSTER_URL, {redirect: 'follow'}, 7000);
    if (!out || !out.ok || !Array.isArray(out.roster) || !out.roster.length) return;
    const status = {}; out.roster.forEach(x => { status[String(x.name).toLowerCase()] = x.status; });
    out.roster.filter(x => x.status === 'active').forEach(x => {
      if (!WR.roster.some(n => n.toLowerCase() === String(x.name).toLowerCase())) WR.roster.push(x.name);
    });
    WR.roster = WR.roster.filter(n => status[n.toLowerCase()] !== 'inactive').sort();
  } catch (e) { /* the names from the sheet stand */ }
}
/* whose report: the signed-in Google name matched to a row on the report sheet
 * (the Shop App's rule). Owners and company accounts pick who they report as;
 * so does anyone whose name matches no row. The pick is remembered per account. */
function wrMatch() {
  const u = authUser(); if (!u) return '';
  const given = String(u.name || '').trim().split(/\s+/)[0].toLowerCase();
  const local = String(u.email || '').split('@')[0].toLowerCase();
  if (!given && !local) return '';
  return WR.roster.find(t => { const n = t.toLowerCase();
    return n === given || local === n || local.startsWith(n) || (!!given && given.startsWith(n)); }) || '';
}
const wrOwnerAcct = () => { const e = userEmail(); return OWNER_EMAILS.includes(e) || /@brighamlarsonpianos\.com$/.test(e); };
const wrMeKey = () => 'blpWr.me.' + (userEmail() || 'anon');
function wrResolveMe() {
  const m = wrMatch(), own = wrOwnerAcct();
  if (m && !own) { WR.me = m; WR.pick = false; lsSet(wrMeKey(), m); return; }
  WR.me = lsGet(wrMeKey()) || '';
  WR.pick = true;
}

/* ---------- carry-over + line parsing (the Shop App's, unchanged) ---------- */
const WR_CARRY_RE = /carry\s*over|carried\s*over|next week|didn'?t (get|finish)|not (done|finished|complete)|waiting (on|for)|still (need|working)|unfinished|in progress/i;
function wrStripStatusPrefix(line) {
  const re = /^[^—\n]{1,80}?\s+—\s+(?:DONE|PARTLY DONE|CONTINUE NEXT WEEK|NOT STARTED)(?:\s*\(\d+(?:\.\d+)?\s+days?\s+to\s+finish\))?\s+—\s+/;
  let s = String(line || '').trim(), prev;
  do { prev = s; s = s.replace(re, '').trim(); } while (s !== prev);
  return s.replace(/^[A-Z][^—\n]{0,40}\d[\w-]*\s+—\s+/, '').trim() || String(line || '').trim();
}
const WR_LINE_STATUS_RE = /^\s*[^—\n]+?\s+—\s+(DONE|PARTLY DONE|CONTINUE NEXT WEEK|NOT STARTED)\b/;
const wrPianoKey = p => p && p.serial ? String(p.serial).replace(/\D/g, '') || String(p.serial).toLowerCase() : '';
function wrLineStatus(line) { const m = WR_LINE_STATUS_RE.exec(String(line || '')); return m ? m[1] : ''; }
const WR_BRANDS = ['Steinway', 'Yamaha', 'Kawai', 'Baldwin', 'Knabe', 'Chickering', 'Mason & Hamlin', 'Mason', 'Wurlitzer', 'Kimball', 'Cable-Nelson', 'Cable', 'Weber', 'Bosendorfer', 'Bösendorfer', 'Story & Clark', 'Everett', 'Sohmer', 'Petrof', 'Samick', 'Young Chang', 'Schimmel', 'Bechstein', 'Bluthner', 'Blüthner', 'Heintzman', 'Grinnell', 'Hailun', 'Kohler & Campbell', 'Kohler', 'Gulbransen', 'Hamilton', 'Acrosonic', 'Hardman', 'Ivers & Pond', 'Lester', 'Winter', 'Currier', 'Janssen', 'Estey', 'Emerson', 'Vose', 'Steck', 'Stieff', 'Schafer', 'Brambach', 'Cristofori', 'Pearl River', 'Ritmuller', 'Essex', 'Boston', 'Charles Walter', 'Walter', 'Fazioli', 'Seiler', 'Ludwig', 'Steinert', 'Starr', 'Werner', 'Whitney', 'Wellington', 'Zwicki', 'Stritch', 'Decker', 'Kranich Bach', 'Kranich', 'Ellington'];
const WR_BRAND_RE = new RegExp('\\b(' + WR_BRANDS.map(b => b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\b[ #:]*([0-9]{4,7})?', 'gi');
function wrExtractPianos(text) {
  const re = WR_BRAND_RE; const found = []; let m; re.lastIndex = 0;
  while ((m = re.exec(String(text || '')))) {
    const brand = m[1].replace(/\s+/g, ' ');
    const serial = m[2] || null;
    found.push({brand, serial, label: serial ? `${brand} ${serial}` : brand});
  }
  return found;
}
/* A piano the tech last reported DONE stays off their list (Walter 10/14) */
function wrDoneKeys(tech) {
  const done = new Set();
  WR.entries.filter(e => e.tech === tech && e.date).sort((a, b) => a.date.localeCompare(b.date)).forEach(e => {
    String(e.text || '').split(/\n+/).forEach(line => {
      const st = wrLineStatus(line); if (!st) return;
      const k = wrPianoKey(wrExtractPianos(line)[0]); if (!k) return;
      if (st === 'DONE') done.add(k); else done.delete(k);
    });
  });
  return done;
}
function wrCarryLines(text) {
  return String(text || '').split(/\n+|(?<=\.)\s{2,}/).map(s => s.trim()).filter(s => s.length > 8 && WR_CARRY_RE.test(s));
}

/* ---------- the draft (this device) ---------- */
function wrItemsKey() { return `blpWr.items.${WR.me || 'anon'}.${wrIso(wrFri())}`; }
function wrExtraKey() { return `blpWr.extra.${WR.me || 'anon'}.${wrIso(wrFri())}`; }
function wrGetItems() { try { return JSON.parse(lsGet(wrItemsKey())) || []; } catch (e) { return []; } }
function wrSaveItems(items) { lsSet(wrItemsKey(), JSON.stringify(items)); wrMarkSaved(); }
function wrSetItems(items) { wrSaveItems(items); wrRenderItems(); }
const wq = sel => WR.ov ? WR.ov.querySelector(sel) : null;
function wrMarkSaved() {
  const el = wq('.wrsave');
  if (el) el.textContent = wt('draft_saved', new Date().toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}));
}
const wrNewId = () => Date.now() + Math.random();

/* The pianos on a calendar-seeded tech's calendar for the report week, one
 * item per piano in time order, plus his Hardware Queue taps that week. */
const WR_CAL_SERIAL_RE = /^(?:tuning:?\s*)?([A-Za-z][A-Za-z.&' ]*?)\s+([A-Za-z]{0,4}\d{4,9}[A-Za-z]?)(?=\s|$)/i;
function wrCalPiano(title) {
  let t = String(title || '').trim();
  if (!t || /^no tuning/i.test(t)) return null;
  // "Tuning for delivery: Wurlitzer 1708455", "Tune for delivery: …", "1st Tuning: 1886 Conover …"
  // (Mark 12/18 — the Wurlitzer never reached Korban's report): the label before the
  // colon is the work; the piano follows it, a leading year dropped
  const pre = /^((?:\d(?:st|nd|rd|th)\s+)?[A-Za-z ]*?\btun(?:e|ing)\b[A-Za-z ]*):\s*(.+)$/i.exec(t);
  if (pre && !/^tuning$/i.test(pre[1].trim()) && !/#/.test(pre[2])) {
    const rest = pre[2].replace(/^\d{4}\s+/, '');
    const r = WR_CAL_SERIAL_RE.exec(rest) || /^([A-Za-z][A-Za-z.&' ]*?)\s+(?:[A-Za-z.&' ]+\s+)*?([A-Za-z]{0,4}\d{4,9}[A-Za-z]?)\s*$/.exec(rest);
    if (r) return {label: `${r[1].trim()} ${r[2]}`, serial: r[2], work: pre[1].trim()};
  }
  // any other "<work>: <piano>" or "<M/D> <work> - <piano>" (Mark 12/26 — Jake's
  // "QC for delivery tomorrow: Steinway 189150" and "12/22 Rental QC - Kimball D96158"
  // never reached his report): the piano is the make + serial at the end
  if (!/#/.test(t)) {
    const tail = rest => {
      rest = String(rest || '').replace(/^\d{4}\s+/, '').trim();
      const r = /^([A-Za-z][A-Za-z.&' ]*?)\s+(?:[A-Za-z.&' ]+\s+)*?([A-Za-z]{0,4}\d{4,9}[A-Za-z]?)\s*$/.exec(rest);
      return r ? {label: `${r[1].trim()} ${r[2]}`, serial: r[2]} : null;
    };
    const col = /^([A-Za-z][A-Za-z ]{1,40}?)\s*:\s*(.+)$/.exec(t);
    const pc = col && !/^tuning$/i.test(col[1].trim()) ? tail(col[2]) : null;
    if (pc) return {...pc, work: col[1].trim()};
    const dash = /^\d{1,2}\/\d{1,2}\s+(.+?)\s+[-–—]\s+(.+)$/.exec(t);
    const pd = dash ? tail(dash[2]) : null;
    if (pd) return {...pd, work: dash[1].trim()};
  }
  let m = /#\s*([A-Za-z0-9-]{3,})/.exec(t);
  if (m) {
    const summary = t.replace(/^tuning:?\s*/i, '').split('#')[0];
    const ex = wrExtractPianos(summary)[0];
    const words = []; for (const w of summary.replace(/^\s*\d{4}\s+/, '').split(/\s+/)) { if (!w || /\d|\//.test(w)) break; words.push(w); }
    while (words.length > 1 && /^(grand|baby|spinet|upright|console|studio|model|player|vertical)$/i.test(words[words.length - 1])) words.pop();
    const brand = ex ? ex.brand : (words.join(' ') || 'Piano');
    return {label: `${brand} ${m[1]}`, serial: m[1], work: /^tuning\b/i.test(t) ? 'Tuning' : ''};
  }
  // a leading year ("1875 Hallet Davis Upright 22947 - 2nd Tuning", Mark 12/26) is dropped
  t = t.replace(/^\d{4}\s+(?=[A-Za-z])/, '');
  m = WR_CAL_SERIAL_RE.exec(t);
  if (!m) return null;
  const work = t.slice(m[0].length).replace(/\s*—\s*[A-Z][a-z]+(\s+[A-Z][a-z]+)?\s*$/, '').replace(/^\s*[-–—:]\s*/, '').trim() || (/^tuning\b/i.test(t) ? 'Tuning' : '');
  return {label: `${m[1].trim()} ${m[2]}`, serial: m[2], work};
}
const wrCalUrl = (mon, sat) => BRIDGE_URL + '?' + new URLSearchParams({fn: 'calevents', key: 'pianoman', cal: WR.me, from: mon.toISOString(), to: sat.toISOString()});
// add = keep what is on the form (carry-overs, pianos added by hand) and only add the
// missing ones; otherwise (Korban) the list is exactly this week's pianos
async function wrSeedFromCalendar(seededKey, addOnly) {
  // another week's fill still running: try this one again in a moment
  if (WR.calBusy) { delete WR.calDone[seededKey]; setTimeout(() => { if (WR.ov && WR.ov.isConnected) wrRenderForm(); }, 2500); return; }
  WR.calBusy = true;
  // the week is pinned NOW (Korban 11/30): the calendar answer arrives seconds later
  const fri = wrFri(), weekKey = wrItemsKey();
  try {
    const span = wrSpan(fri), mon = span.start, sat = span.endEx;   // Korban: previous Fri – Thu
    const j = await wrJson(wrCalUrl(mon, sat), {redirect: 'follow'}, 25000);
    if (!j || !j.ok) { delete WR.calDone[seededKey]; return; }   // try again next time the form opens
    let saved = []; try { saved = JSON.parse(lsGet(weekKey)) || []; } catch (e) {}
    const kindOf = w => /tun/i.test(w) ? 'Tuning' : /plate screw|hardware|buff|plating|pedal|hinge/i.test(w) ? 'Hardware queue' : '';
    const bySerial = new Map();
    const add = (k, label, kind, when) => {
      const it = bySerial.get(k);
      if (!it) { bySerial.set(k, {id: wrNewId(), piano: label, kind, notes: '', hours: '', status: 'todo', src: (kind ? kind + ' · ' : '') + when}); return; }
      if (kind && !String(it.kind || '').split(' + ').includes(kind)) it.kind = it.kind ? `${it.kind} + ${kind}` : kind;
      it.src = (it.kind ? it.kind + ' · ' : '') + String(it.src).replace(/^(Tuning|Hardware queue)( \+ (Tuning|Hardware queue))? · /, '') + `; ${when}`;
    };
    const dayOf = d => new Date(d).toLocaleDateString('en-US', {weekday: 'short', month: 'numeric', day: 'numeric'});
    (j.events || []).filter(ev => !ev.allDay).sort((a, b) => String(a.start).localeCompare(String(b.start))).forEach(ev => {
      const p = wrCalPiano(ev.title); if (!p) return;
      add(p.serial.toLowerCase(), p.label, kindOf(p.work), dayOf(ev.start) + (p.work ? ` · ${p.work}` : ''));
    });
    try {
      const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const q2 = new URLSearchParams({key: 'pianoman', marks: '1', from: ymd(mon), to: ymd(span.last), who: WR.me});
      const hj = await wrJson(`${WR_HW_API}?${q2}`, null, 12000);
      (hj && hj.marks || []).forEach(m => add(String(m.serial).toLowerCase(), m.label || m.serial, 'Hardware queue', dayOf(m.day + 'T12:00') + ` · ${m.what}`));
    } catch (e) { /* the calendar pianos still fill */ }
    // every piano clocked into this week (Mark 12/26 — Jake clocked five QC /
    // service pianos the week of 12/24 and his report showed only the Wick)
    try {
      const days = Math.min(60, Math.max(8, Math.ceil((Date.now() - mon.getTime()) / 86400000) + 2));
      const cj = await wrJson(`${WR_CLOCK_API}?key=pianoman&days=${days}`, null, 12000);
      const all = (S.data && S.data.pianos) || [];
      (cj && cj.tl || []).filter(r => r && !r.voided && r.serial && wrPaTechEq(r.tech, WR.me)
        && new Date(r.start) >= mon && new Date(r.start) < sat)
        .sort((a, b) => String(a.start).localeCompare(String(b.start))).forEach(r => {
          const sn = String(r.serial).trim();
          if (!/\d{3,}/.test(sn) || /^(outside|tidy|mgmt|maint|keys|fake)/i.test(sn)) return;   // shop projects, not pianos
          const p = all.find(x => String(x.serial || '').trim().toLowerCase() === sn.toLowerCase());
          add(sn.toLowerCase(), p ? `${p.make || 'Piano'} ${p.serial}` : sn, '', dayOf(r.start) + ` · clocked ${r.phase || ''}`.trimEnd());
        });
    } catch (e) { /* the calendar pianos still fill */ }
    // dedupe by serial across "Steinway 189150" / "Steinway B 189150"
    const serOf = it => { const w = String(it.piano || '').split(/\s+/).filter(x => /\d{3,}/.test(x)); return w.length ? w[w.length - 1].replace(/^#/, '').toLowerCase() : ''; };
    let items;
    if (addOnly) {
      items = saved.slice();
      const have = new Set(items.map(serOf).filter(Boolean));
      bySerial.forEach((it, k) => { if (!have.has(k)) { items.push(it); have.add(k); } });
    } else {
      // THIS week's pianos only; one he added by hand stays, one that is on the
      // calendar keeps his status and notes and takes the tag
      items = saved.filter(i => i.src === 'added by hand');
      bySerial.forEach(it => {
        const ex = saved.find(i => i.src !== 'added by hand' && i.piano === it.piano);
        items.push(ex ? {...ex, kind: it.kind, src: it.src} : it);
      });
    }
    lsSet(weekKey, JSON.stringify(items));
    lsSet(seededKey, '1');
    if (WR.ov && WR.ov.isConnected && wrItemsKey() === weekKey) { wrMarkSaved(); wrRenderForm(); }
  } catch (e) { delete WR.calDone[seededKey]; /* offline — the form still takes pianos by hand */ }
  finally { WR.calBusy = false; }
}
function wrSeedItems() {
  if (!WR.me) return;
  if (wrCalSeed()) {   // tuners: this week's calendar, no carry-overs — checked once each time the app opens
    const calKey = wrItemsKey() + '.calseeded';
    if (!WR.calDone[calKey]) { WR.calDone[calKey] = 1; wrSeedFromCalendar(calKey); }
    return;
  }
  const seededKey = wrItemsKey() + '.seeded';
  if (lsGet(seededKey)) { wrAddWeekPianos(); return; }
  if (!WR.live) return;   // carry-overs first, then this week's pianos (no doubles)   // last week's report could not be read — seed when it can
  const prev = new Date(wrFri()); prev.setDate(prev.getDate() - 7);
  const pwk = wrWeekKey(wrIso(prev));
  const last = WR.entries.find(e => e.tech === WR.me && wrWeekKey(e.date) === pwk);
  const items = wrGetItems();
  if (last) {
    const done = wrDoneKeys(WR.me);
    wrCarryLines(last.text).filter(line => {
      if (wrLineStatus(line) === 'DONE') return false;   // marked complete — never carried
      const k = wrPianoKey(wrExtractPianos(line)[0]);
      return !(k && done.has(k));
    }).slice(0, 6).forEach(line => {
      const p = wrExtractPianos(line)[0];
      // only the piano carries over (Mark 10/30): no status picked, an empty
      // notes box, last week's note shown under it to read
      items.push({id: wrNewId(), piano: p ? p.label : 'General', notes: '', lastNote: wrStripStatusPrefix(line), hours: '', status: 'todo', src: 'carried from last week'});
    });
  }
  lsSet(seededKey, '1');
  if (items.length) wrSaveItems(items);
  wrAddWeekPianos();
}
// everyone (Mark 12/26): the pianos on their schedule and the ones they clocked
// into this week are added to the form — checked once each time the app opens
function wrAddWeekPianos() {
  if (!WR.me) return;
  const k = wrItemsKey() + '.weekadd';
  if (!WR.calDone[k]) { WR.calDone[k] = 1; wrSeedFromCalendar(k, true); }
}

/* ---------- the form ---------- */
function wrWhoHTML() {
  return `<label class="wrwholbl">${wt(wrOwnerAcct() ? 'who_acting' : 'who_which')}
    <select class="wrwhosel"><option value="">${wt('who_pick')}</option>
    ${WR.roster.map(n => `<option${n === WR.me ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
}
function wrRenderForm() {
  if (!WR.ov || !WR.ov.isConnected) return;
  const fri = wrFri();
  wrSeedItems();
  wq('.wrtitle').textContent = WR.me ? wt(new Date().getHours() < 12 ? 'greet_am' : 'greet_pm', WR.me) : wt('title');
  wq('.wrsub').textContent = wt('sub', wrSpan(fri).start.toLocaleDateString(wrEs() ? 'es-MX' : 'en-US', {month: 'long', day: 'numeric'}), wrFmtLong(wrSpan(fri).last));
  const who = wq('.wrwho');
  who.innerHTML = (WR.pick ? wrWhoHTML() : '') + (WR.live ? '' : `<div class="wrnote">${wt('load_warn')} <button class="wrbtn2 wrretry">${wt('retry')}</button></div>`);
  const sel = who.querySelector('.wrwhosel');
  if (sel) sel.onchange = () => { WR.me = sel.value; if (WR.me) lsSet(wrMeKey(), WR.me); else lsDel(wrMeKey()); WR.needPick = false; wq('.wrnotice').innerHTML = ''; wrRenderForm(); };
  const rt = who.querySelector('.wrretry');
  if (rt) rt.onclick = async () => { rt.disabled = true; await wrLoad(true); if (!WR.me) wrResolveMe(); wrRenderForm(); };
  const ex = wq('.wrextra');
  if (document.activeElement !== ex) ex.value = lsGet(wrExtraKey()) || '';

  // piano chips: pianos from the tech's recent reports that are not finished
  const mine = WR.entries.filter(e => e.tech === WR.me && e.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
  const seen = new Map();
  const doneNow = WR.me ? wrDoneKeys(WR.me) : new Set();
  // a tuner's past reports are one-off tunings, not open jobs (Mark 11/30): no history chips
  if (!wrCalSeed()) mine.forEach(e => wrExtractPianos(e.text).forEach(p => { if (p.serial && !seen.has(p.label) && !doneNow.has(wrPianoKey(p))) seen.set(p.label, p); }));
  const items = wrGetItems();
  const inItems = new Set(items.map(i => i.piano));
  const chips = [...seen.values()].slice(0, 8);
  const box = wq('.wrchips');
  box.innerHTML = WR.me ? chips.map(p => `
      <span class="wrchip${inItems.has(p.label) ? ' on' : ''}">
        <button data-piano="${esc(p.label)}" title="${wt('chip_add_title')}">${inItems.has(p.label) ? '✓ ' : '+ '}${esc(p.label)}</button>
        <a href="${PIANOLOG_URL}?q=${encodeURIComponent(p.serial || p.label)}" target="_blank" rel="noreferrer" title="Piano Log ↗">↗</a>
      </span>`).join('')
    + `<span class="wrchip add"><input class="wrnewpiano" list="wrPianoList" placeholder="${wt('add_piano_ph')}" autocomplete="off"><button class="wraddpiano">${wt('add_btn')}</button></span>`
    : `<span class="wrpickfirst">${wt('pick_first')}</span>`;
  box.querySelectorAll('button[data-piano]').forEach(b => {
    b.onclick = () => {
      const label = b.dataset.piano; const cur = wrGetItems();
      if (!cur.some(i => i.piano === label)) {
        cur.push({id: wrNewId(), piano: label, notes: '', hours: '', status: 'todo', src: 'from recent reports'});
        wrSaveItems(cur); wrRenderForm();
      }
    };
  });
  const np = box.querySelector('.wrnewpiano');
  if (np) {
    const addNew = () => {
      const v = (np.value || '').trim(); if (!v) return;
      const cur = wrGetItems();
      cur.push({id: wrNewId(), piano: v, notes: '', hours: '', status: 'todo', src: 'added by hand'});
      wrSaveItems(cur); wrRenderForm();
    };
    np.addEventListener('keydown', e => { if (e.key === 'Enter') addNew(); });
    box.querySelector('.wraddpiano').onclick = addNew;
  }

  wrRenderItems();

  const prev = new Date(fri); prev.setDate(prev.getDate() - 7);
  const pwk = wrWeekKey(wrIso(prev));
  const last = WR.entries.find(e => e.tech === WR.me && wrWeekKey(e.date) === pwk);
  wq('.wrlast').innerHTML = !WR.me || !WR.live ? ''
    : last ? `<b>${wt('lastweek_head', wrFmtShort(last.date))}</b> “${esc(last.text.slice(0, 400))}${last.text.length > 400 ? '…' : ''}”`
    : `<b>${wt('lastweek_none', wrFmtShort(wrIso(prev)))}</b>`;

  const notice = wq('.wrnotice');
  if (!notice.querySelector('.pabox') && !notice.querySelector('.wrkeep')) {
    const already = WR.me && wrMine(wrWeekKey(wrIso(fri)));
    const mineHere = !!lsGet(`blpWr.sent.${WR.me}.${wrIso(fri)}`);
    notice.innerHTML = already ? `<div class="wrnote ok">${wt(mineHere ? 'already' : 'already_other', wrFmtShort(wrIso(fri)))}</div>` : '';
  }
}
const wrNudgeOn = () => { const me = wrFirst(); return !!me && WR_CL_NUDGE_TECHS.some(n => n.toLowerCase() === me); };
function wrRenderItems() {
  const items = wrGetItems();
  wq('.wrcount').textContent = items.length ? wt('items_count', items.length, items.length === 1 ? '' : 's') : '';
  const srcTxt = it => it.src === 'carried from last week' ? wt('src_carried') : /·/.test(String(it.src || '')) ? it.src : '';
  const box = wq('.writems');
  box.innerHTML = items.length ? items.map(it => `
    <div class="writem${WR.needPick && !['done', 'carry', 'part'].includes(it.status) ? ' needpick' : ''}" data-id="${it.id}">
      <div class="wrrow1"><span class="wrplabel">${esc(it.piano)}${srcTxt(it) ? `<small>${esc(srcTxt(it))}</small>` : ''}</span><button class="wrdel" data-act="del" title="✕">✕</button></div>
      <div class="wrseg">
        <button class="done${it.status === 'done' ? ' on' : ''}" data-act="done">${wt('done_btn')}</button>
        <button class="carry${it.status === 'carry' ? ' on' : ''}" data-act="carry">${wt('carry_btn')}</button>
      </div>
      ${it.status !== 'carry' ? '' : `<input type="number" inputmode="decimal" min="0" step="1" placeholder="${wt('days_ph')}" value="${esc(String(it.days || ''))}" data-act="days" aria-label="${wt('days_ph')} — ${esc(it.piano)}">`}
      ${it.status === 'done' && wrNudgeOn() ? `<div class="wrnudge">${wt('cl_nudge')}</div>` : ''}
      ${it.lastNote ? `<div class="wrlastnote"><b>${wt('last_note')}</b> ${esc(it.lastNote)}</div>` : ''}
      <textarea rows="1" class="wrnotes" placeholder="${wt('notes_ph')}" data-act="notes">${esc(it.notes || '')}</textarea>
    </div>`).join('')
    : `<div class="wrempty">${WR.me ? wt('no_items') : ''}</div>`;
  box.querySelectorAll('.writem').forEach(rowEl => {
    const id = rowEl.dataset.id;
    const update = fn => { const all = wrGetItems(); const it = all.find(x => String(x.id) === id); if (it) { fn(it); wrSaveItems(all); wrPreview(); } };
    const dz = rowEl.querySelector('[data-act=days]'); if (dz) dz.oninput = e => update(it => { it.days = e.target.value; });
    const nEl = rowEl.querySelector('[data-act=notes]');
    const grow = () => { nEl.style.height = 'auto'; nEl.style.height = Math.min(nEl.scrollHeight + 2, 320) + 'px'; };
    requestAnimationFrame(grow);
    nEl.oninput = e => { grow(); update(it => { it.notes = e.target.value.replace(/\n+/g, ' '); }); };
    rowEl.querySelector('[data-act=done]').onclick = () => { update(it => { it.status = 'done'; }); wrRenderItems(); };
    rowEl.querySelector('[data-act=carry]').onclick = () => { update(it => { it.status = 'carry'; }); wrRenderItems(); };
    rowEl.querySelector('[data-act=del]').onclick = () => { wrSaveItems(wrGetItems().filter(x => String(x.id) !== id)); wrRenderForm(); };
  });
  wrPreview();
}
function wrCompose() {
  const lines = wrGetItems().map(it => {
    const days = it.status !== 'done' && parseFloat(it.days) >= 0 && it.days !== '' ? ` (${parseFloat(it.days)} day${parseFloat(it.days) === 1 ? '' : 's'} to finish)` : '';
    const st = it.status === 'done' ? 'DONE' : it.status === 'part' ? 'PARTLY DONE' : it.status === 'carry' ? 'CONTINUE NEXT WEEK' : 'NOT STARTED';
    const notes = String(it.notes || '').replace(/\s*\n+\s*/g, ' ').trim();
    // the reason given at the phase-advance check — after the status, so the line still parses
    const why = it.status === 'done' && it.paWhy ? ` — ${it.paKind === 'keytops' ? 'keytops not marked done' : 'phase not advanced'}: ${String(it.paWhy).replace(/\s+/g, ' ').trim()}` : '';
    return `${it.piano}${it.kind ? ` (${it.kind})` : ''} — ${st}${days}${notes ? ` — ${notes}` : ''}${why}`;
  });
  const ex = wq('.wrextra');
  const extra = ((ex && ex.value) || '').trim();
  return [lines.join('\n'), extra].filter(Boolean).join('\n\n');
}
function wrPreview() {
  const txt = wrCompose();
  wq('.wrpreview').textContent = txt || '—';
  wq('.wrchars').textContent = txt ? wt('chars', txt.length.toLocaleString()) : '';
}

/* ---------- phase-advance check before submit (Mark 12/2–12/3) ----------
 * The Shop App's check, reading the cards this app already holds. Everyone
 * except Doris; keytop techs (Marcelo) get the keytop version. A failed
 * lookup never holds a report. */
const wrPaNorm = x => String(x || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()
  .split(' ').map(w => w.length > 4 ? w.replace(/(ing|es|e|s)$/, '') : w).join(' ');
const wrPaTechEq = (a, b) => { const x = String(a || '').trim().toLowerCase().split(/\s+/), y = String(b || '').trim().toLowerCase().split(/\s+/);
  return !!x[0] && x[0] === y[0] && (x.length < 2 || y.length < 2 || x[x.length - 1] === y[y.length - 1]); };
function wrPaItemSerial(it) {
  const toks = String(it.piano || '').split(/\s+/).map(w => w.replace(/^[#(]+|[),.;:]+$/g, '')).filter(w => /\d{3,}/.test(w));
  return toks.length ? toks[toks.length - 1] : '';
}
function wrPaFindPiano(pianos, serial) {
  const s = String(serial || '').trim().toLowerCase(); if (!s) return null;
  let hits = pianos.filter(p => String(p.serial || '').trim().toLowerCase() === s);
  if (!hits.length) { const d = s.replace(/\D/g, ''); if (d.length >= 4) hits = pianos.filter(p => String(p.serial || '').replace(/\D/g, '') === d); }
  return hits.find(p => p.active) || null;
}
// which pianos would be asked about — pure, given the three reads
function wrPaDecide(items, pianos, events, tl, opts) {
  const keytop = !!(opts && opts.keytop), me = (opts && opts.me) || WR.me, monMs = (opts && opts.monMs) || 0;
  const known = new Set(pianos.map(p => wrPaNorm(p.phase)).filter(Boolean).concat(PHASES.concat(PHASE_STATES).map(wrPaNorm)));
  const isPhaseWord = w => { const n = wrPaNorm(w); return !!n && (known.has(n) || n === 'tun' || n === 'tuning' || [...known].some(k => k.startsWith(n + ' '))); };
  const out = [];
  items.forEach(it => {
    if (it.status !== 'done' || /^hardware queue$/i.test(String(it.kind || '').trim())) return;
    const p = wrPaFindPiano(pianos, wrPaItemSerial(it)); if (!p) return;
    const cur = String(p.phase || '').trim();
    if (keytop) {
      const plan = String((p.logExtras || {})['REQUESTED WHITE KEYTOP PLAN'] || '');
      if (/^(done|not needed)$/i.test(String(p.keytopStatus || '').trim()) || /no key service/i.test(plan)) return;
      out.push({id: it.id, label: it.piano, serial: p.serial, kind: 'keytops', phase: cur}); return;
    }
    if (!cur || WR_PA_IDLE.test(cur)) return;
    const same = w => { const n = wrPaNorm(w), c = wrPaNorm(cur); return !!n && (n === c || c.startsWith(n + ' ') || (/^tun(ing)?$/.test(n) && /^(1st|2nd) tuning$/i.test(cur))); };
    const works = (events || []).filter(ev => ev && !ev.allDay && ev.title && !/cancel/i.test(ev.title)).map(ev => wrCalPiano(ev.title))
      .filter(c => c && wrPaFindPiano(pianos, c.serial) === p)
      .map(c => String(c.work || '').replace(/\([^)]*\)/g, ' ').replace(/\s*–\s*(?:Renner|Abel)\b[^–]*$/i, ' ').replace(/\s+/g, ' ').trim())
      .filter(isPhaseWord);
    let stuck = false;
    if (works.length) stuck = works.some(same);
    else stuck = (tl || []).some(r => r && !r.voided && r.phase && wrPaTechEq(r.tech, me) && new Date(r.start).getTime() >= monMs
      && wrPaFindPiano(pianos, r.serial) === p && wrPaNorm(r.phase) === wrPaNorm(cur));
    if (!stuck) return;
    // an EARLIER phase of this piano clocked by me this week = I already moved it on
    // once; say so, so the question reads as the next step, not the one just done
    const seq = (typeof pianoPhases === 'function' && pianoPhases(p)) || PHASES;
    const ci = seq.indexOf(cur);
    let prev = '';
    (tl || []).forEach(r => {
      if (!r || r.voided || !r.phase || !wrPaTechEq(r.tech, me) || new Date(r.start).getTime() < monMs || wrPaFindPiano(pianos, r.serial) !== p) return;
      const pi = seq.findIndex(s => wrPaNorm(s) === wrPaNorm(r.phase));
      if (pi >= 0 && ci > pi && (!prev || pi > seq.indexOf(prev))) prev = seq[pi];
    });
    out.push({id: it.id, label: it.piano, serial: p.serial, kind: 'phase', phase: cur, prev});
  });
  return out;
}
async function wrPaPending() {
  const first = wrFirst();
  if (!first || WR_PA_SKIP_TECHS.includes(first)) return [];
  const items = wrGetItems();
  if (!items.some(it => it.status === 'done')) return [];
  const keytop = WR_PA_KEYTOP_TECHS.includes(first);
  const fri = wrFri(), span = wrSpan(fri), mon = span.start, sat = span.endEx;
  const days = Math.min(60, Math.max(8, Math.ceil((Date.now() - mon.getTime()) / 86400000) + 2));
  const [fresh, cal, clk] = await Promise.all([
    // the cards as they are this second (a phase changed a moment ago counts);
    // a slow answer falls back to the copy in hand, which the live feed keeps current
    Promise.race([fetchData('active', true), new Promise(res => setTimeout(() => res(null), 6000))]).catch(() => null),
    keytop ? null : wrJson(wrCalUrl(mon, sat), {redirect: 'follow'}, 15000).catch(() => null),
    keytop ? null : wrJson(`${WR_CLOCK_API}?key=pianoman&days=${days}`, null, 12000).catch(() => null),
  ]);
  if (fresh && Array.isArray(fresh.pianos) && fresh.pianos.length) {
    try { S.data = mergeInactive(fresh); index(); renderAll(true); } catch (e) { /* the copy in hand is checked instead */ }
  }
  const pianos = (S.data && S.data.pianos) || [];
  if (!pianos.length) return [];
  let list = wrPaDecide(items, pianos, cal && cal.ok ? cal.events : [], (clk && clk.tl) || [], {keytop, me: WR.me, monMs: mon.getTime()});
  // a mini-QC already requested for that phase = the tech's part is done
  const hq = {apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY};
  const waiting = await Promise.all(list.map(x => x.kind !== 'phase' ? false :
    wrJson(`${SB_URL}/rest/v1/qc_requests?serial=eq.${encodeURIComponent(x.serial)}&phase=eq.${encodeURIComponent(x.phase)}&status=eq.pending&select=id&limit=1`, {headers: hq}, 8000)
      .then(r => Array.isArray(r) && r.length > 0).catch(() => false)));
  list = list.filter((x, i) => !waiting[i]);
  // a reason from an earlier try stays only while it still applies
  const ids = new Map(list.map(x => [String(x.id), x])); let changed = false;
  items.forEach(it => { const x = ids.get(String(it.id));
    if (it.paWhy && (!x || x.kind !== it.paKind || x.phase !== it.paPhase)) { delete it.paWhy; delete it.paKind; delete it.paPhase; changed = true; } });
  if (changed) { wrSaveItems(items); wrPreview(); }
  return list;
}
function wrPaShow(list) {
  const box = wq('.wrnotice');
  const items = wrGetItems();
  const sp = wrEs() ? 1 : 0;
  box.innerHTML = `<div class="wrnote err pabox">${wt('pa_head')}
    ${list.map(x => { const it = items.find(i => String(i.id) === String(x.id)) || {}; const opts = x.kind === 'keytops' ? WR_PA_WHY_KT : WR_PA_WHY;
      const picked = it.paWhy || ''; const known = opts.some(w => w[0] === picked);
      return `<div class="parow" data-id="${esc(String(x.id))}" data-serial="${esc(String(x.serial))}">
        <b>${esc(x.label)}</b>
        <span class="pawhere">${x.kind === 'keytops' ? wt('pa_keytops') : x.prev ? wt('pa_moved', esc(x.prev), esc(x.phase)) : `${wt('pa_still')} <b>${esc(x.phase)}</b>`}</span>
        <button class="wrbtn2 paopen">${wt('pa_open')}</button>
        <select class="pawhy"><option value="">${wt('pa_pick')}</option>
          ${opts.map(w => `<option value="${esc(w[0])}"${picked === w[0] ? ' selected' : ''}>${esc(w[sp])}</option>`).join('')}
          <option value="other"${picked && !known ? ' selected' : ''}>${wt('pa_other')}</option></select>
        <input class="paother" maxlength="160" placeholder="${wt('pa_other_ph')}" value="${picked && !known ? esc(picked) : ''}"${picked && !known ? '' : ' hidden'}>
      </div>`; }).join('')}
    ${list.some(x => x.kind === 'keytops') ? `<div class="pakt">${wt('pa_kt_note')}</div>` : ''}
    <div class="pabtns"><button class="wrbtn2 paRecheck">${wt('pa_recheck')}</button><button class="wrbtn paSend" disabled>${wt('submit')}</button></div></div>`;
  const why = row => { const v = row.querySelector('.pawhy').value; return v === 'other' ? row.querySelector('.paother').value.trim() : v; };
  const save = () => { const all = wrGetItems();
    box.querySelectorAll('.parow').forEach(row => { const x = list.find(l => String(l.id) === row.dataset.id); const it = all.find(i => String(i.id) === row.dataset.id); if (!x || !it) return;
      const w = why(row); if (w.length >= 3) { it.paWhy = w; it.paKind = x.kind; it.paPhase = x.phase; } else { delete it.paWhy; delete it.paKind; delete it.paPhase; } });
    wrSaveItems(all); wrPreview(); };
  const sync = () => { box.querySelectorAll('.parow').forEach(row => { row.querySelector('.paother').hidden = row.querySelector('.pawhy').value !== 'other'; });
    box.querySelector('.paSend').disabled = [...box.querySelectorAll('.parow')].some(row => why(row).length < 3); };
  box.querySelectorAll('.pawhy').forEach(el => { el.onchange = sync; });
  box.querySelectorAll('.paother').forEach(el => { el.oninput = sync; });
  sync();
  box.querySelectorAll('.paopen').forEach(b => { b.onclick = () => { save(); wrOpenCard(b.closest('.parow').dataset.serial); }; });
  // looking again never sends the report by itself — with nothing left it says so and Submit is theirs to tap
  box.querySelector('.paRecheck').onclick = async () => {
    if (WR.paBusy) return;
    save(); WR.paBusy = true;
    const rb = box.querySelector('.paRecheck'); rb.disabled = true; rb.textContent = wt('pa_checking');
    let pend = null; try { pend = await wrPaPending(); } catch (e) { pend = null; }
    WR.paBusy = false;
    if (!WR.ov || !WR.ov.isConnected) return;
    if (pend === null) { rb.disabled = false; rb.textContent = wt('pa_recheck'); return; }
    if (pend.length) wrPaShow(pend); else box.innerHTML = `<div class="wrnote ok wrkeep">${wt('pa_clear')}</div>`;
  };
  box.querySelector('.paSend').onclick = () => { save(); wrSubmit(true, list); };
  box.querySelector('.pabox').scrollIntoView({behavior: 'smooth', block: 'center'});
}
// keytop techs: what is still open goes to the next morning's clock-in reminder (one list per tech)
function wrKeytopFollowUp(pend) {
  if (!WR_PA_KEYTOP_TECHS.includes(wrFirst())) return;
  const all = wrGetItems(); const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const items = (pend || []).filter(x => x.kind === 'keytops').map(x => ({serial: x.serial, label: x.label, reason: (all.find(i => String(i.id) === String(x.id)) || {}).paWhy || ''}));
  fetch(WR_KT_API, {method: 'POST', headers: {'content-type': 'text/plain'}, body: JSON.stringify({key: 'pianoman', op: 'set', tech: WR.me, day, items})}).catch(() => {});
}

/* ---------- submit ---------- */
async function wrSubmit(paOk, paList) {
  if (WR.sending) return;
  const notice = wq('.wrnotice');
  let text = wrCompose().trim();
  if (!WR.me) { notice.innerHTML = `<div class="wrnote err">${wt('pick_first')}</div>`; notice.scrollIntoView({behavior: 'smooth', block: 'center'}); return; }
  if (!text) { notice.innerHTML = `<div class="wrnote err">${wt('add_first')}</div>`; notice.scrollIntoView({behavior: 'smooth', block: 'center'}); return; }
  const unpicked = wrGetItems().filter(it => !['done', 'carry', 'part'].includes(it.status));
  if (unpicked.length) {
    WR.needPick = true; wrRenderItems();
    notice.innerHTML = `<div class="wrnote err">${wt('pick_status')} ${unpicked.map(it => '<b>' + esc(it.piano) + '</b>').join(', ')}</div>`;
    const first = wq('.writem.needpick'); if (first) first.scrollIntoView({behavior: 'smooth', block: 'center'});
    return;
  }
  WR.needPick = false;
  const btn = wq('.wrsubmit');
  // phase-advance check: cards that have not moved on get a prompt first
  if (!paOk) {
    if (WR.paBusy) return;
    WR.paBusy = true;
    btn.disabled = true; btn.textContent = wt('pa_checking');
    let pend = []; try { pend = await wrPaPending(); } catch (e) { pend = []; }
    WR.paBusy = false;
    if (!WR.ov || !WR.ov.isConnected) return;
    btn.disabled = false; btn.textContent = wt('submit');
    if (pend.length) { wrPaShow(pend); return; }
    paList = [];
    text = wrCompose().trim();
  }
  WR.sending = true;
  btn.disabled = true; btn.textContent = wt('submitting');
  // the sales app never writes the same text twice — pressing again after a slow
  // or failed reply is always safe (Avery 10/9). A resubmit REPLACES what this
  // device sent earlier this week (Walter 10/16).
  const fri = wrIso(wrFri()), me = WR.me;
  const sentKey = `blpWr.sent.${me}.${fri}`;
  const prevSent = lsGet(sentKey) || '';
  const copy = wq('.wrcopy');
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 45000);
  try {
    const headers = {'content-type': 'application/json'};
    const tok = authFields().idToken; if (tok) headers.authorization = 'Bearer ' + tok;
    const r = await fetch(WR_API, {method: 'POST', headers, signal: ctl.signal,
      body: JSON.stringify({tech: me, date: fri, text, replaces: prevSent && prevSent !== text ? prevSent : ''})});
    const out = await r.json();
    if (!out.ok) throw new Error(out.error || 'unknown error');
    lsSet(sentKey, text);
    wrKeytopFollowUp(paList);
    copy.hidden = true;
    notice.innerHTML = `<div class="wrnote ok wrkeep">${wt(out.duplicate ? 'submitted_dup' : out.updated ? 'submitted_upd' : 'submitted_ok', wrFmtShort(fri))}</div>`;
    if (!out.duplicate && !out.updated) WR.entries.push({tech: me, date: fri, year: new Date().getFullYear(), text});
    // a calendar-seeded tech whose form was on a missed week moves on to this week now
    if (wrCalSeed() && !out.duplicate && !out.updated) setTimeout(() => { if (WR.ov && WR.ov.isConnected) { notice.innerHTML = ''; wrRenderForm(); } }, 2500);
  } catch (e) {
    copy.hidden = false;   // the fallback appears only now, next to the error that explains it
    const msg = e && e.name === 'AbortError' ? wt('submit_slow') : wt('submit_fail', esc(String((e && e.message) || e)));
    notice.innerHTML = `<div class="wrnote err wrkeep">${msg}</div>`;
  }
  clearTimeout(timer);
  WR.sending = false;
  btn.disabled = false; btn.textContent = wt('submit');
  notice.scrollIntoView({behavior: 'smooth', block: 'center'});
}

/* ---------- the sheet itself ---------- */
function wrDatalist() {
  try {
    return ((S.data && S.data.pianos) || []).filter(p => p.active && p.serial && p.make)
      .map(p => `${String(p.make).trim()} ${String(p.serial).trim()}`).filter((v, i, a) => a.indexOf(v) === i).sort()
      .map(v => `<option value="${esc(v)}"></option>`).join('');
  } catch (e) { return ''; }
}
function wrClose() { if (WR.ov) WR.ov.remove(); WR.ov = null; wrPill(false); }
function wrPill(on) {
  let pill = document.querySelector('.wrpill');
  if (!on) { if (pill) pill.remove(); return; }
  if (!pill) {
    pill = document.createElement('button');
    pill.className = 'wrpill notranslate'; pill.setAttribute('translate', 'no');
    document.body.appendChild(pill);
    pill.onclick = wrShow;
  }
  pill.textContent = wt('back_pill');
}
// the form steps aside for a piano card and comes back with one tap
function wrHide() { if (!WR.ov) return; WR.ov.style.display = 'none'; wrPill(true); }
function wrShow() {
  wrPill(false);
  if (!WR.ov || !WR.ov.isConnected) { wrOpen(); return; }
  WR.ov.style.display = '';
  // back from the card → look again, so an advanced piano drops off the list by itself
  const b = wq('.wrnotice .paRecheck'); if (b && !WR.paBusy) b.click();
}
function wrOpenCard(serial) {
  const p = wrPaFindPiano((S.data && S.data.pianos) || [], serial);
  if (!p) return;
  wrHide();
  if (S.view !== 'map') switchView('map');
  renderMap(); focusPiano(p);
}
async function wrOpen() {
  if (WR.ov && WR.ov.isConnected) { wrShow(); return; }
  wrPill(false);
  const ov = document.createElement('div');
  ov.className = 'wrov notranslate'; ov.setAttribute('translate', 'no');
  ov.innerHTML = `<div class="wrsheet">
    <div class="wrhead"><div><div class="wrtitle">${wt('title')}</div><div class="wrsub"></div></div><button class="wrx" aria-label="close">✕</button></div>
    <div class="wrbody"><div class="wrloading">${wt('loading')}</div></div></div>`;
  document.body.appendChild(ov);
  WR.ov = ov;
  ov.querySelector('.wrx').onclick = wrClose;
  const body = ov.querySelector('.wrbody');
  const start = async () => {
    body.innerHTML = `<div class="wrloading">${wt('loading')}</div>`;
    await wrLoad();
    if (WR.ov !== ov) return;
    wrResolveMe();
    if (!WR.me) { await wrTeamRoster(); if (WR.ov !== ov) return; wrResolveMe(); }
    if (!WR.live && !WR.me) {   // no sheet, no remembered name — nothing safe to file under
      body.innerHTML = `<div class="wrnote err" style="margin:16px">${wt('load_fail')} <button class="wrbtn2 wrretry">${wt('retry')}</button></div>`;
      body.querySelector('.wrretry').onclick = start;
      return;
    }
    body.innerHTML = `<div class="wrwho"></div>
      <div class="wrpanel">
        <div class="wrph"><span>${wt('ph_pianos')}</span><span>${wt('ph_pianos_hint')}</span></div>
        <div class="wrchips"></div>
        <datalist id="wrPianoList">${wrDatalist()}</datalist>
        <div class="wrph"><span>${wt('ph_items')}</span><span class="wrcount"></span></div>
        <div class="writems"></div>
        <div class="wrph"><span>${wt('ph_notes')}</span><span class="wrchars"></span></div>
        <textarea class="wrextra" rows="3" placeholder="${wt('extra_ph')}"></textarea>
        <div class="wrph"><span>${wt('ph_sheet')}</span></div>
        <div class="wrpreview">—</div>
        <div class="wrfoot"><span class="wrsave">${wt('draft_note')}</span>
          <span class="wrfootbtns"><button class="wrbtn2 wrcopy" hidden>${wt('copy_sheet')}</button>
            <button class="wrbtn wrsubmit">${wt('submit')}</button></span></div>
      </div>
      <div class="wrnotice"></div>
      <div class="wrlast"></div>
      <a class="wrfallback" href="${SHOP_APP}#report" target="_blank" rel="noopener">${wt('fallback')}</a>`;
    const ex = body.querySelector('.wrextra');
    ex.addEventListener('input', () => { lsSet(wrExtraKey(), ex.value); wrMarkSaved(); wrPreview(); });
    const copy = body.querySelector('.wrcopy');
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(wrCompose()); copy.textContent = wt('copied'); } catch (e) {}
      setTimeout(() => { copy.textContent = wt('copy_sheet'); }, 1600);
    };
    body.querySelector('.wrsubmit').onclick = () => wrSubmit(false);
    wrRenderForm();
  };
  start();
}

/* #weeklyreport — the link in the reminder texts opens the form. The Google
 * sign-in bounce strips the hash, so it is remembered for 10 minutes. */
(() => {
  const want = () => /[#&]weeklyreport\b/.test(location.hash || '');
  if (want()) lsSet('blpWRL', String(Date.now()));
  const go = () => {
    const fromBounce = Date.now() - (+lsGet('blpWRL') || 0) < 600000;
    if (!want() && !fromBounce) return;
    let n = 0;
    const tm = setInterval(() => {
      const ready = authUser() && typeof S !== 'undefined' && S.data && S.data.pianos && S.data.pianos.length
        && !(document.getElementById('authgate') && getComputedStyle(document.getElementById('authgate')).display !== 'none');
      if (ready) {
        clearInterval(tm); lsDel('blpWRL');
        try { if (want()) history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
        wrOpen();
      } else if (++n > 240) clearInterval(tm);
    }, 500);
  };
  go();
  window.addEventListener('hashchange', () => { if (want()) { lsSet('blpWRL', String(Date.now())); go(); } });
})();
