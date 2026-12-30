// Connects the market, the ground and the page: scrolling moves the camera, dragging moves the price.
import { Day, OPEN_PRICE, SESSION, strikeGex } from './market.js';
import { GAMMAS_PER_FRAME, POINTS, Scene, TERRAIN_VERTEX, blendCameras, chartCamera, fly, look } from './scene.js';

const $ = (selector) => document.querySelector(selector);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const ease = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };

const START = 95; // minutes into the day when the page opens
const PACE = 4.2; // market minutes in a second
const RISE = 1.6; // seconds for the ground to come up
const PAUSE = 3; // seconds at the close before a new day
/** Where the app's own chart sits in app.webp, as fractions of the picture. */
const APP = { width: 1600, height: 860 };
const SMALLEST = 240; // pixels across, however short the screen
const CHART = { left: 19.6 / 1600, right: 761.9 / 1600, top: 10.4 / 860, bottom: 831.3 / 860 };

const day = new Day();
while (day.minute < START) day.step(1, 0);

const canvas = $('#ground');
const answer = $('#answer');
const ledger = $('#ledger');
const tag = $('#tag');
const band = $('#band');
const hand = $('#hand');
const grip = $('#grip');
const picture = $('#app');
const beats = [...document.querySelectorAll('.beat')];

const money = (dollars) => {
  const size = Math.abs(dollars);
  return size >= 1e9 ? `$${(size / 1e9).toFixed(size < 1e10 ? 1 : 0)} billion` : `$${Math.round(size / 1e6)} million`;
};
const points = (value) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let scene = null;
let density = 1;
let layout = { width: 0, height: 0, tops: [], frame: null };
let seconds = 0;
let closedFor = 0;
let pointer = null; // the price under the hand while dragging
let touched = false;
let long = true;
const gaze = { y: 0, z: 0 }; // where the first views look, trailing the price a little
const opening = ledger.innerHTML;

const labels = [
  ...[30, 90, 150, 210, 270, 330, SESSION].map((minute) => {
    const time = 570 + minute;
    return { minute, price: 7360 - 126, text: `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}` };
  }),
];
for (const label of labels) {
  label.node = document.createElement('span');
  label.node.textContent = label.text;
  $('#marks').prepend(label.node);
}

/** The flight: which view the camera has at each point of the page. The first two follow the price through the day. */
function flight(wide) {
  const across = (minute) => (4.4 * minute) / SESSION;
  const at = across(Math.min(day.minute, 300));
  // Beside a headline the land stays put and the price crosses it. A phone has to follow the price.
  const first = across(clamp(day.minute, 80, wide ? 130 : 270));
  const up = [0, 1, 0];
  const { y, z } = gaze;
  return [
    [0, { eye: [first - 1.4, 1.9 + y, 2.9 + z], target: [first + 1, 0.1 + y, z], up, fov: 38, shift: wide ? [0.06, -0.4] : [0, -0.4] }],
    [1, { eye: [at - 1.6, 1.3 + y, -0.6 + z], target: [at + 0.8, -0.1 + y, 0.3 + z], up, fov: 44, shift: wide ? [-0.35, 0] : [0, 0.35] }],
    [1.5, { eye: [4.0, 2.5, 2.6], target: [3.3, 0, 0.2], up, fov: 44, shift: [0, 0] }],
    [2, { eye: [6.6, 0.9, 0.9], target: [4.2, 0.3, -0.1], up, fov: 44, shift: wide ? [0.47, -0.05] : [0, 0.3] }],
    [2.5, { eye: [3.7, 4.2, 2.8], target: [2.4, 0, 0], up: [0, 1, -0.4], fov: 38, shift: [0, 0] }],
    [3, { eye: [2.2, 6.4, 0], target: [2.2, 0, 0], up: [0, 0, -1], fov: 32, shift: [0, 0] }],
  ];
}

