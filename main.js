// main.js — shared by every page: nav, theme, GSAP reveals, and the 3D product viewers (three.js).
// The drone page's flight map lives in mission.js and is loaded only there.

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

document.getElementById('year').textContent = new Date().getFullYear();

/* ------------------------------------------------------------------ page UI */

const nav = document.querySelector('.nav');
const progressBar = document.getElementById('scroll-progress');

function readScroll() {
  const y = scrollY;
  const docH = document.documentElement.scrollHeight - innerHeight;
  progressBar.style.transform = `scaleX(${docH > 0 ? y / docH : 0})`;
  nav.classList.toggle('scrolled', y > 40);
}
addEventListener('scroll', readScroll, { passive: true });
addEventListener('resize', readScroll);
readScroll();

// Nav: links to other pages are current when that page is open; in-page links (#id) while their section is in view.
const navLinks = [...document.querySelectorAll('.nav-links a')];
const page = location.pathname.split('/').pop().replace(/\.html$/, '') || 'index';
navLinks.forEach((a) => {
  const target = a.getAttribute('href').replace(/^\.\//, '').replace(/\.html$/, '');
  if (target === page) a.setAttribute('aria-current', 'page');
});
const inPage = navLinks.filter((a) => a.getAttribute('href').startsWith('#'));
const sectionObserver = new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    if (!e.isIntersecting) return;
    inPage.forEach((a) => a.setAttribute('aria-current', String(a.getAttribute('href') === '#' + e.target.id)));
  });
}, { rootMargin: '-45% 0px -50% 0px' });
inPage.forEach((a) => { const s = document.querySelector(a.getAttribute('href')); if (s) sectionObserver.observe(s); });

/* ------------------------------------------------------------------ theme */

// Effective theme: the visitor's pick (data-theme) or else the system setting.
const systemLight = matchMedia('(prefers-color-scheme: light)');
const isLight = () => (document.documentElement.dataset.theme || (systemLight.matches ? 'light' : 'dark')) === 'light';
const themeButton = document.querySelector('.theme-toggle');
export const themeListeners = [];

function applyTheme() {
  const light = isLight();
  themeButton.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
  themeListeners.forEach((fn) => fn(light));
}
themeButton.addEventListener('click', () => {
  const next = isLight() ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* storage blocked: theme lasts this visit */ }
  applyTheme();
});
systemLight.addEventListener('change', applyTheme);
applyTheme();

/* ------------------------------------------------------------------ GSAP */

const { gsap, ScrollTrigger } = window;
if (gsap && ScrollTrigger && !reduceMotion) {
  window.motionReady = true;
  gsap.registerPlugin(ScrollTrigger);

  // Hero title: words rise out of a mask.
  const title = document.querySelector('[data-split]');
  if (title) {
    title.setAttribute('aria-label', title.textContent.trim());
    title.innerHTML = title.textContent.trim().split(/\s+/)
      .map((w) => `<span class="word" aria-hidden="true"><span>${w}</span></span>`).join(' ');
    gsap.from('.hero-title .word > span', { yPercent: 115, duration: 1.1, ease: 'power4.out', stagger: 0.07, delay: 0.15 });
  }
  gsap.fromTo('[data-fade]', { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 1, ease: 'power3.out', stagger: 0.12, delay: 0.55 });

  ScrollTrigger.batch('[data-reveal]', {
    start: 'top 86%',
    once: true,
    onEnter: (els) => gsap.fromTo(els, { opacity: 0, y: 28 }, { opacity: 1, y: 0, duration: 0.9, ease: 'power3.out', stagger: 0.09 }),
  });
} else {
  document.documentElement.classList.remove('js');
}

/* ------------------------------------------------------------------ flight map (drone page) */

