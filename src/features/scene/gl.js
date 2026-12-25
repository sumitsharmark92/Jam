// The light of the room, drawn by the graphics chip: one photo of haze and beams, lit by whatever hangs on the big screen.
// Beams, haze, crowd, flames and spotlight are one small shader, so a phone hardly notices. Everything is measured in
// "hall units": in the tall photo the screen is 276 units wide, and the camera says where that is on the page.
import { lightOf } from '../../ui/light.js';

const VERT = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uStage, uA, uB, uLA, uLB, uN;
uniform vec2 uRes, uSize, uAsp; uniform vec3 uCam, uMap, uSpotCol, uWash, uAvA, uAvB; uniform vec4 uWall, uSpot, uFlames;
uniform float uK, uT, uBeat, uPower, uMix, uFlash, uFire, uJump, uTempo, uFade, uBase, uDots, uWallOn;
out vec4 o;
float n(vec2 p){ return texture(uN, p).r; }
float grain(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 fit(vec2 uv, float pic){ float w = uWall.z / uWall.w; return (uv - .5) * (w > pic ? vec2(1., pic / w) : vec2(w / pic, 1.)) + .5; }
// flames from the edge of the stage, behind the crowd
vec3 fire(vec2 p){
  vec3 s = vec3(0.);
  for (int j = 0; j < 4; j++) {
    float i = float(j), x = uFlames[j], big = j == 0 || j == 3 ? 1. : .6, h = (uBase - p.y) / (225. * big), dx = p.x - x;
    s += vec3(1., .33, .07) * .42 * uFire * exp(-dx * dx / 3400.) * exp(-(h - .4) * (h - .4) * 4.);
    if (h < -.04 || h > 1.3 || abs(dx) > 74.) continue;
    float up = uT * .62 + i * 1.7, warp = n(vec2(dx * .0021 + i * .31, p.y * .0019 + up * .5)) - .5, xx = dx + warp * 120. * h;
    float R = big * (7. + 34. * smoothstep(-.05, .7, h)) * (1. - .45 * smoothstep(.6, 1.15, h)), body = 1. - abs(xx) / R;
    float a = n(vec2(xx * .0052 + i * .37, p.y * .0036 + up)) - .5, b = n(vec2(xx * .0125 + i * .11, p.y * .0082 + up * 1.7)) - .5;
    float f = clamp(body * 1.05 + a * 2.6 * smoothstep(0., .45, h) + b * 1.5 - 1.9 * smoothstep(uFire * 1.2 - .5, uFire * 1.2 + .05, h), 0., 1.25);
    vec3 c = mix(vec3(.55, .04, 0.), vec3(1., .31, .02), smoothstep(.04, .4, f)); c = mix(c, vec3(1., .72, .25), smoothstep(.4, .92, f)); c = mix(c, vec3(1., .95, .8), smoothstep(.8, 1.2, f) * (1. - h));
    s += c * smoothstep(0., .4, f) * 1.5;
  }
  return s;
}
void main(){
  vec2 p = (vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uK - uCam.xy) / uCam.z, st = (p - uMap.xy) / uMap.z / uSize;
  vec2 uv = (p - uWall.xy) / uWall.zw, hs = uWall.zw * .5, v = p - uWall.xy - hs;
  // the crowd jumps with the song
  st.y += uJump * smoothstep(.56, .665, st.y) * .0085 * abs(sin(uTempo + 2.2 * n(vec2(st.x * .5, .3)) + step(.5, fract(st.x * 3.7)) * .8));
  float inside = smoothstep(0., .09, st.x) * smoothstep(1., .91, st.x) * smoothstep(0., .05, st.y) * step(st.y, 1.), L = texture(uStage, st).r * inside, turn = smoothstep(.1, .9, uMix), d = length(max(abs(v) - hs, 0.));
  // the light is the picture itself, seen very blurred, from the side it is nearest to
  vec3 near = mix(texture(uLA, clamp(uv, .04, .96)).rgb, texture(uLB, clamp(uv, .04, .96)).rgb, turn), all = mix(uAvA, uAvB, turn), col = mix(near, all, .12 + .34 * smoothstep(10., 320., d));
  col = mix(col, uWash, clamp(uFlash * .85, 0., .85) * step(.01, uWash.r + uWash.g + uWash.b));
  // beams wander, haze drifts, everything breathes with the beat
  float a = atan(v.y, v.x), sweep = .5 + .5 * sin(a * 8. + uT * .7 + 1.8 * sin(a * 3. - uT * .41)), haze = .52 + .95 * n(p * .00155 + vec2(uT * .009, -uT * .006));
  float E = (.17 * L + .98 * pow(L, 2.6)) * haze * mix(.38, 1.62, sweep) * mix(.74, 1.3, uBeat) * uPower;
  vec3 light = col * E * 1.42 + mix(col, vec3(1.), .5) * pow(max(L - .58, 0.) * 2.1, 2.5) * (.22 + sweep) * uPower * .8;
  light += col * (exp(-d / 13.) * .55 + exp(-d / 64.) * .22) * uPower * mix(.75, 1.25, uBeat) * smoothstep(.02, .12, L);
  light /= 1. + .2 * light;
  // whoever talks stands in a spotlight
  if (uSpot.z > .01) {
    vec2 s0 = vec2(uSpot.x * .72 + 55., -70.), sd = uSpot.xy - s0; float sl = length(sd), h = dot(p - s0, sd) / sl, w = abs(dot(p - s0, vec2(-sd.y, sd.x)) / sl), cone = 4. + 30. * clamp(h / sl, 0., 1.);
    light += mix(uSpotCol, vec3(1.), .18) * uSpot.z * smoothstep(cone, cone * .2, w) * smoothstep(sl + 30., sl - 30., h) * (.1 + .62 * n(p * .0028 + vec2(uT * .02, uT * .013))) * smoothstep(-10., 300., h) * mix(1., smoothstep(.03, .14, L), smoothstep(.54, .59, st.y));
  }
  if (uFire > .01) light += fire(p) * smoothstep(.03, .13, L);
  light *= smoothstep(uFade + 70., uFade - 30., p.y);
  // the big screen: one picture turns into the next, panel by panel
  float wall = step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.);
  vec3 img = vec3(0.);
  if (wall > .5) {
    vec2 cell = floor(uv * vec2(14., 14. * uWall.w / uWall.z)); float flip = clamp((uMix * 1.62 - (uv.x * .62 + grain(cell) * .38)) * 2.6, 0., 1.); vec2 q = uv;
    img = mix(texture(uA, fit(q, uAsp.x)).rgb, texture(uB, fit(q, uAsp.y)).rgb, step(.5, flip)); img *= 1. + 1.5 * flip * (1. - flip) * step(.001, uMix) * step(uMix, .999); img *= mix(1., .35, 4. * flip * (1. - flip) * step(.4, abs(fract(uv.x * 14.) - .5)));
    vec2 g = abs(fract(p * .5) - .5); img *= mix(1., .92 + .16 * smoothstep(.5, .1, max(g.x, g.y)), uDots);
    img *= mix(.97, 1.09, uBeat * uPower) * mix(.36, 1., uPower) * uWallOn;
  }
  float rim = 1. - smoothstep(0., 1.9, abs(max(abs(v.x) - hs.x, abs(v.y) - hs.y)));
  vec3 c = mix(light, img, wall); c = mix(c, c * .22, rim * .9);
  c += uFlash * vec3(.92, .96, 1.) * .2 * L * step(uWash.r + uWash.g + uWash.b, .01);
  c += (grain(gl_FragCoord.xy + fract(uT) * 91.) - .5) * .02;
  o = vec4(c, 1.);
}`;

/** A small field of soft noise that repeats at its edges: haze, flames and spotlights all read from it. */
function noise(n = 256) {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), out = new Uint8Array(n * n * 4), sum = new Float32Array(n * n), ease = t => t * t * (3 - 2 * t);
  for (const [cells, amp] of [[6, .5], [13, .27], [27, .15], [54, .08]]) { const g = Float32Array.from({ length: cells * cells }, rnd); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / n * cells, w = y / n * cells, i = u | 0, j = w | 0, a = ease(u - i), b = ease(w - j), k = (i + 1) % cells, l = (j + 1) % cells; sum[y * n + x] += amp * ((g[j * cells + i] * (1 - a) + g[j * cells + k] * a) * (1 - b) + (g[l * cells + i] * (1 - a) + g[l * cells + k] * a) * b); } }
  for (let i = 0; i < n * n; i++) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = Math.max(0, Math.min(255, (sum[i] - .5) * 330 + 128));
  return out;
}

/** The two photos: a tall one for phones, a wide one for laptops and televisions. `map` puts them into hall units. */
export const HALLS = {
  tall: { src: '/stage/stage.webp', size: [1024, 1536], map: [-132.55, -160.63, 0.6404], fade: 548, base: 486, flames: [26, 96, 294, 364], top: [195, 84], width: 390, torches: [-15, 405, 424, 498] },
  wide: { src: '/stage/wide.webp', size: [1536, 1024], map: [-60, -13, 0.664], fade: 545, base: 486, flames: [52, 186, 714, 848], top: [450, 118], width: 900, torches: [-50, 950, 452, 526] },
};
/** Fetches a picture so that the graphics chip may read it. */
export async function picture(src) {
  const r = await fetch(src);
  if (!r.ok) throw new Error(`${src}: ${r.status}`);
  const b = await r.blob();
  try { return await createImageBitmap(b); } catch { const i = new Image(); i.src = URL.createObjectURL(b); await i.decode(); return i; }
}

export class Light {
  constructor(canvas) {
    // A computer that would have to draw this without a graphics chip shows the plain picture instead (scene.css).
    const said = localStorage.getItem('jam:gl') || '', careful = this.careful = said !== 'on';
    if (careful && Date.now() - Number(said.split(' ')[1] || 0) < 30 * 86400000) throw new Error('this graphics chip was too slow'); // see tooSlow() in index.js
    const g = this.g = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: careful });
    if (!g) throw new Error('no 3D graphics here');
    const who = g.getExtension('WEBGL_debug_renderer_info');
    const name = this.name = who ? String(g.getParameter(who.UNMASKED_RENDERER_WEBGL)) : '';
    if (careful && /swiftshader|llvmpipe|software|basic render/i.test(name)) { g.getExtension('WEBGL_lose_context')?.loseContext(); throw new Error('only a pretended graphics chip'); }
    const make = (t, s) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); return x; };
    const p = g.createProgram();
    g.attachShader(p, make(g.VERTEX_SHADER, VERT)); g.attachShader(p, make(g.FRAGMENT_SHADER, FRAG));
    g.bindAttribLocation(p, 0, 'a'); g.linkProgram(p); g.flush();
    this.at = {}; this.program = p;
    Object.assign(this, { canvas, photos: {}, wall: [57, 84, 276, 272], cam: [0, 0, 1], asp: [1, 1], hung: [null, null], v: { power: 1, mix: 0, flash: 0, wash: [0, 0, 0], spot: [195, 520, 0], spotCol: [1, 1, 1], fire: 0, jump: 1, on: 1 } });
    this.prepared = this.prepare();
  }
  /** The chip translates the shader by itself, which can take a slow one a second. The page goes on meanwhile. */
  async prepare() {
    const g = this.g, p = this.program, side = g.getExtension('KHR_parallel_shader_compile');
    for (let i = 0; side && i < 200 && !g.isContextLost() && !g.getProgramParameter(p, side.COMPLETION_STATUS_KHR); i++) await new Promise(r => setTimeout(r, 30));
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p) || 'shader');
    g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    ['uStage', 'uA', 'uB', 'uLA', 'uLB', 'uN'].forEach((n, i) => g.uniform1i(this.u(n), i));
    this.bind(5, this.texture(noise(), 256, { repeat: true }));
    this.set = true;
    if (this.sized) this.size(...this.sized);
  }
  /** Notes where the chip is now. Returns a question to ask later: has it finished everything up to here? */
  finishing() {
    const g = this.g, f = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
    g.flush();
    return () => !f || g.isContextLost() || g.getSyncParameter(f, g.SYNC_STATUS) === g.SIGNALED;
  }
  end() { this.g.getExtension('WEBGL_lose_context')?.loseContext(); }
  u(name) { return (this.at[name] ??= this.g.getUniformLocation(this.program, name)); }
  size(w, h, dpr) {
    const g = this.g, cw = Math.max(1, Math.round(w * dpr)), ch = Math.max(1, Math.round(h * dpr));
    this.dpr = dpr; this.sized = [w, h, dpr];
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    if (!this.set) return;
    g.viewport(0, 0, cw, ch);
    g.uniform2f(this.u('uRes'), cw, ch); g.uniform1f(this.u('uK'), dpr);
  }
  texture(src, n = 0, { repeat = false, mips = false } = {}) {
    const g = this.g, t = g.createTexture();
    g.activeTexture(g.TEXTURE7); g.bindTexture(g.TEXTURE_2D, t);
    if (n) g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, n, n, 0, g.RGBA, g.UNSIGNED_BYTE, src); else g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src);
    if (mips) g.generateMipmap(g.TEXTURE_2D);
    const wrap = repeat ? g.REPEAT : g.CLAMP_TO_EDGE;
    for (const [k, x] of [[g.TEXTURE_WRAP_S, wrap], [g.TEXTURE_WRAP_T, wrap], [g.TEXTURE_MIN_FILTER, mips ? g.LINEAR_MIPMAP_LINEAR : g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR]]) g.texParameteri(g.TEXTURE_2D, k, x);
    return t;
  }
  bind(i, t) { const g = this.g; g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, t); }
  /** Stands in the tall or the wide hall. Its photo is fetched the first time. */
  async hall(kind) {
    this.kind = kind;
    await this.prepared;
    this.photos[kind] ||= picture(HALLS[kind].src).then(img => this.texture(img, 0, { mips: true }));
    const t = await this.photos[kind].catch(e => { this.photos[kind] = null; throw e; });
    if (this.kind !== kind) return;
    const g = this.g, h = HALLS[kind];
    this.bind(0, t);
    g.uniform2f(this.u('uSize'), ...h.size); g.uniform1f(this.u('uFade'), h.fade); g.uniform1f(this.u('uBase'), h.base);
    g.uniform4f(this.u('uFlames'), ...h.flames); g.uniform3f(this.u('uMap'), ...h.map);
    this.ready = true;
  }
  /** Gets a picture ready for the wall, with the light it throws. */
  make(img) {
    const l = lightOf(img);
    return { pic: this.texture(img, 0, { mips: true }), light: this.texture(l.map, l.n), avg: l.avg, map: Float32Array.from(l.map), asp: (img.naturalWidth || img.videoWidth || img.width) / (img.naturalHeight || img.videoHeight || img.height) };
  }
  hang(slot, p) {
    const g = this.g, old = this.hung[slot];
    this.hung[slot] = p;
    if (old && old !== p && !this.hung.includes(old)) { g.deleteTexture(old.pic); g.deleteTexture(old.light); }
    this.bind(slot + 1, p.pic); this.bind(slot + 3, p.light);
    g.uniform3f(this.u(slot ? 'uAvB' : 'uAvA'), ...p.avg);
    this.asp[slot] = p.asp;
    g.uniform2f(this.u('uAsp'), ...this.asp);
  }
  /** The picture that was turning up now hangs there. */
  settle() { if (this.hung[1]) this.hang(0, this.hung[1]); this.v.mix = 0; }
  /** Light from something that moves (a film, somebody's screen): a little of the new picture at a time. */
  follow(video, part = 0.3) {
    const p = this.hung[0];
    if (!p) return;
    const l = lightOf(video), g = this.g;
    for (let i = 0; i < l.map.length; i++) p.map[i] += (l.map[i] - p.map[i]) * part;
    p.avg = p.avg.map((v, i) => v + (l.avg[i] - v) * part);
    g.activeTexture(g.TEXTURE0 + 3); g.bindTexture(g.TEXTURE_2D, p.light);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, l.n, l.n, 0, g.RGBA, g.UNSIGNED_BYTE, Uint8Array.from(p.map));
    g.uniform3f(this.u('uAvA'), ...p.avg);
  }
  draw(t, beat, tempo) {
    if (!this.ready || !this.hung[0]) return false;
    const g = this.g, v = this.v, one = (n, x) => g.uniform1f(this.u(n), x);
    one('uT', t); one('uBeat', beat); one('uTempo', tempo); one('uPower', v.power); one('uMix', v.mix); one('uFlash', v.flash); one('uFire', v.fire); one('uJump', v.jump * v.power); one('uWallOn', v.on);
    one('uDots', this.dpr * this.cam[2] > 1.45 ? 1 : 0);
    g.uniform3f(this.u('uWash'), ...v.wash); g.uniform4f(this.u('uSpot'), ...v.spot, 0); g.uniform3f(this.u('uSpotCol'), ...v.spotCol);
    g.uniform3f(this.u('uCam'), ...this.cam); g.uniform4f(this.u('uWall'), ...this.wall);
    g.drawArrays(g.TRIANGLES, 0, 3);
    return true;
  }
}
