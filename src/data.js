// Reference data: camera bodies, lens marks, frame formats, note categories.
// Sensor sizes are the active area in millimetres of the named recording mode, from the makers' own
// spec sheets (ARRI, Sony, RED, Blackmagic, Canon, Nikon, Fujifilm) and SMPTE for film. A mode that
// records a narrower part of the sensor (4K 16:9, 6:5 anamorphic) has its own entry: the field of view depends on it.
// `g` groups the list by maker. Ids never change: old projects keep their camera.
export const BODIES = [
  { id: 'ff', g: 'General', name: 'Full frame 36 × 24', w: 36.0, h: 24.0 },
  { id: 'alexa35', g: 'ARRI', name: 'ARRI Alexa 35 / 35 Xtreme, 4.6K 3:2 Open Gate', w: 27.99, h: 19.22 },
  { id: 'alexa35_4k', g: 'ARRI', name: 'ARRI Alexa 35 / 35 Xtreme, 4K 16:9', w: 24.88, h: 14.0 },
  { id: 'alexa35_65', g: 'ARRI', name: 'ARRI Alexa 35 / 35 Xtreme, 3.3K 6:5 anamorphic', w: 20.22, h: 16.95 },
  { id: 'minilf', g: 'ARRI', name: 'ARRI Alexa Mini LF / LF, 4.5K 3:2 Open Gate', w: 36.7, h: 25.54 },
  { id: 'minilf_uhd', g: 'ARRI', name: 'ARRI Alexa Mini LF, 3.8K UHD 16:9', w: 31.68, h: 17.82 },
  { id: 'alexa65', g: 'ARRI', name: 'ARRI Alexa 265 / Alexa 65, 6.5K Open Gate', w: 54.12, h: 25.58 },
  { id: 'alexamini', g: 'ARRI', name: 'ARRI Alexa Mini, 3.4K Open Gate', w: 28.25, h: 18.17 },
  { id: 'alexamini_43', g: 'ARRI', name: 'ARRI Alexa Mini, 2.8K 4:3 anamorphic', w: 23.76, h: 17.82 },
  { id: 'venice2', g: 'Sony', name: 'Sony Venice 2 / Venice, 3:2 full frame', w: 35.9, h: 24.0 },
  { id: 'venice2_65', g: 'Sony', name: 'Sony Venice 2, 5.8K 6:5 anamorphic', w: 24.1, h: 20.2 },
  // Sony's RIALTO 65 sensor block (CBK-6510XS) for the Venice 2, from Sony's own product page and 29 Oct 2026 release:
  // announced, due in 2027. Listed now so crews can plan with it; the 17:9, 6.4K and 4.3K modes come in later firmware.
  { id: 'rialto65', g: 'Sony', name: 'Sony Venice 2 with RIALTO 65 (announced), 9.6K 3:2 Open Gate', hint: 'announced by Sony, not shipping yet: due in 2027', w: 53.75, h: 35.83 },
  { id: 'rialto65_220', g: 'Sony', name: 'Sony Venice 2 with RIALTO 65 (announced), 9.6K 2.20:1', hint: 'announced by Sony, not shipping yet: due in 2027', w: 53.75, h: 24.44 },
  { id: 'burano', g: 'Sony', name: 'Sony Burano, 8.6K 16:9', w: 35.9, h: 20.2 },
  { id: 'burano_65', g: 'Sony', name: 'Sony Burano, 5.8K 6:5 anamorphic', w: 24.2, h: 20.2 },
  { id: 'fx5', g: 'Sony', name: 'Sony FX5, 5K 3:2 Open Gate', w: 35.9, h: 24.0 },
  { id: 'fx9', g: 'Sony', name: 'Sony FX9, 6K full frame', w: 35.7, h: 18.8 },
  { id: 'fx6', g: 'Sony', name: 'Sony FX6 / FX3 / FX3A / FX2, full frame 16:9', w: 35.6, h: 20.0 },
  { id: 'fx30', g: 'Sony', name: 'Sony FX30, Super 35 16:9', w: 23.3, h: 13.1 },
  { id: 'vraptor', g: 'RED', name: 'RED V-Raptor / [X] / XL [X] / XE, 8K VV', w: 40.96, h: 21.6 },
  { id: 'vraptor_s35', g: 'RED', name: 'RED V-Raptor / XL 8K S35', w: 26.21, h: 13.82 },
  { id: 'komodo', g: 'RED', name: 'RED Komodo / Komodo-X, 6K S35', w: 27.03, h: 14.26 },
  { id: 'dxl2', g: 'Panavision', name: 'Panavision Millennium DXL2, 8K VV', w: 40.96, h: 21.6 },
  { id: 'ursacine12k', g: 'Blackmagic Design', name: 'Blackmagic URSA Cine 12K LF / PYXIS 12K, Open Gate', w: 35.64, h: 23.32 },
  { id: 'ursacine17k', g: 'Blackmagic Design', name: 'Blackmagic URSA Cine 17K 65, Open Gate', w: 50.81, h: 23.32 },
  { id: 'bm6k', g: 'Blackmagic Design', name: 'Blackmagic PYXIS 6K / Cinema Camera 6K, Open Gate', w: 36.0, h: 24.0 },
  { id: 'bmpcc6k', g: 'Blackmagic Design', name: 'Blackmagic Pocket 6K G2 / 6K Pro, 16:9', w: 23.1, h: 12.99 },
  { id: 'bmpcc4k', g: 'Blackmagic Design', name: 'Blackmagic Pocket 4K, 4K DCI (Four Thirds)', w: 18.96, h: 10.0 },
  { id: 'c400', g: 'Canon', name: 'Canon C400 / C80, 6K full frame', w: 36.0, h: 19.0 },
  { id: 'c400_og', g: 'Canon', name: 'Canon C400, 3:2 Open Gate', w: 35.95, h: 23.97 },
  { id: 'c50', g: 'Canon', name: 'Canon C50, 7K 3:2 Open Gate', w: 35.9, h: 23.9 },
  { id: 'c500', g: 'Canon', name: 'Canon C500 Mark II, 5.9K full frame', w: 38.1, h: 20.1 },
  { id: 'c70', g: 'Canon', name: 'Canon C70 / C300 Mark III, 4K Super 35', w: 26.2, h: 13.8 },
  { id: 'zr', g: 'Nikon', name: 'Nikon ZR, 6K 16:9', w: 35.9, h: 20.19 },
  { id: 'eterna', g: 'Fujifilm', name: 'Fujifilm GFX Eterna 55, 4:3 Open Gate', w: 43.63, h: 32.71 },
  { id: 'eterna169', g: 'Fujifilm', name: 'Fujifilm GFX Eterna 55, GF 16:9 (4K and HD)', w: 43.63, h: 24.55 },
  { id: 'shx1', g: 'Panasonic', name: 'Panasonic Lumix SHX1 / S1II, 6K 3:2 Open Gate', w: 35.6, h: 23.8 },
  { id: 'gh7', g: 'Panasonic', name: 'Panasonic Lumix GH7, 5.8K 4:3 Open Gate', w: 17.3, h: 13.0 },
  { id: 'phantom4k', g: 'Other makers', name: 'Phantom Flex4K, 4K (high speed)', w: 27.6, h: 15.5 },
  { id: 'kine', g: 'Other makers', name: 'Kinefinity MAVO Edge / mark2 LF / Vista, Open Gate', w: 36.0, h: 24.0 },
  { id: 'zcam', g: 'Other makers', name: 'Z CAM E2-F6 Pro, 6K Open Gate', w: 37.09, h: 24.75 },
  { id: 'ronin4d', g: 'Other makers', name: 'DJI Ronin 4D / Inspire 3 (Zenmuse X9), full frame', w: 36.0, h: 24.0 },
  // Modelled at its 35 mm equivalent; nx turns the stop typed (the phone's own f/1.8) into the depth of field it really gives.
  { id: 'iphone', g: 'Other makers', name: 'iPhone Pro main camera (35 mm equivalent)', hint: 'type the lens in 35 mm terms and the stop as f/1.8', w: 34.62, h: 25.96, nx: 3.5 },
  { id: 's35', g: 'Film', name: 'Super 35 film, 4-perf', w: 24.89, h: 18.66 },
  { id: 's35_3p', g: 'Film', name: 'Super 35 film, 3-perf', w: 24.92, h: 13.87 },
  { id: 'f35_2p', g: 'Film', name: '35 mm film, 2-perf (Techniscope)', w: 24.9, h: 9.35 },
  { id: 'ana35', g: 'Film', name: '35 mm anamorphic film, 4-perf', w: 22.0, h: 18.59 },
  { id: 's16', g: 'Film', name: 'Super 16 film', w: 12.35, h: 7.42 },
  { id: 'vv', g: 'Film', name: 'VistaVision, 8-perf', w: 37.72, h: 24.92 },
  { id: 'f65', g: 'Film', name: '65 mm film, 5-perf', w: 52.48, h: 23.01 },
  { id: 'imax', g: 'Film', name: 'IMAX 15/70 film', w: 70.41, h: 51.61 },
  { id: 'ursa12k', g: 'No longer made', name: 'Blackmagic URSA Mini Pro 12K', w: 27.03, h: 14.25 },
  { id: 'custom', name: 'Custom sensor', w: 36.0, h: 24.0 },
];
export const bodyById = (id) => BODIES.find((b) => b.id === id) || BODIES[0];

