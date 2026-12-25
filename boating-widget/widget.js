// The spot: change these lines for other waters. LAT and LON are a few miles off the beach.
const PLACE = "Fort Lauderdale", LAT = 26.1, LON = -80.02, ZONE = "America/New_York";
// Fish commonly caught here by month (January first), the likeliest first. General patterns, not a live report or the legal season.
const FISH = [["Sailfish", "Kingfish", "Spanish mackerel"], ["Sailfish", "Kingfish", "Spanish mackerel"], ["Sailfish", "Kingfish", "Spanish mackerel"], ["Mahi-mahi", "Blackfin tuna", "Kingfish"],
  ["Mahi-mahi", "Blackfin tuna", "Kingfish"], ["Mahi-mahi", "Kingfish", "Tarpon"], ["Mahi-mahi", "Yellowtail snapper", "Kingfish"], ["Kingfish", "Yellowtail snapper", "Wahoo"],
  ["Wahoo", "Yellowtail snapper", "Kingfish"], ["Wahoo", "Blackfin tuna", "Mahi-mahi"], ["Sailfish", "Wahoo", "Blackfin tuna"], ["Sailfish", "Kingfish", "Wahoo"]];

const M = Modifier, { Normal, SemiBold, Bold } = FontWeight, middle = Alignment.CenterVertically, HOUR = 3600000;
const K = { ground: ColorProvider("#2046B4", "#132D77"), ink: ColorProvider("#FFFFFF", "#FFFFFF"), soft: ColorProvider("#CED6EF", "#BDC5D9"), box: ColorProvider("#173796", "#0B1F5B"), accent: ColorProvider("#F6DA6F", "#F6DA6F"), onAccent: ColorProvider("#132D77", "#132D77"), track: ColorProvider("#4665C1", "#495D96") };
const edge = ctx => (ctx.width < 150 || ctx.height < 130 ? 16 : 20);
const say = (text, size, weight, color, m = M, more) => Text(String(text), m, { fontSize: size, fontWeight: weight, color, letterSpacing: 0, maxLines: 1, overflow: TextOverflow.Ellipsis, ...(more?.maxLines > 1 && size < 20 ? { lineHeight: size * 1.3 } : {}), ...more });
const heroSize = (value, room, most = 34) => [48, 34, 28].find(s => s <= most && [...String(value)].reduce((w, c) => w + (/[a-z .,:]/.test(c) ? 0.52 : c > "\u2E7F" ? 1 : 0.6), 0) * s <= room * 0.92) ?? 20;
const fits = (room, pitch, ctx) => Math.max(1, Math.floor(room / (pitch * Math.min(ctx.fontScale, 1.2)) + (ctx.fontScale > 1 ? 0.15 : 0)));

// The moon seen from the spot: its hour angle and the sine of its height (a short series, good to a few minutes of time).
const { sin, cos, PI } = Math, turn = x => 2 * PI * (x - Math.floor(x));
function moon(ms) {
  const n = ms / 86400000 - 10957.5, t = n / 36525, L0 = 0.606433 + 1336.855225 * t, l = turn(0.374897 + 1325.55241 * t), s = turn(0.993133 + 99.997361 * t), D = turn(0.827361 + 1236.853086 * t), F = turn(0.259086 + 1342.227825 * t);
  const dL = 22640 * sin(l) - 4586 * sin(l - 2 * D) + 2370 * sin(2 * D) + 769 * sin(2 * l) - 668 * sin(s) - 412 * sin(2 * F) - 212 * sin(2 * l - 2 * D) - 206 * sin(l + s - 2 * D) + 192 * sin(l + 2 * D) - 165 * sin(s - 2 * D) - 125 * sin(D) - 110 * sin(l + s) + 148 * sin(l - s) - 55 * sin(2 * F - 2 * D);
  const S = F + (dL + 412 * sin(2 * F) + 541 * sin(s)) / 206264.8, lon = turn(L0 + dL / 1296000), lat = (18520 * sin(S) - 526 * sin(F - 2 * D)) / 206264.8, e = 0.40909;
  const x = cos(lat) * cos(lon), v = cos(lat) * sin(lon), w = sin(lat), z = sin(e) * v + cos(e) * w;
  const angle = turn((280.46061837 + 360.98564736629 * n + LON) / 360) - Math.atan2(cos(e) * v - sin(e) * w, x), p = LAT * PI / 180;
  return { over: sin(angle), up: sin(p) * z + cos(p) * Math.sqrt(1 - z * z) * cos(angle) - 0.0022 };
}
// Solunar fishing times: 2 hours round the moon overhead or underfoot (major), 1 hour round moonrise and moonset (minor).
function windows(now) {
  const out = [], step = HOUR / 3;
  let at = Math.floor(now / step) * step - 6 * step, a = moon(at);
  for (; at < now + 60 * HOUR; at += step) {
    const b = moon(at + step);
    for (const [k, half] of [["over", HOUR], ["up", HOUR / 2]]) if (a[k] * b[k] <= 0) { const mid = Math.round((at + step * a[k] / (a[k] - b[k])) / 300000) * 300000; out.push({ from: mid - half, to: mid + half, major: k === "over" }); }
    a = b;
  }
  return out.filter(w => w.to > now).sort((p, q) => p.from - q.from).slice(0, 8);
}

