const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
// The server, or static/local.js when the page is published without one (STATIC.md).
const CITY = new URLSearchParams(location.search).get('city'); // none: the first city
const send = window.PREDSPOT_STATIC ? (p, o) => localApi(p, o) : async (p, o) => {
  const r = await fetch('api/' + p, o), d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(typeof d.detail === 'string' ? d.detail : `O pedido falhou (${r.status})`), { status: r.status });
  return d;
};
const api = (p, o) => send(CITY ? `${p}${p.includes('?') ? '&' : '?'}city=${encodeURIComponent(CITY)}` : p, o).catch(e => { if (e instanceof TypeError) { console.error(e); throw Error('Não foi possível carregar os dados. Verifique a conexão e tente de novo.'); } throw e; });
const phone = matchMedia('(max-width: 820px), (max-height: 500px)'); // the same condition as in app.css: everything stacked
const touch = matchMedia('(hover: none)');
const SEQ = ['#cce3fd', '#9dc8f7', '#5fa5ef', '#2f84df', '#1757ac', '#0b2f66'];
const DIV = ['#1b64be', '#519ced', '#b6d5f8', '#efefef', '#f9c3c0', '#ec7f7c', '#c22f31'];
const BLUE = '#257de0', ORANGE = '#f47230', RED = '#dc3c3d', INK = '#191919', GRID = '#e3e6ec', AXIS = '#c9cfda', QUIET = '#7b8393';
const S = { tab: 'map', crime: 'larceny', h: 1, hood: 'All', layer: 'forecast', cell: null, picked: [], named: [] }; // picked: cells of the last answer; named: those its text mentions
const chat = []; // {role, text}, sent back as history
let META, GEO, BASE = false, map, cellLayer, topLayer, pickLayer, tidyNames, turn = 0, tapped = null;

