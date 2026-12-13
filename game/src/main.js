// Ember Banner Tactics — an original turn-based tactics game.
// Four heroes hold a burning banner against the Ashen Court across three maps.
// Grid movement with terrain costs, per-unit attack ranges, an initiative
// turn order, special abilities on cooldown, enemy AI, and a definite end:
// rout every enemy on the map (or fall trying).

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 720;
const COLS = 12, ROWS = 9, TILE = 64;
const OX = 36, OY = 96; // board origin
const params = new URLSearchParams(location.search);
const shot = params.get('shot');

function fit() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
}
addEventListener('resize', fit); fit();

// ---------- deterministic rng (visuals only; combat is forecast-exact) ----------
let seed = 1234567;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }

// ---------- terrain ----------
const TERRAIN = {
  '.': { name: 'Plain', cost: 1, def: 0, color: '#8a9a5b', dark: '#7c8c50' },
  'F': { name: 'Forest', cost: 2, def: 2, color: '#4e7a3a', dark: '#42682f' },
  'H': { name: 'Hill', cost: 2, def: 1, color: '#b09a68', dark: '#9c875a' },
  '~': { name: 'River', cost: 3, def: 0, color: '#3f6f9e', dark: '#35628c' },
  '#': { name: 'Ruins', cost: 99, def: 0, color: '#6e6257', dark: '#5d5247' },
  'B': { name: 'Bridge', cost: 1, def: 0, color: '#a9805a', dark: '#94704e' },
};

// ---------- unit classes ----------
const CLASSES = {
  knight: { label: 'Knight', glyph: '♞', hp: 34, move: 4, minR: 1, maxR: 1, atk: 11, def: 4, spd: 5,
    special: 'Cleave', specialText: 'Hit every adjacent enemy', color: '#e8b64c' },
  archer: { label: 'Archer', glyph: '➶', hp: 24, move: 5, minR: 2, maxR: 3, atk: 10, def: 2, spd: 8,
    special: 'Volley', specialText: 'Strike all enemies in range', color: '#7fd08a' },
  mage:   { label: 'Mage', glyph: '✦', hp: 22, move: 4, minR: 1, maxR: 2, atk: 13, def: 1, spd: 6,
    special: 'Meteor', specialText: 'Blast a 3×3 area at range 3', color: '#c792ea' },
  cleric: { label: 'Cleric', glyph: '✚', hp: 26, move: 5, minR: 1, maxR: 2, atk: 7, def: 2, spd: 7,
    special: 'Radiance', specialText: 'Heal all allies for 10', color: '#f2e6c9' },
  brute:  { label: 'Ash Brute', glyph: '♜', hp: 36, move: 3, minR: 1, maxR: 1, atk: 12, def: 3, spd: 3,
    special: '', specialText: '', color: '#d1603d' },
  stalker:{ label: 'Stalker', glyph: '♝', hp: 24, move: 6, minR: 1, maxR: 1, atk: 10, def: 2, spd: 9,
    special: '', specialText: '', color: '#b84a5e' },
  hexer:  { label: 'Hexer', glyph: '♟', hp: 22, move: 4, minR: 1, maxR: 2, atk: 11, def: 1, spd: 6,
    special: '', specialText: '', color: '#8e5ea2' },
  warden: { label: 'Gate Warden', glyph: '♚', hp: 52, move: 3, minR: 1, maxR: 1, atk: 14, def: 5, spd: 4,
    special: '', specialText: '', color: '#e0452f' },
};

// ---------- maps ----------
const MAPS = [
  { name: 'Chapter I — The Ford', objective: 'Rout the Ashen scouts',
    rows: [
      '....F...F...',
      '.FF.....#...',
      '....~~......',
      '..F.~~..H...',
      '....BB......',
      '.H..~~..F...',
      '....~~......',
      '..F.....FF..',
      '....F...#...',
    ],
    heroes: [['knight',1,4],['archer',0,2],['mage',0,6],['cleric',1,7]],
    foes: [['brute',9,4],['stalker',10,2],['stalker',10,6],['hexer',11,4],['brute',9,7]] },
  { name: 'Chapter II — Ruined Court', objective: 'Break the hexer line',
    rows: [
      '..F..##..F..',
      '.....##.....',
      '.H...~~...H.',
      '.....~~.....',
      '..F..BB..F..',
      '.....~~.....',
      '.F...~~...F.',
      '.....##.....',
      '..H..##..H..',
    ],
    heroes: [['knight',1,4],['archer',0,1],['mage',0,7],['cleric',2,4]],
    foes: [['hexer',10,1],['hexer',10,7],['brute',9,4],['stalker',11,3],['stalker',11,5],['brute',10,4]] },
  { name: 'Chapter III — The Ember Gate', objective: 'Slay the Gate Warden',
    rows: [
      'F...#....#.F',
      '....#....#..',
      '.HH......HH.',
      '....FFFF....',
      '..F......F..',
      '....FFFF....',
      '.HH......HH.',
      '....#....#..',
      'F...#....#.F',
    ],
    heroes: [['knight',1,4],['archer',0,2],['mage',0,6],['cleric',1,3]],
    foes: [['warden',10,4],['hexer',11,2],['hexer',11,6],['stalker',9,1],['stalker',9,7],['brute',9,4]] },
];

