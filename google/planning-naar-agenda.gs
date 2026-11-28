/**
 * Kinderkerk-app: planning naar de gezamenlijke Google-agenda
 * -----------------------------------------------------------
 * Dit script zet de planning uit de app (wie wanneer leiding heeft, plus de vergaderingen) in de
 * gezamenlijke Google-agenda die de leiding al gebruikt. Het kijkt elke 15 minuten of er iets veranderd is.
 * De app is de baas: pas de planning aan in de app, niet in de agenda (dat wordt weer overschreven).
 *
 * Het script raakt alleen afspraken aan die het zelf heeft gemaakt. Andere afspraken in de agenda
 * blijven staan, ook je oude, zelf ingevulde beurten (die haal je één keer zelf weg).
 *
 * Instellen (eenmalig, zie stap 10 op de installeerpagina van de app):
 *  1. script.google.com → Nieuw project, met een Google-account dat afspraken in de gezamenlijke agenda mag wijzigen.
 *  2. Plak deze code (vervang wat er staat) en vul hieronder AGENDA_ID en APP_LINK in.
 *  3. Kies bovenaan de functie "instellen" en klik op Uitvoeren. Geef toestemming.
 */
const AGENDA_ID = 'PLAK-HIER-DE-AGENDA-ID';        // Google Agenda → instellingen van de agenda → "Agenda-ID"
const APP_LINK = 'PLAK-HIER-DE-LINK-UIT-DE-APP';   // app → Mijn account → Agenda op je telefoon → Link kopiëren
const VERGADERINGEN = true;                        // ook de vergaderingen in de agenda zetten

const TAG = 'kinderkerk-app';
const TZ = 'Europe/Amsterdam';
const VOET = 'Uit de kinderkerk-app. Klopt er iets niet? Pas het aan in de app (Planning), niet hier.';

/* Eén keer uitvoeren: zet "elke 15 minuten bijwerken" aan en werkt meteen bij. */
function instellen() {
  if (AGENDA_ID.indexOf('PLAK-HIER') === 0 || APP_LINK.indexOf('PLAK-HIER') === 0)
    throw new Error('Vul eerst bovenaan AGENDA_ID en APP_LINK in.');
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'bijwerken').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('bijwerken').timeBased().everyMinutes(15).create();
  bijwerken();
}

/* Stoppen: haalt het automatisch bijwerken weg (de afspraken blijven staan). */
function stoppen() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'bijwerken').forEach(t => ScriptApp.deleteTrigger(t));
}

function bijwerken() {
  const cal = CalendarApp.getCalendarById(AGENDA_ID.trim());
  if (!cal) throw new Error('Agenda niet gevonden. Klopt de AGENDA_ID en mag dit account de agenda wijzigen?');

  // Altijd "alle zondagen" ophalen, ook als de link op "mijn beurten" stond.
  let url = APP_LINK.trim().replace(/^webcal:/i, 'https:');
  url = /[?&]wat=/.test(url) ? url.replace(/([?&]wat=)[^&]*/, '$1alles') : url + (url.indexOf('?') < 0 ? '?' : '&') + 'wat=alles';
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200)
    throw new Error('De link uit de app werkt niet (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 200));

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const until = new Date(today.getTime() + 200 * 864e5);
  const wanted = {};
  parseIcs_(res.getContentText()).forEach(e => {
    const item = toItem_(e);
    if (item && item.start >= today && item.start < until) wanted[item.key] = item;
  });

  // Afspraken die dit script eerder maakte (alleen vanaf vandaag; het verleden blijft zoals het was)
  const mine = {};
  cal.getEvents(today, until).forEach(ev => {
    const key = ev.getTag(TAG);
    if (!key) return;                                  // niet van ons: niet aankomen
    if (mine[key]) ev.deleteEvent(); else mine[key] = ev;   // dubbel? weg ermee
  });

  let nieuw = 0, gewijzigd = 0, weg = 0;
  Object.keys(wanted).forEach(key => {
    const w = wanted[key], ev = mine[key];
    if (!ev) {
      cal.createEvent(w.title, w.start, w.end, { description: w.desc }).setTag(TAG, key);
      nieuw++;
      return;
    }
    let changed = false;
    if (ev.getTitle() !== w.title) { ev.setTitle(w.title); changed = true; }
    if ((ev.getDescription() || '') !== w.desc) { ev.setDescription(w.desc); changed = true; }
    if (ev.getStartTime().getTime() !== w.start.getTime() || ev.getEndTime().getTime() !== w.end.getTime()) { ev.setTime(w.start, w.end); changed = true; }
    if (changed) gewijzigd++;
    delete mine[key];
  });
  Object.keys(mine).forEach(key => { mine[key].deleteEvent(); weg++; });
  Logger.log('Klaar: ' + nieuw + ' nieuw, ' + gewijzigd + ' aangepast, ' + weg + ' weggehaald.');
}