const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const cap = s => s[0].toUpperCase() + s.slice(1);
const dec = (v, d) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const plain = v => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const day = (iso, n = 0) => { const d = new Date(iso + 'T00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10).split('-').reverse(); };
const short = iso => day(iso).slice(0, 2).join('/'); // 26/08
const week = iso => { const a = day(iso), b = day(iso, 6); return `${a.slice(0, a[2] === b[2] ? 2 : 3).join('/')} a ${b.join('/')}`; }; // 26/08 a 01/09/2019
const crimeName = c => META.crime_names[c] || c;
const area = h => h === 'All' ? 'cidade inteira' : h;
const fine = v => dec(v, Math.abs(v) < .995 ? 2 : 1); // burglary and robbery are often below one event per cell
const num = v => v < 9.95 ? fine(v) : plain(Math.round(v));
const svg = (w, h, body, label) => `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(label)}">${body}</svg>`;
const text = (x, y, t, anchor = 'middle', cls = '') => `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${cls}">${esc(t)}</text>`;
const ROUND = [-2, -1, 0, 1, 2, 3, 4].flatMap(p => [1, 2, 5].map(k => +(k * 10 ** p).toPrecision(1)));
const roundUp = m => ROUND.find(v => v >= m) ?? m;
const quantile = (a, q) => [...a].sort((x, y) => x - y)[Math.floor(q * (a.length - 1))];
const ILLUSTRATIVE = 'ilustrativa: a precisão só foi medida uma semana à frente';

// Tooltips: any element with data-tip shows its text on hover.
document.addEventListener('mousemove', e => {
  const t = e.target.closest?.('[data-tip]'), tip = $('#tip');
  tip.style.display = t ? 'block' : 'none';
  if (!t) return;
  tip.textContent = t.dataset.tip;
  tip.style.left = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8) + 'px';
  tip.style.top = Math.min(e.clientY + 12, innerHeight - tip.offsetHeight - 8) + 'px';
});

// Counts are skewed, so classes follow a 1-2-5 series that ends near the highest values.
function classes(values) {
  const breaks = ROUND.filter(b => b <= Math.max(quantile(values, .995), .2)).slice(-5);
  return { breaks, colour: v => SEQ[breaks.filter(b => v >= b).length] };
}

// Says what the black (top 5%) and orange (assistant) outlines are; orange hides black when they coincide.
function outlines(top) {
  const by = { error: `na previsão de ${week(META.last_week)}`, mean52: 'na média de 52 semanas' }[S.layer] || `na previsão de ${week(META.future[S.h - 1])}`;
  const shown = $('#top').checked, same = shown && top.every(c => S.picked.includes(c));
  if (same) return `<div>Laranja: última resposta, todos os 5% mais altos ${by}</div>`;
  return (shown ? `<div>Preto: 5% mais altos ${by}</div>` : '') + (S.picked.length ? '<div>Laranja: células da última resposta</div>' : '');
}

async function drawMap(now) {
  const get = kind => api(`layer?crime=${S.crime}&kind=${kind}&h=${S.h}`), seq = S.layer === 'forecast' || S.layer === 'mean52';
  // The 52-week mean is coloured on the forecast's scale, so that switching layers compares them.
  const [d, scale] = await Promise.all([get(S.layer), S.layer === 'mean52' ? get('forecast') : null]), v = d.values;
  if (now !== turn) return;
  const { breaks, colour } = classes((scale || d).values), max = roundUp(quantile(v.map(Math.abs), .98));
  const fill = seq ? colour : x => DIV[Math.max(0, Math.min(6, Math.floor((x + max) / (2 * max) * 7)))];
  const what = { forecast: 'ocorrências esperadas', mean52: 'ocorrências por semana, média das últimas 52', change: 'ocorrências ante a média das últimas 12 semanas', error: 'previsto menos observado' }[S.layer];
  cellLayer.eachLayer(l => {
    const { id, hood } = l.feature.properties, on = S.hood === 'All' || hood === S.hood;
    l.setStyle({ fillColor: fill(v[id]), fillOpacity: on ? 1 : .15 });
    l.setTooltipContent(`<b>Célula ${id}, ${esc(hood)}</b><br>${!seq && v[id] > 0 ? '+' : ''}${fine(v[id])} ${what}<br>${touch.matches ? 'Toque de novo' : 'Clique'} para ver o motivo`);
  });
  const only = ids => GEO.cells.features.filter(f => ids.includes(f.properties.id));
  topLayer.clearLayers(); if ($('#top').checked) topLayer.addData(only(d.top));
  pickLayer.clearLayers(); pickLayer.addData(only(S.picked));
  const cols = seq ? SEQ : DIV, w = 236 / cols.length;
  const marks = seq ? breaks.map((b, i) => [i + 1, plain(b)]) : [[0, `−${plain(max)} ou menos`], [3.5, 0], [7, `+${plain(max)} ou mais`]];
  $('#legend').innerHTML = `<b>${{ mean52: ['Ocorrências por semana e célula', 'média das últimas 52 semanas'], forecast: ['Ocorrências esperadas por célula', week(META.future[S.h - 1])], change: ['Variação ante a média de 12 semanas', week(META.future[S.h - 1])], error: ['Previsto menos observado', week(META.last_week)] }[S.layer].join('</b><br>')}` +
    svg(236, 28, cols.map((c, i) => `<rect x="${i * w}" width="${w}" height="11" fill="${c}"/>`).join('') + marks.map(([i, t]) => text(i * w, 25, t, i === 0 ? 'start' : i === 7 ? 'end' : 'middle')).join(''), 'Escala de cores') +
    outlines(d.top) +
    (S.h > 1 && (S.layer === 'forecast' || S.layer === 'change') ? `<div>Previsão t+${S.h} ${ILLUSTRATIVE}.</div>` : '');
  const best = GEO.cells.features.find(f => f.properties.id === d.top[0])?.properties.hood;
  layoutRoutes(); // labels follow the outlined cells
  if (recorded()) return drawRecorded();
  $('#examples').innerHTML = ['Onde estão as manchas criminais?', `Por que a previsão em ${best} é alta?`, 'Planeje uma patrulha de 2 horas com 5 paradas a partir das 20:00'].map(t => `<button type="button">${esc(t)}</button>`).join('');
}

async function drawProfile(now) {
  const p = await api(`profile?crime=${S.crime}&hood=${encodeURIComponent(S.hood)}`);
  if (now !== turn) return;
  const m = Math.max(...p.clock, 1), arc = (r, a) => `${105 + r * Math.sin(a)} ${100 - r * Math.cos(a)}`;
  $('#clock').innerHTML = svg(210, 200, p.clock.map((n, i) => {
    const a = i / 24 * 2 * Math.PI + .02, b = (i + 1) / 24 * 2 * Math.PI - .02, r = 24 + 56 * n / m;
    return `<path d="M${arc(24, a)}L${arc(r, a)}A${r} ${r} 0 0 1 ${arc(r, b)}L${arc(24, b)}A24 24 0 0 0 ${arc(24, a)}" fill="${BLUE}" data-tip="${i}h às ${i + 1}h: ${plain(n)} ocorrências"/>`;
  }).join('') + text(105, 13, '0h') + text(200, 104, '6h') + text(105, 196, '12h') + text(12, 104, '18h'), `Ocorrências por hora do dia, com pico às ${p.clock.indexOf(m)}h`);
  const w = Math.max(...p.week, 1), D = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'], top = p.week.indexOf(w);
  $('#week').innerHTML = svg(230, 120, p.week.map((n, i) => {
    const h = 82 * n / w, r = Math.min(4, h), x = 8 + i * 32;
    return `<path d="M${x} 102v${r - h}q0-${r} ${r}-${r}h${22 - 2 * r}q${r} 0 ${r} ${r}v${h - r}z" fill="${BLUE}" data-tip="${D[i]}: ${plain(n)} ocorrências"/>` + text(x + 11, 116, D[i][0]) + (i === top ? text(x + 11, 98 - h, plain(n), 'middle', 'v') : '');
  }).join('') + `<path d="M0 102.5H230" stroke="${AXIS}"/>`, `Ocorrências por dia da semana, com pico em: ${D[top]}`);
}

// One neighbourhood's last 52 weeks and next 3. `full` adds axes, past forecasts and hover.
function line(s, weeks, future, W, H, full, top) {
  const n = 52, obs = s.observed.slice(-n), labels = [...weeks.slice(-n), ...future];
  const narrow = W < 600, L = full ? 40 : 1, B = full ? 24 : 3, R = full ? (narrow ? 30 : 56) : 5, T = full ? 22 : 4;
  const x = i => L + i * (W - L - R) / (labels.length - 1), y = v => H - B - v / top * (H - B - T);
  const path = (a, o) => a.map((v, i) => `${i ? 'L' : 'M'}${x(i + o)} ${y(v)}`).join('');
  const from = a => [obs[n - 1], ...a], half = (x(1) - x(0)) / 2, x2 = x(n + 1) - half;
  let g = `<rect x="${x2}" y="${full ? 0 : T}" width="${W - x2}" height="${H - B - (full ? 0 : T)}" fill="#eceff5"/>`;
  if (full) {
    const step = Math.max(1, roundUp(top / 5));
    for (let v = 0; v <= top; v += step) g += `<path d="M${L} ${y(v)}H${W}" stroke="${v ? GRID : AXIS}"/>` + text(L - 6, y(v) + 4, plain(v), 'end');
    labels.forEach((m, i) => { if (narrow ? i % 13 === 12 : i % 6 === 3) g += text(x(i), H - 6, narrow ? short(m) : day(m).join('/')); });
    g += narrow ? text(W, 13, 'Ilustrativa', 'end', 'v') : text((x2 + W) / 2, 13, 'Ilustrativa', 'middle', 'v') + text(x2 - 3, 13, 't+1', 'end', 'v');
  } else g += `<path d="M0 ${y(0)}H${W}" stroke="${AXIS}"/><path d="M0 ${y(top)}H${W}" stroke="${GRID}"/>`;
  if (full && s.mean52) g += `<path d="${path([...s.mean52, ...s.mean52_next], n - s.mean52.length)}" fill="none" stroke="${QUIET}" stroke-width="1.5"/>`;
  g += `<path d="${path(from(s.hi), n - 1)}${from(s.lo).map((v, i) => `L${x(n - 1 + i)} ${y(v)}`).reverse().join('')}Z" fill="${ORANGE}" opacity=".22"/>`;
  if (full) g += `<path d="${path(s.past, n - s.past.length)}" fill="none" stroke="${ORANGE}" stroke-width="2"/>`;
  g += `<path d="${path(obs, 0)}" fill="none" stroke="${BLUE}" stroke-width="${full ? 2 : 1.5}" stroke-linejoin="round"/><path d="${path(from(s.mean), n - 1)}" fill="none" stroke="${ORANGE}" stroke-width="${full ? 2 : 1.5}" stroke-dasharray="${full ? '5 4' : '3 2'}"/>`;
  if (full) {
    s.mean.forEach((v, i) => g += `<circle cx="${x(n + i)}" cy="${y(v)}" r="4.5" fill="${i ? '#fff' : ORANGE}" stroke="${i ? ORANGE : '#fff'}" stroke-width="2"/>`);
    labels.forEach((m, i) => {
      const k = i - n, j = i - n + s.past.length, usual = s.mean52 && j >= 0 ? `\nMédia de 52 semanas: ${fine([...s.mean52, ...s.mean52_next][j])}` : '';
      const tip = k < 0 ? `${week(m)}\nObservado: ${plain(obs[i])}${j >= 0 ? `\nPrevisto: ${fine(s.past[j])}` : ''}${usual}` : `${week(m)} (t+${k + 1}${k ? ', ilustrativa' : ''})\nPrevisto: ${fine(s.mean[k])}\nFaixa de 80%: ${Math.round(s.lo[k])} a ${Math.round(s.hi[k])}${usual}`;
      g += `<rect class="hit" x="${x(i) - half}" y="0" width="${2 * half}" height="${H - B}" data-tip="${tip}"/>`;
    });
  }
  return svg(W, H, g, `${area(s.hood)}: ocorrências observadas e previstas por semana`);
}

function seriesTable(s, weeks, future) {
  const n = s.past.length, m = weeks.slice(-n), o = s.observed.slice(-n);
  const row = (...c) => `<tr>${c.map(v => `<td>${v}</td>`).join('')}</tr>`;
  return `<table><tr><th>Semana</th><th>Observado</th><th>Previsto</th><th>Média de 52 semanas</th><th>Faixa de 80%</th></tr>` + m.map((t, i) => row(week(t), o[i], fine(s.past[i]), s.mean52 ? fine(s.mean52[i]) : '', '')).join('') +
    future.map((t, i) => row(`${week(t)} (t+${i + 1})`, '', fine(s.mean[i]), s.mean52 ? fine(s.mean52_next[i]) : '', `${Math.round(s.lo[i])} a ${Math.round(s.hi[i])}`)).join('') + '</table>';
}

// Width inside a screen, and what a card's padding and border take from it.
const space = tab => ({ room: $(tab).clientWidth - (phone.matches ? 24 : 40), card: phone.matches ? 26 : 38 });

async function drawSeries(now) {
  const d = await api('series?crime=' + S.crime);
  if (now !== turn) return;
  const pick = d.series.find(s => s.hood === S.hood) || d.series[0], { room, card } = space('#series-tab');
  const peak = s => Math.max(...s.observed.slice(-52), ...s.hi, ...s.past);
  const ceiling = m => { const step = Math.max(1, roundUp(m / 5)); return Math.max(5, Math.ceil(m / step) * step); }; // at least 5, so noise in low counts is not magnified
  $('#bigTitle').textContent = `${cap(crimeName(S.crime))}, ${pick.hood === 'All' ? META.city : pick.hood}: ocorrências por semana`;
  const k = (e, t) => `<span><svg width="24" height="10">${e}</svg>${t}</span>`, stroke = (c, x = '') => `<path d="M0 5H24" stroke="${c}" stroke-width="2" ${x}/>`;
  $('#seriesKey').innerHTML = k(stroke(BLUE), 'Observado') + k(stroke(ORANGE), 'Previsão uma semana à frente') + k(stroke(ORANGE, 'stroke-dasharray="5 4"'), 'Previsão de t+1 a t+3') +
    (pick.mean52 ? k(`<path d="M0 5H24" stroke="${QUIET}" stroke-width="1.5"/>`, 'Média de 52 semanas') : '') + k(`<rect width="24" height="10" fill="${ORANGE}" opacity=".22"/>`, 'Faixa de 80%') + k('<rect width="24" height="10" fill="#dfe4ee"/>', `t+2 e t+3: previsão ${ILLUSTRATIVE}`);
  const cover = pick.hood === 'All' && d.coverage_note;
  $('#coverage').textContent = cover || ''; $('#coverage').hidden = !cover;
  $('#big').innerHTML = line(pick, d.weeks, d.future, room - card, 202, true, ceiling(peak(pick)));
  $('#table div').innerHTML = seriesTable(pick, d.weeks, d.future);
  const hoods = d.series.filter(s => s.hood !== 'All').sort((a, b) => b.mean[0] - a.mean[0]), same = $('#same').checked && ceiling(Math.max(...hoods.map(peak)));
  const cols = hoods.length > 10 && room > 1250 ? 7 : room < 640 ? 2 : room < 1000 ? 4 : 5, w = Math.floor((room - 10 * (cols - 1)) / cols) - 22, focus = document.activeElement?.dataset?.hood;
  $('#smallTitle').textContent = `Por bairro, da maior para a menor previsão na semana de ${week(d.future[0])}`;
  $('#small').style.setProperty('--cols', cols);
  $('#small').innerHTML = hoods.map(s => `<button data-hood="${esc(s.hood)}" title="${esc(s.hood)}" aria-pressed="${s === pick}" class="${s === pick ? 'on' : ''}"><b>${esc(s.hood)}</b><small><span>${num(s.mean[0])} esperadas</span><span>0–${plain(same || ceiling(peak(s)))}</span></small>${line(s, d.weeks, d.future, w, 50, false, same || ceiling(peak(s)))}</button>`).join('');
  if (focus) $$('#small button').find(b => b.dataset.hood === focus)?.focus();
}

// Small clickable map of the forecast for t+1, with the chosen cell ringed.
function drawMini(d, p1) {
  const rings = f => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).flat();
  const pts = GEO.cells.features.flatMap(rings).flat(), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const least = a => a.reduce((m, v) => Math.min(m, v)), most = a => a.reduce((m, v) => Math.max(m, v));
  const x0 = least(xs), y1 = most(ys), kx = Math.cos(y1 * Math.PI / 180), w = (most(xs) - x0) * kx, h = y1 - least(ys), k = Math.min(256 / w, 228 / h);
  const path = f => rings(f).map(r => 'M' + r.map(([a, b]) => `${(4 + (a - x0) * kx * k).toFixed(1)} ${(4 + (y1 - b) * k).toFixed(1)}`).join('L') + 'Z').join('');
  const { colour } = classes(p1), chosen = GEO.cells.features.find(f => f.properties.id === d.cell);
  const mid = rings(chosen)[0], cx = 4 + (mid.reduce((s, p) => s + p[0], 0) / mid.length - x0) * kx * k, cy = 4 + (y1 - mid.reduce((s, p) => s + p[1], 0) / mid.length) * k;
  $('#mini').innerHTML = svg(Math.ceil(w * k) + 8, Math.ceil(h * k) + 8, GEO.cells.features.map(f => { const { id, hood } = f.properties; return `<path class="c" data-cell="${id}" d="${path(f)}" fill="${colour(p1[id])}" data-tip="Célula ${id}, ${esc(hood)}\n${fine(p1[id])} ocorrências esperadas"/>`; }).join('') +
    `<g fill="none" pointer-events="none"><path d="${GEO.hoods.features.map(path).join('')}" stroke="#1f2d5c" stroke-opacity=".45" stroke-width=".8"/><path d="${path(chosen)}" stroke="${INK}" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="12" stroke="#fff" stroke-width="5"/><circle cx="${cx}" cy="${cy}" r="12" stroke="${INK}" stroke-width="2"/></g>`, `Mapa da cidade com a célula ${d.cell} marcada`);
}