function measure() {
  const width = document.documentElement.clientWidth;
  const height = canvas.clientHeight;
  const words = $('.above .words');
  const wide = width > 832;
  const edge = parseFloat(getComputedStyle($('.hero')).paddingLeft);
  const stage = $('.stage').clientHeight;
  const [bar, gap, foot] = [$('.bar').offsetHeight + 12, 28, wide ? 40 : 100];
  const shape = APP.width / APP.height;

  // The app's window goes under its heading or beside it, whichever leaves it larger.
  words.className = 'words';
  let under = width - 2 * edge;
  let heading = 0;
  for (let i = 0; i < 6; i += 1) { // A narrower window can wrap its heading, which leaves less room.
    Object.assign(words.style, { left: '0', right: `${width - under}px` });
    heading = words.offsetHeight;
    const fits = Math.max(SMALLEST, (stage - bar - heading - gap - foot) * shape);
    if (fits >= under - 1) break;
    under = fits;
  }
  const column = 20 * parseFloat(getComputedStyle(document.documentElement).fontSize);
  const besideIt = Math.min(width - 2 * edge - column - 2 * gap, (stage - bar - foot) * shape);
  const beside = besideIt > Math.max(SMALLEST, under);
  const size = beside ? besideIt : under;
  const tall = size / shape;
  const left = beside ? width - edge - size : (width - size) / 2;
  const top = beside ? bar + (stage - bar - foot - tall) / 2 : bar + heading + gap + Math.max(0, (stage - bar - heading - gap - foot - tall) / 2);
  Object.assign($('.stage figure').style, { left: `${left}px`, top: `${top}px`, width: `${size}px` });
  words.classList.toggle('beside', beside);
  Object.assign(words.style, beside
    ? { left: `${Math.max(edge, left - 2 * gap - column)}px`, right: `${width - left + 2 * gap}px`, top: `${top}px` }
    : { left: `${left}px`, right: `${left}px`, top: `${top - heading - gap}px` });
  layout = {
    width, height, wide,
    tops: beats.map((beat) => beat.offsetTop),
    end: $('#maths').offsetTop,
    stage,
    frame: {
      left: ((left + size * CHART.left) / width) * 2 - 1,
      right: ((left + size * CHART.right) / width) * 2 - 1,
      top: 1 - ((top + tall * CHART.top) / height) * 2,
      bottom: 1 - ((top + tall * CHART.bottom) / height) * 2,
    },
  };
  density = Math.min(devicePixelRatio, 2);
  scene?.resize(density);
}

/** How far through the sections the page is: 0 at the top, 1 at the second section, and so on. */
function progress() {
  const { tops, end, height } = layout;
  let i = tops.length - 1;
  while (i > 0 && scrollY < tops[i]) i -= 1;
  const next = tops[i + 1] ?? end - height;
  return i + clamp((scrollY - tops[i]) / (next - tops[i]));
}

function follow(elapsed) {
  const keep = Math.exp(-elapsed * 3);
  const height = scene.height(day.price, Math.min(day.minute, 300), day.volatility);
  gaze.z = gaze.z * keep + ((OPEN_PRICE - day.price) / 100) * 0.8 * (1 - keep);
  gaze.y = gaze.y * keep + Math.max(-0.25, Math.min(0.2, height * 0.4)) * (1 - keep);
}

function cameraFor(p) {
  const i = Math.floor(p);
  const aspect = layout.width / layout.height;
  // Each section holds still for a moment while it's being read.
  const when = calm ? Math.round(p) : i + ease((p - i - 0.12) / 0.8);
  const above = look(fly(flight(layout.wide), Math.min(when, 3)), aspect);
  return p < 3 ? above : blendCameras(above, chartCamera(layout.frame), calm ? 1 : ease((p - 3) / 0.4));
}

const place = (node, x, y) => { node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; };

function drawMarks(p) {
  const near = p < 1.7 ? 1 : clamp((p - 2.25) / 0.1) - clamp((p - 2.45) / 0.4); // hidden where they would sit behind words
  const minute = Math.min(day.minute, SESSION);
  const spot = scene.locate(day.price, minute, scene.height(day.price, minute, day.volatility) + 0.012);
  tag.firstChild.data = points(day.price);
  tag.style.opacity = spot.visible ? 1 - clamp((p - 3.05) / 0.2) : 0;
  place(tag, clamp(spot.x + 16, 0, layout.width - 110), Math.min(spot.y - 16, layout.height - 84));

  if (p < 1) place(grip, spot.x - grip.offsetWidth / 3, spot.y + scrollY - grip.offsetHeight / 2);

  for (const { node, minute, price } of labels) {
    const at = scene.locate(price, minute, scene.height(price, minute, day.volatility));
    const shown = at.visible && at.x > 20 && at.x < layout.width - 60 && at.y > 90 && at.y < layout.height - 40;
    node.style.opacity = shown ? near : 0;
    place(node, at.x - node.offsetWidth / 2, at.y + 10);
  }

  // The band stretches from the price to the hand. On blue ground it stretches further.
  if (pointer) {
    const [dx, dy] = [pointer.x - spot.x, pointer.y - spot.y];
    band.style.width = `${Math.hypot(dx, dy)}px`;
    band.style.transform = `translate(${spot.x}px, ${spot.y}px) rotate(${Math.atan2(dy, dx)}rad)`;
  }
  band.style.opacity = pointer ? 0.9 : 0;
}

