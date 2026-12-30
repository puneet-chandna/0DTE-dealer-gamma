// Draws the trading day as ground: time to the right, price into the distance, dealer gamma as height.
// There are no vertex buffers. Each vertex works out its own price and minute from its number,
// then adds up Black-Scholes gamma over every strike.
import { CHAIN, HALF_RANGE, LAST, OPEN_PRICE, SESSION, netGex } from './market.js';

const COLUMNS = 440;
const ROWS = 230;
const LENGTH = 4.4; // the day, in world units. 100 points of price is 1 unit.
export const POINTS = COLUMNS * (ROWS + 1);
export const GAMMAS_PER_FRAME = COLUMNS * 2 * ROWS * CHAIN.length;

const SHARED = `#version 300 es
precision highp float;
const float OPEN = ${OPEN_PRICE.toFixed(1)}, HALF = ${HALF_RANGE.toFixed(1)}, SESSION = ${SESSION.toFixed(1)};
const float LAST = ${LAST.toFixed(2)}, LENGTH = ${LENGTH.toFixed(2)};
uniform mat4 camera;
uniform float now, rise;
`;

const GROUND = `
const int STRIKES = ${CHAIN.length};
uniform vec2 chain[STRIKES];   // strike, net contracts
uniform float sigma;           // implied volatility

// Dollars dealers must trade for a 1% move, in billions.
float netGex(float price, float minute) {
  float years = max(SESSION - minute, LAST) / 525960.0;
  float spread = sigma * sqrt(years), total = 0.0;
  for (int i = 0; i < STRIKES; i++) {
    float d1 = (log(price / chain[i].x) + (0.0213 + 0.5 * sigma * sigma) * years) / spread;
    total += chain[i].y * exp(-0.5 * d1 * d1);
  }
  return total * price * 1e-9 / (spread * 2.5066283);
}

// Gamma grows without limit into the close, so tall ground is compressed to stay on screen.
float height(float gex) { return rise * 0.075 * gex / pow(1.0 + abs(gex) / 6.0, 0.48); }
vec3 world(float price, float minute, float up) {
  return vec3(LENGTH * minute / SESSION, up, (OPEN - price) / 100.0);
}
`;

export const TERRAIN_VERTEX = `${SHARED}${GROUND}
uniform ivec2 grid;
out vec3 position;
out vec2 place;
out float gex;

void main() {
  float across = float(gl_VertexID >> 1) / float(grid.x - 1);
  float along = float(gl_InstanceID + (gl_VertexID & 1)) / float(grid.y);
  place = vec2(OPEN + HALF * (2.0 * across - 1.0),
               SESSION * (1.0 - pow(1.0 - along, 1.7)));   // more rows near the close
  gex = netGex(place.x, place.y);
  position = world(place.x, place.y, height(gex));
  gl_Position = camera * vec4(position, 1.0);
}`;

const TERRAIN_FRAGMENT = `${SHARED}
uniform float flatten;
in vec3 position;
in vec2 place;
in float gex;
out vec4 color;

// A line one to two pixels wide wherever v is a whole number, at any distance.
float line(float v, float width) {
  float size = fwidth(v);
  float edge = abs(fract(v - 0.5) - 0.5) / size;
  return (1.0 - smoothstep(width - 0.5, width + 0.5, edge)) * (1.0 - smoothstep(0.25, 0.6, size));
}

void main() {
  vec3 blue = vec3(0.435, 0.702, 0.784), orange = vec3(0.851, 0.475, 0.247);
  vec3 bare = vec3(0.30, 0.30, 0.285), night = vec3(0.055);
  float strength = smoothstep(0.0, 9.0, abs(gex));
  vec3 tone = mix(bare, gex > 0.0 ? blue : orange, smoothstep(0.05, 0.75, strength));

  vec3 normal = normalize(cross(dFdx(position), dFdy(position)));
  float light = 0.35 + 0.65 * abs(dot(normal, normalize(vec3(-0.75, 0.45, 0.35))));
  float past = 1.0 - smoothstep(now - 1.0, now + 1.0, place.y);

  vec3 fill = mix(night, tone, mix(0.09, 0.36, strength) * mix(light, 0.75, flatten));
  float minutes = line(place.y / 5.0, 0.55), strikes = line((place.x - OPEN) / 10.0, 0.5);
  float ink = max(minutes * mix(0.62, 0.12, flatten), strikes * mix(0.22, 0.4, flatten));
  vec3 shade = mix(fill, tone * (0.65 + 0.6 * light), ink);
  shade = mix(shade, mix(night, vec3(dot(shade, vec3(0.33))), 0.75), past * 0.62 * (1.0 - flatten));

  // This minute's gamma, strike by strike, as one bright slice.
  float slice = 1.0 - smoothstep(0.6, 1.8, abs(place.y - now) / fwidth(place.y));
  shade = mix(shade, mix(vec3(0.925, 0.922, 0.906), tone * 1.35, 0.35), slice * 0.85);

  float edge = smoothstep(0.0, 0.10, 1.0 - abs(place.x - OPEN) / HALF);
  color = vec4(mix(night, shade, mix(edge, 1.0, flatten)), 1.0);
}`;