// ---------- state ----------
let screen = 'title'; // title | play | victory | defeat
let chapter = 0, round = 1, units = [], order = [], turnIdx = 0;
let cursor = { x: 1, y: 4 }, hover = null, log = [], particles = [], floaters = [];
let anim = null, busyUntil = 0, banner = '', bannerUntil = 0, kills = 0, startTime = 0;
let muted = false, audio = null;

function makeUnit(kind, side, x, y, id) {
  const c = CLASSES[kind];
  return { id, kind, side, x, y, hp: c.hp, maxHp: c.hp, cooldown: 0, moved: false, acted: false,
           px: x, py: y, flash: 0, poison: 0 };
}
function loadChapter(n) {
  chapter = n; round = 1; kills = 0; log = []; particles = []; floaters = [];
  const m = MAPS[n];
  units = [];
  m.heroes.forEach(([k, x, y], i) => units.push(makeUnit(k, 'hero', x, y, 'h' + i)));
  m.foes.forEach(([k, x, y], i) => units.push(makeUnit(k, 'foe', x, y, 'f' + i)));
  if (n > 0) for (const u of units) if (u.side === 'hero') u.hp = u.maxHp; // heroes rally between chapters
  buildOrder();
  say(m.name + '. ' + m.objective + '.');
  showBanner(m.name);
}
function buildOrder() {
  order = units.filter(u => u.hp > 0)
    .sort((a, b) => CLASSES[b.kind].spd - CLASSES[a.kind].spd || (a.side === 'hero' ? -1 : 1));
  turnIdx = 0;
  startTurn();
}
function active() { return order[turnIdx] || null; }
function terrainAt(x, y) { return TERRAIN[MAPS[chapter].rows[y][x]]; }
function unitAt(x, y) { return units.find(u => u.hp > 0 && u.x === x && u.y === y) || null; }
function say(msg) { log.unshift(msg); log = log.slice(0, 6); statusEl.textContent = msg; }
function showBanner(text) { banner = text; bannerUntil = performance.now() + 1800; }

// ---------- movement & targeting ----------
function reachable(u) {
  const c = CLASSES[u.kind];
  const dist = new Map([[u.x + ',' + u.y, 0]]);
  const queue = [[u.x, u.y, 0]];
  while (queue.length) {
    queue.sort((a, b) => a[2] - b[2]);
    const [x, y, d] = queue.shift();
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      const t = terrainAt(nx, ny);
      if (t.cost > 90) continue;
      const occ = unitAt(nx, ny);
      if (occ && occ.side !== u.side) continue; // cannot pass through enemies
      const nd = d + t.cost;
      if (nd > c.move) continue;
      const key = nx + ',' + ny;
      if (dist.has(key) && dist.get(key) <= nd) continue;
      dist.set(key, nd); queue.push([nx, ny, nd]);
    }
  }
  // destinations must be unoccupied
  for (const key of [...dist.keys()]) {
    const [x, y] = key.split(',').map(Number);
    const occ = unitAt(x, y);
    if (occ && occ !== u) dist.delete(key);
  }
  return dist;
}
function manhattan(a, b) { return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }
function inRange(u, target) {
  const c = CLASSES[u.kind], d = manhattan(u, target);
  const hillBonus = (u.kind === 'archer' && MAPS[chapter].rows[u.y][u.x] === 'H') ? 1 : 0;
  return d >= c.minR && d <= c.maxR + hillBonus;
}
function targetsFor(u) {
  return units.filter(t => t.hp > 0 && t.side !== u.side && inRange(u, t));
}
function forecast(attacker, defender) {
  const a = CLASSES[attacker.kind], d = CLASSES[defender.kind];
  const dmg = Math.max(1, a.atk - d.def - terrainAt(defender.x, defender.y).def);
  const counter = inRange(defender, attacker)
    ? Math.max(1, Math.floor((d.atk - a.def - terrainAt(attacker.x, attacker.y).def) / 2)) : 0;
  return { dmg, counter, kills: dmg >= defender.hp };
}

// ---------- sound (WebAudio, no assets) ----------
function beep(freq, dur, type = 'sine', gain = 0.06) {
  if (muted) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch (e) { /* audio is decoration */ }
}
const sfx = {
  move: () => beep(330, 0.08, 'triangle'),
  hit: () => { beep(140, 0.16, 'sawtooth', 0.09); beep(90, 0.2, 'square', 0.05); },
  heal: () => { beep(660, 0.18, 'sine'); setTimeout(() => beep(880, 0.22, 'sine'), 90); },
  die: () => beep(70, 0.45, 'sawtooth', 0.1),
  turn: () => beep(520, 0.07, 'triangle', 0.04),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.3, 'triangle', 0.08), i * 130)),
};