async function get(url) { const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }
// Hours as { at (ms), wave (m), wind (knots), gust (knots), dir (degrees) }
async function openMeteo() {
  const q = "?latitude=" + LAT + "&longitude=" + LON + "&forecast_days=4&timeformat=unixtime&timezone=GMT&hourly=";
  const [sea, air] = await Promise.all([get("https://marine-api.open-meteo.com/v1/marine" + q + "wave_height"), get("https://api.open-meteo.com/v1/forecast" + q + "wind_speed_10m,wind_gusts_10m,wind_direction_10m&wind_speed_unit=kn")]);
  const wave = new Map(sea.hourly.time.map((t, i) => [t, sea.hourly.wave_height[i]])), h = air.hourly;
  return h.time.map((t, i) => ({ at: t * 1000, wave: wave.get(t) ?? null, wind: h.wind_speed_10m[i], gust: h.wind_gusts_10m[i], dir: h.wind_direction_10m[i] }));
}
// The backup: the grid of the US National Weather Service, in runs of hours ("2026-12-25T18:00:00+00:00/PT3H").
async function weatherService(now) {
  const point = await get("https://api.weather.gov/points/" + LAT + "," + LON), p = (await get(point.properties.forecastGridData)).properties;
  const runs = f => (f?.values ?? []).map(v => { const [from, long] = v.validTime.split("/"), [, d, h] = /P(?:(\d+)D)?(?:T(\d+)H)?/.exec(long); return { from: Date.parse(from), to: Date.parse(from) + ((+d || 0) * 24 + (+h || 0)) * HOUR, value: v.value }; });
  const [wave, wind, gust, dir] = [p.waveHeight, p.windSpeed, p.windGust, p.windDirection].map(runs), pick = (list, at) => list.find(r => at >= r.from && at < r.to)?.value ?? null, kn = v => (v === null ? null : v / 1.852);
  return Array.from({ length: 72 }, (_, i) => Math.floor(now / HOUR) * HOUR + i * HOUR).map(at => ({ at, wave: pick(wave, at), wind: kn(pick(wind, at)), gust: kn(pick(gust, at)), dir: pick(dir, at) }));
}

