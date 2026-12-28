// Patrol routes on the map: drawing, itinerary, planning form and undo. Shares the globals of app.js.
const STYLES = [{ name: 'A', colour: '#d6246e', dash: null }, { name: 'B', colour: '#00805a', dash: '14 7' }, { name: 'C', colour: '#6b3fa0', dash: '3 8' }];
const LABEL = { w: 84, h: 33 };
let ROUTES = [], chosen = null, routeLayer, planning = false; // a route keeps its style in `slot`

const styleOf = r => STYLES[r.slot];
const span = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
const px = p => map.latLngToLayerPoint(p), geo = p => map.layerPointToLatLng(p);
const swatch = s => `<svg width="30" height="8" aria-hidden="true"><path d="M1 4H29" stroke="${s.colour}" stroke-width="4" ${s.dash ? `stroke-dasharray="${s.name === 'B' ? '8 4' : '3 4'}"` : ''}/></svg>`;

function addRoute(route) {
  if (!find(route.id)) {
    const slot = STYLES.findIndex((_, i) => !ROUTES.some(r => r.slot === i));
    if (slot < 0) return notice('Já há três rotas no mapa. Exclua uma para adicionar outra.');
    ROUTES = [...ROUTES, { ...route, slot }];
    $('#notice').hidden = true; // an older undo would drop this route
  }
  selectRoute(route.id);
  if (phone.matches) $('#map').scrollIntoView({ block: 'start' }); // the form and the chat are below the map
  return true;
}
function selectRoute(id) { chosen = id; drawRoutes([find(id)]); }
const find = id => ROUTES.find(r => r.id === id);

// Changes that can be undone: the previous list of routes is kept until the notice closes.
function change(next, id, message) {
  const before = ROUTES, was = chosen;
  ROUTES = next; chosen = id; drawRoutes(id ? [find(id)] : ROUTES);
  notice(message, () => { ROUTES = before; chosen = was; drawRoutes([find(was)]); });
}
let noticeTimer;
function notice(message, undo) {
  $('#notice span').textContent = message; $('#undo').hidden = !undo; $('#notice').hidden = false;
  $('#undo').onclick = () => { $('#notice').hidden = true; undo(); };
  clearTimeout(noticeTimer); noticeTimer = setTimeout(() => $('#notice').hidden = true, 12000);
}
const deleteRoute = r => change(ROUTES.filter(x => x !== r), null, `Rota ${styleOf(r).name} excluída.`);