// ---------- effects ----------
function burst(x, y, color, n = 16) {
  for (let i = 0; i < n; i++) particles.push({
    x: OX + x * TILE + TILE / 2, y: OY + y * TILE + TILE / 2,
    vx: (rnd() - 0.5) * 220, vy: (rnd() - 0.5) * 220 - 60,
    life: 0.55, color, r: 2 + rnd() * 3 });
}
function floater(x, y, text, color) {
  floaters.push({ x: OX + x * TILE + TILE / 2, y: OY + y * TILE + 8, text, color, life: 1.1 });
}

// ---------- combat ----------
function damage(target, amount, sourceLabel) {
  target.hp -= amount; target.flash = 1;
  floater(target.x, target.y, '-' + amount, '#ffd166');
  burst(target.x, target.y, '#e8b64c', 12);
  sfx.hit();
  if (target.hp <= 0) {
    target.hp = 0;
    burst(target.x, target.y, CLASSES[target.kind].color, 30);
    floater(target.x, target.y, 'FALLEN', '#ffffff');
    sfx.die();
    if (target.side === 'foe') kills++;
    say(CLASSES[target.kind].label + ' falls' + (sourceLabel ? ' to ' + sourceLabel : '') + '.');
  }
}
function attack(attacker, defender) {
  const f = forecast(attacker, defender);
  say(CLASSES[attacker.kind].label + ' strikes ' + CLASSES[defender.kind].label + ' for ' + f.dmg + '.');
  damage(defender, f.dmg, CLASSES[attacker.kind].label);
  if (defender.hp > 0 && f.counter > 0) {
    say(CLASSES[defender.kind].label + ' counters for ' + f.counter + '.');
    damage(attacker, f.counter, CLASSES[defender.kind].label);
  }
  if (attacker.kind === 'hexer' && defender.hp > 0) { defender.poison = 2; say('Poison takes hold!'); }
}
function useSpecial(u) {
  const c = CLASSES[u.kind];
  if (u.cooldown > 0) { say(c.special + ' recharges in ' + u.cooldown + ' turn(s).'); return false; }
  let did = false;
  if (u.kind === 'knight') {
    for (const t of units.filter(t => t.hp > 0 && t.side === 'foe' && manhattan(u, t) === 1)) {
      damage(t, Math.max(1, c.atk - CLASSES[t.kind].def), 'Cleave'); did = true;
    }
  } else if (u.kind === 'archer') {
    for (const t of targetsFor(u)) { damage(t, 7, 'Volley'); did = true; }
  } else if (u.kind === 'mage') {
    const foes = units.filter(t => t.hp > 0 && t.side === 'foe' && manhattan(u, t) <= 3);
    if (foes.length) {
      const center = foes.sort((a, b) => a.hp - b.hp)[0];
      burst(center.x, center.y, '#c792ea', 42);
      for (const t of units.filter(t => t.hp > 0 && t.side === 'foe' &&
           Math.abs(t.x - center.x) <= 1 && Math.abs(t.y - center.y) <= 1)) {
        damage(t, 9, 'Meteor');
      }
      did = true;
    }
  } else if (u.kind === 'cleric') {
    for (const t of units.filter(t => t.hp > 0 && t.side === 'hero')) {
      const healed = Math.min(10, t.maxHp - t.hp);
      if (healed > 0) { t.hp += healed; floater(t.x, t.y, '+' + healed, '#9fe8a9'); burst(t.x, t.y, '#f2e6c9', 10); }
    }
    sfx.heal(); did = true;
  }
  if (did) { u.cooldown = 3; say(c.label + ' unleashes ' + c.special + '!'); }
  else say('No valid target for ' + c.special + '.');
  return did;
}

// ---------- turn flow ----------
function checkEnd() {
  if (!units.some(u => u.side === 'foe' && u.hp > 0)) {
    if (chapter < MAPS.length - 1) {
      say('Map cleared! The banner advances…');
      showBanner('VICTORY — next chapter');
      sfx.win();
      busyUntil = performance.now() + 1600;
      setTimeout(() => { loadChapter(chapter + 1); }, 1600);
    } else {
      screen = 'victory'; sfx.win();
      say('The Ember Gate is yours. The banner still burns.');
    }
    return true;
  }
  if (!units.some(u => u.side === 'hero' && u.hp > 0)) {
    screen = 'defeat'; sfx.die();
    say('The banner falls into the ash.');
    return true;
  }
  return false;
}
function startTurn() {
  const u = active();
  if (!u) return;
  u.moved = false; u.acted = false;
  if (u.cooldown > 0) u.cooldown--;
  if (u.poison > 0 && u.hp > 0) {
    u.poison--; u.hp = Math.max(1, u.hp - 3);
    floater(u.x, u.y, 'poison -3', '#9fe86a');
    say(CLASSES[u.kind].label + ' suffers poison.');
  }
  cursor = { x: u.x, y: u.y };
  if (u.side === 'hero') sfx.turn();
}
function endTurn() {
  if (checkEnd()) return;
  do { turnIdx++; } while (turnIdx < order.length && order[turnIdx].hp <= 0);
  if (turnIdx >= order.length) { round++; showBanner('Round ' + round); buildOrder(); return; }
  startTurn();
  const u = active();
  if (u && u.side === 'foe') {
    busyUntil = performance.now() + 650;
    setTimeout(enemyAct, 650);
  }
}
function enemyAct() {
  const u = active();
  if (!u || u.side !== 'foe' || screen !== 'play') return;
  const heroes = units.filter(t => t.hp > 0 && t.side === 'hero');
  if (!heroes.length) return;
  // Prefer a kill, then the weakest hero reachable after moving.
  const reach = reachable(u);
  let best = null;
  for (const key of reach.keys()) {
    const [x, y] = key.split(',').map(Number);
    const probe = { ...u, x, y };
    for (const h of heroes) {
      if (!inRange(probe, h)) continue;
      const f = forecast(probe, h);
      const score = (f.kills ? 1000 : 0) + f.dmg * 10 - h.hp - f.counter * 4;
      if (!best || score > best.score) best = { x, y, target: h, score };
    }
  }
  if (best) {
    u.x = best.x; u.y = best.y; sfx.move();
    setTimeout(() => { attack(u, best.target); setTimeout(endTurn, 420); }, 260);
  } else {
    // Advance toward the nearest hero.
    const target = heroes.sort((a, b) => manhattan(u, a) - manhattan(u, b))[0];
    let bestTile = { x: u.x, y: u.y }, bestDist = manhattan(u, target);
    for (const key of reach.keys()) {
      const [x, y] = key.split(',').map(Number);
      const d = Math.abs(x - target.x) + Math.abs(y - target.y);
      if (d < bestDist) { bestDist = d; bestTile = { x, y }; }
    }
    u.x = bestTile.x; u.y = bestTile.y; sfx.move();
    say(CLASSES[u.kind].label + ' advances.');
    setTimeout(endTurn, 420);
  }
}

