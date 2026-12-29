// The final picture: one pass over the finished frame, after the scene is drawn. It grades the whole picture (scan,
// stand-ins and kit alike: exposure, white balance, saturation, contrast) and bends it for a fisheye lens.
// It reads the frame straight back off the canvas and draws over it, so whatever later reads the canvas (the live
// view, the Cut, the video, saved frames, thumbnails) gets the same picture. With no grade and no fisheye it is
// skipped and costs nothing. Raw WebGL 2: the library build has no post-processing classes to lean on.
// It also makes motion blur (main.js picks the moments): each moment across the shutter is drawn as usual, read off the
// canvas and added in linear light to a floating-point picture (light adds up, screen values do not), and the grade and
// the fisheye then run once on the average, so a blurred frame is graded and bent exactly as a sharp one.

const VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// The grade works on light, not on screen values: decode, white balance and exposure as gains, saturation around the
// luminance, a soft shoulder so a brighter exposure rolls off into white instead of clipping, encode, then contrast
// around mid grey. Fisheye: an equisolid lens (r = 2f sin(a/2), as most real 8 mm fisheyes are) fitted so the frame's
// corners stay where they are; each pixel reads the straight picture at the angle the fisheye would put there.
const FS = `#version 300 es
precision highp float;
precision highp sampler2D; // a motion blur sum holds values far above 1, more than a low-precision read keeps
uniform sampler2D uSrc;
uniform vec2 uSize;
uniform vec3 uWB;
uniform vec4 uTone; // exposure gain, saturation, contrast, shoulder
uniform vec4 uFish; // centre x, centre y (device pixels), focal length of the straight picture, of the fisheye
uniform float uFishR; // corner radius; 0: no fisheye
uniform float uAcc; // 1: the source is a motion blur sum in linear light, its alpha the number of moments in it
out vec4 outColor;
void main() {
  vec2 p = gl_FragCoord.xy;
  if (uFishR > 0.0) {
    vec2 d = p - uFish.xy; float r = length(d);
    if (r > 0.001 && r < uFishR) { float a = 2.0 * asin(min(r / (2.0 * uFish.w), 1.0)); p = uFish.xy + d * (uFish.z * tan(a) / r); }
  }
  vec4 s = texture(uSrc, p / uSize);
  vec3 c = s.rgb;
  if (uAcc > 0.5) { vec3 m = max(s.rgb / max(s.a, 1.0), 0.0); c = mix(m * 12.92, 1.055 * pow(m, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, m)); } // the average, back to screen values as a sharp frame has them
  vec3 l = pow(c, vec3(2.2)) * uWB * uTone.x;
  float y = dot(l, vec3(0.2126, 0.7152, 0.0722));
  l = max(mix(vec3(y), l, uTone.y), 0.0);
  vec3 over = max(l - 0.8, 0.0);
  l = min(l, vec3(0.8)) + over / (1.0 + uTone.w * over);
  c = pow(l, vec3(1.0 / 2.2));
  c = (c - 0.46) * uTone.z + 0.46;
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

// One moment of a motion blur: the frame as drawn, decoded to linear light (the exact sRGB curve three encodes with), added
// to the sum by blending. Alpha is 1 per moment, so the sum's alpha counts them and the average needs no other number.
const ACC = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
out vec4 outColor;
void main() {
  vec3 c = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0).rgb;
  outColor = vec4(mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)), 1.0);
}`;
const NONE = { wb: [1, 1, 1], gain: 1, sat: 1, con: 1, roll: 0 }; // no grade: the average as it is

// A grade { exposure (stops), contrast, saturation, warmth (each -1 to 1, 0 as scanned) } as the numbers the shader takes.
export function gradeUniforms(g) {
  const gain = Math.pow(2, g.exposure || 0), w = Math.max(-1.5, Math.min(1.5, g.warmth || 0));
  // Warmth as a white balance shift: about 1500 K warmer or cooler at the ends of the slider (approximate), luminance kept.
  const r = 1 + 0.2 * w, b = 1 - 0.2 * w, n = 0.2126 * r + 0.7152 + 0.0722 * b, wb = [r / n, 1 / n, b / n];
  const top = gain * Math.max(...wb), knee = 0.8; // the brightest the picture can now be, and where the shoulder starts
  return { wb, gain, sat: Math.max(0, 1 + (g.saturation || 0)), con: Math.max(0.2, 1 + 0.6 * (g.contrast || 0)), roll: top > 1 ? (top - 1) / ((1 - knee) * (top - knee)) : 0 };
}