// The primes in the usual cine sets (Master, Signature, Supreme, Cooke). 27 has no number on the ring: it sits too close to 25 and 29.
export const LENS_MARKS = [12, 14, 16, 18, 21, 25, 27, 29, 32, 35, 40, 50, 65, 75, 85, 100, 135, 150, 180, 200];

// Lens kits a production books, with the focal lengths each set is made in (the makers' own lists). The project's kit is
// chosen with the project camera: the lens ring marks its lenses, and a shot the Playbook builds uses a lens from it.
// id '' is no kit: any focal length. A zoom kit lists its two ends in `lenses` and takes anything in `zoom`.
export const LENS_KITS = [
  { id: '', name: 'Any lens', lenses: LENS_MARKS, zoom: null, anamorphic: false },
  { id: 'signature', name: 'ARRI Signature Prime', lenses: [12, 15, 18, 21, 25, 29, 35, 40, 47, 58, 75, 95, 125, 150, 200, 280], zoom: null, anamorphic: false },
  { id: 'supreme', name: 'ZEISS Supreme Prime', lenses: [15, 18, 21, 25, 29, 35, 50, 65, 85, 100, 135, 150, 200], zoom: null, anamorphic: false },
  { id: 'cookes4', name: 'Cooke S4/i', lenses: [12, 14, 16, 18, 21, 25, 27, 32, 35, 40, 50, 65, 75, 100, 135, 150, 180, 300], zoom: null, anamorphic: false },
  { id: 'masterana', name: 'ARRI Master Anamorphic', lenses: [28, 35, 40, 50, 60, 75, 100, 135, 180], zoom: null, anamorphic: true },
  { id: 'optimo24290', name: 'Angénieux Optimo 24-290 zoom', lenses: [24, 290], zoom: [24, 290], anamorphic: false },
];
export const kitById = (id) => LENS_KITS.find((k) => k.id === (id || '')) || LENS_KITS[0];
// What the menu says: "Cooke S4/i, 18 lenses, 12 to 300 mm".
export const kitLabel = (k) => (!k.id ? 'Any lens' : k.zoom ? `${k.name}, ${k.zoom[0]} to ${k.zoom[1]} mm` : `${k.name}, ${k.lenses.length} lenses, ${k.lenses[0]} to ${k.lenses[k.lenses.length - 1]} mm${k.anamorphic ? ' (2× squeeze)' : ''}`);
// The marks on the lens ring for a kit: its primes, or for a zoom its two ends and the usual marks in between.
export function kitMarks(id) {
  const k = kitById(id);
  return k.zoom ? [k.zoom[0], ...LENS_MARKS.filter((f) => f > k.zoom[0] * 1.08 && f < k.zoom[1] / 1.08), k.zoom[1]] : k.lenses;
}
// The lens in a kit nearest to f, by ratio (as a DP steps between lenses), or f kept inside a zoom's range.
export function kitSnap(id, f) {
  const k = kitById(id);
  if (k.zoom) return Math.min(k.zoom[1], Math.max(k.zoom[0], Math.round(f)));
  return k.lenses.reduce((a, b) => (Math.abs(Math.log(b / f)) < Math.abs(Math.log(a / f)) ? b : a));
}