// ---------- input ----------
function tileFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  const px = (e.clientX - rect.left) / rect.width * W;
  const py = (e.clientY - rect.top) / rect.height * H;
  const x = Math.floor((px - OX) / TILE), y = Math.floor((py - OY) / TILE);
  return { px, py, x, y, inside: x >= 0 && y >= 0 && x < COLS && y < ROWS };
}
function heroCanAct() {
  const u = active();
  return screen === 'play' && u && u.side === 'hero' && performance.now() > busyUntil;
}
function clickTile(x, y) {
  if (!heroCanAct()) return;
  const u = active();
  cursor = { x, y };
  const clicked = unitAt(x, y);
  // Attack / heal-target click
  if (clicked && clicked.side === 'foe' && inRange(u, clicked)) {
    attack(u, clicked); u.acted = true;
    setTimeout(endTurn, 380); return;
  }
  if (u.kind === 'cleric' && clicked && clicked.side === 'hero' && clicked !== u && manhattan(u, clicked) <= 2) {
    const healed = Math.min(12, clicked.maxHp - clicked.hp);
    if (healed > 0) {
      clicked.hp += healed;
      floater(clicked.x, clicked.y, '+' + healed, '#9fe8a9');
      burst(clicked.x, clicked.y, '#f2e6c9', 14); sfx.heal();
      say('Cleric mends ' + CLASSES[clicked.kind].label + ' for ' + healed + '.');
      u.acted = true; setTimeout(endTurn, 380); return;
    }
    say(CLASSES[clicked.kind].label + ' is already whole.'); return;
  }
  // Move click
  if (!u.moved && reachable(u).has(x + ',' + y) && !(x === u.x && y === u.y)) {
    u.x = x; u.y = y; u.moved = true; sfx.move();
    burst(x, y, '#ffffff', 6);
    say(CLASSES[u.kind].label + ' moves to ' + terrainAt(x, y).name + '. ' +
        (targetsFor(u).length ? 'Choose a red target, Q for special, or Space to wait.'
                              : 'No target in range — Space to wait, Q for special.'));
    return;
  }
  if (clicked) say(CLASSES[clicked.kind].label + ' — HP ' + clicked.hp + '/' + clicked.maxHp +
    ', move ' + CLASSES[clicked.kind].move + ', range ' + CLASSES[clicked.kind].minR + '–' + CLASSES[clicked.kind].maxR + '.');
}
canvas.addEventListener('pointermove', e => {
  const t = tileFromEvent(e);
  hover = t.inside ? { x: t.x, y: t.y } : null;
});
canvas.addEventListener('pointerdown', e => {
  if (screen === 'title') { startGame(); return; }
  if (screen === 'victory' || screen === 'defeat') { screen = 'title'; return; }
  const t = tileFromEvent(e);
  if (t.inside) clickTile(t.x, t.y);
  else if (t.px > 840 && t.py > 620 && t.py < 672) { // WAIT button
    if (heroCanAct()) { say(CLASSES[active().kind].label + ' waits.'); endTurn(); }
  } else if (t.px > 840 && t.py > 556 && t.py < 608) { // SPECIAL button
    if (heroCanAct() && useSpecial(active())) { active().acted = true; setTimeout(endTurn, 420); }
  }
});
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if (screen === 'title' && (k === ' ' || k === 'enter')) { startGame(); return; }
  if ((screen === 'victory' || screen === 'defeat') && (k === ' ' || k === 'enter')) { screen = 'title'; return; }
  if (k === 'm') { muted = !muted; say(muted ? 'Sound off.' : 'Sound on.'); return; }
  if (!heroCanAct()) return;
  const u = active();
  if (k === 'arrowleft' || k === 'a') cursor.x = Math.max(0, cursor.x - 1);
  else if (k === 'arrowright' || k === 'd') cursor.x = Math.min(COLS - 1, cursor.x + 1);
  else if (k === 'arrowup' || k === 'w') cursor.y = Math.max(0, cursor.y - 1);
  else if (k === 'arrowdown' || k === 's') cursor.y = Math.min(ROWS - 1, cursor.y + 1);
  else if (k === 'enter') clickTile(cursor.x, cursor.y);
  else if (k === ' ') { e.preventDefault(); say(CLASSES[u.kind].label + ' waits.'); endTurn(); }
  else if (k === 'q') { if (useSpecial(u)) { u.acted = true; setTimeout(endTurn, 420); } }
  else if (k === 'u' && u.moved) { say('No take-backs under the Ember Banner.'); }
});
function startGame() {
  screen = 'play'; startTime = performance.now();
  loadChapter(0);
}