/* Van een afspraak uit de app-agenda naar wat er in de gezamenlijke agenda komt. */
function toItem_(e) {
  const uid = e.UID || '';
  const start = icsDate_(e.DTSTART), end = icsDate_(e.DTEND);
  if (!start || !end) return null;
  const desc = (e.DESCRIPTION || '').split('\n');
  if (uid.indexOf('zondag-') === 0) {
    // De link is van één persoon ("jij hebt leiding"); maak er een titel voor iedereen van.
    const who = label => {
      const line = desc.filter(l => l.indexOf(label) === 0)[0] || '';
      const names = line.slice(label.length).trim();
      if (!names || names === 'nog niemand') return '?';
      const n = names.split(/,\s*/);
      return n.length > 2 ? n.slice(0, -1).join(', ') + ' en ' + n[n.length - 1] : n.join(', ');
    };
    const bb = who('Leiding bovenbouw:'), ob = who('Leiding onderbouw:');
    if (bb === '?' && ob === '?') return null;              // nog niemand ingepland: niet in de agenda
    const rest = desc.filter(l => !/^10:30 korte briefing|^10:45/.test(l)).join('\n').trim();
    return {
      key: uid.split('-').slice(0, 2).join('-'),           // zondag-20261018 (los van wiens link het is)
      title: titel_(desc, bb, ob),
      desc: '10:30 korte briefing en openen in gebed\n10:45–11:00 alles klaarzetten\n\n' + rest + '\n\n' + VOET,
      start: start, end: end,
    };
  }
  if (VERGADERINGEN && uid.indexOf('vergadering-') === 0)
    return { key: uid.split('@')[0], title: e.SUMMARY || 'Vergadering kinderkerk', desc: ((e.DESCRIPTION || '') + '\n\n' + VOET).trim(), start: start, end: end };
  return null;
}

/* Titel zoals de leiding gewend is: "Wk2: BB: Julian, Jamilla OB: Tim, Chanel en Sandy" */
function titel_(desc, bb, ob) {
  const week = (desc.map(l => /^Week (\d+) van/.exec(l)).filter(Boolean)[0] || [])[1];
  return (week ? 'Wk' + week + ': ' : 'Kinderkerk: ') + 'BB: ' + bb + ' OB: ' + ob;
}

/* Heel klein iCalendar-leesprogramma: genoeg voor de agenda van de app. */
function parseIcs_(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let cur = null;
  lines.forEach(line => {
    if (line === 'BEGIN:VEVENT') { cur = {}; return; }
    if (line === 'END:VEVENT') { if (cur) out.push(cur); cur = null; return; }
    if (!cur) return;
    const i = line.indexOf(':');
    if (i < 0) return;
    const name = line.slice(0, i).split(';')[0].toUpperCase();
    cur[name] = line.slice(i + 1).replace(/\\(.)/g, (m, c) => (c === 'n' || c === 'N') ? '\n' : c);
  });
  return out;
}

function icsDate_(v) {
  if (!v) return null;
  const m = /^(\d{8})T(\d{6})(Z?)$/.exec(v);
  if (!m) return null;
  return Utilities.parseDate(m[1] + 'T' + m[2], m[3] ? 'UTC' : TZ, "yyyyMMdd'T'HHmmss");
}