// The same grade and bend worked out by the processor, for a small picture drawn on the side (viewer.js sidePicture).
// src: rows from the bottom up, as the graphics card gives them. out: rows from the top down, as a page wants them.
export function paintPixels(src, w, h, p, out) {
  const g = p || NONE, plainGrade = !p || (g.gain === 1 && g.sat === 1 && g.con === 1 && !g.roll && g.wb.every((x) => x === 1));
  const dec = [0, 1, 2].map((c) => { const t = new Float32Array(256); for (let i = 0; i < 256; i++) t[i] = Math.pow(i / 255, 2.2) * g.wb[c] * g.gain; return t; });
  const enc = plainGrade ? null : (() => { const t = new Uint8ClampedArray(4097); for (let i = 0; i <= 4096; i++) t[i] = Math.round(((Math.pow((i / 4096) ** 2, 1 / 2.2) - 0.46) * g.con + 0.46) * 255); return t; })();
  const f = p && p.fish, tone = (v) => { v = Math.max(0, v); const over = Math.max(v - 0.8, 0); return enc[Math.min(4096, Math.round(Math.sqrt(Math.min(v, 0.8) + over / (1 + g.roll * over)) * 4096))]; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sx = x, sy = h - 1 - y;
    if (f) { const dx = sx + 0.5 - f.cx, dy = sy + 0.5 - f.cy, r = Math.hypot(dx, dy); if (r > 0.001 && r < f.R) { const k = (f.f * Math.tan(2 * Math.asin(Math.min(r / (2 * f.fp), 1)))) / r; sx = Math.max(0, Math.min(w - 1, Math.round(f.cx + dx * k - 0.5))); sy = Math.max(0, Math.min(h - 1, Math.round(f.cy + dy * k - 0.5))); } }
    const i = (sy * w + sx) * 4, o = (y * w + x) * 4;
    if (plainGrade) { out[o] = src[i]; out[o + 1] = src[i + 1]; out[o + 2] = src[i + 2]; }
    else {
      const r = dec[0][src[i]], gr = dec[1][src[i + 1]], b = dec[2][src[i + 2]], l = r * 0.2126 + gr * 0.7152 + b * 0.0722;
      out[o] = tone(l + (r - l) * g.sat); out[o + 1] = tone(l + (gr - l) * g.sat); out[o + 2] = tone(l + (b - l) * g.sat);
    }
    out[o + 3] = 255;
  }
  return out;
}