// ---------- rendering ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(str, x, y, size, color, align = 'left', weight = '600') {
  ctx.font = weight + ' ' + size + 'px Georgia, "Times New Roman", serif';
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function drawBackground(now) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#241a12'); g.addColorStop(0.6, '#191008'); g.addColorStop(1, '#100a06');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // drifting embers
  for (let i = 0; i < 42; i++) {
    const ex = (i * 173 + now * 0.012 * (1 + (i % 5))) % W;
    const ey = H - ((i * 97 + now * 0.03 * (1 + (i % 3))) % H);
    ctx.fillStyle = 'rgba(255,' + (140 + (i % 4) * 25) + ',60,' + (0.25 + (i % 3) * 0.18) + ')';
    ctx.beginPath(); ctx.arc(ex, ey, 1.6 + (i % 3), 0, 7); ctx.fill();
  }
}
function drawTile(x, y, now) {
  const ch = MAPS[chapter].rows[y][x];
  const t = TERRAIN[ch];
  const px = OX + x * TILE, py = OY + y * TILE;
  ctx.fillStyle = (x + y) % 2 ? t.color : t.dark;
  ctx.fillRect(px, py, TILE, TILE);
  ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
  if (ch === 'F') {
    for (const [dx, dy, s] of [[18, 40, 15], [40, 30, 18], [30, 48, 12]]) {
      ctx.fillStyle = '#2f5523';
      ctx.beginPath(); ctx.moveTo(px + dx, py + dy - s * 1.7);
      ctx.lineTo(px + dx - s * 0.7, py + dy); ctx.lineTo(px + dx + s * 0.7, py + dy); ctx.fill();
      ctx.fillStyle = '#5a3d22'; ctx.fillRect(px + dx - 2, py + dy, 4, 7);
    }
  } else if (ch === 'H') {
    ctx.strokeStyle = 'rgba(90,70,35,0.75)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(px + 10, py + 46); ctx.lineTo(px + 32, py + 20); ctx.lineTo(px + 54, py + 46); ctx.stroke();
    ctx.lineWidth = 1;
  } else if (ch === '~') {
    ctx.strokeStyle = 'rgba(210,235,255,0.65)'; ctx.lineWidth = 2.5;
    const wob = Math.sin(now / 500 + x + y) * 3;
    ctx.beginPath(); ctx.moveTo(px + 8, py + 24 + wob);
    ctx.quadraticCurveTo(px + 32, py + 14 + wob, px + 56, py + 24 + wob); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(px + 8, py + 44 - wob);
    ctx.quadraticCurveTo(px + 32, py + 34 - wob, px + 56, py + 44 - wob); ctx.stroke();
    ctx.lineWidth = 1;
  } else if (ch === '#') {
    ctx.fillStyle = '#847768';
    ctx.fillRect(px + 10, py + 30, 20, 24); ctx.fillRect(px + 34, py + 18, 16, 36);
    ctx.fillStyle = '#9a8b78'; ctx.fillRect(px + 34, py + 18, 16, 6); ctx.fillRect(px + 10, py + 30, 20, 5);
  } else if (ch === 'B') {
    ctx.fillStyle = '#8a6844';
    for (let i = 0; i < 4; i++) ctx.fillRect(px + 4, py + 8 + i * 14, TILE - 8, 9);
  }
}
function drawUnit(u, now) {
  // smooth glide toward logical tile
  u.px += (u.x - u.px) * 0.22; u.py += (u.y - u.py) * 0.22;
  if (Math.abs(u.x - u.px) < 0.01) u.px = u.x;
  if (Math.abs(u.y - u.py) < 0.01) u.py = u.y;
  const c = CLASSES[u.kind];
  const cx = OX + u.px * TILE + TILE / 2;
  const bob = Math.sin(now / 420 + u.x * 2 + u.y) * 2;
  const cy = OY + u.py * TILE + TILE / 2 + bob;
  const isActive = active() === u && screen === 'play';
  // shadow + team ring
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 22, 20, 7, 0, 0, 7); ctx.fill();
  if (isActive) {
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.arc(cx, cy, 27 + Math.sin(now / 180) * 2.5, 0, 7); ctx.stroke(); ctx.lineWidth = 1;
  }
  // body disc
  const grad = ctx.createRadialGradient(cx - 8, cy - 10, 4, cx, cy, 26);
  grad.addColorStop(0, '#fff6e0'); grad.addColorStop(0.35, c.color); grad.addColorStop(1, '#3a2415');
  ctx.fillStyle = u.flash > 0 ? '#ffffff' : grad;
  ctx.beginPath(); ctx.arc(cx, cy, 24, 0, 7); ctx.fill();
  ctx.strokeStyle = u.side === 'hero' ? '#ffe9b0' : '#40160d'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(cx, cy, 24, 0, 7); ctx.stroke(); ctx.lineWidth = 1;
  text(c.glyph, cx, cy + 1, 30, u.side === 'hero' ? '#2b1a08' : '#fff1e6', 'center', '700');
  // hp bar
  const bw = 46, frac = Math.max(0, u.hp / u.maxHp);
  ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fillRect(cx - bw / 2, cy + 26, bw, 7);
  ctx.fillStyle = frac > 0.5 ? '#7fd08a' : frac > 0.25 ? '#ffd166' : '#e0452f';
  ctx.fillRect(cx - bw / 2 + 1, cy + 27, (bw - 2) * frac, 5);
  text(u.hp + '', cx, cy + 40, 12, '#ffffff', 'center', '700');
  if (u.poison > 0) text('☠', cx + 20, cy - 20, 15, '#9fe86a', 'center');
  if (u.flash > 0) u.flash = Math.max(0, u.flash - 0.06);
}
function drawBoard(now) {
  // frame
  ctx.fillStyle = '#2e2013';
  roundRect(OX - 10, OY - 10, COLS * TILE + 20, ROWS * TILE + 20, 14); ctx.fill();
  ctx.strokeStyle = '#c9973f'; ctx.lineWidth = 2;
  roundRect(OX - 10, OY - 10, COLS * TILE + 20, ROWS * TILE + 20, 14); ctx.stroke(); ctx.lineWidth = 1;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) drawTile(x, y, now);
  const u = active();
  if (screen === 'play' && u && u.side === 'hero' && performance.now() > busyUntil) {
    if (!u.moved) {
      ctx.fillStyle = 'rgba(120,200,255,0.34)';
      for (const key of reachable(u).keys()) {
        const [x, y] = key.split(',').map(Number);
        if (x === u.x && y === u.y) continue;
        ctx.fillRect(OX + x * TILE + 3, OY + y * TILE + 3, TILE - 6, TILE - 6);
      }
    }
    for (const t of targetsFor(u)) {
      ctx.strokeStyle = '#ff5347'; ctx.lineWidth = 3.5;
      ctx.strokeRect(OX + t.x * TILE + 4, OY + t.y * TILE + 4, TILE - 8, TILE - 8);
      ctx.lineWidth = 1;
      const f = forecast(u, t);
      text(f.dmg + (f.kills ? ' ☠' : ''), OX + t.x * TILE + TILE - 12, OY + t.y * TILE + 13, 16, '#ffd166', 'center', '800');
    }
    if (u.kind === 'cleric') for (const t of units.filter(t => t.hp > 0 && t.side === 'hero' && t !== u && manhattan(u, t) <= 2)) {
      ctx.strokeStyle = '#9fe8a9'; ctx.lineWidth = 3;
      ctx.strokeRect(OX + t.x * TILE + 4, OY + t.y * TILE + 4, TILE - 8, TILE - 8); ctx.lineWidth = 1;
    }
  }
  if (hover && screen === 'play') {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2;
    ctx.strokeRect(OX + hover.x * TILE + 2, OY + hover.y * TILE + 2, TILE - 4, TILE - 4); ctx.lineWidth = 1;
  }
  ctx.strokeStyle = 'rgba(255,209,102,0.9)'; ctx.lineWidth = 2;
  ctx.strokeRect(OX + cursor.x * TILE + 6, OY + cursor.y * TILE + 6, TILE - 12, TILE - 12); ctx.lineWidth = 1;
  for (const unit of units.filter(x => x.hp > 0)) drawUnit(unit, now);
}

