/* ════════════════════════════════════════════════════════════════════
   CHARTS — dependency-free animated SVG charts with hover tooltips
   ════════════════════════════════════════════════════════════════════ */
import { raw, esc, money, compact, num } from './utils.js';

let gid = 0;
export const PALETTE = ['#7c5cff', '#22c3a6', '#ff8a3d', '#3ba7ff', '#f2557a', '#f5c13d', '#9b6bff', '#2bd17e'];

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
function smoothPath(pts) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[Math.max(0, i - 1)], [x1, y1] = pts[i], [x2, y2] = pts[i + 1], [x3, y3] = pts[Math.min(pts.length - 1, i + 2)];
    const t = 0.18;
    d += ` C${x1 + (x2 - x0) * t},${y1 + (y2 - y0) * t} ${x2 - (x3 - x1) * t},${y2 - (y3 - y1) * t} ${x2},${y2}`;
  }
  return d;
}

/* ── Area / line chart ── */
export function areaChart({ labels, series, height = 240, fmt = compact, tipFmt = money, threshold, band }) {
  const W = 800, H = height, padL = 54, padR = 14, padT = 16, padB = 28;
  const all = series.flatMap(s => s.values);
  let max = Math.max(...all, threshold ?? -Infinity, 0), min = Math.min(...all, threshold ?? Infinity, 0);
  max = niceMax(max); if (min < 0) min = -niceMax(-min);
  const n = labels.length, cw = W - padL - padR, ch = H - padT - padB;
  const X = i => padL + (n <= 1 ? cw / 2 : (i * cw) / (n - 1));
  const Y = v => padT + ch - ((v - min) / (max - min || 1)) * ch;
  const id = 'g' + (++gid);
  const grid = [0, .25, .5, .75, 1].map(f => {
    const v = min + (max - min) * f, y = Y(v);
    return `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" class="ch-grid"/><text x="${padL - 8}" y="${y + 4}" class="ch-axis" text-anchor="end">${esc(fmt(v))}</text>`;
  }).join('');
  const every = Math.max(1, Math.ceil(n / 8));
  const xl = labels.map((l, i) => i % every === 0 || i === n - 1 ? `<text x="${X(i)}" y="${H - 8}" class="ch-axis" text-anchor="middle">${esc(l)}</text>` : '').join('');
  const defs = series.map((s, k) => `<linearGradient id="${id}f${k}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${s.color}" stop-opacity=".34"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/></linearGradient>`).join('');
  const paths = series.map((s, k) => {
    const pts = s.values.map((v, i) => [X(i), Y(v)]);
    const line = smoothPath(pts);
    const area = line + ` L${X(n - 1)},${Y(Math.max(min, 0))} L${X(0)},${Y(Math.max(min, 0))} Z`;
    return `${s.fill !== false ? `<path d="${area}" fill="url(#${id}f${k})" class="ch-area"/>` : ''}<path d="${line}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2.6}" class="ch-line" ${s.dash ? 'stroke-dasharray="6 5"' : 'pathLength="1"'} stroke-linecap="round"/>`;
  }).join('');
  const thr = threshold !== undefined && threshold !== null ? `<line x1="${padL}" x2="${W - padR}" y1="${Y(threshold)}" y2="${Y(threshold)}" class="ch-thr"/><text x="${W - padR}" y="${Y(threshold) - 6}" class="ch-thr-t" text-anchor="end">min ${esc(fmt(threshold))}</text>` : '';
  const zero = min < 0 ? `<line x1="${padL}" x2="${W - padR}" y1="${Y(0)}" y2="${Y(0)}" class="ch-zero"/>` : '';
  const bandRects = band ? band.map((b, i) => b ? `<rect x="${X(i) - cw / (2 * Math.max(1, n - 1))}" y="${padT}" width="${cw / Math.max(1, n - 1)}" height="${ch}" class="ch-band"/>` : '').join('') : '';
  const hits = labels.map((l, i) => {
    const tip = `<b>${esc(l)}</b>` + series.map(s => `<div><i style="background:${s.color}"></i>${esc(s.name)}: <b>${esc(tipFmt(s.values[i]))}</b></div>`).join('');
    return `<rect x="${X(i) - cw / (2 * Math.max(1, n - 1))}" y="${padT}" width="${Math.max(4, cw / Math.max(1, n - 1))}" height="${ch}" fill="transparent" data-tip="${esc(tip)}" data-x="${X(i)}"/>`;
  }).join('');
  const legend = series.length > 1 ? `<div class="ch-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return raw(`<div class="chart">${legend}<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="ch-svg" style="height:${H}px"><defs>${defs}</defs>${bandRects}${grid}${zero}${thr}${paths}${xl}<line class="ch-cursor" y1="${padT}" y2="${padT + ch}" x1="-10" x2="-10"/>${hits}</svg></div>`);
}

/* ── Bar chart (grouped or stacked) ── */
export function barChart({ labels, series, height = 240, stacked = false, fmt = compact, tipFmt = money, onClickAct, ids }) {
  const W = 800, H = height, padL = 54, padR = 10, padT = 14, padB = 30;
  const n = labels.length, cw = W - padL - padR, ch = H - padT - padB;
  const totals = labels.map((_, i) => stacked ? series.reduce((a, s) => a + Math.max(0, num(s.values[i])), 0) : Math.max(...series.map(s => num(s.values[i]))));
  const max = niceMax(Math.max(...totals, 1));
  const Y = v => padT + ch - (v / max) * ch;
  const slot = cw / Math.max(1, n), bw = Math.min(46, slot * (stacked ? .58 : .78) / (stacked ? 1 : series.length));
  const grid = [0, .25, .5, .75, 1].map(f => `<line x1="${padL}" x2="${W - padR}" y1="${Y(max * f)}" y2="${Y(max * f)}" class="ch-grid"/><text x="${padL - 8}" y="${Y(max * f) + 4}" class="ch-axis" text-anchor="end">${esc(fmt(max * f))}</text>`).join('');
  let bars = '';
  labels.forEach((l, i) => {
    let acc = 0;
    const cx = padL + slot * i + slot / 2;
    series.forEach((s, k) => {
      const v = Math.max(0, num(s.values[i]));
      const x = stacked ? cx - bw / 2 : cx - (bw * series.length) / 2 + k * bw;
      const y0 = stacked ? Y(acc) : Y(0), y1 = stacked ? Y(acc + v) : Y(v);
      const h = Math.max(0, y0 - y1);
      if (h > 0) bars += `<rect x="${x + (stacked ? 0 : 1)}" y="${y1}" width="${bw - (stacked ? 0 : 2)}" height="${h}" rx="${stacked ? 2 : 5}" fill="${s.color}" class="ch-bar" style="--d:${i * 30}ms"/>`;
      acc += v;
    });
    const tip = `<b>${esc(l)}</b>` + series.map(s => `<div><i style="background:${s.color}"></i>${esc(s.name)}: <b>${esc(tipFmt(s.values[i]))}</b></div>`).join('');
    bars += `<rect x="${padL + slot * i}" y="${padT}" width="${slot}" height="${ch}" fill="transparent" data-tip="${esc(tip)}" ${onClickAct ? `data-act="${onClickAct}" data-id="${esc(ids ? ids[i] : l)}" style="cursor:pointer"` : ''}/>`;
  });
  const every = Math.max(1, Math.ceil(n / 12));
  const xl = labels.map((l, i) => i % every === 0 ? `<text x="${padL + slot * i + slot / 2}" y="${H - 9}" class="ch-axis" text-anchor="middle">${esc(l)}</text>` : '').join('');
  const legend = series.length > 1 ? `<div class="ch-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return raw(`<div class="chart">${legend}<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="ch-svg" style="height:${H}px">${grid}${bars}${xl}</svg></div>`);
}

