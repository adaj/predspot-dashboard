// The API of app.py without a server, for the static site (STATIC.md): data files plus the patrol planner of patrol.py.
(() => {
// Everything below belongs to one city: its files, its street graph and its planner.
const open = city => {
  const fail = (status, detail) => { throw Object.assign(Error(detail || `O pedido falhou (${status})`), { status }); };
  const cache = {};
  const load = name => cache[name] ??= fetch(`data/${city}/${name}.json`).then(r => r.ok ? r.json() : fail(r.status))
    .catch(e => { delete cache[name]; throw e; });

  // ---------- numbers and text as Python writes them ----------
  const even = x => { const f = Math.floor(x), d = x - f; return d > .5 || (d === .5 && f % 2) ? f + 1 : f; };
  // round(x, n): an exact tie goes to the even digit, which toFixed does not do.
  const round = (x, n) => Number.isInteger(x * 2 ** (n + 1)) ? even(x * 10 ** n) / 10 ** n : +x.toFixed(n);
  const repr = s => s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const clock = m => [Math.floor(m / 60) % 24, m % 60].map(v => String(v).padStart(2, '0')).join(':');
  const sum = a => a.reduce((x, y) => x + y, 0);
  // Python's own sum() (3.12 on) carries the rounding error along; it matters when the total ends in 5.
  const exactSum = a => {
    let s = 0, c = 0;
    for (const x of a) { const t = s + x; c += Math.abs(s) >= Math.abs(x) ? s - t + x : x - t + s; s = t; }
    return s + c;
  };

  // ---------- street graph ----------
  let graph;
  function prepare(s) {
    const N = s.nodes.length, arcs = [];
    s.edges.forEach(([u, v, length, k, both], e) => {
      const metres = length / 1e5, time = Math.max(metres / 1000 / s.kmh[k] * 60 * s.limits.DRIVE_FACTOR, 1e-6);
      arcs.push([u, v, time, e]);
      if (both) arcs.push([v, u, time, e]);
    });
    const first = new Int32Array(N + 1), to = new Int32Array(arcs.length), time = new Float64Array(arcs.length), edge = new Int32Array(arcs.length);
    arcs.forEach(a => first[a[0] + 1]++);
    for (let i = 0; i < N; i++) first[i + 1] += first[i];
    const next = first.slice();
    arcs.forEach(([u, v, t, e]) => { const i = next[u]++; to[i] = v; time[i] = t; edge[i] = e; });
    return { N, first, to, time, edge };
  }

  // Fastest times from one node, until every target is reached. `via` holds the arc into each node, `from` its start.
  function dijkstra({ N, first, to, time }, source, targets) {
    const best = new Float64Array(N).fill(Infinity), done = new Uint8Array(N), via = new Int32Array(N), from = new Int32Array(N);
    const key = [0], node = [source], waiting = new Set(targets);
    best[source] = 0;
    while (key.length) {
      const u = node[0], k = key.pop(), n = node.pop(), size = key.length;
      if (size) {  // move the last entry down from the root
        let i = 0;
        for (let c; (c = 2 * i + 1) < size; i = c) {
          if (c + 1 < size && key[c + 1] < key[c]) c++;
          if (key[c] >= k) break;
          key[i] = key[c]; node[i] = node[c];
        }
        key[i] = k; node[i] = n;
      }
      if (done[u]) continue;
      done[u] = 1;
      if (waiting.delete(u) && !waiting.size) break;
      for (let a = first[u]; a < first[u + 1]; a++) {
        const v = to[a], t = best[u] + time[a];
        if (t < best[v]) {
          best[v] = t; via[v] = a; from[v] = u;
          let i = key.length;
          for (let p; i && key[p = (i - 1) >> 1] > t; i = p) { key[i] = key[p]; node[i] = node[p]; }
          key[i] = t; node[i] = v;
        }
      }
    }
    return { best, via, from };
  }

  function leg(s, path, a, b) {
    const arcs = [];
    for (let v = b; v !== a; v = path.from[v]) arcs.push([path.from[v], graph.edge[path.via[v]]]);
    const line = [s.nodes[a].slice()];
    let metres = 0;
    arcs.reverse().forEach(([u, e]) => {
      const [p, q, length, , , bends] = s.edges[e], points = [];
      let [x, y] = s.nodes[p];
      for (let i = 0; i < bends.length; i += 2) points.push([x += bends[i], y += bends[i + 1]]);
      if (u !== p) points.reverse();
      line.push(...points, s.nodes[u === p ? q : p]);
      metres += length / 1e5;
    });
    return [metres / 1000, line.map(([x, y]) => [y / 1e6, x / 1e6])];
  }

  // ---------- planner: the same steps as patrol.py ----------
  // Exact order. Permutations are tried in the order of itertools.permutations, and the first best one is kept.
  function shortest(order, cost) {
    let least = Infinity, found;
    const path = [], used = order.map(() => false);
    const visit = total => {
      if (total >= least) return;
      if (path.length === order.length) { least = total; found = path.slice(); return; }
      order.forEach((c, i) => {
        if (used[i]) return;
        const add = path.length ? cost[path.at(-1)][c] : 0;
        used[i] = true; path.push(c); visit(total + add); path.pop(); used[i] = false;
      });
    };
    visit(0);
    return found;
  }
  const travel = (order, cost) => sum(order.slice(1).map((c, i) => cost[order[i]][c]));
  const total = (order, cost, dwell) => travel(order, cost) + sum(order.map(i => dwell[i]));

  function choose(expected, dwell, cost, near, minutes, n, seeds) {
    let best, bestValue;
    for (const perMinute of [true, false]) for (let seed = 0; seed < Math.min(seeds, expected.length); seed++) {
      let order = [seed];
      while (order.length < n) {
        const now = total(order, cost, dwell);
        let pick = -1, top = -1;
        for (let j = 0; j < expected.length; j++) {
          if (order.includes(j) || order.some(i => near[i][j])) continue;
          let added = Math.min(cost[j][order[0]], cost[order.at(-1)][j]);
          for (let i = 1; i < order.length; i++) added = Math.min(added, cost[order[i - 1]][j] + cost[j][order[i]] - cost[order[i - 1]][order[i]]);
          added += dwell[j];
          if (now + added >= minutes + .5) continue;
          const score = perMinute ? expected[j] / added : expected[j];
          if (score > top) { top = score; pick = j; }
        }
        if (pick < 0) break;
        order = shortest([...order, pick], cost);
      }
      const value = [round(sum(order.map(i => expected[i])), 6), -total(order, cost, dwell)];
      if (!best || value[0] > bestValue[0] || (value[0] === bestValue[0] && value[1] > bestValue[1])) { best = order; bestValue = value; }
    }
    return best;
  }

  // Types as the server reads them: whole numbers may come as text.
  const whole = v => { const n = typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v) ? +v : typeof v === 'boolean' ? +v : v; return Number.isInteger(n) ? n : fail(422); };
  const text = v => typeof v === 'string' ? v : fail(422);
  const object = v => v && typeof v === 'object' && !Array.isArray(v) ? v : fail(422);

  async function plan(body) {
    const q = { h: 1, hood: 'All', start: '20:00', minutes: 120, stops: 5, cells: null, dwell: null, ...object(body) };
    const crime = text(q.crime), h = whole(q.h), start = text(q.start), minutes = whole(q.minutes), stops = whole(q.stops);
    let hood = text(q.hood);
    const cells = q.cells === null ? [] : Array.isArray(q.cells) ? q.cells.map(whole) : fail(422);
    const fixed = q.dwell === null ? {} : Object.fromEntries(Object.entries(object(q.dwell)).map(([c, m]) => [whole(c), whole(m)]));

    const [meta, geo, s] = await Promise.all(['meta', 'geo', 'streets'].map(load));
    const { MIN_DWELL, MAX_DWELL, MAX_STOPS, MINUTES, CANDIDATES, SEEDS, DRIVE_FACTOR, SUGGESTION } = s.limits;
    if (!meta.crimes.includes(crime)) fail(422, `Crime desconhecido: ${repr(crime)}. Opções: ${meta.crimes.join(', ')}`);
    if (h < 1 || h > meta.future.length) fail(422, `h deve ser um número inteiro de 1 a ${meta.future.length}`);
    if (hood !== 'All' && !meta.hoods.includes(hood)) fail(422, `Bairro desconhecido: ${repr(hood)}`);
    const time = /^(\d{1,2}):([0-5]\d)$/.exec(start);
    if (!time || +time[1] > 23) fail(422, 'O início deve ser um horário de 00:00 a 23:59');
    if (minutes < MINUTES[0] || minutes > MINUTES[1]) fail(422, `A duração deve ser um número inteiro de minutos, de ${MINUTES[0]} a ${MINUTES[1]}`);
    if (Object.values(fixed).some(m => m < MIN_DWELL || m > MAX_DWELL)) fail(422, `A permanência deve ser em minutos inteiros, de ${MIN_DWELL} a ${MAX_DWELL}`);

    const values = (await load(crime)).expected[h - 1], hoodOf = geo.cells.features.map(f => f.properties.hood), notes = [];
    let pool;
    if (cells.length) {
      if (cells.some(c => c < 0 || c >= values.length)) fail(422, `Célula desconhecida. As células vão de 0 a ${values.length - 1}`);
      const wanted = [...new Set(cells)];
      if (wanted.length > MAX_STOPS) fail(422, `Uma rota tem no máximo ${MAX_STOPS} paradas`);
      pool = wanted.filter(c => c in s.stops);
      if (pool.length < wanted.length) notes.push(`Fora da rota, sem rua para parar: células ${wanted.filter(c => !(c in s.stops)).join(', ')}.`);
    } else {
      if (stops < 2 || stops > MAX_STOPS) fail(422, `O número de paradas deve ser um inteiro de 2 a ${MAX_STOPS}`);
      pool = values.map((_, c) => c).sort((a, b) => values[b] - values[a] || a - b)
        .filter(c => (hood === 'All' || hoodOf[c] === hood) && c in s.stops).slice(0, CANDIDATES);
    }
    if (!pool.length) fail(422, 'Não há rua para parar na área escolhida');

    graph ??= prepare(s);
    const expected = pool.map(c => values[c]), most = Math.max(...expected, 1e-9), at = pool.map(c => s.stops[c]);
    const dwell = pool.map((c, i) => fixed[c] ?? even(MIN_DWELL + (MAX_DWELL - MIN_DWELL) * expected[i] / most));
    const paths = at.map(a => dijkstra(graph, a, at));
    const wholeTime = paths.map(p => at.map(b => Math.ceil(p.best[b] - 1e-9) || 0));  // timetable: whole minutes, rounded up
    const cost = paths.map((p, i) => at.map((b, j) => wholeTime[i][j] + p.best[b] * 1e-6));  // exact time breaks ties
    const near = pool.map(a => pool.map(b => s.near[a].includes(b)));

    let order;
    if (cells.length) {
      order = shortest(pool.map((_, i) => i), cost);
      const dropped = [];
      while (total(order, cost, dwell) >= minutes + .5) {
        const out = order.reduce((a, b) => expected[b] < expected[a] ? b : a);
        dropped.push(out);
        order = shortest(order.filter(i => i !== out), cost);
      }
      if (dropped.length) notes.push(`Nem tudo cabe em ${minutes} minutos. Fora da rota, das menores previsões para as maiores: células ${dropped.map(i => pool[i]).join(', ')}.`);
      if (order.some(i => order.some(j => near[i][j]))) notes.push('Algumas das células escolhidas são vizinhas, por isso as paradas cobrem em parte a mesma área.');
      const hoods = new Set(order.map(i => hoodOf[pool[i]]));
      hood = hoods.size === 1 ? [...hoods][0] : 'All';
    } else {
      order = choose(expected, dwell, cost, near, minutes, stops, SEEDS);
      if (order.length < stops) {
        const free = pool.some((_, j) => !order.includes(j) && !order.some(i => near[i][j]));
        notes.push(`${order.length} das ${stops} paradas pedidas: ${free ? `mais paradas não cabem em ${minutes} minutos` : 'as outras células daqui são vizinhas destas'}.`);
      }
    }

    const begin = 60 * +time[1] + +time[2], outStops = [], legs = [];
    let now = begin;
    order.forEach((i, k) => {
      if (k) {
        const a = order[k - 1], [km, line] = leg(s, paths[a], at[a], at[i]);
        legs.push({ from: k, to: k + 1, minutes: wholeTime[a][i], km: round(km, 2), line });
        now += wholeTime[a][i];
      }
      const [lon, lat] = s.nodes[at[i]];
      outStops.push({ n: k + 1, cell: pool[i], hood: hoodOf[pool[i]], lat: lat / 1e6, lon: lon / 1e6,
        arrive: clock(now), leave: clock(now + dwell[i]), dwell: dwell[i], expected: round(expected[i], 2) });
      now += dwell[i];
    });
    notes.push(SUGGESTION,
      'As previsões são semanais, por isso a rota não sabe quais dias ou horários têm mais risco.',
      `As paradas duram de ${MIN_DWELL} a ${MAX_DWELL} minutos, mais tempo onde se esperam mais ocorrências em relação às outras células consideradas para a rota.`,
      'Os registros também refletem onde a polícia já patrulha; patrulhar as áreas previstas pode reforçar as previsões seguintes.',
      'O tempo para chegar à primeira parada não é contado.',
      `Os tempos de condução são os do limite de velocidade das vias, multiplicados por ${String(DRIVE_FACTOR).replace('.', ',')} por causa de semáforos e conversões. Esse fator é uma suposição, não uma medida, e o trânsito do momento não é considerado.`);
    if (h > 1) notes.push(`A precisão só foi medida uma semana à frente, não em t+${h}.`);
    const id = [...crypto.getRandomValues(new Uint8Array(4))].map(b => b.toString(16).padStart(2, '0')).join('');
    return { id, crime, week: meta.future[h - 1], horizon: `t+${h}`, hood, start: clock(begin), end: clock(now), minutes: now - begin,
      travel_minutes: sum(legs.map(l => l.minutes)), km: round(exactSum(legs.map(l => l.km)), 1), stops: outStops, legs, notes };
  }

  // ---------- the other endpoints ----------
  async function recorded(body) {
    const found = (await load('replies')).filter(r => r.question === body.text && r.crime === body.crime);
    const r = found.find(r => r.h === body.h) ?? found[0];
    if (!r) fail(404, 'Esta página não tem assistente ao vivo, só respostas gravadas. Escolha uma das perguntas da lista.');
    return { text: r.text, cells: r.cells, sources: r.sources, route: r.route };
  }

  async function get(name, params) {
    if (['meta', 'geo', 'basemap'].includes(name)) return load(name);
    if (!['layer', 'series', 'profile', 'explain'].includes(name)) fail(404, 'Not Found');
    const meta = await load('meta'), crime = params.get('crime');
    if (!meta.crimes.includes(crime)) fail(422);
    if (name === 'explain') {
      const { first, predictions, ...d } = await load('explain-' + crime), geo = await load('geo');
      const cell = params.has('cell') ? whole(params.get('cell')) : first;
      if (!(cell in predictions)) fail(404, 'Célula desconhecida');
      return { ...d, cell, hood: geo.cells.features[cell].properties.hood, prediction: predictions[cell] };
    }
    const d = await load(crime);
    if (name === 'series') return d.series;
    if (name === 'profile') return Object.hasOwn(d.profile, params.get('hood') ?? 'All') ? d.profile[params.get('hood') ?? 'All'] : fail(404, 'Bairro desconhecido');
    const kind = params.get('kind') ?? 'forecast', h = whole(params.get('h') ?? 1);
    if (!Object.hasOwn(d.layer, kind) || h < 1 || h > meta.future.length) fail(422);
    return d.layer[kind][h - 1] ?? d.layer[kind][0];
  }

  return async (path, options = {}) => {
    const [name, query] = path.split('?'), posts = { patrol: plan, assistant: recorded }[name], post = options.method === 'POST';
    if (!!posts !== post) fail(name in { meta: 1, geo: 1, basemap: 1, layer: 1, series: 1, profile: 1, explain: 1 } || posts ? 405 : 404);
    if (!post) return get(name, new URLSearchParams(query));
    let body;
    try { body = JSON.parse(options.body); } catch { fail(422); }
    return posts(object(body));
  };
};

const cities = {};
window.localApi = async (path, options) => {
  const city = new URLSearchParams(path.split('?')[1]).get('city') ?? PREDSPOT_STATIC[0];
  if (!PREDSPOT_STATIC.includes(city)) throw Object.assign(Error('Cidade desconhecida'), { status: 404 });
  return (cities[city] ??= open(city))(path, options);
};
})();