function drawSidebar(now) {
  const x = 840;
  ctx.fillStyle = 'rgba(32,22,13,0.92)';
  roundRect(x - 14, OY - 10, 428, ROWS * TILE + 20, 14); ctx.fill();
  ctx.strokeStyle = '#c9973f'; ctx.stroke();
  const m = MAPS[chapter];
  text(m.name, x, OY + 16, 21, '#ffd166', 'left', '700');
  text('Objective: ' + m.objective + '   ·   Round ' + round, x, OY + 44, 15, '#e8dcc0');
  // turn order strip
  text('TURN ORDER', x, OY + 76, 13, '#b8a888', 'left', '700');
  order.forEach((u, i) => {
    if (u.hp <= 0) return;
    const cx = x + 24 + i * 46, cy = OY + 108;
    ctx.fillStyle = CLASSES[u.kind].color;
    ctx.beginPath(); ctx.arc(cx, cy, i === turnIdx ? 21 : 17, 0, 7); ctx.fill();
    if (i === turnIdx) { ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, 23, 0, 7); ctx.stroke(); ctx.lineWidth = 1; }
    text(CLASSES[u.kind].glyph, cx, cy + 1, 19, '#241708', 'center', '700');
  });
  // active unit card
  const u = active();
  if (u) {
    const c = CLASSES[u.kind];
    ctx.fillStyle = 'rgba(255,240,210,0.07)';
    roundRect(x, OY + 142, 400, 132, 10); ctx.fill();
    text((u.side === 'hero' ? '▶ ' : '◆ ') + c.label, x + 16, OY + 166, 24, c.color, 'left', '700');
    text('HP ' + u.hp + '/' + u.maxHp + '   ATK ' + c.atk + '   DEF ' + c.def, x + 16, OY + 198, 16, '#f2e6c9');
    text('Move ' + c.move + '   Range ' + c.minR + '–' + c.maxR + '   Speed ' + c.spd, x + 16, OY + 224, 16, '#f2e6c9');
    const terr = terrainAt(u.x, u.y);
    text('On ' + terr.name + (terr.def ? ' (+' + terr.def + ' DEF)' : ''), x + 16, OY + 250, 15, '#b8a888');
    if (c.special) text('Q — ' + c.special + (u.cooldown ? '  [' + u.cooldown + ']' : '  [ready]'),
      x + 400, OY + 250, 15, u.cooldown ? '#8d7f68' : '#ffd166', 'right', '700');
  }
  // hover forecast
  let infoY = OY + 300;
  if (hover) {
    const hu = unitAt(hover.x, hover.y);
    const terr = terrainAt(hover.x, hover.y);
    text('Tile: ' + terr.name + ' (move cost ' + (terr.cost > 90 ? 'blocked' : terr.cost) +
         (terr.def ? ', +' + terr.def + ' DEF' : '') + ')', x, infoY, 15, '#b8a888');
    infoY += 26;
    if (hu) {
      const c = CLASSES[hu.kind];
      text(c.label + ' — HP ' + hu.hp + '/' + hu.maxHp + ', ATK ' + c.atk + ', DEF ' + c.def +
           ', range ' + c.minR + '–' + c.maxR, x, infoY, 15, '#f2e6c9');
      infoY += 26;
      if (u && u.side === 'hero' && hu.side === 'foe' && inRange(u, hu)) {
        const f = forecast(u, hu);
        text('Forecast: deal ' + f.dmg + (f.kills ? ' (lethal!)' : '') +
             ', counter ' + f.counter, x, infoY, 16, '#ffd166', 'left', '700');
        infoY += 26;
      }
    }
  }
  // battle log
  text('BATTLE LOG', x, OY + 398, 13, '#b8a888', 'left', '700');
  log.slice(0, 5).forEach((line, i) => {
    text('• ' + (line.length > 52 ? line.slice(0, 52) + '…' : line), x, OY + 424 + i * 23, 14.5, i ? '#cbbd9d' : '#fff3d6');
  });
  // buttons
  const heroTurn = u && u.side === 'hero';
  ctx.fillStyle = heroTurn && u.cooldown === 0 ? '#7a4a16' : '#3a2d1c';
  roundRect(x, 556, 400, 52, 10); ctx.fill();
  ctx.strokeStyle = '#c9973f'; ctx.stroke();
  text(u && CLASSES[u.kind].special ? '★ SPECIAL (Q) — ' + CLASSES[u.kind].special : '★ SPECIAL (Q)',
       x + 200, 582, 18, '#ffd166', 'center', '700');
  ctx.fillStyle = heroTurn ? '#4e5d33' : '#33301f';
  roundRect(x, 620, 400, 52, 10); ctx.fill();
  ctx.strokeStyle = '#c9973f'; ctx.stroke();
  text('WAIT / END TURN (Space)', x + 200, 646, 18, '#eef3d8', 'center', '700');
}
function drawHeader() {
  text('🔥 EMBER BANNER TACTICS', 36, 38, 30, '#ffd166', 'left', '800');
  text('Click blue tile to move · click red enemy to attack · Q special · Space wait · Arrows+Enter keyboard · M mute',
       36, 70, 15.5, '#cbbd9d');
  const foes = units.filter(u => u.side === 'foe' && u.hp > 0).length;
  const heroes = units.filter(u => u.side === 'hero' && u.hp > 0).length;
  text('Heroes ' + heroes + '  ⚔  Foes ' + foes, 1244, 38, 19, '#f2e6c9', 'right', '700');
}
function drawTitle(now) {
  drawBackground(now);
  // banner pole + flame banner
  const bx = W / 2;
  ctx.fillStyle = '#5a3d22'; ctx.fillRect(bx - 4, 120, 8, 330);
  const wave = Math.sin(now / 300) * 8;
  ctx.fillStyle = '#a52f1d';
  ctx.beginPath();
  ctx.moveTo(bx + 4, 130); ctx.quadraticCurveTo(bx + 110, 118 + wave, bx + 190, 150 + wave);
  ctx.lineTo(bx + 150, 215 + wave); ctx.lineTo(bx + 190, 280 + wave);
  ctx.quadraticCurveTo(bx + 100, 300 + wave, bx + 4, 290); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3; ctx.stroke(); ctx.lineWidth = 1;
  text('🔥', bx + 92, 212 + wave, 64, '#ffd166', 'center');
  text('EMBER BANNER', bx, 500, 64, '#ffd166', 'center', '800');
  text('T A C T I C S', bx, 552, 34, '#f2e6c9', 'center', '700');
  text('Four heroes. Three maps. One banner that must not fall.', bx, 596, 20, '#cbbd9d', 'center');
  text('Knight ♞  Archer ➶  Mage ✦  Cleric ✚   —   click or press Enter to begin', bx, 640, 18, '#e8dcc0', 'center');
  text('Move on blue tiles · strike red-marked foes · terrain grants defence · Q unleashes a special',
       bx, 674, 15.5, '#9a8b6e', 'center');
}
function drawEnd(now, won) {
  drawBackground(now);
  text(won ? '🏆 THE BANNER STILL BURNS' : '🌑 THE BANNER FALLS', W / 2, 250, 52,
       won ? '#ffd166' : '#b84a5e', 'center', '800');
  text(won ? 'The Gate Warden is slain and the Ember Gate stands open. Dawn, at last.'
           : 'Ash covers the field. But embers remember — rally and try again.',
       W / 2, 320, 21, '#f2e6c9', 'center');
  const secs = Math.max(1, Math.round((performance.now() - startTime) / 1000));
  text('Chapters reached: ' + (chapter + 1) + ' / ' + MAPS.length +
       '   ·   Foes felled this map: ' + kills + '   ·   Time: ' + secs + 's',
       W / 2, 372, 19, '#cbbd9d', 'center');
  text('Click or press Enter to return to the title', W / 2, 440, 18, '#e8dcc0', 'center');
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (screen === 'title') drawTitle(now);
  else if (screen === 'victory') drawEnd(now, true);
  else if (screen === 'defeat') drawEnd(now, false);
  else {
    drawBackground(now);
    drawHeader();
    drawBoard(now);
    drawSidebar(now);
    if (banner && now < bannerUntil) {
      ctx.fillStyle = 'rgba(16,10,6,0.78)';
      roundRect(W / 2 - 330, 300, 660, 84, 16); ctx.fill();
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1;
      text(banner, W / 2, 342, 34, '#ffd166', 'center', '800');
    }
  }
  // particles & floaters
  for (const p of particles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; p.life -= dt;
    ctx.globalAlpha = Math.max(0, p.life * 1.8);
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  particles = particles.filter(p => p.life > 0);
  for (const f of floaters) {
    f.y -= 42 * dt; f.life -= dt;
    ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
    text(f.text, f.x, f.y, 21, f.color, 'center', '800');
  }
  ctx.globalAlpha = 1;
  floaters = floaters.filter(f => f.life > 0);
  requestAnimationFrame(frame);
}

// ---------- screenshot staging (real game states, for screenshots/) ----------
if (shot === 'start') {
  screen = 'title';
} else if (shot === 'play') {
  screen = 'play'; startTime = performance.now();
  loadChapter(0); bannerUntil = 0;
  // mid-battle: heroes advanced, knight active with targets in range
  const pos = { h0: [5, 4], h1: [3, 2], h2: [3, 6], h3: [4, 7], f0: [6, 4], f1: [8, 2], f2: [8, 6] };
  for (const u of units) if (pos[u.id]) { u.x = pos[u.id][0]; u.y = pos[u.id][1]; u.px = u.x; u.py = u.y; }
  units.find(u => u.id === 'f0').hp = 19;
  units.find(u => u.id === 'h0').hp = 27;
  order = [...units].sort((a, b) => CLASSES[b.kind].spd - CLASSES[a.kind].spd);
  turnIdx = order.findIndex(u => u.id === 'h0');
  cursor = { x: 6, y: 4 }; hover = { x: 6, y: 4 };
  say('Knight strikes Ash Brute for 8.');
  say('Archer readies a volley from the hill.');
} else if (shot === 'end') {
  screen = 'play'; startTime = performance.now();
  loadChapter(2); bannerUntil = 0;
  const pos = { h0: [9, 4], h1: [7, 2], h2: [9, 5], h3: [8, 3], f0: [10, 4] };
  for (const u of units) {
    if (pos[u.id]) { u.x = pos[u.id][0]; u.y = pos[u.id][1]; u.px = u.x; u.py = u.y; }
    else if (u.side === 'foe') u.hp = 0;
  }
  units.find(u => u.id === 'f0').hp = 13;
  units.find(u => u.id === 'h0').hp = 21;
  order = units.filter(u => u.hp > 0).sort((a, b) => CLASSES[b.kind].spd - CLASSES[a.kind].spd);
  turnIdx = order.findIndex(u => u.id === 'h2');
  cursor = { x: 10, y: 4 }; hover = { x: 10, y: 4 };
  say('Only the Gate Warden remains — finish it!');
  say('Mage channels Meteor…');
}
requestAnimationFrame(frame);