async function drawExplain(now) {
  const d = await api(`explain?crime=${S.crime}` + (S.cell == null ? '' : `&cell=${S.cell}`));
  if (now !== turn) return;
  const { room, card } = space('#explain-tab'), narrow = room < 640, L = narrow ? 0 : 210, F = d.features, p1 = d.shap.map(q => Math.exp(d.base + q.reduce((a, b) => a + b, 0)));
  const opt = id => `<option value="${id}">Célula ${id}, ${esc(GEO.cells.features[id].properties.hood)}: ${fine(p1[id])}</option>`;
  const byHood = {}; p1.forEach((_, i) => (byHood[GEO.cells.features[i].properties.hood] ??= []).push(i));
  $('#cell').innerHTML = `<optgroup label="Maiores previsões">${d.top.map(opt).join('')}</optgroup>` + Object.keys(byHood).sort((a, b) => a.localeCompare(b, 'pt-BR')).map(h => `<optgroup label="${esc(h)}">${byHood[h].map(opt).join('')}</optgroup>`).join('');
  $('#cell').value = d.cell;
  drawMini(d, p1);

  // Selected cell: from the base value to the forecast, one feature per row.
  const W = room - card - (phone.matches ? 0 : 312), sh = d.shap[d.cell], rh = narrow ? 46 : Math.max(26, Math.min(40, Math.floor(254 / (F.length + 2)))), o = sh.map((v, i) => i).sort((a, b) => Math.abs(sh[b]) - Math.abs(sh[a]));
  let c = d.base; const rows = o.map(i => [i, c, c += sh[i]]), H = (F.length + 2) * rh;
  const ends = [d.base, ...rows.map(r => r[2])], lo = Math.min(...ends), hi = Math.max(...ends), X = v => L + 12 + (v - lo) / (hi - lo || 1) * (W - L - 90);
  $('#wfTitle').textContent = `Célula ${d.cell}, ${d.hood}: ${fine(d.prediction)} ocorrências de ${crimeName(S.crime)} esperadas`;
  $('#wfSub').textContent = 'Cada variável multiplica o total acumulado. Vermelho aumenta a previsão, azul diminui.';
  // On a narrow screen each name goes above its bar.
  const mid = narrow ? 32 : rh / 2, name = (y, t) => narrow ? text(0, y + 15, t, 'start', 'v halo') : text(L - 8, y + rh / 2 + 4, t, 'end', 'v');
  const stop = (v, r, t) => name(r * rh, t) + `<circle cx="${X(v)}" cy="${r * rh + mid}" r="5" fill="${INK}"/>` + text(X(v) + 11, r * rh + mid + 4, fine(Math.exp(v)), 'start', 'v');
  $('#wf').innerHTML = svg(W, H, `<path d="M${X(d.base)} ${mid}V${rh + mid}" stroke="${AXIS}"/>` + stop(d.base, 0, 'Valor base do modelo') + rows.map(([i, a, b], r) => {
    const y = (r + 1) * rh, l = X(Math.min(a, b)), e = X(Math.max(a, b)), f = '×' + dec(Math.exp(b - a), 2);
    return `<path d="M${X(b)} ${y + mid}V${y + rh + mid}" stroke="${AXIS}"/>` + name(y, F[i]) + `<rect x="${l}" y="${y + mid - 9}" width="${Math.max(2, e - l)}" height="18" rx="3" fill="${b >= a ? RED : BLUE}" data-tip="${esc(F[i])} = ${fine(d.x[d.cell][i])}\nMultiplica a previsão por ${f.slice(1)}"/>` + text(e + 7, y + mid + 4, f, 'start', 'v');
  }).join('') + stop(c, F.length + 1, `Previsão, ${week(META.future[0])}`), `Do valor base ${fine(Math.exp(d.base))} à previsão ${fine(d.prediction)}`);

  // All cells: importance bars and beeswarm share the same rows.
  const BW = room - card, bar = narrow ? 70 : Math.round(BW * .14), B0 = narrow ? 0 : L + bar + 90, band = 39, R = narrow ? 60 : band, top = 4, BH = top + F.length * R;
  const order = d.importance.map((v, i) => i).sort((a, b) => d.importance[b] - d.importance[a]), im = Math.max(...d.importance) || 1;
  const all = d.shap.flat(), mn = Math.min(0, quantile(all, 0)), mx = Math.max(0, quantile(all, 1)), pad = (mx - mn || 1) * .03, bx = v => B0 + 6 + (v - mn + pad) / (mx - mn + 2 * pad) * (BW - B0 - 24);
  const sets = [[1 / 256, 1 / 16, 1, 16, 256], [1 / 64, 1 / 16, 1 / 4, 1, 4, 16, 64], [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32], [.3, .4, .6, .8, 1, 1.25, 1.5, 2, 2.5], [.8, .85, .9, .95, 1, 1.05, 1.1, 1.15, 1.2]].map(a => a.filter(t => Math.log(t) >= mn - pad && Math.log(t) <= mx + pad));
  const ticks = sets.filter(a => a.length <= (narrow ? 5 : 8)).sort((a, b) => b.at(-1) / b[0] - a.at(-1) / a[0] || b.length - a.length)[0];
  $('#heads').style.gridTemplateColumns = narrow ? '1fr' : `${B0}px 1fr`;
  $('#beeKey').innerHTML = `<span>Valor da variável: baixo ${svg(84, 10, SEQ.map((q, i) => `<rect x="${i * 14}" width="14" height="10" fill="${q}"/>`).join(''), '').replace('<svg', '<svg style="margin:0 4px"')} alto</span><span><svg width="10" height="10"><circle cx="5" cy="5" r="4" fill="#b4b8c2"/></svg>Mesmo valor em todas as células</span><span><svg width="12" height="12"><circle cx="6" cy="6" r="4.5" fill="none" stroke="${INK}" stroke-width="2"/></svg>Célula escolhida</span>`;
  let g = ticks.map(t => `<path d="M${bx(Math.log(t))} 0V${BH}" stroke="${t === 1 ? '#9aa1b0' : GRID}"/>` + text(bx(Math.log(t)), BH + 16, '×' + (t < 1 && Number.isInteger(1 / t) ? '1/' + 1 / t : plain(t)))).join('') + text(bx(mn), BH + 34, '← diminui', 'start') + text(bx(mx), BH + 34, 'aumenta →', 'end');
  order.forEach((i, r) => {
    const y0 = top + r * R, y = y0 + R - band / 2, by = narrow ? y0 + 11 : y, bx0 = narrow ? BW - bar - 36 : L, w = Math.max(2, bar * d.importance[i] / im), xs = d.x.map(q => q[i]), low = quantile(xs, 0), high = quantile(xs, 1), bins = {};
    if (r) g += `<path d="M0 ${y0}H${BW}" stroke="#eef0f4"/>`;
    g += (narrow ? text(0, by + 4, F[i], 'start', 'v') : text(L - 8, y + 4, F[i], 'end', 'v')) + `<path d="M${bx0} ${by - 9}h${w - 2}q2 0 2 2v14q0 2-2 2h${2 - w}z" fill="${BLUE}" data-tip="${esc(F[i])}: ${dec(d.importance[i], 3)}"/>` + text(bx0 + w + 6, by + 4, dec(d.importance[i], 2), 'start', 'v');
    d.shap.forEach((q, j) => (bins[Math.round(bx(q[i]) / 6)] ??= []).push(j));
    // Piles are squeezed to stay inside their own row.
    const dot = (j, dy) => { const t = high > low ? (xs[j] - low) / (high - low) : -1, me = j === d.cell; return `<circle data-cell="${j}" cx="${bx(d.shap[j][i])}" cy="${y + dy}" r="${me ? 4.5 : 3.5}" fill="${t < 0 ? '#b4b8c2' : SEQ[Math.min(5, Math.floor(Math.sqrt(t) * 6))]}" stroke="${me ? INK : '#fff'}" stroke-width="${me ? 2 : .5}" data-tip="Célula ${j}, ${esc(GEO.cells.features[j].properties.hood)}\n${esc(F[i])} = ${fine(xs[j])}\n×${dec(Math.exp(d.shap[j][i]), 2)}"/>`; };
    let mine = '';
    for (const b of Object.values(bins)) {
      const gap = Math.min(6, (band - 13) / Math.max(1, b.length - 1));
      b.sort((p, q) => xs[p] - xs[q]).forEach((j, n) => { const s = dot(j, (n - (b.length - 1) / 2) * gap); j === d.cell ? mine = s : g += s; });
    }
    g += mine;
  });
  const top5 = META.model?.top5?.[S.crime], share = (v, c) => `<span class="share"><i style="width:${Math.round(v * 100)}px;background:${c}"></i><b>${dec(v * 100, 1)}%</b></span>`;
  $('#top5').innerHTML = `<span>${esc(modelLine())}</span>` + (top5 ? `<span>Parcela das ocorrências de ${esc(crimeName(S.crime))} nos 5% de células mais altas, nas semanas de teste: este modelo ${share(top5.model, BLUE)} média de 52 semanas ${share(top5.mean52, QUIET)}</span>` : '');
  $('#bee').innerHTML = svg(BW, BH + 38, g, 'Importância das variáveis e efeito de cada uma em todas as células');
}

