'use strict';
/* ===== Ultimate Adventure Zone ===== */
const $ = id => document.getElementById(id);
const canvas = $('game'), ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height, MAX_LEVEL = 5;

const DIFFICULTY = {
  easy:   { lives: 4, speed: 100, time: 45, spawn: 1.2,  mult: 1 },
  medium: { lives: 3, speed: 140, time: 40, spawn: 0.95, mult: 2 },
  hard:   { lives: 2, speed: 185, time: 35, spawn: 0.75, mult: 3 }
};

/* ---------- Storage (safe if the browser blocks it) ---------- */
const store = {
  get(key, fallback) { try { return localStorage.getItem('uaz_' + key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('uaz_' + key, value); } catch { /* ignore */ } }
};
let best = +store.get('best', 0), played = +store.get('played', 0), topLevel = +store.get('top', 1);

/* ---------- Audio: synthesized, so no sound files needed ---------- */
let audio, muted = store.get('muted', '0') === '1', beat = 0;
function initAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!audio && AC) audio = new AC();
  if (audio && audio.state === 'suspended') audio.resume();
}
function tone(freq, length = 0.12, type = 'square', volume = 0.07) {
  if (!audio || muted) return;
  const osc = audio.createOscillator(), gain = audio.createGain(), t = audio.currentTime;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + length);
}
// Background music: a looping bass and arpeggio, only while playing
const MELODY = [220, 330, 440, 330, 262, 392, 523, 392, 175, 262, 349, 262, 196, 294, 392, 294];
setInterval(() => {
  if (state !== 'playing') return;
  tone(MELODY[beat % 16], 0.18, 'triangle', 0.045);
  if (beat % 4 === 0) tone(MELODY[beat % 16] / 2, 0.5, 'sine', 0.09);
  beat++;
}, 210);

/* ---------- Game state ---------- */
let state = 'ready';          // ready | playing | paused | levelup | over
let diffKey = 'medium', score, lives, level, timeLeft, gained, goal;
let items = [], particles = [], spawnTimer = 0, invulnerable = 0, last = 0;
let target = null;            // mouse/touch destination
const keys = new Set();
const player = { x: W / 2, y: H / 2, r: 16, speed: 340 };

function newGame() {
  score = 0;
  level = 1;
  lives = DIFFICULTY[diffKey].lives;
  startLevel();
}
function startLevel() {
  const d = DIFFICULTY[diffKey];
  timeLeft = d.time;
  gained = 0;
  goal = 100 + (level - 1) * 40;  // points before the difficulty multiplier
  items = [];
  particles = [];
  spawnTimer = 0;
  invulnerable = 1.5;
  target = null;
  keys.clear();
  Object.assign(player, { x: W / 2, y: H / 2 });
  updateHUD();
}

/* ---------- Flow control ---------- */
function play() {
  initAudio();
  state = 'playing';
  $('overlay').hidden = true;
  $('pause').disabled = false;
  $('pause').textContent = 'Pause';
}
function showOverlay(title, text, button) {
  $('ovTitle').textContent = title;
  $('ovText').textContent = text;
  $('ovBtn').textContent = button;
  $('overlay').hidden = false;
}
function togglePause() {
  if (state === 'playing') {
    state = 'paused';
    keys.clear();
    $('pause').textContent = 'Resume';
    showOverlay('Paused', 'Your ship is holding position.', 'Resume');
  } else if (state === 'paused') play();
}
function restart() {
  newGame();
  countGame();
  play();
}
function countGame() {
  store.set('played', ++played);
  updateProfile();
}
function endGame(won) {
  state = 'over';
  $('pause').disabled = true;
  const record = score > best;
  if (record) { best = score; store.set('best', best); }
  showOverlay(won ? 'Zone conquered!' : 'Game Over',
    `Final score: ${score}.${record ? ' New high score!' : ` Best: ${best}.`}`, 'Play Again');
  [523, 392, won ? 784 : 196].forEach((f, i) => setTimeout(() => tone(f, 0.3), i * 180));
  updateHUD();
  updateProfile();
}
function completeLevel() {
  if (level === MAX_LEVEL) return endGame(true);
  state = 'levelup';
  $('pause').disabled = true;
  level++;
  if (level > topLevel) { topLevel = level; store.set('top', topLevel); }
  [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f), i * 100));
  showOverlay('Sector cleared!', `Score ${score}. Level ${level} is faster.`, 'Next level');
  updateProfile();
}

