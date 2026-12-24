// The practice room: a small made-up loft, drawn in code as a Gaussian splat scan, so anyone can try TechVis (and take the
// tutorial, tour.js) without a scan of their own. Nothing is fetched, so it works from a file and with no connection.
// It is always the same room, so a project made in it finds it again when it is reopened.
export const PRACTICE_FILE = 'Practice room.ply';

const PROPS = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
const C0 = 0.28209479177387814, R2 = Math.SQRT1_2;
// Which way a flat splat faces: its thin side is its own z.
const FACE = { x: [R2, 0, R2, 0], y: [R2, R2, 0, 0], z: [1, 0, 0, 0] };

function room() {
  const out = [];
  let seed = 20241224;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  // A flat patch facing `ax` at `at`, from (u0, v0) to (u1, v1) on its other two axes, one splat every `s` metres.
  // They overlap enough that a click cannot slip between two of them (at 0.62 one in fifty did).
  // paint(u, v) gives the colour, or null for a hole (a window, a door).
  const patch = (ax, at, u0, v0, u1, v1, s, paint) => {
    const nu = Math.max(1, Math.round((u1 - u0) / s)), nv = Math.max(1, Math.round((v1 - v0) / s)), du = (u1 - u0) / nu, dv = (v1 - v0) / nv, sc = Math.log(Math.max(du, dv) * 0.76), q = FACE[ax];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u = u0 + (i + 0.5 + (rnd() - 0.5) * 0.12) * du, v = v0 + (j + 0.5 + (rnd() - 0.5) * 0.12) * dv;
      const c = paint(u, v); if (!c) continue;
      const k = 0.96 + rnd() * 0.08, p = ax === 'x' ? [at, u, v] : ax === 'y' ? [u, at, v] : [u, v, at];
      out.push([...p, (c[0] * k - 0.5) / C0, (c[1] * k - 0.5) / C0, (c[2] * k - 0.5) / C0, 5, sc, sc, Math.log(0.004), ...q]);
    }
  };
  // A box standing in the room, lit a little from above and from the windows' side.
  const box = (a, b, c, s = 0.03) => {
    patch('z', b[2], a[0], a[1], b[0], b[1], s, () => mul(c, 1.12));
    patch('x', b[0], a[1], a[2], b[1], b[2], s, () => mul(c, 0.98)); patch('x', a[0], a[1], a[2], b[1], b[2], s, () => mul(c, 0.78));
    patch('y', b[1], a[0], a[2], b[0], b[2], s, () => mul(c, 0.88)); patch('y', a[1], a[0], a[2], b[0], b[2], s, () => mul(c, 0.84));
  };
  const X = 5, Y = 4, H = 3.2; // ten metres by eight, 3.2 high
  const near = (d) => 0.72 + 0.28 * Math.min(1, d / 0.8); // darker into the corners
  const WIN = [[-2.9, -1.3], [-0.8, 0.8], [1.3, 2.9]];
  // Floor: boards, with the light of the three windows lying across them.
  const tone = Array.from({ length: 60 }, () => 0.86 + rnd() * 0.24);
  patch('z', 0, -X, -Y, X, Y, 0.036, (x, y) => {
    const b = Math.floor((y + Y) / 0.16), gap = (y + Y) / 0.16 - b < 0.07, joint = Math.abs(((x + X + b * 0.83) % 2.1) - 0.02) < 0.02;
    let c = mul([0.55, 0.4, 0.27], (gap || joint ? 0.55 : tone[b % 60]) * near(Math.min(X - Math.abs(x), Y - Math.abs(y))));
    const slant = y + (X - x) * 0.25; // the light falls at an angle
    if (x > 1.2 && x < 4.4 && WIN.some(([p, q]) => slant > p + 0.1 && slant < q - 0.1)) c = [c[0] * 1.5 + 0.1, c[1] * 1.45 + 0.07, c[2] * 1.35 + 0.02];
    return c;
  });
  // Ceiling, with beams.
  patch('z', H, -X, -Y, X, Y, 0.08, () => [0.62, 0.61, 0.58]);
  for (const x of [-3, -1, 1, 3]) { patch('z', H - 0.22, x - 0.1, -Y, x + 0.1, Y, 0.05, () => [0.32, 0.24, 0.18]); for (const s of [-0.1, 0.1]) patch('x', x + s, -Y, H - 0.22, Y, H, 0.05, () => [0.36, 0.27, 0.2]); }
  // The far wall: brick, and three tall windows.
  patch('x', X, -Y, 0, Y, H, 0.036, (y, z) => {
    const w = WIN.find(([p, q]) => y > p && y < q);
    if (w && z > 0.75 && z < 2.75) {
      const mid = Math.abs(y - (w[0] + w[1]) / 2) < 0.035 || Math.abs(z - 1.75) < 0.035, edge = Math.min(y - w[0], w[1] - y, z - 0.75, 2.75 - z) < 0.06;
      return mid || edge ? [0.16, 0.17, 0.18] : [0.8 + z * 0.05, 0.9 + z * 0.02, 0.97];
    }
    const row = Math.floor(z / 0.09), col = (y + Y) / 0.24 + (row % 2) * 0.5, mortar = z / 0.09 - row < 0.14 || col - Math.floor(col) < 0.06;
    return mul(mortar ? [0.6, 0.55, 0.5] : [0.6, 0.31, 0.23], near(Math.min(z, H - z, Y - Math.abs(y))) * (mortar ? 1 : 0.85 + ((row * 7 + Math.floor(col) * 13) % 10) * 0.03));
  });
  // The wall behind you, with a door.
  patch('x', -X, -Y, 0, Y, H, 0.045, (y, z) => {
    if (y > -0.5 && y < 0.5 && z < 2.1) return Math.min(y + 0.5, 0.5 - y, 2.1 - z) < 0.07 ? [0.9, 0.88, 0.84] : y > 0.32 && y < 0.4 && Math.abs(z - 1) < 0.05 ? [0.75, 0.62, 0.35] : [0.2, 0.36, 0.38];
    return mul(z < 0.12 ? [0.88, 0.86, 0.82] : [0.72, 0.68, 0.62], near(Math.min(z + 0.3, H - z, Y - Math.abs(y))));
  });
  // The two side walls: plaster over a painted lower half, with pictures on one of them.
  const PICS = [[-3.4, -2.3, [0.85, 0.5, 0.2]], [-1.7, -0.9, [0.2, 0.42, 0.55]], [-0.3, 0.9, [0.78, 0.74, 0.62]]];
  for (const y of [-Y, Y]) patch('y', y, -X, 0, X, H, 0.042, (x, z) => {
    const p = y > 0 && z > 1.25 && z < 2.15 && PICS.find((q) => x > q[0] && x < q[1]);
    if (p) return Math.min(x - p[0], p[1] - x, z - 1.25, 2.15 - z) < 0.05 ? [0.13, 0.13, 0.14] : z < 1.6 ? mul(p[2], 0.7) : p[2];
    return mul(z < 0.12 ? [0.88, 0.86, 0.82] : z < 1.05 ? [0.3, 0.42, 0.42] : z < 1.09 ? [0.2, 0.3, 0.3] : [0.74, 0.71, 0.65], near(Math.min(z + 0.3, H - z, X - Math.abs(x))));
  });
  // A rug left clear to act on, a sofa under the windows, a low table to one side, a floor lamp.
  patch('z', 0.012, 2.1, -1.6, 4.0, 1.6, 0.03, (x, y) => (Math.min(x - 2.1, 4.0 - x, y + 1.6, 1.6 - y) < 0.12 ? [0.82, 0.76, 0.64] : Math.abs(((x + y) % 0.5 + 0.5) % 0.5 - 0.25) < 0.05 ? [0.78, 0.6, 0.4] : [0.5, 0.2, 0.17]));
  box([3.75, -1.2, 0.1], [4.6, 1.2, 0.44], [0.2, 0.38, 0.42]); box([4.42, -1.2, 0.44], [4.7, 1.2, 0.85], [0.19, 0.35, 0.39]);
  for (const y of [-1.38, 1.2]) box([3.75, y, 0.1], [4.7, y + 0.18, 0.62], [0.18, 0.34, 0.38]);
  box([4.2, -1.0, 0.44], [4.4, -0.55, 0.78], [0.86, 0.56, 0.22]);
  box([3.3, -2.8, 0.36], [4.5, -2.1, 0.41], [0.6, 0.44, 0.29]); for (const x of [3.34, 4.42]) for (const y of [-2.76, -2.18]) box([x, y, 0], [x + 0.04, y + 0.04, 0.36], [0.2, 0.2, 0.2], 0.02);
  box([4.2, 2.2, 0], [4.24, 2.24, 1.5], [0.2, 0.2, 0.2], 0.02); box([4.02, 2.02, 1.5], [4.42, 2.42, 1.85], [0.98, 0.88, 0.66], 0.025);
  // A kitchen counter along one side, shelves of books on the other, two posts.
  box([-2.2, -3.98, 0], [1.6, -3.4, 0.9], [0.86, 0.85, 0.82], 0.035); box([-2.24, -3.98, 0.9], [1.64, -3.36, 0.94], [0.35, 0.28, 0.22]);
  box([0.2, -3.85, 0.94], [0.5, -3.6, 1.2], [0.75, 0.2, 0.16], 0.025);
  box([-4.6, -3.98, 0], [-3.9, -3.3, 1.9], [0.78, 0.8, 0.82], 0.035);
  box([1.5, 3.66, 0], [1.54, 3.98, 2.1], [0.42, 0.3, 0.2]); box([3.3, 3.66, 0], [3.34, 3.98, 2.1], [0.42, 0.3, 0.2]);
  for (let k = 0; k < 5; k++) {
    const z = 0.06 + k * 0.5; box([1.5, 3.66, z], [3.34, 3.98, z + 0.03], [0.46, 0.33, 0.22]);
    if (k < 4) for (let x = 1.58; x < 3.2;) { const w = 0.035 + rnd() * 0.035, t = 0.24 + rnd() * 0.12, c = [[0.7, 0.25, 0.2], [0.2, 0.35, 0.5], [0.85, 0.75, 0.55], [0.25, 0.42, 0.32], [0.55, 0.45, 0.6]][Math.floor(rnd() * 5)]; if (rnd() > 0.12) box([x, 3.72, z + 0.03], [x + w - 0.006, 3.94, z + 0.03 + t], c, 0.03); x += w; }
  }
  for (const y of [-2.6, 2.6]) box([-0.95, y - 0.11, 0], [-0.73, y + 0.11, H], [0.24, 0.26, 0.28], 0.035);
  return out;
}

let made = null;
export function practiceFile() {
  if (made) return made;
  const pts = room(), n = PROPS.length;
  const head = new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\ncomment TechVis practice room, metres, Z up\nelement vertex ${pts.length}\n${PROPS.map((p) => `property float ${p}`).join('\n')}\nend_header\n`);
  const body = new DataView(new ArrayBuffer(pts.length * n * 4));
  pts.forEach((p, i) => { for (let k = 0; k < n; k++) body.setFloat32((i * n + k) * 4, p[k], true); });
  made = new File([head, body.buffer], PRACTICE_FILE, { type: 'application/octet-stream' });
  made.splats = pts.length;
  return made;
}