// The price: where it has been in white, and where it stands now, carried to the close, in yellow.
// Each minute is one short stroke with round ends, so sharp turns stay clean.
const PATH_VERTEX = `${SHARED}${GROUND}
uniform sampler2D path;
uniform vec2 pixels;
uniform float width;
flat out vec2 from, to;
flat out float minute;

vec4 at(int i) {
  float price = texelFetch(path, ivec2(i, 0), 0).r, m = float(i);
  return camera * vec4(world(price, m, height(netGex(price, m)) + 0.012), 1.0);
}

void main() {
  vec4 a = at(gl_InstanceID), b = at(gl_InstanceID + 1);
  from = (a.xy / a.w * 0.5 + 0.5) * pixels;
  to = (b.xy / b.w * 0.5 + 0.5) * pixels;
  minute = float(gl_InstanceID);
  vec2 along = normalize(to - from + vec2(1e-4, 0.0)), across = vec2(-along.y, along.x);
  bool end = gl_VertexID > 1;
  vec2 here = (end ? to + along * width : from - along * width) + across * (float(gl_VertexID & 1) * 2.0 - 1.0) * width;
  vec4 near = end ? b : a;
  // Drawn a little nearer than it is, so the ground it lies on can't cut into it.
  gl_Position = near.w > 0.0 ? vec4(here / pixels * 2.0 - 1.0, near.z / near.w - 0.012 / (near.w * near.w), 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const PATH_FRAGMENT = `${SHARED}