/* ── Donut ── */
export function donut({ items, size = 180, thickness = 22, center, centerSub, fmt = money }) {
  const total = items.reduce((a, b) => a + Math.max(0, num(b.value)), 0) || 1;
  const r = (size - thickness) / 2, c = 2 * Math.PI * r;
  let off = 0;
  const arcs = items.map((it, i) => {
    const frac = Math.max(0, num(it.value)) / total;
    const len = frac * c;
    const s = `<circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${it.color || PALETTE[i % PALETTE.length]}" stroke-width="${thickness}" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" class="ch-arc" style="--d:${i * 90}ms" data-tip="${esc(`<b>${esc(it.label)}</b><div>${esc(fmt(it.value))} · ${(frac * 100).toFixed(1)}%</div>`)}"/>`;
    off += len;
    return s;
  }).join('');
  const legend = `<div class="donut-legend">${items.map((it, i) => `<div class="dl-row"><i style="background:${it.color || PALETTE[i % PALETTE.length]}"></i><span>${esc(it.label)}</span><b>${esc(fmt(it.value))}</b></div>`).join('')}</div>`;
  return raw(`<div class="donut-wrap"><div class="donut" style="width:${size}px;height:${size}px"><svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" class="donut-track" stroke-width="${thickness}"/><g transform="rotate(-90 ${size / 2} ${size / 2})">${arcs}</g></svg>${center !== undefined ? `<div class="donut-c"><b>${esc(center)}</b>${centerSub ? `<span>${esc(centerSub)}</span>` : ''}</div>` : ''}</div>${legend}</div>`);
}

