/* ════════════════════════════════════════════════════════════════════
   VOICE + PHOTO ENTRY helpers for the cheque form.
   parseSpoken("pay Nimal Traders one lakh twenty five thousand on the 15th")
     → { payee: 'Nimal Traders', amount: 125000, date: '2026-12-15' }
   Numbers: digits ("125,000", "1.5 lakh"), English words incl. lakh/million.
   ════════════════════════════════════════════════════════════════════ */
import { today, shiftDate, lsRaw } from './utils.js';
import { CONFIG } from '../config.js';

const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, a: 1, an: 1 };
const SCALES = { hundred: 100, thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, million: 1e6, crore: 1e7 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ORD = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30 };

/* Exact integer-cent result: works in cents to avoid float drift */
export function wordsToNumber(text) {
  const toks = String(text).toLowerCase().replace(/[,-]/g, ' ').replace(/\band\b/g, ' ').split(/\s+/).filter(Boolean);
  let total = 0, cur = 0, any = false;
  for (const t of toks) {
    if (/^\d+(\.\d+)?$/.test(t)) { cur += Number(t); any = true; }
    else if (t in UNITS) { cur += UNITS[t]; any = true; }
    else if (t === 'hundred') { cur = (cur || 1) * 100; any = true; }
    else if (t in SCALES) { total += (cur || 1) * SCALES[t]; cur = 0; any = true; }
    else if (any) break;
  }
  return any ? Math.round((total + cur) * 100) / 100 : null;
}
const AMT_RE = /((?:\d[\d,]*(?:\.\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakhs?|lac|million|crore|and|a|an)(?:[\s-]+(?:\d[\d,]*(?:\.\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakhs?|lac|million|crore|and))*)\s*(?:rupees|rs\.?|lkr)?/i;

function parseDateWords(s) {
  const t = today(), L = s.toLowerCase();
  if (/\btoday\b/.test(L)) return t;
  if (/\btomorrow\b/.test(L)) return shiftDate(t, 1);
  let m = L.match(/\bin (\d+|a|one|two|three|four) (day|week|month)s?\b/);
  if (m) { const n = /^\d+$/.test(m[1]) ? +m[1] : UNITS[m[1]] || 1; return m[2] === 'day' ? shiftDate(t, n) : m[2] === 'week' ? shiftDate(t, 7 * n) : shiftDate(t, 30 * n); }
  if (/\bnext week\b/.test(L)) return shiftDate(t, 7);
  if (/\bmonth end\b|\bend of (the )?month\b/.test(L)) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + 1, 0).toLocaleDateString('en-CA'); }
  const mon = MONTHS.findIndex(x => new RegExp('\\b' + x.slice(0, 3) + '[a-z]*\\b').test(L));
  m = L.match(/\b(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)?\b(?! (?:thousand|lakh|hundred|million))/) || null;
  let day = m ? +m[1] : null;
  if (!day) { const o = Object.keys(ORD).find(k => new RegExp('\\b' + k + '\\b').test(L)); if (o) day = ORD[o]; }
  if (!day || day > 31) return null;
  const now = new Date(t);
  let y = now.getFullYear(), mo = mon >= 0 ? mon : now.getMonth();
  let d = new Date(y, mo, day);
  if (d.toLocaleDateString('en-CA') < t) d = mon >= 0 ? new Date(y + 1, mo, day) : new Date(y, mo + 1, day);
  return d.toLocaleDateString('en-CA');
}
export function parseSpoken(text) {
  let s = ' ' + String(text || '').trim() + ' ';
  const out = { payee: '', amount: null, date: null, raw: text };
  // date part ("on the 15th", "on December 15", "tomorrow")
  const dm = s.match(/\b(on|dated?)\b\s+(the\s+)?([a-z]+\s+)?\d{1,2}(st|nd|rd|th)?(?![\d.,]|\s*(thousand|lakh|lac|hundred|million|rupees|rs))(\s+of)?(\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)?\b|\btoday\b|\btomorrow\b|\bnext week\b|\bin \w+ (days?|weeks?|months?)\b|\bmonth end\b|\bend of (the )?month\b/i);
  if (dm) { out.date = parseDateWords(dm[0]); s = s.replace(dm[0], ' '); }
  let best = null;
  for (const m of s.matchAll(new RegExp(AMT_RE.source, 'gi'))) { const v = wordsToNumber(m[1].replace(/,/g, '')); if (v && (!best || v > best.v)) best = { v, txt: m[0] }; }
  if (best) { out.amount = best.v; s = s.replace(best.txt, ' '); }
  s = s.replace(/\b(pay|paying|cheque|check|write|issue|to|for|of|rupees|rs\.?|amount|please|a)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  out.payee = s.replace(/\b\w/g, c => c.toUpperCase());
  return out;
}

/* Speech recognition (Chrome / Edge / Android). Resolves with the transcript. */
export function listen({ lang = 'en-LK', onInterim } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return Promise.reject(new Error('Voice entry needs Chrome or Edge'));
  return new Promise((res, rej) => {
    const r = new SR(); r.lang = lang; r.interimResults = true; r.maxAlternatives = 1;
    let final = '';
    r.onresult = e => { let t = ''; for (const x of e.results) { t += x[0].transcript; if (x.isFinal) final = t; } onInterim && onInterim(t); };
    r.onerror = e => rej(new Error(e.error === 'not-allowed' ? 'Microphone blocked — allow it in the browser' : 'Voice error: ' + e.error));
    r.onend = () => res(final);
    r.start();
  });
}

/* Photo → fields via the AI provider configured in Settings → AI (Gemini recommended). */
export async function scanCheque(file) {
  const key = lsRaw(CONFIG.keys.aiKey, '');
  if (!key) throw new Error('Add an AI key in Settings → AI to read cheque photos');
  const provider = lsRaw(CONFIG.keys.aiProvider, 'gemini');
  if (provider !== 'gemini') throw new Error('Photo reading needs the Gemini provider (Settings → AI)');
  const data = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = no; fr.readAsDataURL(file); });
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: lsRaw(CONFIG.keys.aiModel, 'gemini-2.5-flash'), temperature: 0, messages: [{ role: 'user', content: [
      { type: 'text', text: 'This is a photo of a Sri Lankan bank cheque or a cheque counterfoil. Reply ONLY with JSON: {"payee": string, "amount": number (figures box, no commas), "amountWords": string, "date": "YYYY-MM-DD" or null, "chequeNo": string or null}. If figures and words disagree, use the words and set "conflict": true.' },
      { type: 'image_url', image_url: { url: data } }] }] }) });
  if (!res.ok) throw new Error(`AI error ${res.status}`);
  const j = await res.json(), txt = j.choices?.[0]?.message?.content || '';
  const m = txt.match(/\{[\s\S]*\}/); if (!m) throw new Error('Could not read the cheque');
  const o = JSON.parse(m[0]);
  return { payee: String(o.payee || ''), amount: o.amount ? Math.round(Number(o.amount) * 100) / 100 : null, date: o.date || null, chequeNo: o.chequeNo ? String(o.chequeNo).replace(/\D/g, '') : null, conflict: !!o.conflict, words: o.amountWords || '' };
}