/* ---------- Spawning and effects ---------- */
function spawn() {
  const roll = Math.random();
  const type = roll < 0.48 ? 'mine' : roll < 0.9 ? 'orb' : 'star';
  const fromLeft = Math.random() < 0.5;
  const speed = DIFFICULTY[diffKey].speed * (1 + (level - 1) * 0.15) * (0.7 + Math.random() * 0.6);
  items.push({
    type, r: type === 'mine' ? 17 : 12,
    x: fromLeft ? -20 : W + 20, y: 30 + Math.random() * (H - 60),
    vx: fromLeft ? speed : -speed, vy: (Math.random() - 0.5) * speed * 0.6
  });
}
function burst(x, y, color) {
  for (let i = 0; i < 14; i++)
    particles.push({ x, y, color, life: 0.5, vx: (Math.random() - 0.5) * 300, vy: (Math.random() - 0.5) * 300 });
}

/* ---------- Update ---------- */
function update(dt) {
  timeLeft -= dt;
  invulnerable = Math.max(0, invulnerable - dt);

  // Keyboard movement takes priority over the pointer
  let dx = (keys.has('arrowright') || keys.has('d')) - (keys.has('arrowleft') || keys.has('a'));
  let dy = (keys.has('arrowdown') || keys.has('s')) - (keys.has('arrowup') || keys.has('w'));
  let step = player.speed * dt;
  if (dx || dy) target = null;
  else if (target) {
    dx = target.x - player.x;
    dy = target.y - player.y;
    step = Math.min(step, Math.hypot(dx, dy));
  }
  const length = Math.hypot(dx, dy);
  if (length) { player.x += dx / length * step; player.y += dy / length * step; }
  player.x = Math.max(player.r, Math.min(W - player.r, player.x));
  player.y = Math.max(player.r, Math.min(H - player.r, player.y));

  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawn();
    spawnTimer = DIFFICULTY[diffKey].spawn * (1 - (level - 1) * 0.08);
  }

  for (const item of items) {
    item.x += item.vx * dt;
    item.y += item.vy * dt;
    if (item.y < item.r) item.vy = Math.abs(item.vy);
    if (item.y > H - item.r) item.vy = -Math.abs(item.vy);
    if (Math.hypot(item.x - player.x, item.y - player.y) > item.r + player.r) continue;

    if (item.type === 'mine') {
      if (invulnerable > 0) continue;
      lives--;
      invulnerable = 1.5;
      burst(item.x, item.y, '#ff4d6d');
      tone(90, 0.35, 'sawtooth', 0.15);
    } else {
      const star = item.type === 'star', points = star ? 50 : 10;
      gained += points;
      score += points * DIFFICULTY[diffKey].mult;
      if (star) timeLeft += 3;
      burst(item.x, item.y, star ? '#ffd447' : '#27e7ff');
      tone(star ? 1046 : 660);
    }
    item.dead = true;
  }
  items = items.filter(i => !i.dead && i.x > -40 && i.x < W + 40);

  particles.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; });
  particles = particles.filter(p => p.life > 0);

  updateHUD();
  if (lives <= 0 || (timeLeft <= 0 && gained < goal)) endGame(false);
  else if (gained >= goal) completeLevel();
}

