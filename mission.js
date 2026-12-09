// mission.js — the drone page's "How it works": a top-down map of a real flight (super_20261007_185820),
// drawn as it was built. Scroll drives the clock: the crew waits at the entrance, the drone flies in, every
// LiDAR point appears at the moment the drone first saw it, and the finished map is what the crew gets back.
// Data: assets/data/cave.points.gz + cave.json (points ordered by discovery time), cave_path*.bin (flight path).

const DATA = './assets/data/';
const clamp01 = (v) => Math.min(1, Math.max(0, v));
// Scroll phases (fractions of the pinned section): waiting, flying + mapping, map delivered.
const FLY0 = 0.18, FLY1 = 0.86;

async function load(name, gz) {
  const res = await fetch(DATA + name);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  return gz ? new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : res.arrayBuffer();
}

export async function initMission(section, themeListeners, isLight) {
  // Old browsers (no DecompressionStream: Safari < 16.4, Firefox < 113): drop the map, show the four steps as a list.
  if (typeof DecompressionStream === 'undefined') { section.classList.add('no-map'); return; }
  const canvas = section.querySelector('.mission-canvas');
  const steps = [...section.querySelectorAll('.step')];
  const hud = Object.fromEntries([...section.querySelectorAll('[data-hud]')].map((el) => [el.dataset.hud, el]));
  const g = canvas.getContext('2d');

  const [meta, deltas, pathBuf, pathTBuf] = await Promise.all([
    load('cave.json').then((b) => JSON.parse(new TextDecoder().decode(b))),
    load('cave.points.gz', true), load('cave_path.bin'), load('cave_path_t.bin'),
  ]);

  // Points: int16 xyz deltas in voxels, z-up, grouped into time buckets, so they are already in discovery order.
  const d = new Int16Array(deltas);
  const N = meta.points, B = meta.buckets.length, vox = meta.voxel_m;
  if (d.length !== N * 3) throw new Error(`cave data size mismatch: ${d.length / 3} vs ${N}`);
  const px = new Float32Array(N), py = new Float32Array(N), pz = new Float32Array(N), pt = new Float32Array(N);
  let x = 0, y = 0, z = 0, k = 0, start = 0;
  for (let j = 0; j < N; j++) {
    x += d[j * 3]; y += d[j * 3 + 1]; z += d[j * 3 + 2];
    while (j >= start + meta.buckets[k]) start += meta.buckets[k++];
    px[j] = x * vox; py[j] = y * vox; pz[j] = z * vox;
    pt[j] = (k + (j - start) / meta.buckets[k]) / B;
  }
  // Path: int16 xyz in cm (same frame as the points), with uint16 normalised times.
  const pr = new Int16Array(pathBuf);
  const path = [];
  for (let j = 0; j < pr.length; j += 3) path.push([pr[j] / 100, pr[j + 1] / 100]);
  const pathT = Array.from(new Uint16Array(pathTBuf), (v) => v / 65535);
  const pathLen = [0];
  for (let j = 1; j < path.length; j++) pathLen.push(pathLen[j - 1] + Math.hypot(path[j][0] - path[j - 1][0], path[j][1] - path[j - 1][1]));

  let zLo = Infinity, zHi = -Infinity, xLo = Infinity, xHi = -Infinity, yLo = Infinity, yHi = -Infinity;
  for (let j = 0; j < N; j++) {
    if (px[j] < xLo) xLo = px[j]; if (px[j] > xHi) xHi = px[j];
    if (py[j] < yLo) yLo = py[j]; if (py[j] > yHi) yHi = py[j];
    if (pz[j] < zLo) zLo = pz[j]; if (pz[j] > zHi) zHi = pz[j];
  }

  // Layout: the map fills the free part of the sticky stage (right of the copy on wide screens, above it on phones).
  let W = 0, H = 0, scale = 1, ox = 0, oy = 0, pix = null, img = null, count = null, zsum = null, fresh = null;
  const toX = (mx) => ox + mx * scale, toY = (my) => oy - my * scale;
  function layout() {
    const r = canvas.getBoundingClientRect();
    // Cap the backing store at ~4 MP: a 4K screen at 2x would need a 130 MB pixel buffer and a slow redraw per frame.
    const dpr = Math.min(devicePixelRatio, 2, Math.sqrt(4e6 / Math.max(1, r.width * r.height)));
    W = canvas.width = Math.round(r.width * dpr); H = canvas.height = Math.round(r.height * dpr);
    const wide = r.width >= 900;
    const area = wide ? { x: W * 0.4, y: H * 0.12, w: W * 0.56, h: H * 0.8 } : { x: W * 0.05, y: H * 0.1, w: W * 0.9, h: H * 0.5 };
    scale = Math.min(area.w / (xHi - xLo), area.h / (yHi - yLo));
    ox = area.x + (area.w - (xHi - xLo) * scale) / 2 - xLo * scale;
    oy = area.y + (area.h - (yHi - yLo) * scale) / 2 + yHi * scale;
    pix = new Int32Array(N);
    for (let j = 0; j < N; j++) {
      const ix = Math.round(toX(px[j])), iy = Math.round(toY(py[j]));
      pix[j] = ix >= 0 && iy >= 0 && ix < W && iy < H ? iy * W + ix : -1;
    }
    img = g.createImageData(W, H);
    count = new Uint16Array(W * H); zsum = new Float32Array(W * H); fresh = new Uint8Array(W * H);
    last = -1;
  }

  let colors;
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const rgb = (v) => { const m = cs.getPropertyValue(v).trim().match(/\w\w/g); return m.map((h) => parseInt(h, 16)); };
    const light = isLight();
    colors = { light, low: light ? [70, 96, 128] : [43, 63, 92], high: light ? [14, 20, 27] : [190, 210, 230],
               accent: rgb('--accent'), drone: rgb('--drone'), bg: cs.getPropertyValue('--bg').trim(), fg: cs.getPropertyValue('--fg').trim(), muted: cs.getPropertyValue('--muted').trim() };
    last = -1;
  }

  // Flight clock (0..1) for a scroll position, and the path index/position at a clock time.
  const clockAt = (p) => clamp01((p - FLY0) / (FLY1 - FLY0));
  function dronePos(t) {
    let j = 1;
    while (j < pathT.length - 1 && pathT[j] < t) j++;
    const f = clamp01((t - pathT[j - 1]) / ((pathT[j] - pathT[j - 1]) || 1));
    return { j, x: path[j - 1][0] + (path[j][0] - path[j - 1][0]) * f, y: path[j - 1][1] + (path[j][1] - path[j - 1][1]) * f,
             dist: pathLen[j - 1] + (pathLen[j] - pathLen[j - 1]) * f };
  }
  // Points are in time order: binary search for how many were seen by time t.
  function seenBy(t) {
    let lo = 0, hi = N;
    while (lo < hi) { const m = (lo + hi) >> 1; if (pt[m] <= t) lo = m + 1; else hi = m; }
    return lo;
  }

  function label(text, x, y, color) {
    g.lineWidth = 4 * (W / canvas.clientWidth); g.strokeStyle = colors.bg; g.lineJoin = 'round';
    g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y);
  }

  let last = -1;
  function draw(p) {
    const t = clockAt(p);
    const key = Math.round(p * 4000);
    if (key === last) return;
    last = key;
    const n = p <= FLY0 ? 0 : seenBy(t);
    const freshFrom = seenBy(t - 0.025); // the last few seconds of scan glow as the "live" view

    // Rasterise the seen points: brightness by density, colour by height, fresh points in the accent colour.
    count.fill(0); zsum.fill(0); fresh.fill(0);
    for (let j = 0; j < n; j++) {
      const q = pix[j]; if (q < 0) continue;
      count[q]++; zsum[q] += pz[j];
      if (j >= freshFrom && p < FLY1) fresh[q] = 1;
    }
    const a = img.data, { low, high, accent } = colors, zr = 1 / (zHi - zLo);
    for (let q = 0, o = 0; q < count.length; q++, o += 4) {
      const c = count[q];
      if (!c) { a[o + 3] = 0; continue; }
      if (fresh[q]) { a[o] = accent[0]; a[o + 1] = accent[1]; a[o + 2] = accent[2]; a[o + 3] = 255; continue; }
      const h = clamp01((zsum[q] / c - zLo) * zr);
      a[o] = low[0] + (high[0] - low[0]) * h; a[o + 1] = low[1] + (high[1] - low[1]) * h; a[o + 2] = low[2] + (high[2] - low[2]) * h;
      // Walls stack many points on one pixel, floor and roof only a few: so walls come out bold, like a floor plan.
      a[o + 3] = Math.min(255, 18 + c * 16);
    }
    g.clearRect(0, 0, W, H);
    g.putImageData(img, 0, 0);

    const s = W / canvas.clientWidth; // device px per CSS px
    const [ex, ey] = [toX(path[0][0]), toY(path[0][1])];
    const drone = dronePos(t);
    const dx = toX(drone.x), dy = toY(drone.y);
    const droneCss = `rgb(${colors.drone.join(' ')})`, accentCss = `rgb(${colors.accent.join(' ')})`;

    // Flight trail so far.
    if (p > FLY0) {
      g.beginPath(); g.moveTo(ex, ey);
      for (let j = 1; j < drone.j; j++) g.lineTo(toX(path[j][0]), toY(path[j][1]));
      g.lineTo(dx, dy);
      g.strokeStyle = droneCss; g.lineWidth = 2.5 * s; g.lineJoin = 'round'; g.stroke();
    }

    // LiDAR rays to a sample of what it is seeing right now.
    if (p > FLY0 && p < FLY1 && n > freshFrom) {
      g.strokeStyle = accentCss; g.lineWidth = 1 * s; g.globalAlpha = 0.22; g.beginPath();
      const stepRay = Math.max(1, Math.floor((n - freshFrom) / 60));
      for (let j = freshFrom; j < n; j += stepRay) { g.moveTo(dx, dy); g.lineTo(toX(px[j]), toY(py[j])); }
      g.stroke(); g.globalAlpha = 1;
    }

    // Entrance and crew.
    g.fillStyle = colors.fg; g.strokeStyle = colors.fg; g.lineWidth = 1.5 * s;
    g.beginPath(); g.arc(ex, ey, 9 * s, 0, Math.PI * 2); g.globalAlpha = 0.5; g.stroke(); g.globalAlpha = 1;
    for (let c = 0; c < 3; c++) { g.beginPath(); g.arc(ex - 26 * s + c * 7 * s, ey + 22 * s, 2.6 * s, 0, Math.PI * 2); g.fill(); }
    g.font = `${11 * s}px 'Geist Mono', monospace`; g.textAlign = 'center';
    label(p < FLY1 ? 'CREW WAITS HERE' : 'CREW REVIEWS THE MAP', ex - 19 * s, ey + 40 * s, colors.fg);

    // The drone.
    if (p > FLY0 && p < 0.999) {
      g.fillStyle = droneCss;
      g.beginPath(); g.arc(dx, dy, 6 * s, 0, Math.PI * 2); g.fill();
      g.strokeStyle = droneCss; g.globalAlpha = 0.35; g.beginPath(); g.arc(dx, dy, 13 * s, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
      label('DRONE', dx, dy - 18 * s, droneCss);
    }

    // Unknown space before the flight.
    if (p <= FLY0) {
      g.font = `${13 * s}px 'Geist Mono', monospace`;
      label('UNMAPPED · NO GPS · NO LINE OF SIGHT', toX((xLo + xHi) / 2), toY((yLo + yHi) / 2), colors.muted);
    }

    // Readout.
    const secs = Math.round(t * meta.duration_s);
    set('time', `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`);
    set('dist', `${Math.round(drone.dist)} m`);
    set('points', n.toLocaleString('en-IN'));
    set('state', p <= FLY0 ? 'Waiting outside' : p < FLY1 ? 'Flying · mapping' : 'Map delivered');

    const active = p <= FLY0 ? 0 : t < 0.35 ? 1 : p < FLY1 ? 2 : 3;
    steps.forEach((el, i) => el.classList.toggle('is-active', i === active));
  }
  const shown = {};
  function set(k, v) { if (hud[k] && shown[k] !== v) { hud[k].textContent = v; shown[k] = v; } }

  function progress() {
    const r = section.getBoundingClientRect();
    return clamp01(-r.top / (r.height - innerHeight));
  }
  let queued = false;
  const tick = () => { queued = false; draw(progress()); };
  const request = () => { if (!queued) { queued = true; requestAnimationFrame(tick); } };

  readColors(); layout();
  themeListeners.push(() => { readColors(); request(); });
  addEventListener('scroll', request, { passive: true });
  addEventListener('resize', () => { layout(); request(); });
  // Fonts change label widths; redraw once they are in.
  document.fonts?.ready.then(request);
  section.classList.add('ready');
  request();
}