const planRoute = body => api('patrol', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const keep = stops => ({ cells: stops.map(s => s.cell), dwell: Object.fromEntries(stops.map(s => [s.cell, s.dwell])) }); // the other stops keep their time
async function removeStop(r, cell) {
  if (planning) return;
  planning = true; $('#itinerary').classList.add('busy');
  try {
    const limit = r.requested || Math.max(60, Math.min(480, r.minutes));
    const next = await planRoute({ crime: r.crime, h: +r.horizon.slice(2), hood: r.hood, start: r.start, minutes: limit, ...keep(r.stops.filter(s => s.cell !== cell)) });
    if (ROUTES.includes(r)) change(ROUTES.map(x => x === r ? { ...next, slot: r.slot, requested: r.requested } : x), next.id, `Célula ${cell} removida e rota ${styleOf(r).name} replanejada.`);
  } catch (e) { notice(e.message); }
  planning = false; $('#itinerary').classList.remove('busy');
}

function drawItinerary() {
  const r = find(chosen), box = $('#itinerary');
  box.hidden = !r;
  if (!r) return box.replaceChildren();
  const s = styleOf(r), few = r.stops.length < 3, spare = r.requested - r.minutes >= 10;
  box.innerHTML = `<div class="routeTabs">${[...ROUTES].sort((a, b) => a.slot - b.slot).map(x => `<button data-route="${esc(x.id)}" aria-pressed="${x === r}">${swatch(styleOf(x))} Rota ${styleOf(x).name}</button>`).join('')}${ROUTES.length > 1 ? '<button id="all">Ver todas</button>' : ''}<button class="x" id="shut" aria-label="Fechar itinerário" title="Fechar itinerário">×</button></div>
   <div class="routeBody scrolls"><p><b>${esc(cap(crimeName(r.crime)))}, ${week(r.week)} (${esc(r.horizon)})</b><br>${esc(cap(area(r.hood)))}, ${dec(+r.km, 1)} km, ${span(r.travel_minutes)} dirigindo<br>${r.start} a ${r.end}, ${spare ? `${span(r.minutes)} das ${span(r.requested)} pedidas` : span(r.minutes)}</p>
   <table><thead><tr><th></th><th>Parada</th><th>Chega</th><th>Sai</th><th>Fica</th><th>Dirige</th><th></th></tr></thead><tbody>${r.stops.map((p, i) => `<tr><td><i style="background:${s.colour}">${p.n}</i></td><td title="${esc(p.hood)}">${esc(p.hood)}<small>célula ${p.cell}: ${fine(p.expected)} ocorrências</small></td><td>${p.arrive}</td><td>${p.leave}</td><td>${p.dwell} min</td><td>${r.legs[i] ? Math.round(r.legs[i].minutes) + ' min' : '–'}</td><td><button class="x" data-cell="${p.cell}" ${few ? 'disabled title="Uma rota precisa de pelo menos duas paradas"' : `title="Remover a parada ${p.n} e replanejar"`} aria-label="Remover a parada ${p.n}, ${esc(p.hood)}">×</button></td></tr>`).join('')}</tbody></table>
   ${r.notes?.length ? `<details><summary>Observações sobre esta rota</summary><ul>${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}</div>
   <div class="routeFoot"><span>Rota ilustrativa, não avaliada no artigo. Os registros também refletem onde a polícia já patrulha.</span><button id="delete">Excluir rota</button></div>`;
  cue($('.routeBody'));
}

// Points every `step` pixels along a leg, each with the direction of travel.
function walk(points, step) {
  const out = [], total = points.slice(1).reduce((s, p, i) => s + p.distanceTo(points[i]), 0);
  let done = 0, next = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], d = a.distanceTo(b);
    while (d && next <= done + d) { out.push({ p: a.add(b.subtract(a).multiplyBy((next - done) / d)), at: next }); next += step; }
    done += d;
  }
  return { points: out, total };
}

function fitRoutes(list) {
  map.fitBounds(L.latLngBounds(list.flatMap(r => [...r.legs.flatMap(l => l.line), ...r.stops.map(s => [s.lat, s.lon])])), { paddingTopLeft: [70, 50], paddingBottomRight: phone.matches ? [50, 45] : [$('#dock').offsetWidth + 60, $('#legend').offsetHeight + 45], maxZoom: 15.5, animate: false });
}

function drawRoutes(fit = []) {
  $('#planError').textContent = '';
  drawItinerary();
  $('#mapBox').classList.toggle('routed', !!ROUTES.length);
  if (fit.length) fitRoutes(fit);
  layoutRoutes();
}

const rect = (x, y, w, h) => ({ x, y, w, h }), hits = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// Best place for a w by h label around point c. `busy`: labels and marks, `panels`: what covers the map, `street`: route points.
function place(c, w, h, gaps, { busy, panels, street, view }) {
  let best;
  for (const gap of gaps) for (let k = 0; k < 12; k++) {
    const a = k * Math.PI / 6, x = c.x + Math.cos(a) * (gap + w / 2) - w / 2, y = c.y + Math.sin(a) * (gap + h / 2) - h / 2, box = rect(x, y, w, h), wide = rect(x - 2, y - 2, w + 4, h + 4);
    const out = x < view.x + 4 || y < view.y + 4 || x + w > view.x + view.w - 4 || y + h > view.y + view.h - 4;
    const cost = (busy.some(o => hits(wide, o)) ? 1000 : 0) + (out || panels.some(o => hits(wide, o)) ? 400 : 0) + street.filter(q => hits(box, rect(q.x - 3, q.y - 3, 6, 6))).length * 4 + gap * .7;
    if (!best || cost < best.cost) best = { box, cost, gap };
  }
  best.near = L.point(Math.max(best.box.x, Math.min(c.x, best.box.x + w)), Math.max(best.box.y, Math.min(c.y, best.box.y + h)));
  return best;
}

// Numbers of the cells that the last answer names: inside the cell when it is large enough, otherwise beside the outlined cells.
function labelCells(room) {
  const boxes = {};
  cellLayer.eachLayer(l => {
    const id = l.feature.properties.id;
    if (!S.picked.includes(id)) return;
    const a = px(l.getBounds().getNorthWest()), b = px(l.getBounds().getSouthEast());
    boxes[id] = rect(a.x, a.y, b.x - a.x, b.y - a.y);
  });
  const marked = Object.values(boxes), h = 19, told = new Set(), pen = document.createElement('canvas').getContext('2d');
  pen.font = '600 12px ' + getComputedStyle(document.body).fontFamily;
  for (const id of S.named) {
    const b = boxes[id];
    if (!b) continue;
    const c = L.point(b.x + b.w / 2, b.y + b.h / 2), inside = b.w > 44 && b.h > h + 10;
    // The first number of each neighbourhood carries its name, since names on the map give way to outlined cells.
    const hood = GEO.cells.features[id].properties.hood, name = inside || phone.matches || told.has(hood) ? `${id}` : `${id} ${hood}`;
    const w = name === `${id}` ? 34 : Math.ceil(pen.measureText(name).width) + 14;
    told.add(hood);
    const at = inside ? { box: rect(c.x - w / 2, c.y - h / 2, w, h) } : place(c, w, h, [14, 26, 40, 56, 74, 94, 116, 140, 170], { ...room, busy: [...room.busy, ...marked] });
    if (at.cost >= 400) continue;
    room.busy.push(at.box);
    if (!inside) {
      const line = [c, at.near].map(geo);
      L.polyline(line, { pane: 'routes', color: '#fff', weight: 4, interactive: false }).addTo(routeLayer);
      L.polyline(line, { pane: 'routes', color: INK, weight: 1.5, interactive: false }).addTo(routeLayer);
    }
    L.marker(geo(L.point(at.box.x, at.box.y)), { pane: 'routeMarks', interactive: false, keyboard: false, icon: L.divIcon({ className: '', iconSize: [w, h], iconAnchor: [0, 0], html: `<div class="cellNo">${esc(name)}</div>` }) }).addTo(routeLayer);
  }
  return marked;
}

// Everything measured in pixels is placed again after each zoom.
function layoutRoutes() {
  routeLayer.clearLayers();
  const shown = [...ROUTES].sort((a, b) => (a.id === chosen) - (b.id === chosen)), busy = [], street = [];
  const pick = r => e => { L.DomEvent.stop(e); selectRoute(r.id); };
  const corner = map.containerPointToLayerPoint([0, 0]), frame = $('#map').getBoundingClientRect(), size = map.getSize(), view = rect(corner.x, corner.y, size.x, size.y);
  const panels = ['#itinerary', '#chat', '#legend', '.leaflet-control-zoom', '#notice'].map(q => $(q).getBoundingClientRect()).filter(b => b.width).map(b => rect(corner.x + b.left - frame.left - 4, corner.y + b.top - frame.top - 4, b.width + 8, b.height + 8));
  const room = { busy, panels, street, view };
  for (const r of shown) {
    const s = styleOf(r), on = r.id === chosen || !find(chosen), path = o => ({ pane: 'routes', lineCap: s.dash ? 'butt' : 'round', lineJoin: 'round', ...o });
    r.legs.forEach(l => L.polyline(l.line, path({ color: '#fff', weight: 9, opacity: on ? .95 : .7, interactive: false })).addTo(routeLayer));
    r.legs.forEach(l => {
      L.polyline(l.line, path({ color: s.colour, weight: 4.5, opacity: on ? 1 : .65, dashArray: s.dash, interactive: false })).addTo(routeLayer);
      const w = walk(l.line.map(px), 5), many = Math.max(1, Math.floor(w.total / 95));
      street.push(...w.points.map(q => q.p));
      for (let k = 0; k < many; k++) {
        const i = Math.round((k + .5) / many * (w.points.length - 1)), a = w.points[Math.max(0, i - 1)]?.p, b = w.points[Math.min(w.points.length - 1, i + 1)]?.p;
        if (!a || !b || w.total < 38 || a.equals(b)) continue;
        const u = b.subtract(a).divideBy(a.distanceTo(b)), n = L.point(-u.y, u.x), c = w.points[i].p;
        L.polygon([c.add(u.multiplyBy(9)), c.subtract(u.multiplyBy(6)).add(n.multiplyBy(7.5)), c.subtract(u.multiplyBy(2.5)), c.subtract(u.multiplyBy(6)).subtract(n.multiplyBy(7.5))].map(geo), path({ color: '#fff', weight: 1.5, fillColor: s.colour, fillOpacity: 1, opacity: 1, interactive: false })).addTo(routeLayer);
      }
      L.polyline(l.line, path({ weight: 20, opacity: 0 })).on('click', pick(r)).bindTooltip(`Rota ${s.name}, da parada ${l.from} à ${l.to}: ${Math.round(l.minutes)} min, ${dec(+l.km, 1)} km`, { sticky: true, opacity: 1 }).addTo(routeLayer);
    });
    r.stops.forEach(p => { const c = px([p.lat, p.lon]); busy.push(rect(c.x - 14, c.y - 14, 28, 28)); });
  }
  // Times: the chosen route is placed first and always shown; the others only where there is room.
  for (const r of shown.reverse()) {
    const s = styleOf(r), first = r.id === chosen || !find(chosen);
    r.stops.forEach(p => {
      const c = px([p.lat, p.lon]), at = [p.lat, p.lon], name = (ROUTES.length > 1 ? s.name : '') + p.n;
      const best = place(c, LABEL.w, LABEL.h, [17, 32, 52, 76, 104], room);
      if (first || best.cost < 400) {
        busy.push(best.box);
        if (best.gap > 20) L.polyline([at, geo(best.near)], { pane: 'routes', color: s.colour, weight: 1.5, interactive: false }).addTo(routeLayer);
        L.marker(geo(L.point(best.box.x, best.box.y)), { pane: 'routeMarks', keyboard: false, icon: L.divIcon({ className: '', iconSize: [LABEL.w, LABEL.h], iconAnchor: [0, 0], html: `<div class="stopTime" style="border-color:${s.colour}"><b>${p.arrive}–${p.leave}</b>${p.dwell} min</div>` }) }).on('click', pick(r)).addTo(routeLayer);
      }
      L.marker(at, { pane: 'routeMarks', zIndexOffset: 1000, title: '', alt: `Rota ${s.name}, parada ${p.n}, ${p.hood}, ${p.arrive} a ${p.leave}`, icon: L.divIcon({ className: 'stopIcon', iconSize: [26, 26], html: `<div class="stop" style="background:${s.colour}">${name}</div>` }) })
        .bindTooltip(`<b>Rota ${s.name}, parada ${p.n}</b><br>${esc(p.hood)}, célula ${p.cell}<br>${p.arrive} a ${p.leave}, ${p.dwell} min<br>${fine(p.expected)} ocorrências esperadas`, { opacity: 1, offset: [12, 0] }).on('click', pick(r)).on('keypress', e => { if (e.originalEvent.key === 'Enter') { selectRoute(r.id); $('#itinerary button').focus(); } }).addTo(routeLayer);
    });
  }
  const marked = labelCells(room);
  tidyNames([...busy, ...panels, ...street.map(q => rect(q.x - 4, q.y - 4, 8, 8))], marked);
}

function initPatrol() {
  map.createPane('routes').style.zIndex = 450; map.createPane('routeMarks').style.zIndex = 610;
  routeLayer = L.layerGroup().addTo(map);
  map.on('zoomend', layoutRoutes);
  const form = $('#plan');
  form.hood.innerHTML = '<option value="All">Cidade inteira</option>' + META.hoods.map(h => `<option>${esc(h)}</option>`).join('');
  form.onsubmit = async e => {
    e.preventDefault();
    if (planning) return;
    if (ROUTES.length === STYLES.length) { $('#planError').textContent = 'Já há três rotas no mapa. Exclua uma primeiro.'; return; }
    planning = form.go.disabled = true; form.go.textContent = 'Planejando…'; $('#planError').textContent = '';
    try {
      const route = await planRoute({ crime: S.crime, h: S.h, hood: form.hood.value, start: form.start.value, minutes: +form.minutes.value, stops: +form.stops.value });
      if (!$('#chat').classList.contains('shut')) $('#fold').click(); // room for the itinerary
      addRoute({ ...route, requested: +form.minutes.value });
    } catch (err) { $('#planError').textContent = err.message; }
    planning = form.go.disabled = false; form.go.textContent = 'Planejar rota';
  };
  $('#itinerary').onclick = e => {
    const b = e.target.closest('button'), r = find(chosen);
    if (!b || !r) return;
    if (b.id === 'delete') deleteRoute(r);
    else if (b.id === 'all') drawRoutes(ROUTES);
    else if (b.id === 'shut') { chosen = null; drawRoutes(); }
    else if (b.dataset.route) selectRoute(b.dataset.route);
    else if (b.dataset.cell) removeStop(r, +b.dataset.cell);
  };
}