// Each lead fish in its own outline and colors, facing left, in a field of 120 x 60. [color, path], the back ones first.
const SHAPES = {
  "Sailfish": [["#5CA8FF", "M33 29C32 15 39 4 49 3C56 2 60 7 66 8C73 10 76 15 81 18C86 22 88 28 88 34Z"], ["#5CA8FF", "M99 36L118 12C112 24 110 30 110 36C110 43 112 50 118 59Z"], ["#5CA8FF", "M40 43L60 58L49 43ZM74 42L86 51L85 39Z"], ["#A9D2FF", "M1 35L26 31C34 25 48 25 60 28C78 31 92 34 104 36C92 40 78 44 60 45C46 46 34 42 26 38Z"], ["#FFFFFF", "M18 36C40 37 80 38 104 36C92 40 78 44 60 45C46 46 34 42 26 38Z"], ["#132D77", "M31 33a2 2 0 1 0 4 0a2 2 0 1 0-4 0"]],
  "Mahi-mahi": [["#4FD3A8", "M15 13C22 1 40 0 56 5C74 10 90 18 100 28L60 22Z"], ["#4FD3A8", "M98 29L118 5C112 18 110 24 110 29C110 35 112 42 118 55Z"], ["#4FD3A8", "M54 42C70 42 86 37 98 30C92 43 74 51 54 42Z"], ["#F6DA6F", "M7 30C6 15 13 8 25 9C50 11 82 22 103 29C84 38 56 47 30 47C15 47 8 41 7 30Z"], ["#4FD3A8", "M31 32L49 36L33 42Z"], ["#132D77", "M15 28a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0"]],
  "Kingfish": [["#8FA9D6", "M30 23L35 15L56 23ZM60 24L69 11L73 26ZM62 39L72 51L74 38ZM77 26L82 21L83 27ZM85 27L90 23L91 29ZM78 38L83 42L84 36ZM86 36L91 40L92 34Z"], ["#8FA9D6", "M101 31L119 8C112 20 110 26 110 31C110 37 112 43 119 55Z"], ["#B9CBEA", "M3 32C16 23 34 20 52 21C74 22 92 28 106 31C92 35 74 41 52 42C34 42 16 38 3 32Z"], ["#FFFFFF", "M3 32C30 34 80 34 106 31C92 35 74 41 52 42C34 42 16 38 3 32Z"], ["#132D77", "M15 29.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0"]],
  "Wahoo": [["#6FA6E8", "M28 25L31 15L66 19L67 26ZM70 26L77 15L80 28ZM70 39L78 49L80 37Z"], ["#6FA6E8", "M102 32L116 11C111 23 110 28 110 32C110 37 111 42 116 54Z"], ["#DCEBFF", "M1 33L17 28C32 22 48 22 62 24C80 26 94 30 107 32C94 36 80 40 62 41C44 43 26 41 14 37Z"], ["#2F62B8", "M31 25L35 24L33 38L29 38ZM41 24L45 24L43 39L39 39ZM51 24L55 24L53 39L49 39ZM61 25L65 25L63 38L59 38ZM71 27L75 27L73 37L69 37ZM81 28L85 29L83 36L79 36Z"], ["#132D77", "M18 31a2 2 0 1 0 4 0a2 2 0 1 0-4 0"]],
};
const fishOf = (name, w) => Canvas(M.size(w, w / 2), { viewport: [120, 60] }, d => (SHAPES[name] ?? SHAPES.Kingfish).forEach(([color, p]) => d.drawPath({ path: Path(p), color })));