export function createFinalPass(renderer) {
  const gl = renderer.getContext();
  let prog = null, vao = null, tex = null, tw = 0, th = 0, loc = null, broken = false;
  // acc: the motion blur sum { prog, uSrc, tex, fb, w, h }; false where this computer's graphics cannot hold a floating-point
  // picture (no EXT_color_buffer_float), and then every frame is drawn sharp.
  let acc = null, floats = null;
  const link = (fs) => {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  };
  function setup() {
    const p = link(FS);
    prog = p; loc = {}; for (const k of ['uSrc', 'uSize', 'uWB', 'uTone', 'uFish', 'uFishR', 'uAcc']) loc[k] = gl.getUniformLocation(p, k);
    vao = gl.createVertexArray(); tex = gl.createTexture();
  }
  // The frame just drawn on the canvas, copied into tex (on texture unit 0). False if the pass cannot run here.
  function grab() {
    if (broken || renderer.getRenderTarget()) return false;
    try { if (!prog) setup(); } catch (err) { broken = true; console.warn('Final picture pass unavailable:', err); return false; }
    const w = gl.drawingBufferWidth, hh = gl.drawingBufferHeight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    if (w !== tw || hh !== th) { // RGB: a copy from a canvas without alpha into RGBA is not allowed
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, hh, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      tw = w; th = hh;
    }
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, hh);
    return true;
  }
  const plain = (w, hh) => { gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.STENCIL_TEST); gl.colorMask(true, true, true, true); gl.viewport(0, 0, w, hh); };
  // The grade (and fisheye) shader over the whole canvas, reading src: the frame as drawn, or with sum the motion blur sum.
  function draw(p, src, sum) {
    const w = gl.drawingBufferWidth, hh = gl.drawingBufferHeight;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); plain(w, hh);
    gl.useProgram(prog); gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(loc.uSrc, 0); gl.uniform2f(loc.uSize, w, hh); gl.uniform1f(loc.uAcc, sum ? 1 : 0);
    gl.uniform3f(loc.uWB, p.wb[0], p.wb[1], p.wb[2]); gl.uniform4f(loc.uTone, p.gain, p.sat, p.con, p.roll);
    const f = p.fish; gl.uniform4f(loc.uFish, f ? f.cx : 0, f ? f.cy : 0, f ? f.f : 1, f ? f.fp : 1); gl.uniform1f(loc.uFishR, f ? f.R : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null);
  }
  const dropSum = () => { if (acc && acc.tex) { gl.deleteTexture(acc.tex); gl.deleteFramebuffer(acc.fb); acc.tex = acc.fb = null; acc.w = acc.h = 0; } };
  // The sum, the size of the canvas: half floats (filterable, and blendable without another extension) hold 32 moments
  // well inside what an 8-bit frame can show. A size the graphics cannot hold just fails this once.
  function sumReady() {
    if (acc === false || broken) return false;
    const w = gl.drawingBufferWidth, hh = gl.drawingBufferHeight;
    try {
      if (!prog) setup();
      if (!acc) { if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('no floating-point pictures'); const p = link(ACC); acc = { prog: p, uSrc: gl.getUniformLocation(p, 'uSrc'), tex: null, fb: null, w: 0, h: 0 }; }
    } catch (err) { console.warn('Motion blur unavailable, frames are drawn sharp:', err); acc = false; return false; }
    if (acc.tex && acc.w === w && acc.h === hh) return true;
    dropSum();
    acc.tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, acc.tex);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, hh, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    acc.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, acc.tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, null);
    if (!ok) { dropSum(); return false; }
    acc.w = w; acc.h = hh;
    return true;
  }
  const sumFits = () => !!(acc && acc.tex && acc.w === gl.drawingBufferWidth && acc.h === gl.drawingBufferHeight);
  return {
    // p: null (leave the frame as drawn), or { wb, gain, sat, con, roll } from gradeUniforms, plus fish: { cx, cy, f, fp, R } in device pixels.
    apply(p) {
      if (!p || !grab()) return;
      draw(p, tex, false);
      renderer.resetState(); // three keeps its own record of the GL state: it must not trust it after this
    },
    // Motion blur. canBlur: whether it can be had here. blurStart: an empty sum the size of the canvas (false: draw sharp).
    // blurAdd: the frame just drawn (without the final pass) joins the sum. blurShow: the average so far, graded and bent by p
    // (null: no grade), onto the canvas. blurFree: give the sum's memory back (a 3840-pixel sum is about 60 MB).
    canBlur() { if (floats == null) floats = !!gl.getExtension('EXT_color_buffer_float'); return acc !== false && !broken && floats; },
    blurStart() {
      if (renderer.getRenderTarget() || !sumReady()) { renderer.resetState(); return false; }
      gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fb); plain(acc.w, acc.h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      renderer.resetState();
      return true;
    },
    blurAdd() {
      if (!sumFits() || !grab()) return false;
      gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fb); plain(acc.w, acc.h);
      gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(acc.prog); gl.bindVertexArray(vao); gl.uniform1i(acc.uSrc, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND); gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      renderer.resetState();
      return true;
    },
    blurShow(p) {
      if (!sumFits() || broken || renderer.getRenderTarget()) return false;
      draw(p || NONE, acc.tex, true);
      renderer.resetState();
      return true;
    },
    blurFree() { dropSum(); },
  };
}