/* ---------- Drawing ---------- */
function circle(x, y, r, color, glow = 18) {
  ctx.fillStyle = ctx.shadowColor = color;
  ctx.shadowBlur = glow;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
}
function draw(now) {
  ctx.clearRect(0, 0, W, H);
  // Scrolling neon grid
  ctx.strokeStyle = '#8b5cf622';
  ctx.beginPath();
  for (let x = (now / 40) % 50; x < W; x += 50) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
  for (let y = 0; y < H; y += 50) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  ctx.stroke();

  for (const i of items) {
    if (i.type === 'mine') {
      circle(i.x, i.y, i.r, '#ff4d6d');
      circle(i.x, i.y, 6, '#2a0714', 0);
    } else if (i.type === 'orb') {
      circle(i.x, i.y, i.r, '#27e7ff');
      circle(i.x - 3, i.y - 3, 4, '#fff', 0);
    } else {
      ctx.fillStyle = ctx.shadowColor = '#ffd447';
      ctx.shadowBlur = 20;
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const a = k * Math.PI / 5 - Math.PI / 2, r = k % 2 ? 7 : 16;
        ctx.lineTo(i.x + Math.cos(a) * r, i.y + Math.sin(a) * r);
      }
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
  particles.forEach(p => circle(p.x, p.y, p.life * 6, p.color, 0));

  // Player ship blinks while invulnerable
  if (invulnerable === 0 || Math.floor(now / 100) % 2) {
    circle(player.x, player.y, player.r, '#ff3ea5', 28);
    circle(player.x, player.y, 8, '#fff', 0);
    ctx.strokeStyle = '#27e7ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(player.x, player.y, 27, 9, Math.sin(now / 500) * 0.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

/* ---------- Interface ---------- */
function updateHUD() {
  $('score').textContent = score;
  $('best').textContent = Math.max(best, score);
  $('time').textContent = Math.max(0, Math.ceil(timeLeft));
  $('level').textContent = `${level}/${MAX_LEVEL}`;
  $('lives').textContent = '♥'.repeat(Math.max(0, lives)) || '0';
  $('bar').style.width = Math.min(100, gained / goal * 100) + '%';
  $('goal').textContent = `Level goal: ${Math.min(gained, goal)} of ${goal} energy`;
}
function updateProfile() {
  $('played').textContent = played;
  $('topLevel').textContent = topLevel;
  $('rank').textContent = best >= 2000 ? 'Legend' : best >= 800 ? 'Commander' : best >= 250 ? 'Explorer' : 'Cadet';
}
function updateMute() {
  document.querySelectorAll('.mute').forEach(b => b.textContent = muted ? '🔇 Sound off' : '🔊 Sound on');
}
const scrollToArena = () => $('arena').scrollIntoView({ behavior: 'smooth' });

/* ---------- Events ---------- */
$('playNow').addEventListener('click', () => { scrollToArena(); if (state === 'ready') restart(); });
$('ovBtn').addEventListener('click', () => {
  if (state === 'paused') play();
  else if (state === 'levelup') { startLevel(); play(); }
  else restart();
});
$('pause').addEventListener('click', togglePause);
$('restart').addEventListener('click', restart);
document.querySelectorAll('.mute').forEach(b => b.addEventListener('click', () => {
  muted = !muted;
  store.set('muted', muted ? '1' : '0');
  initAudio();
  updateMute();
}));
// Choosing a difficulty resets the arena, ready to start
document.querySelectorAll('.card').forEach(card => card.addEventListener('click', () => {
  document.querySelectorAll('.card').forEach(c => c.classList.toggle('active', c === card));
  diffKey = card.dataset.diff;
  state = 'ready';
  $('pause').disabled = true;
  $('pause').textContent = 'Pause';
  newGame();
  showOverlay(`${card.querySelector('b').textContent} mode`, 'Collect orbs and stars. Avoid the red mines.', 'Start game');
  scrollToArena();
}));

document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  const key = e.key.toLowerCase();
  if ((key === 'p' || key === 'escape') && !e.repeat) togglePause();
  if (state === 'playing' && (key.startsWith('arrow') || 'wasd'.includes(key))) {
    e.preventDefault();
    keys.add(key);
  }
});
document.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));

function aim(e) {
  if (state !== 'playing') return;
  const box = canvas.getBoundingClientRect();
  target = { x: (e.clientX - box.left) * W / box.width, y: (e.clientY - box.top) * H / box.height };
}
canvas.addEventListener('pointerdown', aim);
canvas.addEventListener('pointermove', aim);

// Auto-pause when the player leaves the tab or window
window.addEventListener('blur', () => { if (state === 'playing') togglePause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'playing') togglePause(); });

$('name').value = store.get('name', 'Pilot');
$('name').addEventListener('input', e => store.set('name', e.target.value));

/* ---------- Main loop ---------- */
function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (state === 'playing') update(dt);
  draw(now);
  requestAnimationFrame(loop);
}
newGame();
updateProfile();
updateMute();
requestAnimationFrame(loop);