const mission = document.querySelector('section.mission');
// Fetch the 0.7 MB flight log only when the map is about to scroll in, so it doesn't compete with the hero model.
if (mission) new IntersectionObserver((entries, io) => {
  if (!entries[0].isIntersecting) return;
  io.disconnect();
  import('./mission.js?v=3').then((m) => m.initMission(mission, themeListeners, isLight)).catch((err) => { mission.classList.add('no-map'); console.warn('[StateQ] flight map unavailable:', err); });
}, { rootMargin: '50% 0px' }).observe(mission);

/* ------------------------------------------------------------------ 3D product viewers */

// Load a Draco-compressed .glb. The decoder runs in one worker that is shut down once the model is in,
// so no threads stay alive after loading.
async function loadGLB(url) {
  const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/DRACOLoader.js'),
  ]);
  const draco = new DRACOLoader().setDecoderPath('./assets/vendor/three/examples/jsm/libs/draco/gltf/').setWorkerLimit(1);
  try {
    return await new GLTFLoader().setDRACOLoader(draco).loadAsync(url);
  } finally {
    draco.dispose();
  }
}

// Per-model setup. Both files are in metres; drone.glb is CAD z-up, rover.glb is already y-up.
const MODELS = {
  drone: {
    url: './assets/models/drone.glb?v=8', // ~1 MB
    prep(T, model, renderer) {
      model.rotation.x = Math.PI; // CAD up is +z: turn the y-up export right side up
      // Normals are baked into the file (creased at 30 deg), so nothing heavy runs here.
      model.traverse((o) => { if (o.isMesh) o.material.side = T.DoubleSide; });
      carbonFibre(T, model, renderer.capabilities.getMaxAnisotropy());
    },
    yaw: -1.3, view: [0.4, 1.65],
  },
  rover: {
    url: './assets/models/rover.glb?v=2', // ~0.4 MB, built by _tools/qbot_to_glb.py
    prep(T, model) { model.traverse((o) => { if (o.isMesh) o.material.side = T.DoubleSide; }); },
    yaw: -0.7, view: [0.55, 1.5],
  },
};