const modelLine = () => META.model ? `Modelo: ${META.model.name}.` : '';

let lastTab;
function render() {
  const now = ++turn;
  if (lastTab !== S.tab) { lastTab = S.tab; scrollTo(0, 0); }
  $$('nav button').forEach(b => { const on = b.dataset.tab === S.tab; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  $$('.tab').forEach(t => t.classList.toggle('on', t.id === S.tab + '-tab'));
  $('#hWrap').hidden = S.tab !== 'map' || S.layer === 'error' || S.layer === 'mean52'; $('#hoodWrap').hidden = S.tab === 'explain'; $('#hood').value = S.hood;
  const ahead = S.tab === 'explain' && S.h > 1;
  $('#note').classList.toggle('warn', ahead);
  $('#note').textContent = ahead ? `Esta tela explica a semana de ${week(META.future[0])} (t+1), não a previsão t+${S.h} escolhida no mapa` : S.tab === 'explain' ? `Previsão para a semana de ${week(META.future[0])} (t+1)` : META.synthetic ? 'Dados fictícios' : `Dados até ${day(META.last_week, 6).join('/')}`;
  $('#tip').style.display = 'none';
  if (S.tab === 'map') map.invalidateSize();
  const jobs = { map: [drawMap, drawProfile], series: [drawSeries], explain: [drawExplain] }[S.tab];
  const show = $(`#${S.tab}-tab`);
  return Promise.all(jobs.map(f => f(now))).then(() => { if (now === turn) show.classList.remove('stale'); }, e => {
    console.error(e);
    if (now !== turn) return;
    show.classList.add('stale'); $('#note').classList.add('warn'); $('#note').textContent = 'Não foi possível carregar estes dados. Verifique a conexão e recarregue a página.';
  });
}
const explainCell = id => { S.cell = +id; S.tab = 'explain'; render(); };

// "hotspots(crime=larceny, h=1, hood=All)" reads as "Manchas criminais: furto, t+1, cidade inteira"
const TOOLS = { hotspots: 'Manchas criminais', neighbourhood: 'Bairro', explain: 'Explicação', compare: 'Comparação', plan_patrol: 'Patrulha' };
const readable = s => s.replace(/^(\w+)\((.*)\)$/, (_, f, a) => `${TOOLS[f] || f}: ${a.replace(/, cells=\[\]/, '').replace(/\bhood=All\b/, 'cidade inteira').replace(/\bh=/, 't+')
  .replace(/\bcrime=(\w+)/, (_, c) => crimeName(c)).replace(/\bcell=/, 'célula ').replace(/\bcells=/, 'células ').replace(/\bstart=/, 'início ').replace(/\bminutes=(\d+)/, '$1 min').replace(/\bstops=(\d+)/, '$1 paradas')
  .replace(/\bhoods?=/g, '').replace(/[[\]'"]/g, '')}`);

// Scrolls to the start of the last message: a reply is read from its first line.
function showLatest() {
  const log = $('#log');
  log.scrollTop = log.lastElementChild.offsetTop - log.offsetTop - 8;
  cue(log);
}
// Fades the edge of a panel that has more to scroll to.
function cue(el) {
  el.classList.toggle('above', el.scrollTop > 4);
  el.classList.toggle('below', el.scrollHeight - el.clientHeight - el.scrollTop > 4);
}
function watchScroll() {
  const all = $$('.scrolls'), update = () => all.forEach(cue);
  const size = new ResizeObserver(update); all.forEach(el => size.observe(el));
  addEventListener('scroll', e => { if (e.target.classList?.contains('scrolls')) cue(e.target); }, true);
  addEventListener('toggle', update, true); // opening a <details> changes the content, not the panel
}

function say(t, cls = '', sources = [], route = null) {
  const d = document.createElement('div'); d.textContent = t; d.className = cls;
  const more = document.createElement('div'); more.className = 'more';
  if (sources?.length) {
    const ul = document.createElement('ul');
    ul.append(...sources.map(s => { const li = document.createElement('li'), url = s.url || (/^https?:/.test(s) && s), a = document.createElement(/^https?:/.test(url) ? 'a' : 'span'); a.textContent = s.title || s.label || s.name || s.url || readable(s); if (a.tagName === 'A') { a.href = url; a.target = '_blank'; a.rel = 'noopener'; } li.append(a); return li; }));
    const box = document.createElement('details'), h = document.createElement('summary'); h.textContent = `Dados consultados (${sources.length})`; box.append(h, ul); more.append(box);
  }
  if (route) { const b = document.createElement('button'); b.className = 'link'; b.textContent = 'Mostrar rota'; b.onclick = () => addRoute(route); more.append(b); }
  if (more.firstChild) d.append(more);
  $('#log').append(d);
  showLatest();
  return d;
}

// Cells a reply names ("cells are 375 (43.0 expected) and 399"), leaving out counts, dates and decimals.
function mentioned(reply, cells) {
  const found = reply.split(/[.;!?]\s/).flatMap(part => {
    const from = part.search(/\b(cells?|c[eé]lulas?|celdas?)(?![\wé])/i);
    return from < 0 ? [] : [...part.slice(from).matchAll(/(?<![\d.,:/–-])\d+(?![\d%]|[.,:/–-]\d|\s*(?:%|expected|events?|cells|highlighted|min|esperad|ocorr|c[ée]lulas|mais altas|semanas|paradas|bairros))/g)].map(m => +m[0]);
  });
  return [...new Set(found)].filter(c => cells.includes(c)).slice(0, 5);
}

// The published page has no assistant: it replays real replies that were saved with the tool.
const recorded = () => META.assistant === 'recorded';
function drawRecorded() {
  const list = [...new Set((META.recorded || []).filter(r => r.crime === S.crime).map(r => r.question))];
  $('#examples').innerHTML = list.map(q => `<button type="button">${esc(q)}</button>`).join('') + (list.length ? '<button type="button" class="again">Escolher outra pergunta</button>' : '') || `<small>Não há perguntas gravadas sobre ${esc(crimeName(S.crime))}. Escolha outro crime.</small>`;
}
function setUpChat() {
  $('#mode').textContent = { claude: 'O Claude responde com base nos dados desta página', recorded: 'Respostas gravadas do Claude. Perguntas livres exigem a versão completa.' }[META.assistant] || 'Respostas programadas, sem modelo de IA conectado';
  if (!recorded()) return say('Pergunte onde estão as manchas criminais, sobre um bairro ou por que uma previsão é alta.');
  const [first, second] = $$('#modes button');
  $('#ask').hidden = true; $('#examples').classList.add('all'); first.textContent = 'Perguntas gravadas';
  if (META.recorded?.length) return say('Escolha uma pergunta para ver a resposta que o Claude deu quando foi gravada.');
  first.hidden = true; second.click();
}

async function ask(q) {
  if (!q || $('#ask button').disabled) return;
  $('#examples').hidden = !recorded(); if (!chat.length) $('#log').replaceChildren(); $('#ask button').disabled = true;
  $('#examples').classList.add('folded'); // recorded questions make room for the reply
  say(q, 'me'); const wait = say('Consultando os dados…', 'wait');
  try {
    const r = await api('assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: q, crime: S.crime, h: S.h, history: chat.slice(-6) }) });
    wait.remove(); say(r.text, '', r.sources, r.route);
    chat.push({ role: 'user', text: q }, { role: 'assistant', text: r.text.slice(0, 2000) });
    S.picked = r.route ? [] : r.cells || []; S.named = mentioned(r.text, S.picked);
    if (S.tab === 'map') await render();
    if (r.route) addRoute({ ...r.route, requested: +/plan_patrol\(.*\bminutes=(\d+)/.exec((r.sources || []).join('\n'))?.[1] || 0 });
    showLatest(); // the itinerary leaves the chat less room
  } catch (e) { wait.remove(); say(e.status < 500 ? e.message : 'Algo deu errado. Tente de novo.'); }
  $('#ask button').disabled = false;
}

function buildMap() {
  map = L.map('map', { zoomSnap: .25, attributionControl: false, zoomControl: false });
  L.control.zoom({ zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(map);
  map.createPane('cells').style.zIndex = 350; map.createPane('names').style.zIndex = 430;
  const flat = style => ({ interactive: false, style: { fill: false, ...style } });
  // On a touch screen the first tap on a cell shows its value, the second explains it.
  cellLayer = L.geoJSON(GEO.cells, { pane: 'cells', style: { color: '#fff', weight: 1 }, onEachFeature: (f, l) => { l.bindTooltip('', { sticky: true, opacity: 1 }); l.on('click', e => { if (touch.matches && tapped !== f.properties.id) { tapped = f.properties.id; setTimeout(() => l.openTooltip(e.latlng)); } else explainCell(f.properties.id); }); } }).addTo(map);
  L.geoJSON(GEO.hoods, flat({ color: '#1f2d5c', weight: 1.2, opacity: .45 })).addTo(map);
  topLayer = L.geoJSON(null, flat({ color: INK, weight: 2 })).addTo(map);
  pickLayer = L.geoJSON(null, flat({ color: ORANGE, weight: 3.5 })).addTo(map);
  map.fitBounds(cellLayer.getBounds(), { paddingTopLeft: [10, 10], paddingBottomRight: phone.matches ? [10, 10] : [Math.min(250, $('#map').clientWidth * .2), $('#map').clientWidth < 1000 ? 100 : 20], animate: false });
  // Names sit on the cell nearest the middle of each neighbourhood; crowded ones wait for a closer zoom.
  const groups = {}; cellLayer.eachLayer(l => (groups[l.feature.properties.hood] ??= []).push(l.getBounds().getCenter()));
  const names = Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([hood, c]) => {
    const lat = c.reduce((s, p) => s + p.lat, 0) / c.length, lng = c.reduce((s, p) => s + p.lng, 0) / c.length;
    const at = c.reduce((a, b) => Math.hypot(b.lat - lat, b.lng - lng) < Math.hypot(a.lat - lat, a.lng - lng) ? b : a);
    const spots = [at, ...c.filter(p => p !== at).sort((a, b) => a.distanceTo(at) - b.distanceTo(at))];
    return { spots, mark: L.marker(at, { pane: 'names', interactive: false, keyboard: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<span class="hoodName">${esc(hood)}</span>` }) }).addTo(map) };
  });
  // Rectangles in layer pixels: `taken` by routes and labels, `marked` for outlined cells. A name that would cover
  // a marked cell moves within its neighbourhood, or hides when there is no free place.
  tidyNames = (taken = [], marked = []) => {
    const kept = [...taken], over = (a, b, dx, dy) => a.x < b.x + b.w + dx && a.x + a.w + dx > b.x && a.y < b.y + b.h + dy && a.y + a.h + dy > b.y;
    names.forEach(({ spots, mark }) => {
      const e = mark.getElement().firstChild; e.hidden = false;
      const w = e.offsetWidth, box = p => { const c = map.latLngToLayerPoint(p); return { x: c.x - w / 2, y: c.y - 9, w, h: 18 }; };
      const free = (p, dy = 0) => !kept.some(k => over(box(p), k, 6, dy)), clear = p => !marked.some(m => over(box(p), m, 0, -2));
      const at = clear(spots[0]) ? spots[0] : spots.find(p => clear(p) && free(p, 6));
      e.hidden = !at || !free(at);
      mark.setLatLng(at || spots[0]);
      if (!e.hidden) kept.push(box(at));
    });
  };
  initPatrol(); layoutRoutes();
}

// Water, parks and streets drawn under the cells, from data/<city>-basemap.json.
async function drawBase() {
  if (!META.attribution) return;
  const d = await api('basemap').catch(() => null);
  if (!d) return;
  BASE = true; $('#map').classList.add('based');
  map.createPane('base').style.zIndex = 210;
  Object.assign(map.createPane('roads').style, { zIndex: 360, pointerEvents: 'none' }); // thin streets over opaque cells: the colours stay those of the legend
  const renderer = L.canvas({ pane: 'base', padding: .3 }), base = { pane: 'base', renderer, interactive: false }, over = { pane: 'roads', renderer: L.canvas({ pane: 'roads', padding: .3 }), interactive: false, color: '#4a5364' };
  L.geoJSON(d.water, { ...base, style: { stroke: false, fillColor: '#d3e0e8', fillOpacity: 1 } }).addTo(map);
  L.geoJSON(d.parks, { ...base, style: { stroke: false, fillColor: '#e0eada', fillOpacity: 1 } }).addTo(map);
  const flip = l => l.map(([x, y]) => [y, x]);
  const roads = k => d.roads.features.filter(f => f.properties.class === k).flatMap(f => f.geometry.type === 'LineString' ? [flip(f.geometry.coordinates)] : f.geometry.coordinates.map(flip));
  const [major, middle, local] = [.42, .3, .2].map((opacity, i) => L.polyline(roads(i + 1), { ...over, opacity, weight: 1 }));
  const zoomed = () => { const near = map.getZoom() >= 13.5; near ? local.addTo(map) : local.remove(); major.setStyle({ weight: near ? 2 : 1 }); middle.setStyle({ weight: near ? 1.2 : .6 }); };
  middle.addTo(map); major.addTo(map); map.on('zoomend', zoomed); zoomed();
  L.control.attribution({ prefix: false }).addAttribution(esc(META.attribution)).addTo(map);
  if (S.tab === 'map') render();
}

function fillMeta() {
  // Another city is another page: everything on screen starts again from its data.
  $('#city').innerHTML = (META.cities || []).map(c => `<a href="?city=${encodeURIComponent(c.id)}" ${c.id === META.id ? 'aria-current="true"' : ''}>${esc(c.name)}</a>`).join('');
  document.title = META.city ? `Predspot, ${META.city}` : 'Predspot';
  $('#model').textContent = META.model ? `${modelLine()} ${META.model.note}` : '';
  $('#from').textContent = `Ocorrências ${META.synthetic ? 'fictícias ' : ''}de ${day(META.first_week).join('/')} a ${day(META.last_week, 6).join('/')}`; $('#unknown').hidden = !!META.synthetic;
  const notes = META.notes || [], sources = [META.sources || []].flat();
  $('#about').hidden = false;
  $('#aboutBody').innerHTML = (notes.length ? `<h2>O que ter em mente</h2><ul>${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '') + (META.model ? `<h2>Modelo</h2><p>${esc(META.model.name)}. ${esc(META.model.note)}</p>` : '') + (sources.length ? `<h2>Fontes</h2>${sources.map(s => `<p>${esc(s)}</p>`).join('')}` : '') + '<p>Protótipo de pesquisa, não destinado a uso operacional.</p>';
  if (!META.crimes.includes(S.crime)) S.crime = META.crimes[0];
  $('#crime').innerHTML = META.crimes.map(c => `<option value="${esc(c)}">${esc(cap(crimeName(c)))}</option>`).join(''); $('#crime').value = S.crime;
  $('#h').innerHTML = META.future.map((m, i) => `<option value="${i + 1}">${week(m)} (t+${i + 1}${i ? ', ilustrativa' : ''})</option>`).join('');
  $('#hood').innerHTML = '<option value="All">Todos</option>' + META.hoods.map(h => `<option>${esc(h)}</option>`).join('');
}

async function start() {
  [META, GEO] = await Promise.all([api('meta'), api('geo')]);
  fillMeta(); $('#map-tab').classList.add('on'); buildMap();
  $$('nav button').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; render(); });
  $('#crime').onchange = e => { S.crime = e.target.value; S.picked = []; $('#examples').classList.remove('folded'); render(); };
  $('#h').onchange = e => { S.h = +e.target.value; S.picked = []; render(); };
  $('#hood').onchange = e => { S.hood = e.target.value; render(); };
  $$('[name=layer]').forEach(r => r.onchange = () => { S.layer = r.value; render(); });
  $('#top').onchange = $('#same').onchange = render;
  $('#cell').onchange = e => explainCell(e.target.value);
  $('#small').onclick = e => { const b = e.target.closest('button'); if (b) { S.hood = b.dataset.hood === S.hood ? 'All' : b.dataset.hood; render(); } };
  $('#explain-tab').onclick = e => { const c = e.target.dataset.cell; if (c) explainCell(c); };
  $('#fold').onclick = () => { const open = !$('#chat').classList.toggle('shut'); $('#fold').setAttribute('aria-expanded', open); };
  $$('#modes button').forEach(b => b.onclick = () => {
    if ($('#chat').classList.contains('shut')) $('#fold').click();
    $$('#modes button').forEach(x => { x.setAttribute('aria-pressed', x === b); $('#' + x.dataset.body).hidden = x !== b; });
  });
  $('#examples').onclick = e => { if (e.target.className === 'again') { $('#examples').classList.remove('folded'); $('#examples button').focus(); } else if (e.target.tagName === 'BUTTON') { ask(e.target.textContent); if (!touch.matches) $('#q').focus(); } };
  $('#ask').onsubmit = e => { e.preventDefault(); const q = $('#q').value.trim(); if (q && !$('#ask button').disabled) { $('#q').value = ''; ask(q); } };
  document.addEventListener('click', e => { if (!e.target.closest('#about')) $('#about').open = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#about').open) { $('#about').open = false; $('#about summary').focus(); } });
  setUpChat(); watchScroll();
  // Side panels fold on a phone only.
  const fold = () => $$('aside details').forEach(d => { d.open = !phone.matches || d.id !== 'when'; d.firstElementChild.tabIndex = phone.matches ? 0 : -1; });
  fold(); phone.onchange = fold;
  addEventListener('scroll', () => { $('#tip').style.display = 'none'; }, true);
  let t, width = innerWidth; // a phone also resizes when its address bar or keyboard moves: no need to draw again
  addEventListener('resize', () => { if (phone.matches && innerWidth === width) return; width = innerWidth; clearTimeout(t); t = setTimeout(render, 150); });
  await render();
  $('#loading').remove();
  drawBase();
}
start().catch(e => {
  console.error(e);
  $('#loading').innerHTML = '<b>Não foi possível carregar o painel.</b><p>Verifique a conexão e tente de novo.</p><button class="go">Recarregar</button>';
  $('#loading button').onclick = () => location.reload();
});