widget = {
  initialState: { hours: null, loaded: 0 },
  refreshMinutes: 60,
  leftOut: { small: ["refresh"] },
  actions: { async refresh(ctx) { await widget.load(ctx); } },
  async load(ctx) {
    let hours;
    try { hours = await openMeteo(); if (!hours.some(h => h.wave !== null)) throw new Error("no waves"); } catch (e) { hours = await weatherService(ctx.now); }
    ctx.state.hours = hours.filter(h => h.at > ctx.now - 2 * HOUR);
    ctx.state.loaded = ctx.now;
  },
  timeline(ctx) { // each hour, and where a fishing time starts or ends
    const next = Math.floor(ctx.now / HOUR) * HOUR, times = new Set(Array.from({ length: 6 }, (_, i) => next + (i + 1) * HOUR));
    for (const w of windows(ctx.now).slice(0, 3)) for (const t of [w.from, w.to]) if (t > ctx.now && t < ctx.now + 12 * HOUR) times.add(t);
    return [...times].sort((a, b) => a - b).map(at => ({ at, state: {} }));
  },
  lockScreen: {
    circular: ctx => { const v = view(ctx); return Box(M.fillMaxSize().padding(10).semantics({ contentDescription: "Waves " + v.wave }), { contentAlignment: Alignment.Center }, Column({ horizontalAlignment: Alignment.CenterHorizontally }, say(v.waveN, 18, Bold, Color.White), say(v.unit + " sea", 11, Normal, Color.White))); },
    rectangular: ctx => { const v = view(ctx); return Column(M.fillMaxSize().padding({ start: 24, end: 20 }), { verticalArrangement: Arrangement.Center }, say((v.waveN === "–" ? "" : "Waves ") + v.wave, ctx.width < 150 ? 12 : 14, Bold, Color.White), say("Wind " + v.wind, 12, Normal, Color.White), ctx.width < 150 ? null : say("Fish " + v.when, 12, Normal, Color.White)); },
  },
  render(ctx) {
    const W = ctx.width, H = ctx.height, f = ctx.size, E = edge(ctx), fs = ctx.fontScale, v = view(ctx), room = W - 2 * E, fish = w => fishOf(v.fish[0], w);
    const root = (...kids) => Surface({ color: K.ground, contentColor: K.ink }, Column(M.fillMaxSize().padding(E), kids));
    const head = (space, m = M, flat = false, bare = false) => Column(m, { verticalArrangement: Arrangement.spacedBy(flat ? 0 : 2) }, bare ? null : say("Waves", flat ? 13 : 15, Normal, K.soft), say(v.wave, heroSize(v.wave, space, flat ? 28 : 34), Bold, K.ink), say("Wind " + v.wind, flat || space < 130 ? 13 : 15, SemiBold, K.ink));
    const cramped = room < 130, top = Row(M.fillMaxWidth(), { verticalAlignment: middle }, say(cramped ? "Waves" : v.old || PLACE, 15, Normal, K.soft, M.weight(1)), IconButton(M.size(20).requiredSize(32), { onClick: action("refresh") }, Icon("arrowClockwise", M.size(20), { tint: K.accent, contentDescription: "Refresh" })));
    const next = v.live ? "Fishing now" : "Next fishing", kind = say(v.fish[0], 13, SemiBold, K.ink, M, { maxLines: 2 });
    const bite = (m = M) => Column(m, { verticalArrangement: Arrangement.spacedBy(4) }, say(next, 13, Normal, K.soft), say(v.when, 15, Bold, K.accent, M, { maxLines: 2 }), kind);

    if (f === "small") {
      if (W < 170 || H < 196) return root(head(room), Spacer(M.weight(1)),
        say("Fish " + v.when, 13, Bold, K.accent, M, { maxLines: 2 }), Spacer(M.height(4)), Row({ verticalAlignment: middle, horizontalArrangement: Arrangement.spacedBy(6) }, fish(W < 150 && v.fish[0].length > 8 ? 24 : W < 170 ? 30 : H < 180 ? 40 : 56), say(v.fish[0], 13, SemiBold, K.ink)));
      return root(head(room), Spacer(M.weight(1)), say(next, 13, Normal, K.soft), Spacer(M.height(4)), say(v.when, 15, Bold, K.accent), Row(M.fillMaxWidth(), { verticalAlignment: Alignment.Bottom, horizontalArrangement: Arrangement.spacedBy(8) }, Box(M.weight(1), kind), fish(72)));
    }
    if (f === "wide" && H < 160) return Surface({ color: K.ground, contentColor: K.ink }, Row(M.fillMaxSize().padding(E), { verticalAlignment: middle, horizontalArrangement: Arrangement.spacedBy(12) }, head(room / 2 - 12, M.weight(1), true), bite(M.weight(1)), W < 330 ? null : fish(84)));
    if (f === "wide") return root(top, Spacer(M.height(H < 175 ? 4 : 8)), Row(M.weight(1).fillMaxWidth(), { horizontalArrangement: Arrangement.spacedBy(12) },
      head((room - 12) * 0.47, M.weight(1), H < 175),
      Column(M.weight(1.15).fillMaxHeight().background(K.box, RoundedCornerShape(16)).padding({ horizontal: 12, vertical: H < 175 ? 4 : 8 }), { verticalArrangement: Arrangement.SpaceBetween }, H < 200 ? null : fish(W < 300 ? 64 : 100), bite())));

    const tall = f === "tall", high = H >= 560, chartH = high ? 72 : 40, chart = (title, key, scale) => { const data = v.ahead.map((h, i) => ({ x: i, y: (h[key] ?? 0) * scale })); return [say(title, 13, Normal, K.soft), Spacer(M.height(4)), Chart(M.fillMaxWidth().height(chartH), { type: "area", data, color: K.accent, smooth: true, xAxis: false, yAxis: false, legend: false, domain: [0, Math.max(1, ...data.map(p => p.y)) * 1.1], lineWidth: 2, fill: { from: 0.3, to: 0.1 } }), Spacer(M.height(8))]; };
    const charts = !tall && v.ahead.length > 3 && H >= 400 ? [chart("Waves, next 24 hours (" + v.unit + ")", "wave", v.scale), high ? chart("Wind, next 24 hours (knots)", "wind", 1) : null] : [];
    const used = 2 * E + 28 + 82 * fs + 8 + (tall ? 52 + 22 * fs : 42 * fs) + charts.filter(Boolean).length * (chartH + 12 + 16 * fs), k = Math.min(v.list.length, fits(H - used, tall ? 46 : 36, ctx));
    const rows = LazyColumn(M.weight(1), items(v.list, { key: w => String(w.from) }, w => { const ink = w === v.list[0] ? K.accent : K.ink, size = w.major ? "Major" : "Minor";
      return Row(M.fillMaxWidth().fillParentMaxHeight(1 / k), { verticalAlignment: middle }, tall ? Column(M.weight(1), { verticalArrangement: Arrangement.spacedBy(4) }, say(w.title, 13, SemiBold, ink), say(size + (w.wave ? " · " + w.wave : ""), 13, Normal, K.soft))
        : [say(w.title, 15, SemiBold, ink, M.weight(1)), W < 260 * fs ? null : say(size, 15, Normal, K.soft, M.width(56 * fs)), W < 350 * fs || !w.wind ? null : say(w.wind, 15, Normal, K.soft, M.width(84 * fs)), w.wave ? say(w.wave, 15, SemiBold, ink, M.width(52 * fs), { textAlign: TextAlign.End }) : null]); }));
    return root(top, Spacer(M.height(8)), Row(M.fillMaxWidth(), { verticalAlignment: middle }, head(tall ? room : room - 124, M.weight(1), false, cramped), tall ? null : fish(120)), Spacer(M.height(8)), charts,
      tall ? Row(M.fillMaxWidth(), { verticalAlignment: middle, horizontalArrangement: Arrangement.spacedBy(8) }, fish(room < 110 ? 36 : 72), Box(M.weight(1), kind)) : null, tall ? Spacer(M.height(12)) : null,
      say(next, 15, SemiBold, K.ink), tall ? null : say([3, 2, 1].map(n => "Likely: " + v.fish.slice(0, n).join(", ")).find(t => t.length * 6.8 * fs <= room) ?? "Likely: " + v.fish[0], 13, Normal, K.soft, M.padding({ top: 4 })), Spacer(M.height(4)), rows);
  },
};