function say() {
  const gex = day.gex / 1e9;
  if (long ? gex < -0.4 : gex > 0.4) {
    long = !long;
    answer.textContent = long ? 'Dealers push back.' : 'Dealers pile on.';
    answer.parentElement.classList.toggle('short', !long);
    day.recount(); // The sentence below describes this side of the line only.
  }
  const moved = day.price - day.grabbedAt;
  if (day.target === null || Math.abs(moved) < 0.5) {
    describe(points(day.price));
    return;
  }
  const against = Math.sign(day.traded) !== Math.sign(moved);
  ledger.innerHTML = `You pushed it <b>${moved > 0 ? 'up' : 'down'} ${Math.abs(moved).toFixed(1)} points</b>. Dealers ${day.traded > 0 ? 'bought' : 'sold'} <b class="${against ? 'pos' : 'neg'}">${money(day.traded)}</b> of the index ${against ? 'against you, which slows the move.' : 'with you, which speeds it up.'}`;
  describe(`${points(day.price)}. ${ledger.textContent}`);
}

/** Keeps the slider's value true for screen readers, once for each whole point the price moves. */
function describe(text) {
  const price = String(Math.round(day.price));
  if (hand.getAttribute('aria-valuenow') === price && hand.hasAttribute('aria-valuetext')) return;
  hand.setAttribute('aria-valuenow', price);
  hand.setAttribute('aria-valuetext', text);
}

const SAMPLE = [7360, 2600]; // the strike written out in the maths section
const parts = Object.fromEntries([...document.querySelectorAll('[data-part]')].map((node) => [node.dataset.part, node]));
function writeSum() {
  const [strike, contracts] = SAMPLE;
  const gex = strikeGex(day.price, strike, contracts, day.minute, day.volatility);
  parts.contracts.textContent = contracts.toLocaleString('en-US');
  parts.gamma.textContent = (gex / (contracts * day.price * day.price)).toFixed(4);
  parts.square.textContent = `${points(day.price)}²`;
  parts.gex.textContent = `$${(gex / 1e9).toFixed(2)}B`;
}

let last = 0;
let reported = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.05, (now - last) / 1000);
  last = now;
  seconds += elapsed;

  if (day.done) {
    closedFor += elapsed;
    if (closedFor > PAUSE) { day.restart(Math.floor(now)); closedFor = 0; seconds = 0; }
  } else {
    // Time slows while the price is held, so the pushes can be felt.
    day.step((calm ? 0 : PACE) * elapsed * (day.target === null ? 1 : 0.25), elapsed);
  }

  const p = progress();
  // The picture scrolls away with its section but the ground doesn't, so the ground goes once it's covered.
  const cover = ease((p - 3.42) / 0.16);
  const covered = cover === 1 && picture.naturalWidth > 0; // A picture still loading covers nothing.
  const shown = scrollY < layout.end && !covered;
  picture.style.opacity = cover;
  $('.above .words').style.opacity = ease((p - 2.8) / 0.2);
  document.body.classList.toggle('scrolled', scrollY > 40);
  canvas.style.visibility = shown ? 'visible' : 'hidden';
  $('#marks').hidden = !shown;
  $('#status').style.opacity = 1 - clamp((p - 0.1) / 0.15);
  if (p > 3.8) writeSum();
  if (!shown) return;

  const settle = closedFor > PAUSE - 0.6 ? 1 - ease((closedFor - PAUSE + 0.6) / 0.6) : 1;
  const rise = calm ? 1 : (1 - (1 - clamp(seconds / RISE)) ** 3) * settle;
  const above = ease((p - 2.45) / 0.5);
  follow(elapsed);
  scene.draw(day, { camera: cameraFor(p), rise, flatten: above, density });
  drawMarks(p);
  say();

  if (now - reported > 500) {
    reported = now;
    const rate = `${(GAMMAS_PER_FRAME / 1e6).toFixed(1)} million gammas a frame`;
    $('#speed').textContent = scene.milliseconds ? `${rate}, ${scene.milliseconds.toFixed(1)} ms on your graphics card` : rate;
    // A slow graphics card gets fewer pixels, never a slower hand.
    if (scene.milliseconds > 14 && density > 1) { density = Math.max(1, density * 0.75); scene.resize(density); scene.milliseconds = null; }
  }
}