// Loaded only when the viewer approaches the viewport.
async function initViewer(canvas) {
  const cfg = MODELS[canvas.dataset.model];
  const T = await import('three');
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = T.NeutralToneMapping; // keeps material colours true; ACES shifts and washes them
  renderer.toneMappingExposure = 1.0;
  const scene = new T.Scene();
  // Soft studio light from the environment, plus a key and a rim light for shape.
  scene.environment = new T.PMREMGenerator(renderer).fromScene(studio(T), 0.02).texture;
  scene.environmentIntensity = 0.9;
  const key = new T.DirectionalLight(0xffffff, 2.2);
  key.position.set(2, 4, 3);
  const rim = new T.DirectionalLight(0x9fd0ff, 1.4);
  rim.position.set(-3, 2, -4);
  scene.add(key, rim, new T.HemisphereLight(0xdfe8f2, 0x20242a, 0.6));
  const camera = new T.PerspectiveCamera(28, 1, 0.01, 50);

  const model = (await loadGLB(cfg.url)).scene;
  cfg.prep(T, model, renderer);
  const box = new T.Box3().setFromObject(model);
  const size = box.getSize(new T.Vector3()).length();
  model.position.sub(box.getCenter(new T.Vector3()));
  const pivot = new T.Group();
  pivot.add(model);
  scene.add(pivot);

  // Soft contact shadow under the model.
  const shadowTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.35)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    return new T.CanvasTexture(c);
  })();
  const shadow = new T.Mesh(new T.PlaneGeometry(size * 0.8, size * 0.8), new T.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -box.getSize(new T.Vector3()).y / 2 - size * 0.06;
  scene.add(shadow);

  function resize() {
    const r = canvas.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
    camera.position.set(0, size * cfg.view[0], size * cfg.view[1]);
    camera.lookAt(0, -size * 0.04, 0);
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();

  // Free rotation: drag horizontally to yaw, vertically to pitch; the model rolls as it turns, like a
  // trackball. Shift+drag horizontally rolls directly. Double-click returns it to level.
  const home = new T.Quaternion().setFromEuler(new T.Euler(0, cfg.yaw, 0, 'YXZ'));
  pivot.quaternion.copy(home);
  const spin = new T.Vector3();            // angular velocity (rad/frame), world axes
  const tmpQ = new T.Quaternion();
  const up = new T.Vector3(0, 1, 0), right = new T.Vector3(1, 0, 0), fwd = new T.Vector3(0, 0, 1);
  let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0, onScreen = true, homing = false, idle = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true; homing = false; lastX = downX = e.clientX; lastY = downY = e.clientY; canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = (e.clientX - lastX) * 0.006, dy = (e.clientY - lastY) * 0.006;
    lastX = e.clientX; lastY = e.clientY;
    spin.set(dy, e.shiftKey ? 0 : dx, e.shiftKey ? -dx : 0); // pitch about screen-x, yaw about up, roll about view axis
    applySpin();
  });
  let lastTap = 0;
  const endDrag = (e) => {
    dragging = false; idle = 0;
    // Double-tap to level on touch screens (dblclick isn't reliable there).
    // Only a real tap counts: drags, flicks and page scrolls (pointercancel) don't.
    if (e.type === 'pointerup' && e.pointerType === 'touch' && Math.hypot(e.clientX - downX, e.clientY - downY) < 10) {
      const now = performance.now();
      if (now - lastTap < 320) { homing = true; spin.set(0, 0, 0); }
      lastTap = now;
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dblclick', () => { homing = true; spin.set(0, 0, 0); });
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; }).observe(canvas);

  function applySpin() {
    if (spin.y) pivot.quaternion.premultiply(tmpQ.setFromAxisAngle(up, spin.y));
    if (spin.x) pivot.quaternion.premultiply(tmpQ.setFromAxisAngle(right, spin.x));
    if (spin.z) pivot.quaternion.premultiply(tmpQ.setFromAxisAngle(fwd, spin.z));
    pivot.quaternion.normalize();
  }

  // Live attitude readout next to this viewer, if the page has one.
  const scope = canvas.closest('section');
  const att = { roll: scope.querySelector('[data-att="roll"]'), pitch: scope.querySelector('[data-att="pitch"]'), yaw: scope.querySelector('[data-att="yaw"]') };
  const eul = new T.Euler();
  const lastAtt = {};
  const deg = (r) => { const d = Math.round(T.MathUtils.radToDeg(r)); return (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d) + '°'; };

  canvas.classList.add('ready');
  (function frame() {
    requestAnimationFrame(frame);
    if (!onScreen || document.hidden) return;
    if (homing) {
      pivot.quaternion.slerp(home, 0.12);
      if (pivot.quaternion.angleTo(home) < 0.002) { pivot.quaternion.copy(home); homing = false; }
    } else if (!dragging) {
      spin.multiplyScalar(0.9); // inertia after release
      if (!reduceMotion && ++idle > 90) spin.y += (0.0035 - spin.y) * 0.05; // ease back into a slow spin
      applySpin();
    }
    eul.setFromQuaternion(pivot.quaternion, 'YXZ');
    const vals = { roll: deg(eul.z), pitch: deg(eul.x), yaw: deg(((eul.y % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) };
    for (const k in vals) if (att[k] && vals[k] !== lastAtt[k]) { att[k].textContent = vals[k]; lastAtt[k] = vals[k]; }
    renderer.render(scene, camera);
  })();
}

// 2x2 twill carbon weave, drawn on a canvas (no image to download). Each tow gets a light band
// across its middle, so the weave catches the light like the real resin-coated cloth.
function weaveTexture(T) {
  const N = 8, S = 32, c = document.createElement('canvas');
  c.width = c.height = N * S;
  const g = c.getContext('2d');
  g.fillStyle = '#0b0c0e';
  g.fillRect(0, 0, N * S, N * S);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const across = (i + j) % 4 < 2; // twill: the over/under pattern steps one tow per row
    const x = i * S, y = j * S;
    const grad = across ? g.createLinearGradient(x, y, x, y + S) : g.createLinearGradient(x, y, x + S, y);
    grad.addColorStop(0, '#0f1012'); grad.addColorStop(0.5, '#2e3136'); grad.addColorStop(1, '#0f1012');
    g.fillStyle = grad;
    g.fillRect(x + 1, y + 1, S - 2, S - 2);
  }
  const tex = new T.CanvasTexture(c);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

// The CAD meshes have no UVs: project the weave along each vertex's main normal axis (box mapping).
// Fine for flat plates and arms, which is where the carbon is.
function carbonFibre(T, model, anisotropy) {
  const CARBON = new Set(['Carbon_Fiber_-_Plain', 'Opaque(63,63,63)']);
  const TILE = 0.02; // metres per weave repeat (8 tows), a little coarser than real so it reads on screen
  const map = weaveTexture(T);
  map.anisotropy = anisotropy;
  model.traverse((o) => {
    if (!o.isMesh || !CARBON.has(o.material.name)) return;
    const pos = o.geometry.attributes.position, nrm = o.geometry.attributes.normal;
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const ax = Math.abs(nrm.getX(i)), ay = Math.abs(nrm.getY(i)), az = Math.abs(nrm.getZ(i));
      const [u, v] = ay >= ax && ay >= az ? [pos.getX(i), pos.getZ(i)] : ax >= az ? [pos.getZ(i), pos.getY(i)] : [pos.getX(i), pos.getY(i)];
      uv[i * 2] = u / TILE; uv[i * 2 + 1] = v / TILE;
    }
    o.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
    o.material = o.material.clone();
    Object.assign(o.material, { map, bumpMap: map, bumpScale: 1.2, roughness: 0.38 });
    o.material.color.set(0xffffff);
    o.material.needsUpdate = true;
  });
}