// All that the pictures show, worked out for ctx.now.
function view(ctx) {
  const now = ctx.now, hours = ctx.state.hours ?? [], metric = ctx.units.system === "metric", unit = metric ? "m" : "ft", scale = metric ? 1 : 3.28084;
  const at = t => hours.find(h => t >= h.at && t < h.at + HOUR), waveOf = h => (h && h.wave !== null ? (h.wave * scale).toFixed(1) : null), windOf = h => (h && h.wind !== null ? Math.round(h.wind) + " kt" + (h.dir === null ? "" : " " + ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(h.dir / 45) % 8]) : null);
  const fmt = (t, o) => new Intl.DateTimeFormat(ctx.locale, { ...o, timeZone: ZONE }).format(new Date(t)), clock = t => fmt(t, ctx.units.hours === 12 ? { hour: "numeric", minute: "2-digit", hour12: true } : { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const day = t => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(t)), here = at(now), n = waveOf(here), age = now - ctx.state.loaded;
  const list = windows(now).map(w => { const h = at(Math.max(now, w.from)), wave = waveOf(h); return { ...w, title: w.from <= now ? "to " + clock(w.to) : (day(w.from) === day(now) ? "" : fmt(w.from, { weekday: "short" }) + " ") + clock(w.from), wave: wave && wave + " " + unit, wind: windOf(h) }; });
  const month = +new Intl.DateTimeFormat("en-US", { month: "numeric", timeZone: ZONE }).format(new Date(now));
  return { unit, scale, waveN: n ?? "–", wave: n ? n + " " + unit : ctx.loadError ? "No data" : "Loading", wind: windOf(here) ?? "soon", list, live: list[0].from <= now, when: list[0].title, fish: FISH[month - 1], ahead: hours.filter(h => h.at > now - HOUR).slice(0, 24), old: ctx.state.loaded && age > 2 * HOUR ? Math.floor(age / HOUR) + "h old" : "" };
}
