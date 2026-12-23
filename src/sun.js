// The sun for a place and a moment: where it stands in the sky, when it rises and sets, and which way its light comes
// from in the scene. No imports, so the same file runs in the browser and in Node.
// Positions follow NOAA's solar calculator (after Jean Meeus, Astronomical Algorithms). It is good to about 0.01° for
// 1900-2100, far finer than a recce needs; near the horizon the real error is the weather, not the sums.

const RAD = Math.PI / 180;
const sin = (d) => Math.sin(d * RAD), cos = (d) => Math.cos(d * RAD), tan = (d) => Math.tan(d * RAD);
const mod = (a, n) => ((a % n) + n) % n;
const MIN = 60000;
export const HORIZON = -0.833; // the sun's centre when its top edge touches a flat horizon: 50' of refraction and radius

// The sun's declination (degrees) and the equation of time (minutes) at an instant, in milliseconds since 1970.
// NOAA works in UT and ignores the 1-2 minutes between UT and dynamical time: the sun moves 0.001° in that time.
function ephem(ms) {
  const T = (ms / 86400000 + 2440587.5 - 2451545) / 36525;
  const L0 = mod(280.46646 + T * (36000.76983 + T * 0.0003032), 360);
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
  const om = 125.04 - 1934.136 * T, lam = L0 + C - 0.00569 - 0.00478 * sin(om);
  const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * cos(om);
  const decl = Math.asin(sin(eps) * sin(lam)) / RAD, y = tan(eps / 2) ** 2;
  const eot = 4 * (y * sin(2 * L0) - 2 * e * sin(M) + 4 * e * y * sin(M) * cos(2 * L0) - 0.5 * y * y * sin(4 * L0) - 1.25 * e * e * sin(2 * M)) / RAD;
  return { decl, eot };
}

// The geometric position, before the air bends it: azimuth, elevation and the hour angle (0 at the meridian).
function geo(ms, lat, lon) {
  const { decl, eot } = ephem(ms);
  const H = mod(ms / MIN + eot + 4 * lon, 1440) / 4 - 180;
  const el = Math.asin(Math.max(-1, Math.min(1, sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(H)))) / RAD;
  // atan2 rather than NOAA's arccos, so the poles and the zenith give a finite answer instead of NaN.
  const az = mod(Math.atan2(sin(H), cos(H) * sin(lat) - tan(decl) * cos(lat)) / RAD + 180, 360);
  return { az, el, H };
}

// NOAA's refraction, in degrees, for a geometric elevation. Below the horizon it fades smoothly instead of jumping.
function refraction(el) {
  if (el > 85) return 0;
  const t = tan(el);
  if (el > 5) return (58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5) / 3600;
  if (el > -0.575) return (1735 + el * (-518.2 + el * (103.4 + el * (-12.79 + el * 0.711)))) / 3600;
  return -20.774 / t / 3600;
}

// Where the sun is seen from a place at an instant. date is a JS Date; lat and lon are degrees, north and east
// positive. azimuth is degrees clockwise from true north (0-360); elevation is what the eye sees, refraction included.
// geometric is the elevation without the air, the one sunTimes uses, as almanacs do.
export function sunPosition(date, lat, lon) {
  const g = geo(+date, lat, lon);
  return { azimuth: g.az, elevation: g.el + refraction(g.el), geometric: g.el };
}

// The sun's day at a place: the local calendar day y-m-d (m is 1-12) where clocks run tzMinutes ahead of UTC (+60 for
// CET, -300 for EST). All times are JS Dates. Like almanacs, the altitudes are geometric: sunrise and sunset at -0.833°
// (the top edge on the horizon, refraction included in that figure), civil dawn and dusk at -6°, the blue-hour marks
// at -4°, the golden-hour marks at +6°. A time the sun never reaches that day is null; polar says 'day' when the sun
// never sets, 'night' when it never rises, else null.
export function sunTimes(y, m, d, lat, lon, tzMinutes = 0) {
  const t0 = Date.UTC(y, m - 1, d) - tzMinutes * MIN, el = (ms) => geo(ms, lat, lon).el;
  // One sample a minute finds every crossing that lasts a minute or more; bisection then pins each to the millisecond,
  // so the times agree with sunPosition itself and not with a separate formula.
  const s = []; for (let i = 0; i <= 1440; i++) s.push(el(t0 + i * MIN));
  const crossings = (h) => {
    const out = [];
    for (let i = 0; i < 1440; i++) {
      const a = s[i] - h; if ((a < 0) === (s[i + 1] - h < 0)) continue;
      let lo = t0 + i * MIN, hi = lo + MIN;
      for (let k = 0; k < 17; k++) { const mid = (lo + hi) / 2; if ((el(mid) - h < 0) === (a < 0)) lo = mid; else hi = mid; }
      out.push({ t: Math.round((lo + hi) / 2), up: a < 0 });
    }
    return out;
  };
  const at = (c) => (c ? new Date(c.t) : null);
  const rising = (h) => at(crossings(h).find((c) => c.up)), setting = (h) => at(crossings(h).reverse().find((c) => !c.up));
  const hz = crossings(HORIZON);
  // Day length counts every stretch above the horizon, so a day where the sun sets and rises again still adds up.
  let up = s[0] > HORIZON, from = t0, ms = 0;
  for (const c of hz) { if (up) ms += c.t - from; up = c.up; from = c.t; }
  if (up) ms += t0 + 1440 * MIN - from;
  // Solar noon is the meridian crossing; the hour angle turns 360° a day, so a few steps converge to the millisecond.
  let noon = t0 + 720 * MIN; for (let k = 0; k < 4; k++) noon -= geo(noon, lat, lon).H * 4 * MIN;
  return {
    sunrise: at(hz.find((c) => c.up)), sunset: at([...hz].reverse().find((c) => !c.up)), solarNoon: new Date(Math.round(noon)),
    civilDawn: rising(-6), civilDusk: setting(-6), blueMorningStart: rising(-4), blueEveningEnd: setting(-4),
    goldenMorningEnd: rising(6), goldenEveningStart: setting(6),
    dayLengthMinutes: ms / MIN, polar: hz.length ? null : s[0] > HORIZON ? 'day' : 'night',
  };
}

// The direction from the scene towards the sun, as a unit [x, y, z] in the three.js scene (Y up). With northDeg 0 north
// is -Z and east is +X. northDeg turns true north clockwise (seen from above) away from -Z: at 90 north is +X.
export function sunDirection(azimuth, elevation, northDeg = 0) {
  const a = azimuth + northDeg, c = cos(elevation);
  return [c * sin(a), sin(elevation), -c * cos(a)];
}

const POINTS = ['north', 'north-north-east', 'north-east', 'east-north-east', 'east', 'east-south-east', 'south-east', 'south-south-east',
  'south', 'south-south-west', 'south-west', 'west-south-west', 'west', 'west-north-west', 'north-west', 'north-north-west'];

// A short phrase for people, such as 'low in the south-west (12° up)' or 'below the horizon', on a 16-point compass.
export function describeSun(azimuth, elevation) {
  // -0.5° seen is about where sunTimes puts sunrise and sunset, so the words and the times agree.
  if (!(elevation >= -0.5)) return 'below the horizon';
  const where = POINTS[Math.round(mod(azimuth, 360) / 22.5) % 16], up = Math.round(elevation);
  if (up <= 0) return `on the horizon in the ${where}`;
  if (up >= 80) return `almost overhead (${up}° up)`;
  return `${up < 20 ? 'low in' : up < 50 ? 'in' : 'high in'} the ${where} (${up}° up)`;
}