// Photo-studio lighting for reflections: a dark room with a big overhead softbox and two strip lights.
// Emissive values above 1 are kept by PMREM, so metal and clear-coat pick up crisp, bright highlights.
function studio(T) {
  const room = new T.Scene();
  room.add(new T.Mesh(new T.BoxGeometry(12, 8, 12), new T.MeshBasicMaterial({ color: 0x141619, side: T.BackSide })));
  const panel = (w, h, power, x, y, z) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color().setScalar(power), side: T.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  panel(5, 5, 6, 0, 3.9, 0);     // overhead softbox
  panel(1, 5, 9, -5.9, 1, 2);    // left strip
  panel(1, 5, 5, 5.9, 1, -3);    // right strip
  panel(6, 1.2, 1.5, 0, 0.5, 5.9); // soft front fill
  return room;
}

document.querySelectorAll('canvas[data-model]').forEach((canvas) => {
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    initViewer(canvas).catch((err) => { canvas.closest('.product-stage')?.classList.add('no-3d'); console.warn('[StateQ] 3D model unavailable:', err); });
  }, { rootMargin: '600px 0px' });
  io.observe(canvas);
});

// Contact form: post to Netlify Forms in place; without JS it posts normally and lands on thanks.html.
document.querySelectorAll('form.contact-form').forEach((form) => {
  const status = form.querySelector('.form-status');
  const button = form.querySelector('button[type="submit"]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    button.disabled = true;
    status.classList.remove('is-error');
    status.textContent = 'Sending…';
    try {
      const res = await fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(new FormData(form)).toString() });
      if (!res.ok) throw new Error(res.status);
      form.reset();
      status.textContent = "Thanks, we've got your message. We reply within two working days.";
    } catch {
      status.classList.add('is-error');
      status.textContent = "Couldn't send it. Please write to info@stateq.in.";
    } finally {
      button.disabled = false;
    }
  });
});