function drag() {
  let from = null;
  let letGo = 0;
  const touch = () => { touched = true; $('#hint').style.visibility = 'hidden'; };
  /** The price under a pointer: how far it has moved along the ground's own price direction. */
  const priceAt = (event) => {
    const up = scene.height(day.price, day.minute, day.volatility);
    const [a, b] = [scene.locate(from.price - 5, day.minute, up), scene.locate(from.price + 5, day.minute, up)];
    const [dx, dy] = [(b.x - a.x) / 10, (b.y - a.y) / 10];
    return from.price + ((event.clientX - from.x) * dx + (event.clientY - from.y) * dy) / (dx * dx + dy * dy);
  };
  hand.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    clearTimeout(letGo);
    hand.setPointerCapture(event.pointerId);
    from = { x: event.clientX, y: event.clientY, price: day.price };
    pointer = { x: event.clientX, y: event.clientY };
    day.grab(day.price);
    touch();
  });
  hand.addEventListener('pointermove', (event) => {
    if (!from) return;
    pointer = { x: event.clientX, y: event.clientY };
    day.grab(priceAt(event));
  });
  const release = () => { from = null; pointer = null; day.release(); hand.removeAttribute('aria-valuetext'); $('#said').textContent = touched ? ledger.textContent : ''; };
  hand.addEventListener('pointerup', release);
  hand.addEventListener('pointercancel', release);

  addEventListener('keydown', (event) => {
    const push = { ArrowDown: -1, ArrowLeft: -1, ArrowUp: 1, ArrowRight: 1 }[event.key];
    if (!push || from || event.ctrlKey || event.metaKey || event.altKey || document.activeElement !== hand && /Up|Down/.test(event.key) || scrollY > layout.height || event.target.closest('pre, .command')) return;
    event.preventDefault();
    day.grab((day.target ?? day.price) + push * (event.shiftKey ? 12 : 5));
    clearTimeout(letGo);
    letGo = setTimeout(release, 700);
    touch();
  });
}

function install() {
  const system = /Windows/.test(navigator.userAgent) ? 'windows' : /Mac OS X/.test(navigator.userAgent) && !navigator.maxTouchPoints ? 'mac' : /Linux|X11/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent) ? 'linux' : null;
  const mine = system && $(`[data-os~=${system}]`);
  if (!system) $('#release').prepend('Rehedge is made for a computer, so open rehedge.in there. ');
  if (mine) { mine.classList.add('yours'); mine.parentElement.prepend(mine); }

  for (const button of document.querySelectorAll('.command button')) {
    button.addEventListener('click', async () => {
      const code = button.previousElementSibling;
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = 'Copied';
        $('#said').textContent = 'Copied';
      } catch {
        getSelection().selectAllChildren(code); // Copying was refused, so select it for them.
        button.textContent = 'Selected';
      }
      setTimeout(() => { button.textContent = 'Copy'; }, 1600);
    });
  }

  // The page already says which version the commands need. This makes it exact when GitHub answers.
  fetch('https://api.github.com/repos/puneet-chandna/rehedge/releases/latest')
    .then((reply) => (reply.ok ? reply.json() : null))
    .then((release) => {
      if (release) $('#needs').textContent = `The latest version is ${release.tag_name.replace(/^v/, '')}.`;
    })
    .catch(() => {}); // Offline or rate limited. The page is complete without it.
}

function weigh() {
  const files = performance.getEntriesByType('resource').filter(({ name }) => /\.(js|css)$/.test(new URL(name).pathname));
  const size = files.reduce((sum, { decodedBodySize }) => sum + decodedBodySize, 0);
  if (size) $('#weight').textContent = `This page has no framework and no libraries, only ${Math.round(size / 1024)} KB of code. View the source: it’s written to be read.`;
}

install();
writeSum();
$('#points').textContent = POINTS.toLocaleString('en-US');
$('#shader').textContent = TERRAIN_VERTEX.trim();
addEventListener('load', weigh);
try {
  scene = new Scene(canvas);
  measure();
  drag();
  if (opening && calm) seconds = RISE;
  requestAnimationFrame((now) => { last = now; frame(now); });
  console.log('%cRehedge', 'font: 500 28px sans-serif; color: #f5c542', '\nThe whole page is market.js, scene.js and page.js. The maths has tests.\nhttps://github.com/puneet-chandna/rehedge');
} catch (error) {
  console.warn(error.message);
  document.body.classList.add('still');
  measure();
}
new ResizeObserver(measure).observe(document.body);
document.fonts.ready.then(measure);
