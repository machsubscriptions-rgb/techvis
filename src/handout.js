// The two things made to be handed to people who do not have the app (1.0.3): storyboard pages to print, and one web page
// with the video inside it. Both are given finished words and pictures by main.js and know nothing of the project.

// ---------- the storyboard: six shots to a page, on white, at 200 dots to the inch ----------
const PW = 2339, PH = 1654, M = 90, GAP = 54, COLS = 3, ROWS = 2;
const FACE = 'Inter, "Segoe UI", system-ui, sans-serif';
const cutOff = (ctx, line, width) => { const l = [...line]; while (l.length && ctx.measureText(`${l.join('')}…`).width > width) l.pop(); return `${l.join('').trimEnd()}…`; };
function wrap(ctx, text, width, most) {
  const lines = [], fits = (t) => ctx.measureText(t).width <= width; let line = '';
  for (const word of String(text).split(/\s+/)) {
    if (lines.length > most) break;
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) { line = next; continue; }
    if (line && fits(word)) { lines.push(line); line = word; continue; }
    let rest = [...next]; // no spaces to break at (Chinese, Japanese, Thai, a long file name): broken where the line is full
    while (lines.length <= most && !fits(rest.join(''))) { let n = 1; while (n < rest.length && fits(rest.slice(0, n + 1).join(''))) n++; lines.push(rest.slice(0, n).join('').trimEnd()); rest = rest.slice(n); }
    line = rest.join('').trimStart();
  }
  if (line) lines.push(line);
  if (lines.length > most) { lines.length = most; if (most) lines[most - 1] = cutOff(ctx, lines[most - 1], width); }
  return lines;
}
const picture = (src) => new Promise((r) => { if (!src) return r(null); const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; });
// cards: [{ picture, slate, name, lines: [..], note }]. Gives a canvas per page.
export async function storyboard({ title, sub, cards }) {
  const per = COLS * ROWS, pages = [], cw = (PW - M * 2 - GAP * (COLS - 1)) / COLS, ph = Math.round((cw * 9) / 16), top = 190, ch = (PH - top - M - GAP) / ROWS;
  for (let i = 0; i < Math.max(1, cards.length); i += per) {
    const cv = document.createElement('canvas'); cv.width = PW; cv.height = PH;
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, PW, PH); c.textBaseline = 'alphabetic';
    c.fillStyle = '#15181B'; c.font = `700 46px ${FACE}`; c.textAlign = 'left'; c.fillText(wrap(c, title, PW - M * 2 - 460, 1)[0] || '', M, 110);
    c.fillStyle = '#5A6168'; c.font = `500 26px ${FACE}`; c.fillText(wrap(c, sub, PW - M * 2 - 300, 1)[0] || '', M, 152);
    c.textAlign = 'right'; c.fillText(`Page ${i / per + 1} of ${Math.max(1, Math.ceil(cards.length / per))}`, PW - M, 152); c.textAlign = 'left';
    c.fillStyle = '#F9982E'; c.fillRect(M, 168, PW - M * 2, 4);
    const set = cards.slice(i, i + per), pics = await Promise.all(set.map((x) => picture(x.picture)));
    set.forEach((x, k) => {
      const px = M + (k % COLS) * (cw + GAP), py = top + 14 + Math.floor(k / COLS) * (ch + GAP / 2), im = pics[k];
      c.fillStyle = '#14171A'; c.fillRect(px, py, cw, ph);
      if (im) { const s = Math.min(cw / im.naturalWidth, ph / im.naturalHeight), w = im.naturalWidth * s, hh = im.naturalHeight * s; c.drawImage(im, px + (cw - w) / 2, py + (ph - hh) / 2, w, hh); }
      let y = py + ph + 42;
      c.fillStyle = '#15181B'; c.font = `700 30px ${FACE}`; c.fillText(wrap(c, [x.slate, x.name].filter(Boolean).join('  '), cw, 1)[0] || '', px, y); y += 36;
      // What there is room for: the note keeps up to two lines when the rest is long, and what is cut short ends in "…".
      const room = Math.floor((py + ch - 14 - y) / 31) + 1, faces = [`500 24px ${FACE}`, `italic 500 24px ${FACE}`];
      c.font = faces[1]; let note = x.note ? wrap(c, x.note, cw, 3) : [];
      c.font = faces[0]; let body = x.lines.flatMap((l) => wrap(c, l, cw, 2));
      if (body.length + note.length > room) { const n = Math.min(note.length, Math.max(2, room - body.length)), b = room - n; if (note.length > n) { c.font = faces[1]; note = wrap(c, x.note, cw, n); } if (body.length > b) { c.font = faces[0]; body = [...body.slice(0, b - 1), cutOff(c, body[b - 1], cw)]; } }
      for (const [set, face, ink] of [[body, faces[0], '#3C4248'], [note, faces[1], '#6A7178']]) { c.font = face; c.fillStyle = ink; for (const t of set) { c.fillText(t, px, y); y += 31; } }
    });
    pages.push(cv);
  }
  return pages;
}