uniform float width;
flat in vec2 from, to;
flat in float minute;
out vec4 color;
void main() {
  vec2 line = to - from, off = gl_FragCoord.xy - from;
  float away = length(off - line * clamp(dot(off, line) / max(dot(line, line), 1e-4), 0.0, 1.0));
  bool ahead = minute >= now;
  float radius = (width - 1.0) * (ahead ? 0.55 : 0.85);
  color = vec4(ahead ? vec3(0.961, 0.773, 0.259) : vec3(0.925, 0.922, 0.906), 1.0 - smoothstep(radius - 0.5, radius + 0.5, away));
}`;

export class Scene {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.canvas = canvas;
    this.gl = gl;
    this.ground = program(gl, TERRAIN_VERTEX, TERRAIN_FRAGMENT);
    this.line = program(gl, PATH_VERTEX, PATH_FRAGMENT);
    this.chain = new Float32Array(CHAIN.flat());
    this.camera = new Float32Array(16);
    this.rise = 0;
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, SESSION + 1, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.055, 0.055, 0.055, 1);
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.pending = null;
    this.milliseconds = null;
  }

  resize(density) {
    this.canvas.width = Math.round(this.canvas.clientWidth * density);
    this.canvas.height = Math.round(this.canvas.clientHeight * density);
  }

  draw(day, { camera, rise, flatten, density }) {
    const { gl, canvas } = this;
    this.camera.set(camera);
    this.rise = rise;
    const timing = this.startTimer();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    for (const { handle, at } of [this.ground, this.line]) {
      gl.useProgram(handle);
      gl.uniformMatrix4fv(at.camera, false, this.camera);
      gl.uniform2fv(at.chain, this.chain);
      gl.uniform1f(at.sigma, day.volatility);
      gl.uniform1f(at.now, day.minute);
      gl.uniform1f(at.rise, rise);
    }

    gl.useProgram(this.ground.handle);
    gl.disable(gl.BLEND);
    gl.polygonOffset(1, 1);
    gl.uniform2i(this.ground.at.grid, COLUMNS, ROWS);
    gl.uniform1f(this.ground.at.flatten, flatten);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, COLUMNS * 2, ROWS);

    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SESSION + 1, 1, gl.RED, gl.FLOAT, day.path);
    gl.useProgram(this.line.handle);
    gl.enable(gl.BLEND);
    gl.depthMask(false); // or one stroke's soft edge would hide the next stroke
    gl.polygonOffset(-2, -2);
    gl.uniform2f(this.line.at.pixels, canvas.width, canvas.height);
    gl.uniform1f(this.line.at.width, 1 + 1.7 * density);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, SESSION);
    gl.depthMask(true);
    if (timing) gl.endQuery(this.timer.TIME_ELAPSED_EXT);
  }

  /** Where a price and minute appear on screen, in CSS pixels. */
  locate(price, minute, up = 0) {
    const m = this.camera;
    const [x, y, z] = [(LENGTH * minute) / SESSION, up, (OPEN_PRICE - price) / 100];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return {
      x: (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2) * this.canvas.clientWidth,
      y: ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2) * this.canvas.clientHeight,
      visible: w > 0,
    };
  }

  /** Height of the ground, as the shader has it. */
  height(price, minute, sigma) {
    const gex = netGex(price, minute, sigma) / 1e9;
    return (this.rise * 0.075 * gex) / (1 + Math.abs(gex) / 6) ** 0.48;
  }

  /** Asks the graphics card how long it took. The answer arrives a few frames later. */
  startTimer() {
    const { gl, timer } = this;
    if (!timer) return false;
    if (this.pending) {
      if (!gl.getQueryParameter(this.pending, gl.QUERY_RESULT_AVAILABLE)) return false;
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
        const latest = gl.getQueryParameter(this.pending, gl.QUERY_RESULT) / 1e6;
        this.milliseconds = this.milliseconds === null ? latest : this.milliseconds * 0.9 + latest * 0.1;
      }
      gl.deleteQuery(this.pending);
    }
    this.pending = gl.createQuery();
    gl.beginQuery(timer.TIME_ELAPSED_EXT, this.pending);
    return true;
  }
}

function program(gl, vertex, fragment) {
  const handle = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(handle, shader);
  }
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(handle));
  const at = {};
  for (let i = 0; i < gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS); i += 1) {
    const { name } = gl.getActiveUniform(handle, i);
    at[name.replace('[0]', '')] = gl.getUniformLocation(handle, name);
  }
  return { handle, at };
}

// Cameras. A view is { eye, target, up, fov }, and views blend smoothly into each other.

const subtract = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((v) => v / Math.hypot(...a));
const mix = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => mix(v, b[i], t)) : a + (b - a) * t);

/** Flies through a list of [when, view] in one smooth curve (Catmull-Rom). */
export function fly(stops, when) {
  const i = Math.max(1, Math.min(stops.length - 1, stops.findIndex(([at]) => at >= when)));
  const [[a, from], [b, to]] = [stops[i - 1], stops[i]];
  const [before, after] = [stops[i - 2] ?? stops[i - 1], stops[i + 1] ?? stops[i]];
  const t = Math.min(1, Math.max(0, (when - a) / (b - a)));
  const curve = (p0, p1, p2, p3) => {
    if (Array.isArray(p1)) return p1.map((_, k) => curve(p0[k], p1[k], p2[k], p3[k]));
    const leave = i > 1 ? ((p2 - p0) / (b - before[0])) * (b - a) : p2 - p1;
    const arrive = i < stops.length - 1 ? ((p3 - p1) / (after[0] - a)) * (b - a) : p2 - p1;
    return ((2 * t - 3) * t * t + 1) * p1 + ((t - 2) * t + 1) * t * leave + (3 - 2 * t) * t * t * p2 + (t - 1) * t * t * arrive;
  };
  return Object.fromEntries(Object.keys(from).map((key) => [key, curve(before[1][key], from[key], to[key], after[1][key])]));
}

export function look({ eye, target, up, fov, shift }, aspect) {
  const back = unit(subtract(eye, target));
  const right = unit(cross(up, back));
  const top = cross(back, right);
  // Narrow screens keep the same width of ground in view.
  const scale = 1 / Math.tan((fov * Math.PI) / 360) * Math.min(1, Math.max(0.5, aspect / 1.5));
  const [near, far] = [0.05, 40];
  const depth = (far + near) / (near - far);
  const x = [...right.map((v) => (v * scale) / aspect), (-dot(right, eye) * scale) / aspect];
  const y = [...top.map((v) => v * scale), -dot(top, eye) * scale];
  const z = [...back, -dot(back, eye)];
  const m = [];
  for (let i = 0; i < 4; i += 1) {
    const w = -z[i];
    m.push(x[i] + shift[0] * w, y[i] + shift[1] * w, z[i] * depth + (i === 3 ? (2 * far * near) / (near - far) : 0), w);
  }
  return m;
}

/** The day seen from straight above, filling a box on screen: time across, price up. That is the app's chart. */
export function chartCamera({ left, right, top, bottom }) {
  const time = (right - left) / LENGTH;
  const price = ((top - bottom) / 2) / (HALF_RANGE / 100);
  return [time, 0, 0, 0, 0, 0, -0.1, 0, 0, -price, 0, 0, left, (top + bottom) / 2, 0, 1];
}

/** Moves between two finished cameras, once they are close enough for a straight blend. */
export function blendCameras(a, b, t) {
  const distance = (LENGTH / 2) * a[3] + a[15];
  return a.map((v, i) => mix(v / distance, b[i], t));
}