/* ── Sparkline ── */
export function sparkline(values, color = '#7c5cff', w = 120, h = 34) {
  if (!values.length) return raw('');
  const max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - 3 - ((v - min) / (max - min || 1)) * (h - 6)]);
  const d = smoothPath(pts);
  const id = 's' + (++gid);
  return raw(`<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" width="100%" height="${h}"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".3"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${w},${h} L0,${h} Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="${color}" stroke-width="2" pathLength="1" class="ch-line"/></svg>`);
}

/* ── Calendar heatmap (cheque load per day) ── */
export function heatmap({ start, weeks = 18, valueFor, labelFor }) {
  const cell = 14, gap = 3;
  const d0 = new Date(start + 'T00:00:00'); d0.setDate(d0.getDate() - d0.getDay());
  const vals = [];
  for (let w = 0; w < weeks; w++) for (let k = 0; k < 7; k++) {
    const d = new Date(d0); d.setDate(d0.getDate() + w * 7 + k);
    const ds = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    vals.push({ w, k, ds, v: valueFor(ds) });
  }
  const max = Math.max(1, ...vals.map(x => x.v));
  const W = weeks * (cell + gap) + 30, H = 7 * (cell + gap) + 18;
  const months = [];
  let lastM = -1;
  vals.filter(x => x.k === 0).forEach(x => { const m = new Date(x.ds).getMonth(); if (m !== lastM) { months.push(`<text x="${30 + x.w * (cell + gap)}" y="10" class="ch-axis">${new Date(x.ds).toLocaleString('en-GB', { month: 'short' })}</text>`); lastM = m; } });
  const rects = vals.map(x => {
    const lvl = x.v ? Math.min(4, Math.ceil((x.v / max) * 4)) : 0;
    return `<rect x="${30 + x.w * (cell + gap)}" y="${16 + x.k * (cell + gap)}" width="${cell}" height="${cell}" rx="3.5" class="hm l${lvl}" data-tip="${esc(labelFor(x.ds, x.v))}" data-act="cal-day" data-id="${x.ds}"/>`;
  }).join('');
  const dl = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((t, i) => i % 2 ? `<text x="0" y="${16 + i * (cell + gap) + 11}" class="ch-axis">${t}</text>` : '').join('');
  return raw(`<div class="heat-wrap"><svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px">${months.join('')}${dl}${rects}</svg><div class="hm-legend">Less <i class="hm l0"></i><i class="hm l1"></i><i class="hm l2"></i><i class="hm l3"></i><i class="hm l4"></i> More</div></div>`);
}

/* ── Progress ring ── */
export function ring(pct, { size = 54, stroke = 6, color = 'var(--accent)', label } = {}) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
  return raw(`<div class="ring" style="width:${size}px;height:${size}px"><svg width="${size}" height="${size}"><circle r="${r}" cx="${size / 2}" cy="${size / 2}" class="ring-t" stroke-width="${stroke}" fill="none"/><circle r="${r}" cx="${size / 2}" cy="${size / 2}" stroke="${color}" stroke-width="${stroke}" fill="none" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p / 100)}" transform="rotate(-90 ${size / 2} ${size / 2})" class="ring-p" style="--c:${c}"/></svg><span>${esc(label ?? Math.round(p) + '%')}</span></div>`);
}

/* ── Global tooltip for anything with data-tip ── */
const tipEl = document.createElement('div');
tipEl.className = 'ch-tip';
if (document.body) document.body.appendChild(tipEl); else document.addEventListener('DOMContentLoaded', () => document.body.appendChild(tipEl));
document.addEventListener('pointerover', e => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) return;
  tipEl.innerHTML = t.getAttribute('data-tip');
  tipEl.classList.add('on');
  const svg = t.ownerSVGElement;
  if (svg && t.dataset.x) { const cur = svg.querySelector('.ch-cursor'); if (cur) { cur.setAttribute('x1', t.dataset.x); cur.setAttribute('x2', t.dataset.x); } }
});
document.addEventListener('pointermove', e => {
  if (!tipEl.classList.contains('on')) return;
  const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  let x = e.clientX + 14, y = e.clientY - h - 12;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y < 8) y = e.clientY + 16;
  tipEl.style.transform = `translate(${x}px,${y}px)`;
});
document.addEventListener('pointerout', e => {
  const t = e.target.closest?.('[data-tip]');
  if (t && !t.contains(e.relatedTarget)) {
    tipEl.classList.remove('on');
    const cur = t.ownerSVGElement?.querySelector('.ch-cursor'); if (cur) { cur.setAttribute('x1', -10); cur.setAttribute('x2', -10); }
  }
});
