(() => {
  'use strict';

  // ---------- configuration ----------
  const STEP = 30;              // seconds per +/- click
  const MIN_LIMIT = 30;
  const MAX_LIMIT = 3600;
  const DEFAULT_LIMIT = 150;    // 2:30
  const COOKED_TEXT_FONT_SIZE = 38;
  const RUNNING_MESSAGE_INTERVAL = 20_000;
  const RUNNING_MESSAGE_FADE_MS = 250;

  // Phase boundaries as a fraction of the time limit.
  const ALERT_AT = 0.5;         // coffee kicks in: eyes open, posture straightens, sky turns to twilight
  const PANIC_AT = 0.85;        // mug is empty: jitter, bats, dawn creeping in
  const POOF_AT = 1.4;          // seconds after the limit: the sunbeam hits and Dracula turns to dust

  const MESSAGES = {
    calm: [
      'Booting up…', 'Sipping slowly', 'Still loading…', 'Needs more coffee', 'Running on fumes',
      'Yawn-driven development', 'Is it night yet?', 'Waiting for the caffeine', 'Compiling… slowly',
      'Nocturnal standup', 'Low-power mode',
    ],
    alert: [
      'Caffeine acquired', 'Now we are talking', 'Bat-tery charged', 'Eyes wide open', 'Monocle on, focus on',
      'Debugging in the dark', 'Sharp as a fang', 'Fully caffeinated', 'Smooth build',
    ],
    panic: [
      'Mug is empty!', 'Is that the sun?!', 'Dawn is coming!', 'Wrap it up!', 'Sunrise in production',
      'Too much caffeine', 'Hotfix before sunrise!', 'Wings everywhere!',
    ],
  };
  const SUCCESS_MESSAGES = [
    'Back to the coffin!', 'Fang you very much!', 'Merged before dawn!', 'Nailed it!', 'LGTM!',
    'Night saved!', 'Right on time!', 'Sleep tight!', 'Mic drop!',
  ];
  const FAILURE_MESSAGES = [
    'Dust to dust!', 'Sunrise surprise!', 'Crumbled!', 'Fangs for nothing!', 'Burned out!',
    'Out of night!', 'Ashes to ashes!', 'Overslept the standup!',
  ];

  // Sounds are optional: drop the files next to index.html and they are picked up.
  // Missing files are silently ignored. "loop" sounds fade in and out with the phase.
  const SOUND_FILES = {
    sip:     { src: 'sip.mp3' },                                // every time he raises the mug for a sip
    yawn:    { src: 'yawn.mp3' },                               // groggy yawn
    glint:   { src: 'glint.mp3' },                              // monocle glint when he perks up (alert phase starts)
    flutter: { src: 'flutter.mp3', loop: true, volume: 0.6 },   // bat wings, while bats are flying (faster when panicking)
    sunrise: { src: 'sunrise.mp3' },                            // the time limit is reached, the sun rises
    poof:    { src: 'poof.mp3' },                               // Dracula turns to dust
    cough:   { src: 'cough.mp3' },                              // the ash pile coughs in overtime
  };

  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- elements ----------
  const $ = (id) => document.getElementById(id);
  const scene = $('scene');
  const cookedText = $('cookedText');
  const timerEl = $('timer');
  const statusEl = $('status');
  const roundLabel = $('roundLabel');
  const limitValue = $('limitValue');
  const limitDown = $('limitDown');
  const limitUp = $('limitUp');
  const soundToggle = $('soundToggle');
  const startStop = $('startStop');
  const nextBtn = $('next');
  const finishBtn = $('finish');
  const summaryEl = $('summary');

  // ---------- sound (optional files) ----------
  const sounds = {};
  for (const [name, cfg] of Object.entries(SOUND_FILES)) {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.loop = !!cfg.loop;
    const s = { audio, ok: true, level: 0, pending: false, max: cfg.volume ?? 1 };
    audio.addEventListener('error', () => { s.ok = false; });
    audio.src = cfg.src;
    sounds[name] = s;
  }
  let soundEnabled = false;
  let audioUnlocked = false;

  function playOnce(name) {
    const s = sounds[name];
    if (!soundEnabled || !audioUnlocked || !s || !s.ok) return;
    try {
      s.audio.currentTime = 0;
      s.audio.volume = s.max;
      const playback = s.audio.play();
      if (playback) playback.catch(() => { /* missing file or blocked autoplay */ });
    } catch (e) { /* ignore */ }
  }

  // Fades a looping sound towards its wanted state; call every frame.
  function driveLoop(name, want, dt, rate, gain) {
    const s = sounds[name];
    if (!s || !s.ok) return;
    const target = want && soundEnabled && audioUnlocked ? (gain ?? 1) : 0;
    s.level += (target - s.level) * (1 - Math.exp(-dt * 6));
    if (s.level < 0.02 && target === 0) {
      s.level = 0;
      if (!s.audio.paused) s.audio.pause();
      return;
    }
    s.audio.volume = Math.min(1, Math.max(0, s.level * s.max));
    if (rate) s.audio.playbackRate = rate;
    if (s.audio.paused && !s.pending) {
      s.pending = true;
      const playback = s.audio.play();
      if (playback) {
        playback.catch(() => { /* missing file or blocked autoplay */ }).finally(() => { s.pending = false; });
      } else {
        s.pending = false;
      }
    }
  }
  function silenceAll() {
    Object.values(sounds).forEach((s) => { s.level = 0; s.audio.pause(); });
  }

  // ---------- 1-D Perlin (gradient) noise ----------
  function makeNoise(seed) {
    let s = seed >>> 0;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    const g = Array.from({ length: 256 }, () => rnd() * 2 - 1);
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    return (x) => {
      const i = Math.floor(x), f = x - i;
      const a = g[i & 255] * f;
      const b = g[(i + 1) & 255] * (f - 1);
      return 2 * (a + (b - a) * fade(f)); // roughly -1..1
    };
  }
  const noise = makeNoise(20261203);

  // ---------- state ----------
  let limit = DEFAULT_LIMIT;
  try {
    const saved = parseInt(localStorage.getItem('dailyvampire.limit'), 10);
    if (saved >= MIN_LIMIT && saved <= MAX_LIMIT && saved % STEP === 0) limit = saved;
  } catch (e) { /* storage unavailable */ }

  let elapsedMs = 0;
  let running = false;
  let sessionStarted = false;
  let runningMessage = '';
  let nextRunningMessageAt = 0;
  let runningMessageTimeout = null;
  let messagePhase = 'calm';
  let successMessage = '';
  let startedAt = 0;
  let sipClock = 3.5;   // seconds of running time towards the next sip (first sip comes early)
  let yawnClock = 5;    // same for the groggy yawn
  const rounds = [];

  const choose = (options) => options[Math.floor(Math.random() * options.length)];
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const fmt = (sec) => {
    sec = Math.max(0, Math.floor(sec));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  };
  const isOver = () => elapsedMs > 0 && elapsedMs >= limit * 1000;
  const progress = () => (elapsedMs <= 0 ? 0 : elapsedMs / (limit * 1000));
  const phaseOf = (p, over) => (over ? 'dust' : p >= PANIC_AT ? 'panic' : p >= ALERT_AT ? 'alert' : 'calm');

  function fitCookedText() {
    const rect = scene.getBoundingClientRect();
    const viewBox = scene.viewBox.baseVal;
    const scale = Math.min(rect.width / viewBox.width, rect.height / viewBox.height);
    if (!scale) return;

    cookedText.style.fontSize = COOKED_TEXT_FONT_SIZE + 'px';
    const textWidth = cookedText.getComputedTextLength();
    const availableWidth = rect.width / scale - 16 - 7;
    if (textWidth > availableWidth) {
      cookedText.style.fontSize = COOKED_TEXT_FONT_SIZE * Math.max(0, availableWidth) / textWidth + 'px';
    }
  }
  new ResizeObserver(fitCookedText).observe(scene);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitCookedText);

  // ---------- controls ----------
  function clearRunningMessageFade() {
    if (runningMessageTimeout !== null) {
      clearTimeout(runningMessageTimeout);
      runningMessageTimeout = null;
    }
    statusEl.classList.remove('fading');
  }

  function messagePool() {
    return MESSAGES[phaseOf(progress(), false)];
  }

  function rotateRunningMessage() {
    statusEl.classList.add('fading');
    runningMessageTimeout = setTimeout(() => {
      runningMessage = choose(messagePool().filter((message) => message !== runningMessage));
      statusEl.classList.remove('fading');
      runningMessageTimeout = null;
    }, RUNNING_MESSAGE_FADE_MS);
  }

  function updateRunningMessage() {
    if (!running || isOver()) return;
    const phase = phaseOf(progress(), false);
    if (phase !== messagePhase) { // a new phase gets a fitting message right away
      messagePhase = phase;
      nextRunningMessageAt = elapsedMs;
    }
    if (elapsedMs < nextRunningMessageAt) return;
    nextRunningMessageAt = elapsedMs + RUNNING_MESSAGE_INTERVAL;
    rotateRunningMessage();
  }

  function start() {
    if (running) return;
    audioUnlocked = true;
    sessionStarted = true;
    running = true;
    clearRunningMessageFade();
    messagePhase = phaseOf(progress(), false);
    runningMessage = choose(messagePool());
    nextRunningMessageAt = elapsedMs + RUNNING_MESSAGE_INTERVAL;
    startedAt = performance.now() - elapsedMs;
  }
  function stop() {
    if (!running) return;
    elapsedMs = Math.max(0, performance.now() - startedAt);
    running = false;
    if (elapsedMs > 0) successMessage = choose(SUCCESS_MESSAGES);
    clearRunningMessageFade();
  }
  function resetRound() {
    running = false;
    elapsedMs = 0;
    sipClock = 3.5;
    yawnClock = 5;
  }
  function recordRound() {
    if (elapsedMs <= 0) return;
    rounds.push({ elapsed: elapsedMs, limit: limit * 1000, alive: elapsedMs < limit * 1000 });
  }
  function setLimit(v) {
    limit = Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, v));
    try { localStorage.setItem('dailyvampire.limit', String(limit)); } catch (e) { /* ignore */ }
  }

  startStop.addEventListener('click', () => (running ? stop() : start()));
  nextBtn.addEventListener('click', () => {
    stop();
    recordRound();
    resetRound();
    start();
  });
  finishBtn.addEventListener('click', () => {
    stop();
    recordRound();
    resetRound();
    showSummary();
  });
  limitDown.addEventListener('click', () => { if (!sessionStarted) setLimit(limit - STEP); });
  limitUp.addEventListener('click', () => { if (!sessionStarted) setLimit(limit + STEP); });
  soundToggle.addEventListener('click', () => {
    audioUnlocked = true;
    soundEnabled = !soundEnabled;
    soundToggle.textContent = soundEnabled ? '\u{1F508}' : '\u{1F507}';
    soundToggle.setAttribute('aria-label', soundEnabled ? 'Disable sound' : 'Enable sound');
    soundToggle.setAttribute('aria-pressed', String(soundEnabled));
    if (!soundEnabled) silenceAll();
  });
  $('newSession').addEventListener('click', () => {
    rounds.length = 0;
    resetRound();
    sessionStarted = false;
    summaryEl.hidden = true;
  });

  function showSummary() {
    const alive = rounds.filter((r) => r.alive).length;
    $('aliveCount').textContent = alive;
    $('cookedCount').textContent = rounds.length - alive;
    $('summaryEmpty').hidden = rounds.length > 0;
    const list = $('roundList');
    list.textContent = '';
    rounds.forEach((r, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = 'Round ' + (i + 1);
      const time = document.createElement('span');
      time.textContent = fmt(r.elapsed / 1000) + ' / ' + fmt(r.limit / 1000);
      const res = document.createElement('span');
      res.className = r.alive ? 'ok' : 'bad';
      res.textContent = r.alive ? 'Made it' : 'Dusted';
      li.append(name, time, res);
      list.appendChild(li);
    });
    summaryEl.hidden = false;
    silenceAll();
  }

  // ---------- UI sync (only touches the DOM on change) ----------
  const cache = {};
  const setText = (key, el, text) => { if (cache[key] !== text) { cache[key] = text; el.textContent = text; } };
  const setDisabled = (key, el, v) => { if (cache[key] !== v) { cache[key] = v; el.disabled = v; } };

  function updateUI(over, phase) {
    setText('timer', timerEl, fmt(elapsedMs / 1000));
    timerEl.classList.toggle('over', over);
    timerEl.classList.toggle('warn', phase === 'panic');
    if (document.body.dataset.phase !== phase) document.body.dataset.phase = phase;
    setText('limit', limitValue, fmt(limit));
    setText('round', roundLabel, 'Round ' + (rounds.length + 1));

    let status;
    if (over) status = 'Overtime';
    else if (running) status = runningMessage;
    else if (elapsedMs > 0) status = successMessage;
    else status = 'Ready when you are';
    setText('status', statusEl, status);

    setText('startStop', startStop, running ? 'Stop' : (elapsedMs > 0 ? 'Resume' : 'Start'));
    startStop.classList.toggle('running', running);
    const locked = sessionStarted;
    setDisabled('ld', limitDown, locked || limit <= MIN_LIMIT);
    setDisabled('lu', limitUp, locked || limit >= MAX_LIMIT);
    setDisabled('next', nextBtn, elapsedMs <= 0);
  }

  // =====================================================================
  //  Scene
  // =====================================================================
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svgEl = (name, attrs = {}) => {
    const el = document.createElementNS(SVG_NS, name);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };

  // Dracula geometry (local coordinates: origin = middle of his feet)
  const SHOULDER_L = [-34, -150];
  const SHOULDER_R = [34, -150];
  const UPPER = 44, FORE = 42;
  const HEAD_Y = -215;
  const MUG_GRIP = [35, 1];     // the handle, relative to the middle of the mug body

  const SKIN_PALE = { skin: [233, 227, 238], lid: [220, 210, 228] };
  const SKIN_FLUSH = { skin: [246, 205, 205], lid: [238, 190, 195] };

  // sky colours: night, twilight, dawn, sunrise (top / bottom of the window)
  const SKY = [
    { t: [10, 17, 40],   b: [28, 42, 94] },
    { t: [37, 26, 82],   b: [90, 47, 128] },
    { t: [74, 42, 106],  b: [255, 138, 92] },
    { t: [255, 184, 107], b: [255, 224, 138] },
  ];

  const dracEl = $('drac');
  const bodyEl = $('dBody');
  const headEl = $('head');
  const ashEl = $('ash');
  const shadowEl = $('shadow');
  const skyTop = $('skyTop');
  const skyBot = $('skyBot');
  const moonEl = $('moon');
  const starsEl = $('stars');
  const horizonEl = $('horizon');
  const sunEl = $('sun');
  const raysEl = $('rays');
  const beamEl = $('beam');
  const washEl = $('wash');
  const batsBackEl = $('batsBack');
  const batsFrontEl = $('batsFront');
  const puffsEl = $('puffs');
  const qmark = $('qmark');
  const coughText = $('coughText');
  const mugEl = $('mug');
  const coffeeInner = $('coffeeInner');
  const coffeeRect = $('coffeeRect');
  const coffeeTop = $('coffeeTop');
  const steamGroup = $('mugSteam');
  const steamEls = [...steamGroup.children];
  const armL = [$('armLo'), $('armLf')];
  const armR = [$('armRo'), $('armRf')];
  const handL = $('handL');
  const handR = $('handR');
  const eyeL = $('eyeL');
  const eyeR = $('eyeR');
  const lids = [...scene.querySelectorAll('.lid')];
  const pupilBoxes = [...scene.querySelectorAll('.pupilbox')];
  const bagsEl = $('bags');
  const browL = $('browL');
  const browR = $('browR');
  const mouthEl = $('mouth');
  const fangL = $('fangL');
  const fangR = $('fangR');
  const glintEl = $('glint');
  const drops = [...$('drops').children];
  const capeRimR = $('capeRimR');
  const capeRimL = $('capeRimL');
  const REMAINS = [
    { el: $('remCape'),    x: 0,   y: -53, rot: -3, scale: 1.25 },
    { el: $('remMonocle'), x: -41, y: -12, rot: 0,  scale: 1.3 },
    { el: $('remMug'),     x: 46,  y: -15, rot: 78, scale: 0.8 },
  ];

  // ---------- stars ----------
  const stars = [];
  (function buildStars() {
    let s = 77;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 32; i++) {
      const el = svgEl('circle', {
        cx: (116 + rnd() * 168).toFixed(1),
        cy: (48 + rnd() * 215).toFixed(1),
        r: (0.7 + rnd() * 1.2).toFixed(2),
        fill: '#fff6d8',
      });
      starsEl.appendChild(el);
      stars.push({ el, base: 0.45 + rnd() * 0.55, speed: 0.8 + rnd() * 2.2, ph: rnd() * 6.28 });
    }
  })();

  // ---------- bats ----------
  function makeBat(parent) {
    const g = svgEl('g', { opacity: 0 });
    const wingPath = 'M0 0 C-6 -9 -16 -9 -24 -3 C-19 -2 -18 2 -16 6 C-12 2 -8 3 -5 7 C-3 4 -1 4 0 5 Z';
    const wl = svgEl('g');
    const wr = svgEl('g');
    wl.appendChild(svgEl('path', { d: wingPath, fill: '#0a0716', stroke: '#7a68b8', 'stroke-width': 0.9, 'stroke-linejoin': 'round' }));
    wr.appendChild(svgEl('path', { d: wingPath, fill: '#0a0716', stroke: '#7a68b8', 'stroke-width': 0.9, 'stroke-linejoin': 'round' }));
    g.append(wl, wr);
    g.appendChild(svgEl('ellipse', { rx: 4.6, ry: 6, cy: 1, fill: '#0a0716', stroke: '#7a68b8', 'stroke-width': 0.9 }));
    g.appendChild(svgEl('circle', { cy: -6, r: 3.6, fill: '#0a0716', stroke: '#7a68b8', 'stroke-width': 0.9 }));
    g.appendChild(svgEl('path', { d: 'M-3.2 -8.4 L-3.6 -12.5 L-0.8 -9.6 Z M3.2 -8.4 L3.6 -12.5 L0.8 -9.6 Z', fill: '#0a0716', stroke: '#7a68b8', 'stroke-width': 0.8, 'stroke-linejoin': 'round' }));
    g.appendChild(svgEl('circle', { cx: -1.4, cy: -6.4, r: 0.8, fill: '#ff5a6e' }));
    g.appendChild(svgEl('circle', { cx: 1.4, cy: -6.4, r: 0.8, fill: '#ff5a6e' }));
    parent.appendChild(g);
    return { g, wl, wr, ph: Math.random() * 6.28, wph: Math.random() * 6.28, w: 0 };
  }
  // layer 'back' bats stay inside the window; 'front' bats may cross the whole scene when panicking
  const BAT_DEFS = [
    { layer: 'back',  from: 0.50, cx: 214, cy: 112, axL: 52, axP: 70,  ayL: 24, ayP: 52, spd: 0.55 },
    { layer: 'back',  from: 0.64, cx: 188, cy: 170, axL: 48, axP: 66,  ayL: 28, ayP: 48, spd: 0.42 },
    { layer: 'front', from: 0.85, cx: 200, cy: 205, axL: 90, axP: 160, ayL: 60, ayP: 150, spd: 0.7 },
    { layer: 'front', from: 0.89, cx: 200, cy: 170, axL: 90, axP: 170, ayL: 60, ayP: 120, spd: 0.8 },
    { layer: 'front', from: 0.93, cx: 200, cy: 240, axL: 90, axP: 150, ayL: 60, ayP: 140, spd: 0.9 },
  ];
  const bats = BAT_DEFS.map((d, i) => Object.assign(makeBat(d.layer === 'back' ? batsBackEl : batsFrontEl), d, { idx: i }));
  const lostBat = makeBat(batsFrontEl);   // the bewildered bat that hovers over the monocle in overtime

  // ---------- particles (smoke puffs and sparkles) ----------
  const puffPool = [];
  const sparkPool = [];
  for (let i = 0; i < 32; i++) {
    const el = svgEl('circle', { r: 10, fill: '#dcd7e8', opacity: 0 });
    puffsEl.appendChild(el);
    puffPool.push({ el, life: 0, age: 0, x: 0, y: 0, vx: 0, vy: 0, r: 10, grow: 1.8 });
  }
  for (let i = 0; i < 16; i++) {
    const el = svgEl('use', { href: '#sparkShape', fill: '#fff2a8', opacity: 0 });
    puffsEl.appendChild(el);
    sparkPool.push({ el, life: 0, age: 0, x: 0, y: 0, vx: 0, vy: 0, size: 1, rot: 0 });
  }
  function spawnPuff(x, y, vx, vy, r, life, fill, grow = 1.8) {
    const p = puffPool.find((q) => q.life <= 0);
    if (!p) return;
    Object.assign(p, { life, age: 0, x, y, vx, vy, r, grow });
    p.el.setAttribute('fill', fill);
  }
  function spawnSpark(x, y, vx, vy, size, life, fill) {
    const p = sparkPool.find((q) => q.life <= 0);
    if (!p) return;
    Object.assign(p, { life, age: 0, x, y, vx, vy, size, rot: Math.random() * 90 });
    p.el.setAttribute('fill', fill);
  }
  function updateParticles(dt) {
    for (const p of puffPool) {
      if (p.life <= 0) continue;
      p.age += dt;
      const u = p.age / p.life;
      if (u >= 1) { p.life = 0; p.el.setAttribute('opacity', 0); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 1 - dt * 1.6; p.vy *= 1 - dt * 1.2;
      p.el.setAttribute('cx', p.x.toFixed(1));
      p.el.setAttribute('cy', p.y.toFixed(1));
      p.el.setAttribute('r', (p.r * (1 + p.grow * u)).toFixed(1));
      p.el.setAttribute('opacity', (0.85 * Math.pow(1 - u, 1.3)).toFixed(2));
    }
    for (const p of sparkPool) {
      if (p.life <= 0) continue;
      p.age += dt;
      const u = p.age / p.life;
      if (u >= 1) { p.life = 0; p.el.setAttribute('opacity', 0); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += 40 * dt;
      p.el.setAttribute('transform', 'translate(' + p.x.toFixed(1) + ' ' + p.y.toFixed(1) + ') rotate(' + (p.rot + u * 160).toFixed(0) + ') scale(' + (p.size * (1 - u * u)).toFixed(2) + ')');
      p.el.setAttribute('opacity', (1 - u).toFixed(2));
    }
  }
  function poof() {
    const colors = ['#e4e0ee', '#cfcade', '#f2eff7', '#b9b3cc'];
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 30 + Math.random() * 90;
      spawnPuff(200 + (Math.random() - 0.5) * 60, 452 - 20 - Math.random() * 130,
        Math.cos(a) * sp, Math.sin(a) * sp * 0.7 - 20, 7 + Math.random() * 8, 0.8 + Math.random() * 0.6, choose(colors), 1.2);
    }
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 120;
      spawnSpark(200, 452 - 100, Math.cos(a) * sp, Math.sin(a) * sp - 40, 0.6 + Math.random() * 0.8, 0.8 + Math.random() * 0.6,
        choose(['#fff2a8', '#ffffff', '#ffd25a', '#ff9db4']));
    }
  }
  function cough() {
    for (let i = 0; i < 4; i++) {
      spawnPuff(206 + Math.random() * 16, 452 - 30, 14 + Math.random() * 26, -32 - Math.random() * 28, 5 + Math.random() * 4, 1.1 + Math.random() * 0.5, '#cfcade', 2.2);
    }
  }

  // ---------- helpers ----------
  const mixRgb = (a, b, t) => 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',') + ')';
  const mixArr = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const rgb = (a) => 'rgb(' + a.map(Math.round).join(',') + ')';
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const bounceOut = (t) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  };

  function skyColors(s) {
    const i = Math.min(2, Math.floor(s));
    const f = clamp(s - i);
    return { t: mixArr(SKY[i].t, SKY[i + 1].t, f), b: mixArr(SKY[i].b, SKY[i + 1].b, f) };
  }

  // Two-link arm: returns the elbow and (reachable) hand position.
  // sign +1 = left arm (elbow bends outwards to the left), -1 = right arm.
  function solveArm(sx, sy, tx, ty, sign) {
    let dx = tx - sx, dy = ty - sy;
    const d = Math.hypot(dx, dy) || 0.001;
    const dc = clamp(d, Math.abs(UPPER - FORE) + 2, UPPER + FORE - 0.5);
    dx *= dc / d; dy *= dc / d;
    const phi = Math.atan2(-dx, dy);
    const cosA = (UPPER * UPPER + dc * dc - FORE * FORE) / (2 * UPPER * dc);
    const alpha = Math.acos(clamp(cosA, -1, 1));
    const ts = phi + sign * alpha;
    return { ex: sx - Math.sin(ts) * UPPER, ey: sy + Math.cos(ts) * UPPER, hx: sx + dx, hy: sy + dy };
  }
  function drawArm(paths, hand, sx, sy, arm) {
    const d = 'M' + sx + ' ' + sy + ' L' + arm.ex.toFixed(1) + ' ' + arm.ey.toFixed(1) + ' L' + arm.hx.toFixed(1) + ' ' + arm.hy.toFixed(1);
    paths[0].setAttribute('d', d);
    paths[1].setAttribute('d', d);
    hand.setAttribute('cx', arm.hx.toFixed(1));
    hand.setAttribute('cy', arm.hy.toFixed(1));
  }

  // ---------- animation state ----------
  // Smoothed weights: every pose is a blend of these, so changing the phase (or resetting
  // for the next speaker) always eases instead of jumping.
  let gW = 1;        // groggy (0-50%)
  let aW = 0;        // alert (50-85%)
  let pW = 0;        // panic (85%+, and the moment the sun hits him)
  let burnW = 0;     // sunlight hits him, just before he turns to dust
  let runW = 0;      // timer running
  let sipE = 0;      // 0..1 mug raised to the mouth
  let yawnE = 0;
  let coffee = 1;    // 1 = full mug, 0 = empty
  let sCur = 0;      // sky progress: 0 night, 1 twilight, 2 dawn, 3 sunrise
  let collapseF = 0; // 0 standing .. 1 pile of ash
  let flushT = 0, lastFlush = -1;
  let glintBurst = 0;
  let lastPhase = 'calm';
  let sipped = false, yawned = false;
  let blinkAt = 1.5, blinkStart = -1, lastLid = -1, lidBase = 0.55;
  let dartAt = 0, dartX = 0, dartY = 0, pupX = 0, pupY = 0;
  let cookedAt = null, firedSun = false, firedPoof = false, nextCough = 0, coughE = 0;
  let lostW = 0;
  const remU = [0, 0, 0];
  const mouth = { w: 9, tl: 0.5, tr: 0.5, bl: 1.5, br: 1.5 };
  const brows = { li: -19, lo: -15, ri: -19, ro: -15 };

  // mouth shapes
  const M_GROGGY = { w: 9,  tl: 0.5, tr: 0.5, bl: 1.5, br: 1.5 };
  const M_ALERT  = { w: 12, tl: 4,   tr: 4,   bl: 7,   br: 7 };
  const M_PANIC  = { w: 8,  tl: -6,  tr: -6,  bl: 11,  br: 11 };
  const M_SIP    = { w: 6,  tl: -2,  tr: -2,  bl: 4,   br: 4 };
  const M_YAWN   = { w: 8,  tl: -6,  tr: -6,  bl: 16,  br: 16 };
  const M_BURN   = { w: 9,  tl: -9,  tr: -9,  bl: 19,  br: 19 };

  // mug poses: centre of the mug body and tilt (degrees)
  const MUG_REST = { x: 14, y: -101, t: 2 };
  const MUG_SIP  = { x: 16, y: -170, t: -40 };
  const MUG_PAN  = { x: 30, y: -135, t: -110 };
  // left hand poses
  const HAND_L_GROGGY = [-46, -82];
  const HAND_L_ALERT = [-50, -102];
  const HAND_L_PANIC = [-44, -176];

  const SPOTS = [[-3.5, 0], [3.5, 0], [-3, -2.5], [3, -2.5], [0, 2.5], [-3.5, 2], [3.5, 2]];

  function animate(time, dt, over, phase) {
    const k = (rate) => 1 - Math.exp(-dt * rate);
    const motion = reduceMotion ? 0.35 : 1;
    const p = progress();

    // --- time since the limit was reached ---
    let t = -1;
    if (over) {
      if (cookedAt === null) cookedAt = time;
      t = time - cookedAt;
    } else {
      cookedAt = null;
    }

    // --- weights ---
    gW += ((!over && p < ALERT_AT ? 1 : 0) - gW) * k(3);
    aW += ((!over && p >= ALERT_AT && p < PANIC_AT ? 1 : 0) - aW) * k(3);
    pW += ((over || p >= PANIC_AT ? 1 : 0) - pW) * k(4);
    burnW += ((over ? smooth(0.1, 0.9, t) : 0) - burnW) * k(10);
    runW += ((running ? 1 : 0) - runW) * k(4);
    const tot = gW + aW + pW || 1;

    // --- phase transitions ---
    if (phase !== lastPhase) {
      if (phase === 'alert' && lastPhase === 'calm') { glintBurst = 1; if (running) playOnce('glint'); }
      lastPhase = phase;
    }

    // --- cooked events: sun, poof, cough ---
    if (over) {
      if (!firedSun) {
        firedSun = true;
        playOnce('sunrise');
        scene.classList.add('cooked');
        cookedText.textContent = choose(FAILURE_MESSAGES);
        fitCookedText();
      }
      if (!firedPoof && t >= POOF_AT) {
        firedPoof = true;
        poof();
        playOnce('poof');
      }
      if (t >= POOF_AT + 2.2) {
        if (nextCough === 0) nextCough = t + 1.2;
        if (t >= nextCough) {
          cough();
          playOnce('cough');
          coughE = 1;
          nextCough = t + 3.5 + Math.random() * 3.5;
        }
      }
    } else {
      firedSun = firedPoof = false;
      nextCough = 0;
      if (scene.classList.contains('cooked')) scene.classList.remove('cooked');
    }
    coughE = Math.max(0, coughE - dt * 1.1);

    // =====================================================================
    //  Window: sky, moon, stars, dawn, sun, sunbeam
    // =====================================================================
    let sTarget;
    if (over) sTarget = 3;
    else if (p < ALERT_AT) sTarget = 0;
    else if (p < PANIC_AT) sTarget = (p - ALERT_AT) / (PANIC_AT - ALERT_AT);
    else sTarget = 1 + (p - PANIC_AT) / (1 - PANIC_AT);
    const ds = sTarget - sCur;
    sCur += ds < 0 ? ds * k(4) : Math.min(ds, (over ? 0.8 : 3) * dt);
    const sc = skyColors(sCur);
    skyTop.setAttribute('stop-color', rgb(sc.t));
    skyBot.setAttribute('stop-color', rgb(sc.b));

    const starFade = 1 - smooth(1.0, 2.0, sCur);
    for (const st of stars) {
      st.el.setAttribute('opacity', (st.base * (0.6 + 0.4 * Math.sin(time * st.speed + st.ph)) * starFade).toFixed(2));
    }
    const moonFade = 1 - smooth(1.0, 2.1, sCur);
    moonEl.setAttribute('transform', 'translate(236 ' + (98 + 40 * smooth(0.4, 2, sCur)).toFixed(1) + ')');
    moonEl.setAttribute('opacity', moonFade.toFixed(2));
    horizonEl.setAttribute('opacity', smooth(1.3, 2.2, sCur).toFixed(2));

    const sunRise = clamp(sCur - 2);
    if (sunRise > 0.001) {
      sunEl.setAttribute('visibility', 'visible');
      sunEl.setAttribute('transform', 'translate(200 ' + lerp(345, 236, easeOutCubic(sunRise)).toFixed(1) + ')');
      raysEl.setAttribute('transform', 'rotate(' + ((time * 14) % 360).toFixed(1) + ')');
    } else {
      sunEl.setAttribute('visibility', 'hidden');
    }
    beamEl.setAttribute('opacity', (smooth(0.2, 1, sunRise) * (0.55 + 0.08 * Math.sin(time * 3))).toFixed(2));
    washEl.setAttribute('opacity', (0.24 * smooth(0.2, 1, sunRise) + 0.1 * smooth(1.2, 2, sCur)).toFixed(2));

    // =====================================================================
    //  Dracula
    // =====================================================================
    // --- coffee level: proportional to the time used, empty when the panic phase starts ---
    const coffeeTarget = over ? 0 : clamp(1 - p / PANIC_AT);
    coffee += (coffeeTarget - coffee) * k(8);
    if (coffee < 0.004) coffee = 0;

    // --- sipping (only while the clock runs, groggy and alert phases) ---
    const sipping = running && !over && p < PANIC_AT;
    const cycle = lerp(8, 5, aW);
    const SIP_DUR = 2.6;
    if (sipping) sipClock += dt;
    const sx = ((sipClock % cycle) - (cycle - SIP_DUR)) / SIP_DUR;
    let sipTarget = 0;
    if (sipping && sx >= 0) sipTarget = smooth(0, 0.28, sx) * (1 - smooth(0.72, 1, sx));
    sipE += (sipTarget - sipE) * k(12);
    if (sipE > 0.6 && !sipped) { sipped = true; playOnce('sip'); }
    if (sipE < 0.05) sipped = false;

    // --- yawning (groggy only) ---
    const YAWN_CYCLE = 13, YAWN_DUR = 2.2;
    if (running && gW > 0.5) yawnClock += dt;
    const yx = ((yawnClock % YAWN_CYCLE) - (YAWN_CYCLE - YAWN_DUR)) / YAWN_DUR;
    const yawnTarget = running && gW > 0.5 && yx >= 0 && sipE < 0.1 ? Math.sin(Math.PI * yx) : 0;
    yawnE += (yawnTarget - yawnE) * k(10);
    if (yawnTarget > 0.5 && !yawned) { yawned = true; playOnce('yawn'); }
    if (yawnTarget < 0.05) yawned = false;

    // --- body: slump when groggy, tall when alert, caffeine jitter when panicking ---
    const jit = pW * (1 + 0.8 * burnW) * motion;
    const shakeX = Math.sin(time * 38) * 1.1 * jit;
    const bounce = -2.2 * pW * Math.abs(Math.sin(time * 9)) * motion;
    const sway = (0.5 + 0.5 * runW) * motion;
    const nx = noise(time * 0.45) * 2.2 * sway * (1 - pW);
    const nr = noise(time * 0.4 + 100) * 1.3 * sway;
    const breathe = Math.sin(time * 1.8) * 0.004 * motion;
    const sy = 1 - 0.035 * gW + 0.02 * aW + 0.012 * pW + breathe;
    bodyEl.setAttribute('transform',
      'translate(' + (nx + shakeX).toFixed(2) + ' ' + bounce.toFixed(2) + ') rotate(' + (nr - 2 * gW).toFixed(2) + ') scale(1 ' + sy.toFixed(4) + ')');

    // --- head ---
    const headY = HEAD_Y + 7 * gW + 3 * yawnE + noise(time * 0.7 + 7) * 0.8 * motion;
    const headTilt = 8 * gW - 5 * sipE - 5 * yawnE + Math.sin(time * 1.1) * 1.2 * motion + pW * Math.sin(time * 27) * 1.2 * motion;
    headEl.setAttribute('transform', 'translate(' + (shakeX * 0.6).toFixed(2) + ' ' + headY.toFixed(2) + ') rotate(' + headTilt.toFixed(2) + ' 0 36)');

    // --- mug and right arm ---
    let mx = lerp(MUG_REST.x, MUG_PAN.x, pW), my = lerp(MUG_REST.y, MUG_PAN.y, pW), mt = lerp(MUG_REST.t, MUG_PAN.t, pW);
    mx = lerp(mx, MUG_SIP.x, sipE); my = lerp(my, MUG_SIP.y, sipE); mt = lerp(mt, MUG_SIP.t, sipE);
    mt += pW * Math.sin(time * 34) * 5 * motion;
    mx += pW * Math.sin(time * 29) * 1.2 * motion;
    my += gW * 2 * Math.sin(time * 1.4) * motion;
    const r = mt * Math.PI / 180;
    const gripX = mx + MUG_GRIP[0] * Math.cos(r) - MUG_GRIP[1] * Math.sin(r);
    const gripY = my + MUG_GRIP[0] * Math.sin(r) + MUG_GRIP[1] * Math.cos(r);
    const rArm = solveArm(SHOULDER_R[0], SHOULDER_R[1], gripX, gripY, -1);
    drawArm(armR, handR, SHOULDER_R[0], SHOULDER_R[1], rArm);
    mugEl.setAttribute('transform', 'translate(' + mx.toFixed(1) + ' ' + my.toFixed(1) + ') rotate(' + mt.toFixed(1) + ')');

    // coffee: the surface stays level while the mug tilts
    const surf = 21 - 30 * coffee;
    coffeeRect.setAttribute('y', surf.toFixed(2));
    coffeeTop.setAttribute('y', surf.toFixed(2));
    coffeeInner.setAttribute('transform', 'rotate(' + (-mt).toFixed(1) + ' 0 5)');
    const steam = clamp(coffee * 4) * (1 - pW) * (0.3 + 0.4 * gW + 0.3 * aW) * (1 - 0.6 * sipE);
    steamGroup.setAttribute('opacity', steam.toFixed(2));
    steamEls.forEach((el, i) => {
      el.setAttribute('transform', 'translate(0 ' + (Math.sin(time * 1.7 + i * 2) * 2).toFixed(1) + ')');
      el.style.opacity = (0.55 + 0.45 * Math.sin(time * 2.1 + i * 2.3)).toFixed(2);
    });

    // --- left arm ---
    const lx = (HAND_L_GROGGY[0] * gW + HAND_L_ALERT[0] * aW + HAND_L_PANIC[0] * pW) / tot;
    const ly = (HAND_L_GROGGY[1] * gW + HAND_L_ALERT[1] * aW + HAND_L_PANIC[1] * pW) / tot;
    const flail = pW * motion;
    const lArm = solveArm(SHOULDER_L[0], SHOULDER_L[1],
      lx + Math.sin(time * 31) * 1.6 * flail,
      ly + Math.sin(time * 23) * 4 * flail + Math.sin(time * 1.3) * 1 * gW * motion, +1);
    drawArm(armL, handL, SHOULDER_L[0], SHOULDER_L[1], lArm);

    // --- eyes: heavy lids when groggy, wide open when alert, big when panicking ---
    const lidTarget = clamp(0.58 * gW + 0.6 * yawnE + 0.85 * sipE + 0.95 * burnW);
    lidBase += (lidTarget - lidBase) * k(8);
    let blink = 0;
    if (blinkStart < 0 && time >= blinkAt) blinkStart = time;
    if (blinkStart >= 0) {
      const dur = lerp(0.36, 0.16, clamp(aW + pW));
      const bp = (time - blinkStart) / dur;
      if (bp >= 1) {
        blinkStart = -1;
        blinkAt = time + (Math.random() < 0.15 ? 0.3 : lerp(3, 2, clamp(aW + pW)) + Math.random() * 3);
      } else {
        blink = 1 - Math.abs(2 * bp - 1);
      }
    }
    const lid = Math.round(Math.max(lidBase, blink * (1 - 0.3 * lidBase)) * 50) / 50;
    if (lid !== lastLid) {
      lastLid = lid;
      lids.forEach((el) => el.setAttribute('transform', 'translate(0 -8) scale(1 ' + lid + ')'));
    }
    const eyeScale = 1 + 0.07 * aW + 0.15 * pW * (1 - burnW);
    eyeL.setAttribute('transform', 'translate(-13 -2) scale(' + eyeScale.toFixed(3) + ')');
    eyeR.setAttribute('transform', 'translate(13 -2) scale(' + eyeScale.toFixed(3) + ')');
    bagsEl.setAttribute('opacity', (0.95 * gW + 0.25 * aW).toFixed(2));

    // --- pupils ---
    if (pW > 0.5 && time >= dartAt) {
      const s = choose(SPOTS);
      dartX = s[0]; dartY = s[1];
      dartAt = time + 0.22 + Math.random() * 0.3;
    }
    let gx = noise(time * 0.5 + 200) * 1.4;
    let gy = noise(time * 0.5 + 300) * 0.8 + 1.8 * gW;
    gx = lerp(gx, 2.6, sipE); gy = lerp(gy, -1.2, sipE);
    gx = lerp(gx, dartX, pW); gy = lerp(gy, dartY, pW);
    const pk = k(lerp(10, 28, pW));
    pupX += (gx - pupX) * pk;
    pupY += (gy - pupY) * pk;
    const pupScale = 1 - 0.28 * pW;
    pupilBoxes.forEach((el) => el.setAttribute('transform', 'translate(' + pupX.toFixed(2) + ' ' + pupY.toFixed(2) + ') scale(' + pupScale.toFixed(2) + ')'));

    // --- brows ---
    const bw = Math.sin(time * 3) * 1.2 * pW * motion;
    const browTarget = {
      li: (-19 * gW + -22 * aW + -29 * pW) / tot + bw,  lo: (-15 * gW + -23 * aW + -20 * pW) / tot,
      ri: (-19 * gW + -26 * aW + -29 * pW) / tot - bw,  ro: (-15 * gW + -25 * aW + -20 * pW) / tot,
    };
    for (const key of Object.keys(browTarget)) brows[key] += (browTarget[key] - brows[key]) * k(10);
    browL.setAttribute('d', 'M-24 ' + brows.lo.toFixed(1) + ' Q-14 ' + ((brows.lo + brows.li) / 2 - 3).toFixed(1) + ' -5 ' + brows.li.toFixed(1));
    browR.setAttribute('d', 'M24 ' + brows.ro.toFixed(1) + ' Q14 ' + ((brows.ro + brows.ri) / 2 - 3).toFixed(1) + ' 5 ' + brows.ri.toFixed(1));

    // --- mouth and fangs ---
    const wobble = Math.sin(time * 14) * 1.3 * pW * motion;
    const mix = (key) => {
      let v = M_GROGGY[key];
      v = lerp(v, M_ALERT[key], aW);
      v = lerp(v, M_PANIC[key] + (key === 'tl' ? wobble : key === 'tr' ? -wobble : 0), pW);
      v = lerp(v, M_SIP[key], sipE * 0.85);
      v = lerp(v, M_YAWN[key], yawnE);
      v = lerp(v, M_BURN[key], burnW);
      return v;
    };
    const mk = k(14);
    for (const key of ['w', 'tl', 'tr', 'bl', 'br']) mouth[key] += (mix(key) - mouth[key]) * mk;
    const w = mouth.w;
    mouthEl.setAttribute('d',
      'M' + (-w).toFixed(1) + ' 0 C' + (-w / 3).toFixed(1) + ' ' + mouth.tl.toFixed(1) + ' ' + (w / 3).toFixed(1) + ' ' + mouth.tr.toFixed(1) + ' ' + w.toFixed(1) +
      ' 0 C' + (w / 3).toFixed(1) + ' ' + mouth.br.toFixed(1) + ' ' + (-w / 3).toFixed(1) + ' ' + mouth.bl.toFixed(1) + ' ' + (-w).toFixed(1) + ' 0 Z');
    const fangS = clamp(0.5 + 0.5 * (aW + pW) + 0.3 * yawnE - 0.3 * sipE);
    const fangY = 24 + mouth.tl * 0.5;
    fangL.setAttribute('transform', 'translate(' + (-w * 0.48).toFixed(1) + ' ' + fangY.toFixed(1) + ') scale(' + fangS.toFixed(2) + ')');
    fangR.setAttribute('transform', 'translate(' + (w * 0.48).toFixed(1) + ' ' + fangY.toFixed(1) + ') scale(' + fangS.toFixed(2) + ')');

    // --- monocle glint ---
    glintBurst = Math.max(0, glintBurst - dt * 0.9);
    const pulse = Math.pow(Math.max(0, Math.sin(time * 2.4)), 10) * (0.55 * aW + 0.9 * pW);
    const glint = clamp(Math.max(glintBurst, pulse));
    glintEl.setAttribute('opacity', glint.toFixed(2));
    glintEl.setAttribute('transform', 'translate(-6 -7) rotate(' + (time * 40 % 360).toFixed(0) + ') scale(' + (0.35 + 0.9 * glint).toFixed(2) + ')');

    // --- sweat, dawn light on the cape, flush ---
    drops.forEach((el, i) => {
      const ph = (time / 1.15 + i / 3) % 1;
      const x = [-31, 30, 3][i] + (i === 2 ? Math.sin(time * 2) * 2 : 0);
      const y = lerp([-34, -38, -30][i], [20, 24, 14][i], ph * ph);
      const fade = ph < 0.15 ? ph / 0.15 : ph > 0.85 ? (1 - ph) / 0.15 : 1;
      el.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') scale(' + (0.9 + 0.3 * ph).toFixed(2) + ')');
      el.setAttribute('opacity', (pW * fade * (1 - 0.4 * burnW)).toFixed(2));
    });
    capeRimR.setAttribute('opacity', (0.9 * pW * (0.8 + 0.2 * Math.sin(time * 5))).toFixed(2));
    capeRimL.setAttribute('opacity', (0.5 * pW).toFixed(2));
    flushT += ((0.12 * aW + 0.5 * pW + 0.5 * burnW) - flushT) * k(3);
    if (Math.abs(flushT - lastFlush) > 0.004) {
      lastFlush = flushT;
      scene.style.setProperty('--skin', mixRgb(SKIN_PALE.skin, SKIN_FLUSH.skin, flushT));
      scene.style.setProperty('--lid', mixRgb(SKIN_PALE.lid, SKIN_FLUSH.lid, flushT));
    }

    // =====================================================================
    //  Bats
    // =====================================================================
    let batsFlying = false;
    for (const b of bats) {
      b.w += ((!over && p >= b.from ? 1 : 0) - b.w) * k(2.5);
      if (b.w < 0.01) { b.w = 0; b.g.setAttribute('opacity', 0); continue; }
      batsFlying = batsFlying || b.w > 0.3;
      b.ph += dt * lerp(b.spd, 2.4 + b.idx * 0.35, pW) * motion;
      b.wph += dt * lerp(9, 28, pW);
      const ax = lerp(b.axL, b.axP, pW), ay = lerp(b.ayL, b.ayP, pW);
      const x = b.cx + ax * Math.sin(b.ph);
      const y = b.cy + ay * Math.sin(b.ph * 1.37 + b.idx * 1.1);
      const a = 40 * Math.sin(b.wph);
      b.wl.setAttribute('transform', 'rotate(' + (-a).toFixed(1) + ')');
      b.wr.setAttribute('transform', 'scale(-1 1) rotate(' + (-a).toFixed(1) + ')');
      const sBat = lerp(0.9, 1.25, pW) * (0.6 + 0.4 * b.w);
      b.g.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + (Math.cos(b.ph) * 12).toFixed(1) + ') scale(' + sBat.toFixed(2) + ')');
      b.g.setAttribute('opacity', b.w.toFixed(2));
    }
    driveLoop('flutter', running && batsFlying, dt, lerp(1, 1.5, pW), lerp(0.5, 1, pW));

    // the bewildered bat flutters down and hovers over the monocle
    const tB = over ? t - (POOF_AT + 1.9) : -1;
    lostW += ((tB > 0 ? 1 : 0) - lostW) * k(3);
    if (lostW > 0.01) {
      const e = smooth(0, 2.4, Math.max(0, tB));
      const x = lerp(250, 160, e) + Math.sin(time * 2.3) * (12 - 8 * e);
      const y = lerp(230, 392, e) + Math.sin(time * 3.1) * (4 + 8 * (1 - e));
      lostBat.wph += dt * 14;
      const a = 38 * Math.sin(lostBat.wph);
      lostBat.wl.setAttribute('transform', 'rotate(' + (-a).toFixed(1) + ')');
      lostBat.wr.setAttribute('transform', 'scale(-1 1) rotate(' + (-a).toFixed(1) + ')');
      lostBat.g.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + (Math.sin(time * 2.3) * 10).toFixed(1) + ') scale(1.35)');
      lostBat.g.setAttribute('opacity', lostW.toFixed(2));
      const q = smooth(0.85, 1, e) * lostW;
      qmark.setAttribute('transform', 'translate(' + (x + 16).toFixed(1) + ' ' + (y - 18 + Math.sin(time * 3) * 2).toFixed(1) + ') rotate(' + (Math.sin(time * 2) * 8).toFixed(1) + ')');
      qmark.setAttribute('opacity', q.toFixed(2));
    } else {
      lostBat.g.setAttribute('opacity', 0);
      qmark.setAttribute('opacity', 0);
    }

    // =====================================================================
    //  Sunrise and poof: Dracula collapses into ash, his things drop on top
    // =====================================================================
    if (over) collapseF = smooth(POOF_AT, POOF_AT + 0.5, t);
    else { collapseF += (0 - collapseF) * k(7); if (collapseF < 0.003) collapseF = 0; }
    dracEl.setAttribute('transform', 'translate(200 452) scale(' + (1 + 0.12 * collapseF).toFixed(3) + ' ' + (1 - 0.94 * collapseF).toFixed(3) + ')');
    dracEl.setAttribute('opacity', (1 - clamp((collapseF - 0.3) / 0.6)).toFixed(2));
    dracEl.style.display = collapseF >= 0.995 ? 'none' : '';

    const wob = coughE > 0 ? Math.sin((1 - coughE) * Math.PI * 4) * coughE * 0.12 : 0;
    ashEl.setAttribute('transform', 'translate(200 452) scale(' + (1.35 * (0.85 + 0.15 * collapseF) - wob * 0.6).toFixed(3) + ' ' + (1.35 * collapseF * (1 + wob)).toFixed(3) + ')');
    coughText.setAttribute('opacity', clamp(coughE * 1.5).toFixed(2));
    coughText.setAttribute('transform', 'translate(0 ' + (-(1 - coughE) * 16).toFixed(1) + ')');

    REMAINS.forEach((it, i) => {
      const start = POOF_AT + 0.4 + i * 0.25;
      if (over) remU[i] = t >= start ? clamp((t - start) / 0.6) : 0;
      else remU[i] += (0 - remU[i]) * k(10);
      const u = remU[i];
      it.el.setAttribute('opacity', clamp(u * 5).toFixed(2));
      it.el.setAttribute('transform', 'translate(' + it.x + ' ' + (it.y - 120 * (1 - bounceOut(u))).toFixed(1) + ') rotate(' + it.rot + ') scale(' + it.scale + ')');
    });

    updateParticles(dt);
  }

  // ---------- main loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (running) elapsedMs = Math.max(0, performance.now() - startedAt);

    updateRunningMessage();
    const over = isOver();
    const phase = phaseOf(progress(), over);
    updateUI(over, phase);
    animate(now / 1000, dt, over, phase);
    requestAnimationFrame(frame);
  }
  glintEl.setAttribute('x', 0);
  glintEl.setAttribute('y', 0);
  requestAnimationFrame(frame);
})();