// `name` is what the shot list prints; `hint` is the extra word in the menu.
export const ASPECTS = [
  { v: 2.76, name: '2.76:1', hint: 'Ultra Panavision 70' },
  { v: 2.39, name: '2.39:1', hint: 'scope' },
  { v: 2.2, name: '2.20:1', hint: '70 mm' },
  { v: 2.0, name: '2:1' },
  { v: 1.9, name: '1.90:1', hint: 'IMAX digital' },
  { v: 1.85, name: '1.85:1', hint: 'flat' },
  { v: 16 / 9, name: '16:9', hint: 'TV and streaming' },
  { v: 1.66, name: '1.66:1' },
  { v: 1.5, name: '3:2', hint: 'full-frame stills shape' },
  { v: 1.43, name: '1.43:1', hint: 'IMAX film' },
  { v: 4 / 3, name: '4:3' },
  { v: 1.0, name: '1:1', hint: 'square' },
  { v: 4 / 5, name: '4:5', hint: 'social' },
  { v: 9 / 16, name: '9:16', hint: 'vertical' },
];
export const SQUEEZES = [1, 1.25, 1.3, 1.33, 1.5, 1.6, 1.8, 2];
export const TSTOPS = [1.3, 1.4, 1.5, 1.8, 2, 2.3, 2.8, 4, 5.6, 8, 11, 16, 22];

export const NOTE_CATS = [
  { id: 'general', name: 'General', color: '#d9d4c7' },
  { id: 'camera', name: 'Camera', color: '#F9982E' },
  { id: 'light', name: 'Lighting', color: '#ffd166' },
  { id: 'grip', name: 'Grip', color: '#7bd389' },
  { id: 'art', name: 'Art dept', color: '#e58fce' },
  { id: 'sound', name: 'Sound', color: '#7cc4ff' },
  { id: 'power', name: 'Power', color: '#b59cff' },
  { id: 'access', name: 'Access and parking', color: '#5fd3c4' },
  { id: 'safety', name: 'Safety', color: '#ff5d5d' },
];
export const catById = (id) => NOTE_CATS.find((c) => c.id === id) || NOTE_CATS[0];

export const SHOT_COLORS = ['#F9982E', '#7cc4ff', '#7bd389', '#ffd166', '#e58fce', '#b59cff', '#5fd3c4', '#ff5d5d'];