// ---------- the web page: the video, the shots under it, the plan, in one file ----------
const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const asData = (blob) => new Promise((r, j) => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = () => j(f.error); f.readAsDataURL(blob); });
const CSS = `:root{color-scheme:dark}*{box-sizing:border-box;margin:0}body{background:#1b1d1f;color:#e6e8ea;font:17px/1.5 Inter,"Segoe UI",system-ui,-apple-system,sans-serif;padding:0 0 64px}
header,main{max-width:1180px;margin:0 auto;padding:0 20px}header{padding-top:32px;padding-bottom:18px}h1{font-size:clamp(26px,5vw,40px);line-height:1.15;color:#fff}h2{font-size:22px;margin:40px 0 14px;color:#fff}.sub{color:#a4abb2;margin-top:8px}
video{width:100%;max-height:78vh;background:#000;border-radius:8px;display:block}.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:16px}
.shot{background:#26292c;border:1px solid #393d41;border-radius:8px;overflow:hidden;text-align:left;color:inherit;font:inherit;padding:0;display:flex;flex-direction:column}button.shot{cursor:pointer}button.shot:hover,button.shot:focus-visible{border-color:#f9982e;outline:0}
.shot img{width:100%;aspect-ratio:16/9;object-fit:contain;background:#0e1011;display:block}.shot div{padding:12px 14px 14px}.shot b{color:#fff;display:block;font-size:18px}.shot i{font-style:normal;color:#f9982e;margin-right:8px}.shot span{display:block;color:#a4abb2;font-size:15px}.shot em{display:block;font-size:15px;margin-top:6px}
.plan{width:100%;border-radius:8px;display:block}footer{max-width:1180px;margin:40px auto 0;padding:0 20px;color:#868d94;font-size:14px}noscript{display:block;padding:20px;background:#26292c;border-radius:8px}`;
// video: a Blob or null. shots: [{ picture, slate, name, lines, note, at }], at: seconds into the video, or null.
export async function webPage({ title, sub, video, shots, plan, foot }) {
  const data = video ? (await asData(video)).replace(/^data:[^,]*,/, '') : '';
  const card = (s) => {
    const inner = `${s.picture ? `<img src="${esc(s.picture)}" alt="">` : ''}<div><b>${s.slate ? `<i>${esc(s.slate)}</i>` : ''}${esc(s.name)}</b>${s.lines.map((l) => `<span>${esc(l)}</span>`).join('')}${s.note ? `<em>${esc(s.note)}</em>` : ''}</div>`;
    return video && s.at != null ? `<button class="shot" type="button" data-at="${+s.at.toFixed(3)}" title="Play from this shot">${inner}</button>` : `<div class="shot">${inner}</div>`;
  };
  const head = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<header><h1>${esc(title)}</h1><p class="sub">${esc(sub)}</p></header><main>
${video ? '<video id="v" controls playsinline preload="metadata"></video><noscript>Open this page in a web browser to play the video.</noscript>' : ''}
${shots.length ? `<h2>${video ? 'Shots: press one to play from it' : 'Shots'}</h2><div class="shots">${shots.map(card).join('')}</div>` : ''}
${plan ? `<h2>Floor plan</h2><img class="plan" src="${esc(plan)}" alt="Floor plan">` : ''}
</main><footer>${esc(foot)}</footer>`;
  // The video is kept as text and handed to the player as a file: phones do not play one written into the address itself.
  const tail = video ? `</script><script>
(function(){var t=document.getElementById('d').textContent.trim(),v=document.getElementById('v'),parts=[],i,j,b,a;
for(i=0;i<t.length;i+=1048576){b=atob(t.slice(i,i+1048576));a=new Uint8Array(b.length);for(j=0;j<b.length;j++)a[j]=b.charCodeAt(j);parts.push(a);}
v.src=URL.createObjectURL(new Blob(parts,{type:${JSON.stringify((video.type || 'video/mp4').split(';')[0])}}));
document.querySelectorAll('[data-at]').forEach(function(x){x.onclick=function(){v.currentTime=+x.getAttribute('data-at')+0.02;v.play();v.scrollIntoView({behavior:'smooth',block:'center'});};});})();
</script></body></html>` : '</body></html>';
  return new Blob(video ? [head, '<script type="text/plain" id="d">', data, tail] : [head, tail], { type: 'text/html;charset=utf-8' });
}
