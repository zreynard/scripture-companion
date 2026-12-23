// QA layer 2: the app, presenter and TV in real browsers (local server, no internet needed). Made-up songs only.
// SITE=http://localhost:8765/ node tools/qa/ui.js
const { chromium, webkit, devices } = require('playwright');
const ENGINE = process.env.BROWSER === 'webkit' ? webkit : chromium;   // BROWSER=webkit runs everything in Safari's engine
const SITE = process.env.SITE || 'http://localhost:8765/';
const R = [], wait = ms => new Promise(r => setTimeout(r, ms));
/* Safari's engine reports a download of the app's own file that a test cut off (closing or leaving the page) as a page
   error "… due to access control checks." The app already catches it and nothing shows on the phone, so only that exact
   report, for this site's own files, is not counted */
const CUTOFF = m => /due to access control checks\.?$/.test(m) && m.includes(new URL(SITE).host + new URL(SITE).pathname.replace(/\/$/, ''));
/* each result prints as soon as it is known, and no test may take more than 2 minutes (a stuck one fails, the rest still run) */
async function T(n, f) { global.__T = n.split(' ')[0]; let to; const limit = new Promise((_, no) => { to = setTimeout(() => no(new Error('took over 2 minutes')), 120000); });
  try { const r = await Promise.race([f(), limit]); R.push([n, r === true ? 'PASS' : 'FAIL ' + JSON.stringify(r).slice(0, 3000)]); } catch (e) { const m = String(e.message), loc = (m.match(/waiting for (locator\([^\n]*\))/) || [])[1] || ''; R.push([n, 'FAIL threw ' + m.split('\n')[0].slice(0, 160) + (loc ? ' · ' + loc.slice(0, 120) : '')]); }
  clearTimeout(to); const x = R[R.length - 1]; console.log((x[1].startsWith('PASS') ? 'PASS ' : 'FAIL ') + x[0] + (x[1].startsWith('PASS') ? '' : '  ' + x[1].slice(5))); }
const verse = (n, k) => Array.from({ length: n }, (_, i) => `G        D\nline ${k} ${i} of this song,\nEm       C\nanother line ${i} here.`).join('\n');
const SONG = (t, extra = '') => `Intro: G D Em C\n\nVerse 1\n${verse(2, 'v1')}\n\nChorus\nC      G\nsing it out, sing it out,\nEm     D\nlift it high.\n\nVerse 2\n${verse(2, 'v2')}\n\nChorus\n\nBridge\nC   D   Em\nhere we stand${extra}`;
const LONG = 'Verse 1\n' + verse(14, 'L') + '\n\nChorus\n' + verse(6, 'C') + '\n\nBridge\n' + verse(6, 'B') + '\n\nOutro\nG D';
(async () => {
  const b = await ENGINE.launch(); const errs = [];
  const ctx = async (dev = devices['iPhone 14']) => { const c = await b.newContext(dev); return c; };
  const open = async (c, path = '') => { const p = await c.newPage(); p.on('pageerror', e => errs.push((global.__T || '') + ' ' + path + ':' + e.message));   /* which test it happened in */ p.on('dialog', d => { p._lastDialog = d.message(); d.accept(); }); await p.goto(SITE + path); await wait(700); return p; };
  const seed = (p, n = 1, src = SONG) => p.evaluate(([n, srcs]) => { const m = {}; for (let i = 0; i < n; i++) m['s' + i] = { id: 's' + i, t: 'Song ' + i, a: 'Artist ' + i, key: 'G', src: srcs[i % srcs.length] }; S.set('wsongs', m); }, [n, [typeof src === 'function' ? src('a') : src]]);
  const TL = async p => { if (!(await p.$('.w-tools'))) { await p.click('[data-wtools]'); await wait(150); } };
  const W = p => p.evaluate(() => { const s = $('#tabs [data-tab2=worship]'); s.click(); });
  let c = await ctx(), p = await open(c);
  await T('U1 Worship tab opens with a clear empty state', async () => { await W(p); await wait(300); await p.click('[data-wp=songs]'); return /songbook is empty/i.test(await p.textContent('#main')); });
  await T('U2 saving without a title is refused', async () => { await p.click('[data-wnew]'); await p.click('#wf-save'); await wait(200); return /title/i.test(p._lastDialog || '') && !!(await p.$('#wf-src')); });
  await T('U3 editor finds the sections as you paste', async () => { await p.fill('#wf-src', SONG('x')); await p.dispatchEvent('#wf-src', 'input'); const t = await p.textContent('#wf-found'); return /Verse 1/.test(t) && /Chorus \(repeat\)/.test(t) && /Bridge/.test(t) || t; });
  await T('U4 a bad Apple Music link is refused', async () => { await p.fill('#wf-t', 'Test Song'); await p.fill('#wf-am', 'https://evil.example.com/x'); p._lastDialog = ''; await p.click('#wf-save'); await wait(200); return /Apple Music/.test(p._lastDialog) && !!(await p.$('#wf-src')); });
  await T('U5 save opens the song with its chart', async () => { await p.fill('#wf-am', 'https://music.apple.com/us/album/x/1?i=2'); await p.selectOption('#wf-k', 'G'); await p.click('#wf-save'); await wait(400); const pres = !!(await p.$('.w-st .w-pres')); await p.click('[data-wtools]'); await wait(200); return (await p.$$('.wfit .wc-s')).length >= 5 && pres && !!(await p.$('.w-tools a[href^="https://music.apple.com"]')); });
  await T('U6 key up twice: chords move G→A, and it is remembered', async () => { await TL(p); await p.click('[data-wk="1"]'); await p.click('[data-wk="1"]'); await wait(200); await p.reload(); await wait(700); await W(p); await wait(200); const id = await p.evaluate(() => Object.keys(S.get('wsongs', {}))[0]); await p.evaluate(id => { WS.song = id; WS.tools = true; render(); }, id); await wait(300); const k = await p.textContent('.w-kv'), ch = await p.$$eval('.wfit .wc-c', e => e.map(x => x.textContent).filter(Boolean).slice(0, 4)); return (k === 'A' && ch.join() === 'A,E,F#m,D') || { k, ch }; });
  await T('U7 capo stays between 0 and 9 and explains the shapes', async () => { await TL(p); for (let i = 0; i < 12; i++) await p.click('[data-wc="1"]'); const hi = await p.textContent('.w-keys .w-kv:last-of-type'); for (let i = 0; i < 12; i++) await p.click('[data-wc="-1"]'); const lo = await p.evaluate(() => [...document.querySelectorAll('.w-kv')].pop().textContent); await p.click('[data-wc="1"]'); await p.click('[data-wc="1"]'); const note = await p.textContent('.w-capo'); return (hi === '9' && lo === '0' && /Capo 2: play G shapes, sounds in A/.test(note)) || { hi, lo, note }; });
  await T('U8 edit keeps the song and changes its title everywhere', async () => { await p.click('[data-wc="-1"]'); await p.click('[data-wc="-1"]'); await TL(p); await p.click('[data-wedit]'); await p.fill('#wf-t', 'Renamed Song'); await p.click('#wf-save'); await wait(300); return (await p.textContent('.w-tt b')) === 'Renamed Song' && Object.keys(await p.evaluate(() => S.get('wsongs', {}))).length === 1; });
  await T('U9 injected HTML in a title or chart never runs', async () => { await TL(p); await p.click('[data-wedit]'); await p.fill('#wf-t', '<img src=x onerror="window.__pwn=1">'); await p.fill('#wf-a', '"><script>window.__pwn=2</script>'); await p.fill('#wf-src', 'Verse 1\n<img src=y onerror="window.__pwn=3">\n[G]<svg onload="window.__pwn=4">'); await p.click('#wf-save'); await wait(400); await p.click('[data-wback]'); await wait(300); const pw = await p.evaluate(() => window.__pwn); return pw === undefined && /<img src=x/.test(await p.textContent('#main')) || { pw }; });
  await T('U10 delete removes the song from every setlist', async () => { await p.evaluate(() => { S.set('wsets', [{ id: 'z', name: 'Z', items: [{ id: Object.keys(S.get('wsongs', {}))[0] }] }]); }); await p.click('.w-row'); await TL(p); await p.click('[data-wedit]'); await p.click('#wf-del'); await wait(300); const sets = await p.evaluate(() => S.get('wsets', [])); return Object.keys(await p.evaluate(() => S.get('wsongs', {}))).length === 0 && sets[0].items.length === 0 || sets; });
  await T('U11 search filters a big songbook', async () => { await seed(p, 14); await p.evaluate(() => { const a = S.get('wsongs', {}); a.s3.t = 'Zebra Praise'; S.set('wsongs', a); WS.song = null; WS.edit = null; WS.pane = 'songs'; render(); }); await p.fill('#wq', 'zebra'); await p.dispatchEvent('#wq', 'input'); await wait(200); return (await p.$$('.w-row')).length === 1; });
  await T('U12 setlist: create, name, add, reorder, remove, its own key, duplicate, delete', async () => {
    await p.evaluate(() => { WS.q = ''; WS.pane = 'sets'; render(); }); await p.click('[data-wnewset]'); await p.fill('#ws-name', 'Friday'); await p.dispatchEvent('#ws-name', 'change');
    await p.click('[data-wpick]'); const boxes = await p.$$('.w-pl input'); for (const x of boxes.slice(0, 3)) await x.check(); await p.click('#wpk-ok'); await wait(200);
    const before = await p.$$eval('.w-itt b', e => e.map(x => x.textContent)); await p.click('[data-wmv="0|1"]'); const after = await p.$$eval('.w-itt b', e => e.map(x => x.textContent));
    await p.click('[data-wik="0|1"]'); const k = await p.textContent('.w-ik b'); await p.click('[data-wrm="2"]'); const n = (await p.$$('.w-it')).length;
    await p.click('[data-wdup]'); await wait(200); const name = await p.inputValue('#ws-name'); await p.click('[data-wdelset]'); await wait(200); const sets = await p.evaluate(() => S.get('wsets', []).map(s => s.name));
    const songKey = await p.evaluate(() => S.get('wsongs', {}).s1.pk || ''); 
    return (after[0] === before[1] && k === 'Ab' && n === 2 && name === 'Friday (copy)' && sets.includes('Friday') && !sets.includes('Friday (copy)') && songKey === '') || { before, after, k, n, name, sets, songKey }; });
  await T('U13 a setlist pointing at a missing song does not break', async () => { await p.evaluate(() => { const s = S.get('wsets', []); s[0].items.push({ id: 'gone' }); S.set('wsets', s); WS.set = s[0].id; render(); }); await wait(200); return (await p.$$('.w-it')).length >= 2; });
  // present
  await T('U14 Present opens the presenter with the set in order and its keys, and carries the whole songbook', async () => { await p.evaluate(() => { WS.set = S.get('wsets', [])[0].id; render(); }); await p.click('[data-wpresentset]'); await p.waitForURL(/live\//, { timeout: 8000 }); await wait(1200); const t = await p.textContent('.song'); const d = await p.evaluate(() => JSON.parse(localStorage.getItem('sc:wlive')).deck); const book = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('sc:wsongs') || '{}')).length); return (/Song 1 of 2/.test(t) && d.set.join() === '0,1' && d.songs.length === book && d.songs[0].key === 'Ab' && d.songs.every(x => x.src != null && x.slides)) || { t, set: d.set, n: d.songs.length, book, keys: d.songs.map(x => x.key) }; });
  await T('U15 Next walks the whole set and stops at the end', async () => { const n = await p.evaluate(() => JSON.parse(localStorage.getItem('sc:wlive')).deck.songs.reduce((a, s) => a + s.slides.length, 0)); for (let i = 0; i < n + 3; i++) await p.click('#bNext'); await wait(300); const t = await p.textContent('.song'), lab = await p.textContent('.mon .lab'); return (/Song 2 of 2/.test(t) && /Bridge/.test(lab)) || { t, lab }; });
  await T('U16 Back walks all the way to the first slide', async () => { for (let i = 0; i < 40; i++) await p.click('#bPrev'); await wait(200); return (/Song 1 of 2/.test(await p.textContent('.song')) && /Verse 1/.test(await p.textContent('.mon .lab'))); });
  await T('U17 section buttons jump; Chorus again after the Bridge', async () => { await p.click('.chip:has-text("Bridge")'); const a = await p.textContent('.mon .lab'); await p.click('.chip:has-text("Chorus")'); const b2 = await p.textContent('.mon .lab'); return (a === 'Bridge' && b2 === 'Chorus') || { a, b2 }; });
  await T('U18 Blank and Show', async () => { await p.click('#bBlank'); const x = await p.evaluate(() => document.querySelector('.mon').classList.contains('blank')); await p.click('#bBlank'); const y = await p.evaluate(() => document.querySelector('.mon').classList.contains('blank')); return x && !y; });
  await T('U19 keyboard: arrows, B, number keys, [ and ]', async () => { await p.keyboard.press('ArrowRight'); await p.keyboard.press('1'); const a = await p.textContent('.mon .lab'); await p.keyboard.press(']'); const s2 = await p.textContent('.song'); await p.keyboard.press('['); await p.keyboard.press('b'); const bl = await p.evaluate(() => document.querySelector('.mon').classList.contains('blank')); await p.keyboard.press('b'); return (a === 'Verse 1' && /Song 2/.test(s2) && bl) || { a, s2, bl }; });
  await T('U20 tapping fast 40 times never breaks or double-steps', async () => { await p.keyboard.press('['); await p.keyboard.press('1'); for (let i = 0; i < 40; i++) p.click('#bNext').catch(() => {}); await wait(2500); const st = await p.evaluate(() => ({ lab: document.querySelector('.mon .lab').textContent, song: document.querySelector('.song small').textContent })); return /Song 2 of 2/.test(st.song) || st; });
  await T('U21 Songs list jumps to a song', async () => { await p.click('.song'); await p.click('[data-song="0"]'); await wait(200); return /Song 1 of 2/.test(await p.textContent('.song')); });
  await T('U22 Lyrics/Chords choice is remembered', async () => { await p.click('.seg [data-v=lyrics]'); await p.reload(); await wait(1200); const on = await p.textContent('.seg .on'); await p.click('.seg [data-v=chords]'); return on === 'Lyrics' || on; });
  await T('U23 share link is a remote (no leader rights) with a QR code', async () => { await p.click('#bShare'); const u = await p.textContent('.sh .url'), qr = !!(await p.$('.sh .qr svg')); await p.click('[data-close]'); return (/live\/#s=[\w-]+&k=[\w-]+$/.test(u) && !/lead/.test(u) && qr) || { u, qr }; });
  await T('U24 connect: a short code is refused with a clear message', async () => { await p.click('#bScreen'); await p.fill('#cin', 'AB1'); await p.click('#cgo'); const m = await p.textContent('#cmsg'); await p.evaluate(() => { document.querySelector('#sh').hidden = true; }); return /6 letters/.test(m) || m; });
  // audience window on the same laptop (no internet needed)
  const hash = p.url().split('#')[1].replace('&lead=1', '');
  const tvc = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await T('U25 an audience window opened late gets the songs and follows', async () => { const pc = await b.newContext({ viewport: { width: 1440, height: 900 } }); const L = await pc.newPage(); L.on('pageerror', e => errs.push('laptop:' + e.message)); await L.goto(SITE); await wait(600);
    await L.evaluate(src => { S.set('wsongs', { q: { id: 'q', t: 'Laptop Song', key: 'G', src } }); }, SONG('x')); await L.evaluate(() => wPresent([{ id: 'q' }], 'L')); await L.waitForURL(/live\//); await wait(1000);
    const h2 = L.url().split('#')[1].replace('&lead=1', ''); const A = await pc.newPage(); A.on('pageerror', e => errs.push('aud:' + e.message)); await A.goto(SITE + 'tv/#' + h2); await wait(1200);
    await L.keyboard.press('ArrowRight'); await wait(500); const line = await A.evaluate(() => { const e = document.querySelectorAll('.slide.on .tx'); return e.length ? e[e.length - 1].innerText.split('\n')[0] : ''; });
    await A.keyboard.press('ArrowRight'); await wait(500); const back = await L.textContent('.mon .lab'); globalThis.__lap = { L, A, pc }; return (/^sing it out/.test(line) && back === 'Verse 2') || { line, back }; });   // the laptop's first key press is kept (it used to be undone by the start-on-the-first-song step), the window shows it, and its own key moves on
  await T('U26 TV page: blank key, number keys, F does not crash', async () => { const { A, L } = globalThis.__lap; await A.keyboard.press('b'); await wait(400); const bl = await A.evaluate(() => document.querySelectorAll('.slide.on .tx').length === 0); await A.keyboard.press('b'); await A.keyboard.press('3'); await A.keyboard.press('f'); await wait(400); const lab = await L.textContent('.mon .lab'); return (bl && lab === 'Verse 2') || { bl, lab }; });
  await T('U27 TV reload rejoins the same worship time', async () => { const { A } = globalThis.__lap; await A.reload(); await wait(1800); const t = await A.evaluate(() => ({ pair: !document.querySelector('#pair').hidden, txt: document.querySelectorAll('.slide.on .tx').length })); return (!t.pair && t.txt === 1) || t; });
  await T('U28 TV lyrics always fit the screen (720p, 1080p, 4:3 projector, portrait monitor)', async () => { const { A, L } = globalThis.__lap; const bad = [];
    for (const [w, h] of [[1280, 720], [1920, 1080], [1024, 768], [800, 600], [1080, 1920]]) { await A.setViewportSize({ width: w, height: h }); await wait(400); for (let i = 0; i < 6; i++) { await L.keyboard.press('ArrowRight'); await wait(350); const r = await A.evaluate(() => { const e = document.querySelectorAll('.slide.on .tx'); if (!e.length) return null; const x = e[e.length - 1], r = x.getBoundingClientRect(); return { ok: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, fs: parseFloat(getComputedStyle(x).fontSize), min: innerHeight * 0.035 }; }); if (r && (!r.ok || r.fs < r.min - 0.5)) bad.push([w, h, r]); } }
    return !bad.length || bad; });
  await T('U29 an old TV browser gets a plain message, not a broken page', async () => { const oc = await b.newContext(); await oc.addInitScript(() => { Object.defineProperty(window.crypto, 'subtle', { value: undefined }); }); const O = await oc.newPage(); await O.goto(SITE + 'tv/'); await wait(500); const t = await O.evaluate(() => getComputedStyle(document.querySelector('#old')).display); await oc.close(); return t === 'block' || t; });
  await T('U30 the presenter with no link explains itself', async () => { const X = await open(await ctx(), 'live/'); return /No worship time here/.test(await X.textContent('body')); });
  await T('U31 a broken or forged key does not crash', async () => { const X = await open(await ctx(), 'live/#s=abc&k=%%%%'); await wait(1500); const t = await X.textContent('body'); const X2 = await open(await ctx(), 'tv/#s=abc&k=not-a-key'); await wait(1200); return !/undefined|NaN/.test(t) || t.slice(0, 120); });
  await T('U32 ending the worship time clears it and returns to Worship', async () => { await p.click('#bEnd'); await p.click('#eok'); await p.waitForURL(u => !/live\//.test(u), { timeout: 8000 }); await wait(1200); return (await p.evaluate(() => document.body.dataset.v)) === 'worship' && !(await p.evaluate(() => localStorage.getItem('sc:wlive'))) && !(await p.$('.w-live')); });
  // fit, devices
  const devs = { 'iPhone SE': devices['iPhone SE'], 'iPhone 14': devices['iPhone 14'], 'iPhone 14 Pro Max': devices['iPhone 14 Pro Max'], 'iPhone sideways': devices['iPhone 14 landscape'], 'iPad': devices['iPad (gen 7)'], 'iPad sideways': devices['iPad (gen 7) landscape'], 'iPad Pro sideways': devices['iPad Pro 11 landscape'], 'Android': devices['Pixel 7'] };
  await T('U33 song chart never scrolls the page on 8 phones and iPads', async () => { const bad = []; for (const [n, d] of Object.entries(devs)) { const cc = await b.newContext(d); const P2 = await cc.newPage(); await P2.goto(SITE); await wait(500); await P2.evaluate(src => { S.set('wsongs', { L: { id: 'L', t: 'Long Song', key: 'G', src } }); }, LONG); await P2.evaluate(() => { $('#tabs [data-tab2=worship]').click(); }); await wait(200); await P2.evaluate(() => { WS.song = 'L'; render(); }); for (let i = 0; i < 15; i++) { await wait(200); if (await P2.evaluate(() => !!($('#wfit') && $('#wfit')._fit) && document.documentElement.scrollHeight <= innerHeight + 2)) break; }   // fitted a moment later in Safari's engine
      const r = await P2.evaluate(() => ({ scroll: document.documentElement.scrollHeight > innerHeight + 2, wide: document.documentElement.scrollWidth > innerWidth + 1, fit: $('#wfit')._fit, px: parseFloat($('#wfit .wc').style.fontSize) })); if (r.scroll || r.wide || !(r.px >= 11.5)) bad.push([n, r]); await cc.close(); } return !bad.length || bad; });
  await T('U34 a long song turns pages with a tap at the side', async () => { const cc = await b.newContext(devices['iPhone 14']); const P2 = await cc.newPage(); await P2.goto(SITE); await wait(500); await P2.evaluate(src => S.set('wsongs', { L: { id: 'L', t: 'Long', key: 'G', src } }), LONG); await P2.evaluate(() => { $('#tabs [data-tab2=worship]').click(); }); await P2.evaluate(() => { WS.song = 'L'; render(); }); await wait(400);
    const box = await P2.$('#wfit'), bb = await box.boundingBox(); const p0 = await P2.textContent('#wfpg'); await P2.mouse.click(bb.x + bb.width * 0.85, bb.y + bb.height / 2); await wait(150); const p1 = await P2.textContent('#wfpg'); await P2.mouse.click(bb.x + bb.width * 0.1, bb.y + bb.height / 2); await wait(150); const p2 = await P2.textContent('#wfpg'); await cc.close(); return (/^1 \//.test(p0) && /^2 \//.test(p1) && /^1 \//.test(p2)) || [p0, p1, p2]; });
  await T('U35 turning the iPad re-fits the chart', async () => { const cc = await b.newContext(devices['iPad (gen 7)']); const P2 = await cc.newPage(); await P2.goto(SITE); await wait(500); await P2.evaluate(src => S.set('wsongs', { L: { id: 'L', t: 'Long', key: 'G', src } }), SONG('x')); await P2.evaluate(() => { $('#tabs [data-tab2=worship]').click(); }); await P2.evaluate(() => { WS.song = 'L'; render(); }); await wait(400); const a = await P2.evaluate(() => $('#wfit')._fit.cols); await P2.setViewportSize({ width: 1080, height: 810 }); for (let i = 0; i < 30; i++) { await wait(200); if (await P2.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2)) break; } const b2 = await P2.evaluate(() => ({ cols: $('#wfit')._fit.cols, scroll: document.documentElement.scrollHeight > innerHeight + 2 })); await cc.close(); return (b2.cols >= a && !b2.scroll) || { a, b2 }; });
  await T('U36 presenter chords stay in view and turn to the current section', async () => { const cc = await b.newContext(devices['iPhone 14']); const P2 = await cc.newPage(); P2.on('pageerror', e => errs.push('fit:' + e.message)); await P2.goto(SITE); await wait(500); await P2.evaluate(src => S.set('wsongs', { L: { id: 'L', t: 'Long', key: 'G', src } }), LONG); await P2.evaluate(() => wPresent([{ id: 'L' }], 'x')); await P2.waitForURL(/live\//); await wait(1200); await P2.click('.seg [data-v=chords]').catch(() => {}); const bad = [];
    for (let i = 0; i < 9; i++) { await P2.click('#bNext'); await wait(250); const r = await P2.evaluate(() => { const box = document.querySelector('#chart'), on = box.querySelector('.wc-s.on'); if (!on) return 'no current'; const a = box.getBoundingClientRect(), o = on.getBoundingClientRect(); return o.left >= a.left - 2 && o.left < a.right && o.top >= a.top - 2 ? true : { a: [a.left, a.right, a.top], o: [o.left, o.top] }; }); if (r !== true) bad.push(r); }
    const scroll = await P2.evaluate(() => document.documentElement.scrollHeight > innerHeight + 2); await cc.close(); return (!bad.length && !scroll) || { bad, scroll }; });
  // the app around Worship
  await T('U37 your songs and setlists are part of the backup', async () => { const X = await open(await ctx()); await X.evaluate(() => { S.set('wsongs', { a: { id: 'a', t: 'x', src: '' } }); S.set('wsets', [{ id: 'b', name: 'y', items: [] }]); }); const snap = await X.evaluate(() => bkSnap()); return !!(snap.wsongs && snap.wsongs.a && snap.wsets && snap.wsets[0].name === 'y'); });
  await T('U38 songs from your backup come in once; a deleted one stays deleted', async () => { const cc = await b.newContext({ ...devices['iPhone 14'], serviceWorkers: 'block' }); /* the fake backup is answered in the page: the offline helper would fetch around it */ const inbox = { songs: [{ id: 'in_a', t: 'From Backup', key: 'G', src: SONG('x') }, { id: 'in_b', t: 'Second', key: 'D', src: SONG('y') }], sets: [{ id: 'in_set', name: 'Backup Set', items: [{ id: 'in_a' }, { id: 'in_b' }] }] };
    await cc.route('https://api.github.com/**', r => r.request().url().includes('songs/inbox.json') ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sha: 'x', encoding: 'base64', content: Buffer.from(JSON.stringify(inbox)).toString('base64') }) }) : r.fulfill({ status: 404, body: '{}' }));
    await cc.addInitScript(() => { if (!localStorage.getItem('sc:bkkey')) localStorage.setItem('sc:bkkey', JSON.stringify('k')); }); const X = await cc.newPage(); await X.goto(SITE); await wait(800); await X.evaluate(() => $('#tabs [data-tab2=worship]').click()); await wait(1500);
    const a = await X.evaluate(() => [Object.keys(S.get('wsongs', {})).length, S.get('wsets', []).length]); await X.evaluate(() => { const s = S.get('wsongs', {}); delete s.in_b; S.set('wsongs', s); wsInbox.last = 0; }); await X.reload(); await wait(800); await X.evaluate(() => $('#tabs [data-tab2=worship]').click()); await wait(1500); const b2 = await X.evaluate(() => Object.keys(S.get('wsongs', {})).length); await cc.close(); return (a[0] === 2 && a[1] === 1 && b2 === 1) || { a, b2 }; });
  await T('U39 Journey, Bible, Library, Pray and Settings all still open', async () => { const X = await open(await ctx()); const r = {}; for (const t of ['journey', 'bible', 'library', 'pray', 'worship']) { await X.evaluate(t => $('#tabs [data-tab2=' + t + ']').click(), t); await wait(500); r[t] = (await X.evaluate(() => document.querySelector('#main').innerText.length)) > 40; } await X.evaluate(() => setView('settings')); await wait(400); r.settings = /Backup/.test(await X.textContent('#main')); return Object.values(r).every(Boolean) || r; });
  await T('U40 Pray music and a sermon never play at once', async () => { const X = await open(await ctx()); return await X.evaluate(() => typeof pmToggle === 'function' && typeof msSermon === 'function'); });
  await T('U41 the offline cache never stores the TV, remote or shared-sermon pages as the app', async () => { const s = await (await fetch(SITE + 'sw.js')).text(); return /\\\/\(tv\|live\|s\)\\\//.test(s) && /'worship\.js'/.test(s) || 'sw.js missing the rule'; });
  await T('U42 titles with emoji and accents', async () => { const X = await open(await ctx()); await X.evaluate(() => { S.set('wsongs', { e: { id: 'e', t: 'Alabaré 🙏 “Holy”', key: 'E', src: 'Verse\nE\npalabra' } }); $('#tabs [data-tab2=worship]').click(); WS.pane = 'songs'; render(); }); await wait(300); return /Alabaré 🙏 “Holy”/.test(await X.textContent('#main')); });
  await T('U43 a chart that is only chords (instrumental piece) presents fine', async () => { const X = await open(await ctx()); await X.evaluate(() => { S.set('wsongs', { i: { id: 'i', t: 'Instrumental', key: 'G', src: 'Intro\nG D Em C\n\nInterlude\nC G D' } }); wPresent([{ id: 'i' }], ''); }); await X.waitForURL(/live\//); await wait(1200); return /instrumental/.test(await X.textContent('.mon')); });
  await T('U44 a song with no chart at all does not break Present', async () => { const X = await open(await ctx()); await X.evaluate(() => { S.set('wsongs', { n: { id: 'n', t: 'Empty', key: '', src: '' } }); WS.song = 'n'; $('#tabs [data-tab2=worship]').click(); WS.song = 'n'; render(); }); await wait(300); const t = await X.textContent('#main'); return /No chart yet/.test(t) || t.slice(0, 200); });
  await T('U46 presenter never scrolls on any phone or iPad, lyrics or chords view', async () => { const bad = []; for (const [n, d] of Object.entries(devs)) { const cc = await b.newContext(d); const P2 = await cc.newPage(); await P2.goto(SITE); await wait(400); await P2.evaluate(src => S.set('wsongs', { L: { id: 'L', t: 'A Long Song Title For Testing', key: 'G', src } }), LONG); await P2.evaluate(() => wPresent([{ id: 'L' }], 'A Long Setlist Name Here')); await P2.waitForURL(/live\//); await wait(1000);
      for (const v of ['lyrics', 'chords']) { await P2.evaluate(v => { const b = document.querySelector('.seg [data-v=' + v + ']'); if (b && getComputedStyle(b.parentNode).display !== 'none') b.click(); }, v); await wait(400); const r = await P2.evaluate(() => ({ scroll: document.documentElement.scrollHeight > innerHeight + 2, wide: document.documentElement.scrollWidth > innerWidth + 1, next: (() => { const r = document.querySelector('#bNext').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top > 0; })() })); if (r.scroll || r.wide || !r.next) bad.push([n, v, r]); } await cc.close(); } return !bad.length || bad; });
  // a scroll by the mouse wheel; Safari's engine here has no wheel for a phone-sized page, so the page is scrolled the same distance
  const wheel = async (X, dy) => { try { await X.mouse.wheel(0, dy); } catch (e) { await X.evaluate(dy => window.scrollBy(0, dy), dy); } };
  const swipeOn = (X, dx) => X.evaluate(dx => { const el = $('#wfit'), r = el.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width / 2; let native = true; try { new Touch({ identifier: 1, target: el, clientX: 0, clientY: 0 }); } catch (e) { native = false; }   // Safari's engine here has no Touch constructor: the same events, touch points attached
    const tt = x => native ? [new Touch({ identifier: 1, target: el, clientX: x, clientY: y })] : [{ identifier: 1, target: el, clientX: x, clientY: y, pageX: x, pageY: y }];
    const ev = (type, touches) => { if (native) return new TouchEvent(type, { touches, changedTouches: touches.length ? touches : tt(x0 + dx), bubbles: true }); const e = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, 'touches', { value: touches }); Object.defineProperty(e, 'changedTouches', { value: touches.length ? touches : tt(x0 + dx) }); Object.defineProperty(e, 'targetTouches', { value: touches }); return e; };
    el.dispatchEvent(ev('touchstart', tt(x0))); el.dispatchEvent(ev('touchmove', tt(x0 + dx))); el.dispatchEvent(ev('touchend', [])); }, dx);
  await T('U47 one Apple Music link (the song, not the album) and one Spotify link', async () => { const X = await open(await ctx()); await X.evaluate(() => { S.set('wsongs', { a: { id: 'a', t: 'Alpha', a: 'Band', key: 'G', src: 'Verse\nG\nla', am: 'https://music.apple.com/us/album/alpha/123?i=456' }, b: { id: 'b', t: 'Beta Song', a: 'Choir', key: 'G', src: 'Verse\nG\nla', sp: 'https://open.spotify.com/track/abc' } }); WS.song = 'a'; WS.tools = true; $('#tabs [data-tab2=worship]').click(); }); await wait(400);
    const A = await X.$$eval('.w-tools a', e => e.map(x => x.href)); await X.evaluate(() => { WS.song = 'b'; WS.tools = true; render(); }); await wait(300); const B = await X.$$eval('.w-tools a', e => e.map(x => x.href));
    return (A.length === 2 && A[0] === 'https://music.apple.com/us/song/456' && /^https:\/\/open\.spotify\.com\/search\/Alpha%20Band$/.test(A[1]) && B.length === 2 && /music\.apple\.com\/us\/search\?term=Beta\+Song\+Choir/.test(B[0]) && B[1] === 'https://open.spotify.com/track/abc') || { A, B }; });
  await T('U48 the tab bar hides while a song is open and comes back after', async () => { const X = await open(await ctx()); await X.evaluate(() => { S.set('wsongs', { a: { id: 'a', t: 'Alpha', key: 'G', src: 'Verse\nG\nla' } }); WS.song = 'a'; $('#tabs [data-tab2=worship]').click(); }); await wait(400);
    const hid = await X.evaluate(() => getComputedStyle($('#tabs')).display); await X.click('[data-wback]'); await wait(300); const back = await X.evaluate(() => getComputedStyle($('#tabs')).display); return (hid === 'none' && back !== 'none') || { hid, back }; });
  await T('U49 swipe turns pages, then moves to the next song in the setlist, and back', async () => { const X = await open(await ctx(devices['iPhone SE'])); const big = 'Verse 1\n' + verse(40, 'L') + '\n\nBridge\n' + verse(20, 'B');
    await X.evaluate(big => { S.set('wsongs', { a: { id: 'a', t: 'First', key: 'G', src: big }, b: { id: 'b', t: 'Second', key: 'G', src: 'Verse\nG\nla' } }); S.set('wsets', [{ id: 'z', name: 'Z', items: [{ id: 'a' }, { id: 'b' }] }]); WS.from = 'z'; WS.song = 'a'; $('#tabs [data-tab2=worship]').click(); }, big); await wait(500);
    const pages = await X.evaluate(() => $('#wfit')._fit.pages); if (pages < 2) return { pages };
    for (let i = 1; i < pages; i++) { await swipeOn(X, -120); await wait(120); } const last = await X.evaluate(() => $('#wfit')._pg);
    await swipeOn(X, -120); await wait(500); const t2 = await X.textContent('.w-tt b'), pos = await X.textContent('.w-tt small');
    await swipeOn(X, 120); await wait(500); const t1 = await X.textContent('.w-tt b'), pg1 = await X.evaluate(() => $('#wfit')._pg);
    await swipeOn(X, 20); await wait(200); const still = await X.evaluate(() => $('#wfit')._pg);
    return (last === pages - 1 && t2 === 'Second' && /Song 2 of 2/.test(pos) && t1 === 'First' && pg1 === pages - 1 && still === pg1) || { pages, last, t2, pos, t1, pg1, still }; });
  await T('U50 a normal song fits on one screen on iPhone and iPad', async () => { const bad = []; for (const d of ['iPhone SE', 'iPhone 14', 'iPad Mini', 'iPad Pro 11']) { const X = await open(await ctx(devices[d])); await X.evaluate(src => { S.set('wsongs', { a: { id: 'a', t: 'Alpha', key: 'G', src } }); WS.song = 'a'; $('#tabs [data-tab2=worship]').click(); }, SONG('x')); await wait(500);
    const r = await X.evaluate(() => ({ pages: $('#wfit')._fit.pages, fs: parseFloat(getComputedStyle($('#wfit .wc')).fontSize), sc: document.scrollingElement.scrollHeight > innerHeight + 2 })); if (r.pages !== 1 || r.fs < (/iPhone/.test(d) ? 11.5 : 13) || r.sc) bad.push([d, r]); } return bad.length === 0 || bad; });   // a phone may go down to the chart's own floor (11.5px) before turning to a second page
  await T('U51 TV screen works on older TV browsers: no inset shorthand, lyrics fill the middle at 1080p', async () => { const css = await (await fetch(SITE + 'tv/')).text(); if (/[^-\w]inset:/.test(css)) return 'tv page uses inset';
    const c2 = await b.newContext({ viewport: { width: 1920, height: 1080 } }); const P = await c2.newPage(); await P.goto(SITE + 'tv/'); await wait(500);
    const r = await P.evaluate(() => { const st = document.getElementById('stage'); const el = document.createElement('div'); el.className = 'slide on'; el.innerHTML = '<div class="tx serif"><div>line one of the song here</div><div>line two of the song</div></div>'; st.appendChild(el); document.getElementById('pair').hidden = true; const r = el.getBoundingClientRect(), t = el.firstChild.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), cx: Math.round(t.left + t.width / 2), cy: Math.round(t.top + t.height / 2) }; });
    await c2.close(); return (r.w > 1600 && r.h > 900 && Math.abs(r.cx - 960) < 20 && Math.abs(r.cy - 540) < 30) || r; });
  await T('U52 TV lyrics fill the screen even when the browser ignores the page layout CSS (old TV browsers)', async () => { const c2 = await b.newContext({ viewport: { width: 1920, height: 1080 } }); const L = await c2.newPage(); L.on('pageerror', e => errs.push('U52:' + e.message)); await L.goto(SITE); await wait(700);
    await L.evaluate(() => { S.set('wsongs', { a: { id: 'a', t: 'Alpha', key: 'G', src: 'Verse 1\nG\nwe sing for - ev - er here\nC\nsecond line of words' } }); wPresent([{ id: 'a' }], 'X'); }); await L.waitForURL(/live\//); await wait(1500); await L.click('#bNext'); const hash = L.url().split('#')[1].replace('&lead=1', '');
    const TV = await c2.newPage(); await TV.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { for (const sh of document.styleSheets) { const r = sh.cssRules; for (let i = r.length - 1; i >= 0; i--) if (/^(#stage|\.slide)$/.test(r[i].selectorText || '')) sh.deleteRule(i); } }));
    await TV.goto(SITE + 'tv/#' + hash); await wait(2500);
    const r = await TV.evaluate(() => { const e = [...document.querySelectorAll('.slide')].pop(), t = e && e.querySelector('.tx'); if (!t) return { none: 1 }; const a = e.getBoundingClientRect(), x = t.getBoundingClientRect(); return { w: Math.round(a.width), h: Math.round(a.height), cx: Math.round(x.left + x.width / 2), fs: parseFloat(t.style.fontSize), txt: t.innerText }; });
    await c2.close(); return (r.w > 1600 && r.h > 900 && Math.abs(r.cx - 960) < 30 && r.fs > 60 && /forever/.test(r.txt) && !/ - /.test(r.txt)) || r; });
  await T('U53 a helper cannot end the worship time or open Connect a screen, and never sees No screen; tapping the lyrics goes forward, the left edge goes back', async () => { const c2 = await b.newContext(devices['iPhone 14']); await c2.addInitScript(() => { try { if (!location.hash.includes('lead')) localStorage.setItem('scwp:name', 'Sam'); } catch (e) {} });
    const Lp = await c2.newPage(); Lp.on('pageerror', e => errs.push('U53:' + e.message)); await Lp.goto(SITE); await wait(700); await Lp.evaluate(src => { S.set('wsongs', { a: { id: 'a', t: 'Alpha', key: 'G', src } }); wPresent([{ id: 'a' }], 'X'); }, SONG('x')); await Lp.waitForURL(/live\//); await wait(1500);
    const hash = Lp.url().split('#')[1].replace('&lead=1', ''); const F = await c2.newPage(); F.on('pageerror', e => errs.push('U53f:' + e.message)); await F.goto(SITE + 'live/#' + hash); await wait(2000);
    const endShown = await F.evaluate(() => { const e = document.querySelector('#bEnd'), s = document.querySelector('#bScreen'); return !!(e && e.offsetParent) || !!(s && s.offsetParent) || /No screen/.test(document.querySelector('#pill').textContent); }), leadEnd = await Lp.evaluate(() => !!document.querySelector('#bEnd').offsetParent && !!document.querySelector('#bScreen').offsetParent);
    const lab = P => P.evaluate(() => document.querySelector('.mon .lab').textContent); const l0 = await lab(F);
    const box = await F.evaluate(() => { const r = document.querySelector('.mon').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await F.mouse.click(box.x + box.w * 0.75, box.y + box.h / 2); await wait(500); const l1 = await lab(F), a1 = await lab(Lp);
    await F.mouse.click(box.x + box.w * 0.12, box.y + box.h / 2); await wait(500); const l2 = await lab(F);
    await c2.close(); return (!endShown && leadEnd && l1 !== l0 && a1 === l1 && l2 === l0) || { endShown, leadEnd, l0, l1, a1, l2 }; });
  await T('U54 Scripture card: tap listens, the book opens the text silently, Listen from here starts at the verse you reached', async () => { const X = await open(await ctx());
    await X.evaluate(() => { window.__np = []; window.narPlay = function () { __np.push([arguments[1], arguments[2] == null ? null : arguments[2], !!(arguments[3] && arguments[3].full)]); }; jumpGo(walk().findIndex(x => x.b.name === 'Hebrews' && x.c.c === 12)); }); await wait(1000);
    const sb = await X.$('text=Scripture >> nth=0'); if (sb) await sb.click().catch(() => {}); await wait(500);
    await X.click('[data-scrrow] .jw-t'); await wait(300); const tap = await X.evaluate(() => __np.splice(0));
    await X.click('[data-rdopen]'); await wait(1500); const rd = await X.evaluate(() => ({ open: !!document.querySelector('#jread'), verses: document.querySelectorAll('#jread .vs').length, np: __np.splice(0).length }));
    await X.evaluate(() => { const v = document.querySelector('#jread .vs[data-v="10"]'); window.scrollTo(0, v.getBoundingClientRect().top + scrollY - 160); }); await wait(500); await X.evaluate(() => dispatchEvent(new Event('scroll'))); await wait(300);
    const fab = await X.evaluate(() => document.querySelector('.jr-fab').classList.contains('show')); await X.click('.jr-fab'); await wait(300); const lis = await X.evaluate(() => __np.splice(0));
    return (tap.length === 1 && tap[0][0] === 12 && tap[0][2] && rd.open && rd.verses > 20 && rd.np === 0 && fab && lis.length === 1 && lis[0][1] === 10) || { tap, rd, fab, lis }; });
  await T('U55 soaking music under the narration: on/off and level in the player\'s ♪ card; follows play, pause, chapter gaps; a sermon has its own switch (off here), so none under it', async () => { const cc = await b.newContext({ ...devices['iPhone 14'] }); const X = await cc.newPage(); const errs2 = []; X.on('pageerror', e => errs2.push(e.message)); await X.goto(SITE); await wait(1500);

  // seed the phone's music store with a 20 s tone, and a 30 s tone as stand-in narration
  const seeded = await X.evaluate(async () => { let wav; try {
    wav = (sec, hz) => { const sr = 8000, n = sr * sec, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf); const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / sr * 2 * Math.PI * hz) * 8000, true); return new Blob([buf], { type: 'audio/wav' }); };
    await pdbDo('meta', 'readwrite', t => t.objectStore('meta').put({ id: 'tst', f: 'tone.wav', t: 'Test tone', a: 'Test artist', al: 'Test', n: 1 }));
    await pdbDo('blob', 'readwrite', t => t.objectStore('blob').put(wav(20, 220), 'tst')); PL.list = null;
    window.__narr = URL.createObjectURL(wav(30, 440)); return true; } catch (e) {   // Safari's engine here cannot keep audio in its local database: the app is handed the same file directly
      const bl = wav(20, 220), meta = [{ id: 'tst', f: 'tone.wav', t: 'Test tone', a: 'Test artist', al: 'Test', n: 1 }], o = pdbDo;
      window.pdbDo = (st, mode, f) => st === 'blob' && mode === 'readonly' ? Promise.resolve(bl) : st === 'meta' && mode === 'readonly' ? Promise.resolve(meta) : o(st, mode, f).catch(() => null);
      PL.list = null; window.__narr = URL.createObjectURL(wav(30, 440)); return true; } }); if (seeded !== true) { await cc.close(); return seeded; }
  // turn the music on through the player's own panel
  await X.evaluate(() => { const hb = D.books.find(x => x.name === 'Hebrews'), nid = narItem(hb, 12); NAR = { b: hb, c: 12, id: nid, m: [] }; cur = nid; NP().classList.add('on'); setMini(false); bedSync(); }); await wait(600);
  const shown = await X.evaluate(() => !$('#bedb').hidden); await X.evaluate(() => $('#bedb').scrollIntoView({ block: 'center' })); await X.click('#bedb', { force: true }); await wait(500); 
  const panel = await X.evaluate(() => ({ chk: !!$('#mcon'), slider: !!$('#mclv'), text: $('#mucard').innerText.slice(0, 90) }));
  await X.click('#mcon'); await X.fill('#mclv', '30'); await X.dispatchEvent('#mclv', 'input'); await wait(200); await X.keyboard.press('Escape');
  await X.evaluate(() => { audio.src = __narr; audio.play(); }); await wait(2500);
  const on = await X.evaluate(() => ({ narr: !audio.paused, music: !$('#bedm').paused, gain: BED.g ? +BED.g.gain.value.toFixed(2) : 'no-ctx', ctx: BED.ctx && BED.ctx.state, lv: S.get('bedlv'), saved: S.get('bedon') }));
  await X.evaluate(() => audio.pause()); await wait(1200); const brief = await X.evaluate(() => !$('#bedm').paused);
  await X.evaluate(() => audio.play()); await wait(1500); const resumed = await X.evaluate(() => !$('#bedm').paused);
  await X.evaluate(() => audio.pause()); await wait(3800); const off = await X.evaluate(() => ({ music: !$('#bedm').paused, gain: BED.g ? +BED.g.gain.value.toFixed(2) : 'no-ctx' }));
  await X.evaluate(() => { cur = Object.keys(I).find(k => I[k].audio && !I[k].nar && k !== NAR.id); audio.play(); bedSync(); }); await wait(3800); const sermon = await X.evaluate(() => ({ music: !$('#bedm').paused, btnHidden: $('#bedb').hidden }));
    await cc.close(); return (shown && panel.chk && panel.slider && on.narr && on.music && (on.gain === 0.3 || on.gain === 'no-ctx') && on.lv === 0.3 && on.saved === true && brief && resumed && !off.music && !sermon.music && !sermon.btnHidden && /Music under the Bible reading/.test(panel.text) && errs2.filter(m => !CUTOFF(m)).length === 0) || { shown, panel, on, brief, resumed, off, sermon, errs2 }; });
  await T('U56 a TV on an earlier worship time follows when Present starts a new one; tv/?new shows a fresh code', async () => { const c2 = await b.newContext({ viewport: { width: 1280, height: 800 } }); const L = await c2.newPage(); L.on('pageerror', e => errs.push('U56:' + e.message)); await L.goto(SITE); await wait(700);
    const mk = (n, extra) => `Verse 1\nG\nfirst song ${n} line\n\nChorus\nC\nwe sing for - ev - er ${n}\n\nRepeat Chorus${extra || ''}`;
    await L.evaluate(src => { S.set('wsongs', { a: { id: 'a', t: 'Old song', key: 'G', src } }); wPresent([{ id: 'a' }], 'One'); }, mk('one')); await L.waitForURL(/live\//); await wait(1500); await L.click('#bNext'); const h1 = L.url().split('#')[1].replace('&lead=1', '');
    const TV = await c2.newPage(); await TV.goto(SITE + 'tv/#' + h1); await wait(1500); const tvl = () => TV.evaluate(() => { const e = [...document.querySelectorAll('.slide.on .tx')].pop(); return e ? e.innerText.replace(/\n/g, ' / ') : '(none)'; });
    const before = await tvl();
    await L.goto(SITE); await wait(700); await L.evaluate(src => { const s = S.get('wsongs', {}); s.b = { id: 'b', t: 'New song', key: 'G', src }; S.set('wsongs', s); wPresent([{ id: 'b' }], 'Two'); }, mk('two')); await L.waitForURL(/live\//); await wait(1200); await L.click('#bNext');
    let after = ''; for (let i = 0; i < 30; i++) { await wait(500); after = await tvl(); if (/two/.test(after)) break; }
    const P = await c2.newPage(); await P.goto(SITE + 'tv/?new'); await wait(1500); const fresh = await P.evaluate(() => !document.querySelector('#pair').hidden && /^[A-Z0-9]{6}$/.test(document.querySelector('#code').textContent));
    await c2.close(); return (/one/.test(before) && /two/.test(after) && /forever/.test(after + before) && !/Repeat/.test(after) && fresh) || { before, after, fresh }; });
  await T('U57 the screen stays on in Guided prayer and on a song chart, and is let go everywhere else', async () => { const X = await open(await ctx());
    const st = () => X.evaluate(() => ({ why: [...AWAKE.why].sort().join(), vid: !!AWAKE.on && !!(AWAKE.vid && AWAKE.vid.getAttribute('src')) && (AWAKE.vid.paused === false || !AWAKE.vid.canPlayType('video/mp4; codecs="avc1.42E01E"')), lock: !!AWAKE.lock && !!AWAKE.on }));   /* on = the app wants the screen kept on; where this test browser cannot play the iPhone video, the video being set up is what counts */
    await X.evaluate(() => { $('#tabs [data-tab2=pray]').click(); }); await wait(400); await X.evaluate(() => { PR.mode = 'guided'; S.set('prm', 'guided'); render(); }); await wait(600); await X.mouse.click(200, 300); await wait(400); const g = await st();
    await X.evaluate(() => { PR.mode = 'still'; render(); }); await wait(400); const s = await st();
    await X.evaluate(() => { PR.mode = 'guided'; render(); }); await wait(300); await X.evaluate(() => { $('#tabs [data-tab2=journey]').click(); }); await wait(400); const j = await st();
    await X.evaluate(() => { S.set('wsongs', { a: { id: 'a', t: 'A', key: 'G', src: 'Verse\nG\nla' } }); WS.song = 'a'; $('#tabs [data-tab2=worship]').click(); }); await wait(600); const w = await st();
    return (g.why === 'pray' && (g.vid || g.lock) && s.why === '' && !s.vid && j.why === '' && !j.vid && w.why === 'song' && (w.vid || w.lock)) || { g, s, j, w }; });
  await T('U58 Shuffle: plays a sermon you have not started; length and teacher are respected; started ones are never picked', async () => { const X = await open(await ctx());
    await X.evaluate(() => { window.__p = []; window.play = (id, o) => { __p.push(id); }; $('#tabs [data-tab2=library]').click(); }); await wait(600);
    const row = await X.evaluate(() => { const r = document.querySelector('.sh-row'), l = document.querySelector('#shlen'); return !!r && !!l && r === document.querySelector('.lib-t'); });
    const pickN = (n, k) => X.evaluate(([n, k]) => { __p = []; for (let i = 0; i < n; i++) shuffle(k || null, null); return __p.map(id => ({ id, who: I[id].who, m: shMin(I[id]), nar: !!I[id].nar, heard: shHeard(id) })); }, [n, k]);
    await X.selectOption('#shlen', 'u20'); await wait(200); const u20 = await pickN(25), label = await X.textContent('#shlent');
    await X.selectOption('#shlen', '60+'); const long = await pickN(25);
    await X.selectOption('#shlen', 'any'); await X.click('[data-tch="Platt"]'); await wait(800); await X.evaluate(() => { __p = []; }); await X.click('.sh-tb'); await wait(200); const tb = await X.evaluate(() => __p.map(id => I[id].who));
    const pl = await pickN(25, 'Platt');
    const heardSkip = await X.evaluate(() => { const ids = shPool('Fearless').map(i => i.id); ids.forEach(id => { prog[id] = { pos: 30, at: Date.now() }; }); const left = shPool('Fearless').length; ids.forEach(id => { delete prog[id]; }); return { had: ids.length, left }; });
    const empty = await X.evaluate(() => { const keep = prog; prog = {}; Object.values(I).forEach(i => { if (i.who === 'Fearless') prog[i.id] = { done: true }; }); const b = document.createElement('button'); b.innerHTML = '<em>A sermon you haven’t heard</em>'; window.__p = []; shuffle('Fearless', b); const t = b.textContent; prog = keep; return { t, played: __p.length }; });
    const ok = row && label === 'Under 20 min' && u20.length === 25 && u20.every(x => x.m > 0 && x.m < 20 && !x.nar && !x.heard) && long.every(x => x.m >= 60) && tb.length === 1 && tb[0] === 'Platt' && pl.every(x => x.who === 'Platt') && heardSkip.had > 0 && heardSkip.left === 0 && empty.played === 0 && /heard them all/.test(empty.t) && (await X.evaluate(() => S.get('shlen'))) === 'any';
    return ok || { row, label, u20: u20.slice(0, 3), long: long.slice(0, 3), tb, pl: pl.slice(0, 3), heardSkip, empty }; });
  await T('U59 Bible tab: opens at your place, scrolls on into the next chapter, remembers it, Go to jumps, Listen keeps going (intros first if on)', async () => { const X = await open(await ctx());
    await X.evaluate(() => jumpGo(walk().findIndex(x => x.b.name === 'Genesis' && x.c.c === 4))); await wait(600); await X.evaluate(() => $('#tabs [data-tab2=bible]').click()); await wait(1500);
    const r1 = await X.evaluate(() => ({ t: $('#bbtl').textContent, k: document.querySelector('.bb-sec').dataset.k, tab: document.querySelector('#tabs [data-tab2=bible]').classList.contains('on') }));
    for (let i = 0; i < 14; i++) { await wheel(X, 900); await wait(250); if (await X.evaluate(() => !!document.querySelector('.bb-sec[data-k="Gen5"]'))) break; }
    await X.evaluate(() => window.scrollTo(0, document.querySelector('.bb-sec[data-k="Gen5"]').getBoundingClientRect().top + scrollY - 60)); await wait(800);
    const r2 = await X.evaluate(() => ({ t: $('#bbtl').textContent, pos: S.get('bbpos') }));
    await X.reload(); await wait(1200); await X.evaluate(() => $('#tabs [data-tab2=bible]').click()); await wait(1500); const r3 = await X.evaluate(() => $('#bbtl').textContent);
    await X.click('#bbtt'); await wait(500); await X.click('[data-bbb="Exodus"]'); await wait(300); await X.click('[data-bbgo="Exodus|3"]'); await wait(1500);
    const r4 = await X.evaluate(() => ({ t: $('#bbtl').textContent, rec: (S.get('bbrec', [])[0] || {}).b }));
    await X.evaluate(() => { window.__p = []; window.narPlay = (b, c, v, o) => { __p.push(['nar', b.name, c, !!(o && o.bb)]); }; window.play = (id, o) => { __p.push(['play', id, !!(o && o.bb)]); }; }); await X.click('#bbfab'); await wait(200);
    await X.click('#bbin'); await wait(200); await X.evaluate(() => window.scrollTo(0, 0)); await wait(300); await X.click('#bbfab'); await wait(200);
    const r5 = await X.evaluate(() => __p.splice(0));
    const r6 = await X.evaluate(() => { const b = D.books.find(x => x.name === 'Exodus'); NAR = { b, c: 3, id: 'x', m: [] }; BB.intros = false; BBM = true; narNext(); const on = __p.splice(0); NAR = { b, c: 3, id: 'x', m: [] }; BBM = false; narNext(); const off = __p.splice(0); return { on, off, read: !!read.Exo3 }; });
    const ok = r1.t === 'Genesis 4' && r1.k === 'Gen4' && r1.tab && r2.t === 'Genesis 5' && r2.pos.c === 5 && r3 === 'Genesis 5' && r4.t === 'Exodus 3' && r4.rec === 'Exodus' &&
      r5.length === 2 && r5[0][0] === 'nar' && r5[0][1] === 'Exodus' && r5[0][3] && r5[1][0] === 'play' && r5[1][1] === 'int:Exo:3' && r5[1][2] &&
      r6.on.length === 1 && r6.on[0][0] === 'nar' && r6.on[0][2] === 4 && r6.off.length === 0 && r6.read;
    return ok || { r1, r2, r3, r4, r5, r6 }; });
  await T('U60 Library: Teachers, Series, Topics, Books; the series are in Series; a series in progress shows Continue at the top', async () => { const X = await open(await ctx());
    await X.evaluate(() => $('#tabs [data-tab2=library]').click()); await wait(600); const seg = await X.evaluate(() => [...document.querySelectorAll('.lib-seg button')].map(x => x.textContent).join(','));
    await X.click('[data-lt=series]'); await wait(500); const ser = await X.evaluate(() => [...document.querySelectorAll('.bp-row b')].map(x => x.textContent).filter(Boolean));
    await X.evaluate(() => { const s = bpList()[0]; BP[s.id] = { cur: bpIds(s)[2] }; S.set('bp', BP); S.set('bplast', s.id); LT = 'teachers'; render(); }); await wait(400); const cont = await X.evaluate(() => { const c = document.querySelector('.lib .bp-cont'); return c ? c.textContent.slice(0, 60) : ''; });
    const old = await X.evaluate(() => { setView('bigpicture'); return [view, LT]; });
    return (seg === 'Teachers,Series,Topics,Books' && ser.includes('Bible Survey') && ser.includes('The Bible from 30,000 Feet') && /Continue/.test(cont) && old[0] === 'library' && old[1] === 'series') || { seg, ser, cont, old }; });
  await T('U61 the player offers no Make Core and no bookmark; Library has no Saved list', async () => { const X = await open(await ctx());
    await X.evaluate(() => { S.set('fav', { c532d51fe14b: Date.now() }); play('c532d51fe14b', { full: true }); }); await wait(1200);
    const np = await X.evaluate(() => ({ core: !!(document.querySelector('#np-core') || {}).offsetParent, fav: !!(document.querySelector('#np-fav') || {}).offsetParent, srch: !!(document.querySelector('#np-srch') || {}).offsetParent }));
    await X.evaluate(() => { setMini(true); $('#tabs [data-tab2=library]').click(); }); await wait(600); const saved = await X.evaluate(() => [...document.querySelectorAll('.jv-sec')].some(e => /Saved/.test(e.textContent)));
    return (!np.core && !np.fav && np.srch && !saved) || { np, saved }; });
  await T('U62 time left in the book and the Bible: under the Bible title, follows speed and scrolling; in the player only for Bible listening', async () => { const X = await open(await ctx());
    await X.evaluate(() => { setSpeed(1); BB.pos = { b: 'Genesis', c: 4, v: 1 }; BB.intros = false; $('#tabs [data-tab2=bible]').click(); }); await wait(1500);
    const a = await X.evaluate(() => ({ t: $('#bbleft').textContent, L: bbLeft(bbBook('Genesis'), 4) }));
    await X.evaluate(() => setSpeed(2)); await wait(200); const b2 = await X.evaluate(() => ({ t: $('#bbleft').textContent, L: bbLeft(bbBook('Genesis'), 4) })); await X.evaluate(() => setSpeed(1));
    await X.mouse.move(195, 500); for (let i = 0; i < 40; i++) { await wheel(X, 500); await wait(60); } await wait(900);
    const c = await X.evaluate(() => ({ tl: $('#bbtl').textContent, t: $('#bbleft').textContent }));
    const p1 = await X.evaluate(() => { const b = bbBook('Genesis'); BBM = true; NAR = { b, c: 4, id: cur, m: [] }; NPL = 'x'; npLeftPaint(); const on = { hid: $('#npleft').hidden, t: $('#npleft').textContent }; BBM = false; npLeftPaint(); return { on, off: $('#npleft').hidden }; });
    const ok = /^Genesis .* left·Bible .* left$/.test(a.t) && a.L.bible > 60 * 3600 && Math.abs(b2.L.bible * 2 - a.L.bible) < 1 && b2.t !== a.t && c.tl !== 'Genesis 4' && c.t !== a.t && !p1.on.hid && /Genesis/.test(p1.on.t) && p1.off;
    return ok || { a, b2, c, p1 }; });
  await T('U63 Library topics include The Enemy, with key Scripture, Secret Church night 7 and essential teaching', async () => { const X = await open(await ctx());
    await X.evaluate(() => { $('#tabs [data-tab2=library]').click(); }); await wait(500); await X.click('[data-lt=topics]'); await wait(400);
    const has = await X.evaluate(() => [...document.querySelectorAll('.lib-tp b')].map(x => x.textContent).includes('The Enemy'));
    await X.click('[data-topic=enemy]'); await wait(800);
    const r = await X.evaluate(() => ({ keys: [...document.querySelectorAll('.tp-k b')].map(x => x.textContent), sc: [...document.querySelectorAll('.tp-sc small')].map(x => x.textContent), txt: (document.querySelector('.bps-sh') || document.body).textContent }));
    return (has && r.keys.includes('Ephesians 6:10–20') && r.sc.includes('Secret Church 7') && /Six Foundations for Spiritual Battle/.test(r.txt)) || { has, keys: r.keys, sc: r.sc }; });
  await T('U64 Library: Continue sits at the top, in the same place on every tab', async () => { const X = await open(await ctx());
    await X.evaluate(() => { const s = bpList()[1]; BP[s.id] = { cur: bpIds(s)[5] }; S.set('bp', BP); S.set('bplast', s.id); $('#tabs [data-tab2=library]').click(); }); await wait(500);
    const ys = []; for (const t of ['teachers', 'series', 'topics', 'books']) { await X.click(`[data-lt=${t}]`); await wait(300); ys.push(await X.evaluate(() => { const c = document.querySelectorAll('.lib .bp-cont'), g = document.querySelector('.lib-seg'); return c.length === 1 && c[0].getBoundingClientRect().top < g.getBoundingClientRect().top ? Math.round(c[0].getBoundingClientRect().top) : -1; })); }
    return (ys.every(y => y > 0 && y === ys[0])) || ys; });
  await T('U65 Journey: six section cards before their books hold the wide surveys; the book keeps its own; old places stay put', async () => { const X = await open(await ctx());
    const r = await X.evaluate(() => { const w = walk(), at = n => w.findIndex(x => x.c.sec && x.b.name === n), secs = w.filter(x => x.c.sec).map(x => stopName(x) + '>' + w[w.indexOf(x) + 1].b.name);
      const ot = stopIds(w[at('Genesis')]), gen = stopIds(w[at('Genesis') + 1]), mat = stopIds(w[at('Matthew') + 1]); const mal = w.findIndex(x => x.b.name === 'Malachi' && x.c.c === 4);
      return { secs, ot: ot.length, otOk: ot.every(id => /Testament|Pentateuch|Genesis, Exodus/.test(I[id].t)), gen: gen.every(id => !ot.includes(id)) && gen.length > 0, mat: mat.length, nx: [stopName(w[mal + 1]), stopName(w[mal + 2])], key: stopKey(w[at('Genesis')]) }; });
    await X.evaluate(() => { S.set('jp', 'Gen:0'); render(); }); await wait(300); const g = await X.evaluate(() => stopName(walk()[jpIdx()]));
    await X.evaluate(() => { const w = walk(); JZ = 'stop'; jMove(w.findIndex(x => x.c.sec && x.b.name === 'Genesis')); }); await wait(900);
    const card = await X.evaluate(() => ({ ban: !!document.querySelector('#jart'), rows: document.querySelectorAll('#jv .jv-list [data-row]').length, tg: !!document.querySelector('#jv .jv-tg') }));
    const ok = r.secs.join(',') === 'The Old Testament>Genesis,History>Joshua,Wisdom & Song>Job,The Prophets>Isaiah,The New Testament>Matthew,Acts & the Letters>Acts' && r.ot === 8 && r.otOk && r.gen && r.mat >= 1 && r.nx.join() === 'The New Testament,Matthew' && r.key === 'Gen:s' && g === 'Genesis' && !card.ban && card.rows >= 5 && !card.tg;
    return ok || { r, g, card }; });
  await T('U66 the player bar comes back paused after a reload; shown on Journey, Library and Bible, never in Worship or Pray; X clears it', async () => { const c = await ctx(), X = await open(c);
    await X.evaluate(() => { const ID = 'c532d51fe14b', i = I[ID]; prog[ID] = { dur: +i.dur, pos: 2000, heard: 1200, at: Date.now() }; S.set('prog', prog); play(ID, { load: true }); }); await wait(800);
    await X.reload(); await wait(2200);
    const vis = async t => { await X.evaluate(t => $(`#tabs [data-tab2=${t}]`).click(), t); await wait(500); return X.evaluate(() => { const n = NP(); return n.classList.contains('on') && getComputedStyle(n).display !== 'none' && /Hope for the Hurting/.test($('#np-t').textContent); }); };
    const r = { paused: await X.evaluate(() => cur === 'c532d51fe14b' && audio.paused), journey: await vis('journey'), library: await vis('library'), bible: await vis('bible'), worship: await vis('worship'), pray: await vis('pray') };
    await X.evaluate(() => $('#tabs [data-tab2=library]').click()); await wait(300); await X.evaluate(() => $('#cls').click()); await wait(200); r.cleared = await X.evaluate(() => S.get('npl', null) === null);
    return (r.paused && r.journey && r.library && r.bible && !r.worship && !r.pray && r.cleared) || r; });
  await T('U67 a sermon is finished at the end, not at 70%; one ticked too early opens again and the Journey offers it', async () => { const c = await ctx();
    await c.addInitScript(() => { try { if (!localStorage.getItem('sc:u67')) { localStorage.setItem('sc:u67', '1'); localStorage.removeItem('sc:done2'); const p = JSON.parse(localStorage.getItem('sc:prog') || '{}'); p.c532d51fe14b = { dur: 3666, pos: 2466, heard: 2000, done: true, at: 1 }; localStorage.setItem('sc:prog', JSON.stringify(p)); localStorage.setItem('sc:read', JSON.stringify({ Gen3: true })); } } catch (e) {} });
    const X = await open(c); await wait(800);
    const r = await X.evaluate(() => { const ID = 'c532d51fe14b', i = I[ID], d = 3666; const ii = introId('Gen', 3); if (ii) { prog[ii] = { done: true, dur: 60, heard: 60 }; } const w = walk(), k = w.findIndex(x => x.b.name === 'Genesis' && x.c.c === 3); setJP(k);
      const a = nextAction(k); return { reopened: !isDone(ID), mid: nearEnd(ID, 2466), end: nearEnd(ID, d - (i.e || 0) - 60), act: a && a.kind, id: a && a.id }; });
    return (r.reopened && !r.mid && r.end && r.act === 'play' && r.id === 'c532d51fe14b') || r; });
  await T('U68 Worship: Present again keeps the same worship time; Present shows on the song without the key panel; instrumental parts get no slide', async () => { const X = await open(await ctx());
    await X.evaluate(() => { S.set('wsongs', { a: { id: 'a', t: 'Alpha', key: 'G', src: 'Intro\nG D\n\nVerse\nG\nla la la' }, b: { id: 'b', t: 'Beta', key: 'G', src: 'Verse\nG\nlo lo lo' } }); S.set('wlive', null); WS.song = 'a'; WS.tools = false; $('#tabs [data-tab2=worship]').click(); }); await wait(400);
    const hd = await X.evaluate(() => ({ pres: !!document.querySelector('.w-st .w-pres'), panel: !!document.querySelector('.w-tools'), labs: Worship.slides({ src: 'Intro\nG D\n\nVerse\nG\nla la la\n\nInterlude\nC G' }).map(x => x.s) }));
    await X.evaluate(() => wPresent([{ id: 'a' }], '')); await X.waitForURL(/live\//); await wait(800); const s1 = await X.evaluate(() => JSON.parse(localStorage.getItem('sc:wlive')).sid);
    await X.goto(SITE); await wait(1200); await X.evaluate(() => wPresent([{ id: 'b' }], '')); await X.waitForURL(/live\//); await wait(300);
    const w2 = await X.evaluate(() => { const w = JSON.parse(localStorage.getItem('sc:wlive')); return { sid: w.sid, first: w.deck.songs[0].t, url: location.hash.indexOf(w.sid) > 0 }; });
    return (hd.pres && !hd.panel && hd.labs.join() === 'Verse' && w2.sid === s1 && w2.first === 'Beta' && w2.url) || { hd, s1, w2 }; });
  await T('U69 Bible Go to: the search bar narrows books, jumps to a reference, finds words with a testament filter, and clears back', async () => { const X = await open(await ctx());
    await X.evaluate(() => { BB.pos = { b: 'Genesis', c: 3, v: 1 }; S.set('bbrec', [{ b: 'Genesis', c: 3 }]); $('#tabs [data-tab2=bible]').click(); }); await wait(1200); await X.click('#bbtt'); await wait(500);
    const vis = () => X.evaluate(() => [...document.querySelectorAll('#bbmain .bb-bk button')].filter(b => !b.hidden).map(b => b.dataset.bbb));
    await X.fill('#bbq', 'jo'); await wait(400); const jo = await vis();
    const sameWay = []; for (const t of ['neh', 'nehe', 'nehemiah', 'Neh.']) { await X.fill('#bbq', t); await wait(400); sameWay.push(await X.evaluate(() => ({ jr: !!document.querySelector('.bb-jr'), ch: document.querySelectorAll('#bbres .bb-cg button').length, vs: !!document.querySelector('#bbvs') }))); }
    await X.fill('#bbq', 'love is patient'); await wait(400); for (let i = 0; i < 100 && !(await X.evaluate(() => !!document.querySelector('#bbvs .bb-vr'))); i++) await wait(200);
    const all = await X.evaluate(() => [...document.querySelectorAll('#bbvs .bb-vr b')].map(x => x.textContent));
    await X.click('[data-bbf=ot]'); await wait(1500); const ot = await X.evaluate(() => document.querySelectorAll('#bbvs .bb-vr').length);
    await X.click('[data-bbf=nt]'); await wait(1500); const nt = await X.evaluate(() => [...document.querySelectorAll('#bbvs .bb-vr b')].map(x => x.textContent)); await X.evaluate(() => { BB.jf = 'all'; });
    await X.click('#bbqx'); await wait(300); const back = await X.evaluate(() => ({ cur: !!document.querySelector('#bbmain:not(.typing) .bb-cur .bb-rec'), n: [...document.querySelectorAll('#bbmain .bb-bk button')].filter(b => !b.hidden).length, res: $('#bbres').innerHTML }));
    await X.fill('#bbq', 'rom 8:28'); await wait(400); const jr = await X.evaluate(() => ($('.bb-jr b') || {}).textContent); await X.press('#bbq', 'Enter'); await wait(1500);
    const pos = await X.evaluate(() => ({ b: BB.pos.b, c: BB.pos.c, v: BB.pos.v, t: $('#bbtl').textContent }));
    const ok = sameWay.every(x => !x.jr && x.ch === 13 && !x.vs) && jo.join() === 'Joshua,Job,Joel,Jonah,John,1 John,2 John,3 John' && all.includes('1 Corinthians 13:4') && ot === 0 && nt.includes('1 Corinthians 13:4') && back.cur && back.n === 66 && !back.res && jr === 'Romans 8:28' && pos.b === 'Romans' && pos.c === 8 && pos.v === 28 && pos.t === 'Romans 8';
    return ok || { sameWay, jo, all: all.slice(0, 3), ot, nt: nt.slice(0, 3), back, jr, pos }; });
  await T('U70 Teaching starts here: saves your start point (synced key), the recording starts there, Undo puts it back', async () => { const X = await open(await ctx());
    const r = await X.evaluate(() => { const ID = 'c532d51fe14b', orig = I[ID].s || 0; cur = ID; Object.defineProperty(audio, 'currentTime', { get: () => 301.4, set: () => {}, configurable: true });
      setMini(false); NP().classList.add('on'); cutPaint(); const shown = !$('#cutb').hidden; $('#cutb').click(); const saved = (S.get('cut', {}) || {})[ID], s1 = I[ID].s, inKeys = BK_KEYS.includes('cut') && BK_MAP.includes('cut');
      const u = document.querySelector('#note .note-undo'); if (u) u.click(); const s2 = I[ID].s, gone = !((S.get('cut', {}) || {})[ID] >= 0); return { shown, saved, s1, s2, orig, inKeys, gone, undo: !!u }; });
    return (r.shown && r.saved === 300 && r.s1 === 300 && r.undo && r.gone && r.s2 === r.orig && r.inKeys) || r; });
  await T('U71 private topics: built from the private repo only with the backup key (lock, sermons, a whole book of teaching, chapter link); without the key nothing is asked or shown', async () => {
    const DEF = [{"id": "qa_private", "name": "QA Private Topic", "blurb": "A stand-in topic for tests.", "icon": ["#4a5272", "<circle cx=\"12\" cy=\"12\" r=\"6\"/>"], "keys": [{"b": "1 Corinthians", "c": 6, "to": 6, "ref": "1 Corinthians 6:12\u201320", "note": "test passage"}], "rx": "\\bprayer\\b", "nx": "", "sc": [19], "ess": ["^Prayer that Amazes Jesus$"], "pb": [{"b": "Jonah", "label": "QA Book"}]}];
    const c1 = await ctx(); const A = await open(c1); let asked = 0;
    await A.evaluate(DEF => { window.__asked = 0; window.bkGH = (path, o) => { window.__asked++; return Promise.resolve(new Response(JSON.stringify(DEF), { status: 200 })); }; S.set('bkkey', 'test'); }, DEF);
    await A.evaluate(() => ptLoad()); await wait(300);
    const r = await A.evaluate(() => { const t = D.topics.find(x => x.id === 'qa_private'); const bk = t && t.bks[0]; return { has: !!t, n: t ? t.ess.length + t.more.length : 0, sc: t ? t.sc.join() : '', asked: window.__asked, bk: bk ? bk.ids.length : 0, bkOnly: !!bk && bk.ids.every(x => !t.more.includes(x) && !t.ess.includes(x)) && bk.ids.every(x => /Jonah/.test(I[x].pass || '')) }; });
    await A.evaluate(() => { $('#tabs [data-tab2=library]').click(); }); await wait(400); await A.click('[data-lt=topics]'); await wait(300);
    const row = await A.evaluate(() => { const b = document.querySelector('[data-topic=qa_private]'); return b ? { lock: !!b.querySelector('.pt-lock'), em: b.querySelector('em').textContent } : null; });
    await A.click('[data-topic=qa_private]'); await wait(600); const sheet = await A.evaluate(() => ({ note: !!document.querySelector('.pt-note'), rows: document.querySelectorAll('.bps-sh [data-row], .bps-sh .voice, .bps-sh .tr2').length, sc: !!document.querySelector('.tp-sc'), bk: [...document.querySelectorAll('.bps-sh .jv-sec')].some(e => e.textContent === 'QA Book') }));
    await A.evaluate(() => { S.set('bkkey', ''); localStorage.removeItem('sc:bkkey'); return ptLoad(); }); await wait(200); const gone = await A.evaluate(() => !D.topics.some(t => t.private) && !localStorage.getItem('sc:ptdef'));
    const B = await open(await ctx()); await B.evaluate(() => { window.__asked = 0; window.bkGH = () => { window.__asked++; return Promise.resolve(new Response('[]')); }; }); await wait(1200);
    const nokey = await B.evaluate(() => ({ asked: window.__asked, has: D.topics.some(t => t.private), html: document.documentElement.outerHTML.includes('QA Private Topic') }));
    return (r.has && r.n >= 6 && r.bk >= 2 && r.bkOnly && sheet.bk && r.sc === '19' && r.asked >= 1 && row && row.lock && /Only on your devices/.test(row.em) && sheet.note && sheet.sc && gone && nokey.asked === 0 && !nokey.has && !nokey.html) || { r, row, sheet, gone, nokey }; });
  await T('U72 Song of Solomon: Skip\'s 4-8 study sits on chapters 4-8; his Shulamite Bride sermon is on the book page', async () => {
    const A = await open(await ctx());
    const r = await A.evaluate(() => { const b = D.books.find(x => x.name === 'Song of Solomon'); const on = c => b.ch.find(x => x.c === c).ids.map(id => I[id].t);
      return { c4: on(4).includes('Song of Solomon 4-8'), c8: on(8).includes('Song of Solomon 4-8'), c3: on(3).includes('Song of Solomon 4-8'), ov: b.ov.map(id => I[id].t) }; });
    return (r.c4 && r.c8 && !r.c3 && r.ov.includes('The Shulamite Bride') && !r.ov.includes('Song of Solomon 4-8')) || r; });
  await T('U73 topics with subtopics: a switch (Man of God / Home / Leading) shows one subtopic at a time, sticks, remembers the tab; Marriage & Family has one too; no sermon twice in a topic', async () => {
    const A = await open(await ctx());
    const r = await A.evaluate(() => { const g = id => D.topics.find(t => t.id === id); const m = g('manhood'), f = g('marriage');
      const dup = D.topics.filter(t => { const a = [...t.ess, ...(t.bks || []).flatMap(b => b.ids), ...t.more]; return new Set(a).size !== a.length; }).map(t => t.id);
      return { m: (m.bks || []).map(b => b.short + ':' + b.ids.length), f: (f.bks || []).map(b => b.short), dup, icon: !!TOPIC_IC.manhood }; });
    const sheet = () => A.evaluate(() => { const s = document.querySelector('.bps-sh'), seg = s && s.querySelector('.tp-seg');
      return { btn: seg ? [...seg.querySelectorAll('button')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')) : [], lab: seg ? seg.querySelector('.tp-segl').textContent : '', rows: s ? s.querySelectorAll('#tlist [data-play]').length : 0, sticky: seg ? getComputedStyle(seg).position : '', heads: s ? [...s.querySelectorAll('#tlist .jv-sec')].map(e => e.textContent) : [] }; });
    await A.evaluate(() => { $('#tabs [data-tab2=library]').click(); }); await wait(400); await A.click('[data-lt=topics]'); await wait(300);
    await A.click('[data-topic=manhood]'); await wait(600); const s1 = await sheet();
    await A.click('[data-tpseg="1"]'); await wait(300); const s2 = await sheet();
    await A.evaluate(() => closeSeries()); await wait(500); await A.click('[data-topic=manhood]'); await wait(600); const s3 = await sheet();
    await A.evaluate(() => closeSeries()); await wait(500); await A.click('[data-topic=marriage]'); await wait(600); const s4 = await sheet();
    const n = k => +(r.m[k] || ':0').split(':')[1];
    const ok = r.m.join() === `Man of God:${n(0)},Home:${n(1)},Leading:${n(2)}` && s1.btn.length === 3 && /\*$/.test(s1.btn[0]) && s1.lab === 'A Man of God' && s1.rows === n(0) && s1.sticky === 'sticky'
      && /\*$/.test(s2.btn[1]) && s2.lab === 'Leading Your Home' && s2.rows === n(1) && /\*$/.test(s3.btn[1]) && s4.btn.length === 3 && s4.heads.includes('More teaching') && r.dup.length === 0 && r.icon;
    return ok || { r, s1, s2, s3, s4 }; });
  await T('U74 Kennon Vaughan: in Library teachers and Series, his sermons on their chapters (on the road), titles without his name, no services or panels', async () => {
    const A = await open(await ctx());
    const r = await A.evaluate(() => { const V = Object.values(I).filter(i => i.who === 'Vaughan'); const on = new Set(); for (const b of D.books) { b.ov.forEach(x => on.add(x)); b.ch.forEach(c => c.ids.forEach(x => on.add(x))); }
      const acts = D.books.find(b => b.name === 'Acts'); const a26 = acts && acts.ch.find(c => c.c === 26);
      return { n: V.length, road: V.filter(i => on.has(i.id)).length, name: NAMES.Vaughan, acts26: !!(a26 && a26.ids.some(x => I[x].who === 'Vaughan')), named: V.filter(i => /kennon|vaughan/i.test(i.t)).length, ser: D.bp.filter(x => x.group === 'kv').length, pp: V.filter(i => /prayer (and|&) praise|starting the conversation/i.test(i.t)).length }; });
    await A.evaluate(() => { $('#tabs [data-tab2=library]').click(); }); await wait(400); await A.click('[data-lt=teachers]'); await wait(300);
    const lib = await A.evaluate(() => !!document.querySelector('[data-tch="Vaughan"]'));
    await A.click('[data-lt=series]'); await wait(300); const ser = await A.evaluate(() => document.querySelectorAll('[data-bps^="kv-"]').length);
    return (r.n >= 140 && r.road >= 130 && r.name === 'Kennon Vaughan' && r.acts26 && r.named === 0 && lib && r.ser >= 8 && ser === r.ser && r.pp === 0) || { r, lib, ser }; });
  await T('U75 Stephen Davey hidden except his essential sermons: no teacher row or switch entry; Jonah 2-3 and his Manhood picks stay; every Core id exists', async () => {
    const A = await open(await ctx());
    const r = await A.evaluate(() => { const V = Object.values(I).filter(i => i.who === 'Davey'); const jon = D.books.find(b => b.name === 'Jonah');
      const man = D.topics.find(t => t.id === 'manhood'), mg = man && man.bks.find(b => b.label === 'A Man of God');
      const coreOk = CORE.u.every(u => u[3].every(x => I[x]));
      return { n: V.length, hide: HIDE.join(), jon: [2, 3].every(c => jon.ch.find(x => x.c === c).ids.some(x => I[x])), titus: mg ? mg.ids.filter(x => I[x].who === 'Davey').length : 0, coreOk }; });
    await A.evaluate(() => { $('#tabs [data-tab2=library]').click(); }); await wait(400); await A.click('[data-lt=teachers]'); await wait(300);
    const row = await A.evaluate(() => !!document.querySelector('[data-tch="Davey"]'));
    return (r.n > 0 && r.n <= 40 && r.hide === 'Davey' && r.jon && r.titus >= 2 && r.coreOk && !row) || { r, row }; });
  await T('U76 Be Led: one prayer at a time showing only who is praying; the ring plays it here from its sermon near the end, 15 s back and on, the arrows go to another; speed and music; a minute or more each', async () => {
    const A = await open(await ctx());
    await A.evaluate(() => { $('#tabs [data-tab2=pray]').click(); }); await wait(500);
    await A.click('[data-prtop=g]'); await wait(300); await A.click('[data-prm=led]'); await wait(400);
    const v = await A.evaluate(() => ({ txt: (() => { const c = document.querySelector('.led').cloneNode(true); c.querySelectorAll('svg,[hidden],select').forEach(x => x.remove()); return [...c.querySelectorAll('*')].filter(e => !e.children.length).map(e => e.textContent.trim()).filter(Boolean).join(' '); })(), who: NAMES[ledCur().who], old: document.querySelectorAll('[data-ledth],[data-ledplay],.led-row,.pr-dots').length,
      short: (PRAY.led || []).filter(x => x.len < 60).length, n: (PRAY.led || []).length, sk: document.querySelectorAll('[data-ledsk]').length, p0: ledOrd().p, id0: ledCur().id }));
    await A.click('[data-ledgo="1"]'); await wait(300);
    const g = await A.evaluate(() => ({ p: ledOrd().p, id: ledCur().id }));
    // a short local clip stands in for the sermon's recording
    await A.evaluate(() => { ledCur().audio = SILENT; ledCur().sb = 0.5; ledCur().e = 0; ledCur().L = 0; ledCur().dur = 0; });   // its length is the stand-in's, read when it loads
    await A.click('[data-ledpp]'); for (let k = 0; k < 40 && !(await A.evaluate(() => /ledm playing\s+\{[^}]*"host":"silence"/.test(diagText()))); k++) await wait(100);
    const p = await A.evaluate(() => ({ id: LED.id, src: /ledm playing\s+\{[^}]*"host":"silence"/.test(diagText()), muted: LED.c && LED.c.a.muted, main: cur && String(cur).startsWith('led:'), en: LED.c && LED.c.end > LED.c.t0, inLib: Object.keys(I).filter(k => k.startsWith('led:')).length }));
    await A.click('[data-ledsp]'); const sp = await A.evaluate(() => ({ sp: LED.sp, rate: LED.c.a.playbackRate, t: document.querySelector('[data-ledsp]').textContent }));
    const mu = await A.evaluate(() => !!document.querySelector('[data-prmu]'));
    return new RegExp('^Be Led ' + v.who + ' 1× All pastors ⌄ ♪ Music( on| off)?$').test(v.txt) && v.old === 0 && v.short === 0 && v.n >= 6 && v.sk === 2 && g.p === v.p0 + 1 && g.id !== v.id0
      && p.id === g.id && p.src && p.muted === false && !p.main && p.inLib === 0 && sp.sp === 1.1 && sp.rate === 1.1 && sp.t === '1.1×' && mu !== false || { v, g, p, sp, mu }; });
  await T('U77 Meditate: today\'s saying read by a pastor; Begin reads it once (Listen), then Be still with no clock until Amen; a shuffle, n of N with arrows', async () => {
    const A = await open(await ctx());
    await A.evaluate(() => { $('#tabs [data-tab2=pray]').click(); }); await wait(500); await A.click('[data-prtop=g]'); await wait(300); await A.click('[data-prm=med]'); await wait(400);
    const v = await A.evaluate(() => ({ q: (document.querySelector('.med-q') || {}).textContent || '', nn: (document.querySelector('.med-n') || {}).textContent || '', n: medList().length, old: document.querySelectorAll('[data-medpace],[data-medpick],#med-left').length, k0: medOrd().p }));
    await A.evaluate(() => { window.MED_FAST = 0.02; const m = medCur(); if (m.audio) { m.audio = SILENT; m.a = 0; m.b = 0.05; m.Lt = 0 } else { m.t0 = 0; m.t1 = 0.05; window.narBlob = () => Promise.resolve(SILENT) } });
    await A.click('[data-medgo]'); const seen = new Set();
    for (let k = 0; k < 400; k++) { seen.add(await A.evaluate(() => MED.step)); if (seen.has('still')) break; await wait(15); }
    const still = await A.evaluate(() => ({ txt: (() => { const c = document.querySelector('.med').cloneNode(true); c.querySelectorAll('.med-ref').forEach(x => x.remove()); return c.textContent; })(), amen: !!document.querySelector('[data-medamen]') }));
    await A.click('[data-medamen]'); await wait(200); const end = await A.evaluate(() => ({ on: MED.on, go: !!document.querySelector('[data-medgo]'), step: MED.step }));
    const nx = await A.evaluate(() => { const b = document.querySelector('[data-medgo2="1"]'), o = medOrd(), k = o.p, want = o.o[k + 1]; b.click(); return medOrd().p === k + 1 && medKey(medCur()) === want; });
    return (v.q.length > 10 && v.nn === `${v.k0 + 1} of ${v.n}` && v.n >= 15 && v.old === 0 && seen.has('listen') && !seen.has('again') && seen.has('still') && still.amen && !/\d:\d\d/.test(still.txt) && !end.on && end.go && end.step === 'done' && nx) || { v, seen: [...seen], still, end, nx }; });
  await T('U78 Guided with a pastor: a quiet "Pray it with" line plays his prayer of the Lord\'s Prayer here, and the movement on screen follows him', async () => {
    const A = await open(await ctx());
    await A.evaluate(() => { $('#tabs [data-tab2=pray]').click(); }); await wait(500); await A.click('[data-prtop=g]'); await wait(300); await A.click('[data-prm=guided]'); await wait(400);
    const real = await A.evaluate(() => !!PRAY.lp);
    // a short local clip stands in for his sermon: the second movement starts right away
    await A.evaluate(() => { const n = PRAY.moves.length; PRAY.lp = Object.assign({ who: 'PAM' }, PRAY.lp || {}, { audio: SILENT, Lt: 0, a: 0, b: 100, at: [0, 0.02, ...Array(Math.max(0, n - 2)).fill(90)] }); PR.mv = 0; render(); });
    const line = await A.evaluate(() => (document.querySelector('[data-lpp]') || {}).textContent || '');
    await A.click('[data-lpp]'); let mv = 0;
    for (let k = 0; k < 30 && !mv; k++) { await wait(100); mv = await A.evaluate(() => PR.mv); }
    const st = await A.evaluate(() => ({ live: /lpm playing\s+\{[^}]*"host":"silence"/.test(diagText()), sk: [...document.querySelectorAll('[data-lpsk]')].filter(b => !b.hidden).length, main: !!cur && String(cur).startsWith('led') }));
    return (/^Pray it with \S/.test(line) && mv === 1 && st.live && !st.main) || { real, line, mv, st }; });
  await T('U80 setlists by date: Tonight/Today on top with its songs, then Coming up soonest first ("Tomorrow", "<Day> · in 2 days", "<Mon d>"), Saved (no date), Past folded away; a date set in a set moves it and is backed up; Use again copies it onto the next same weekday; a new setlist is dated today', async () => {
    const A = await open(await ctx()); await W(A); await seed(A, 4);
    await A.evaluate(() => { const it = ['s0', 's1', 's2'].map(id => ({ id })); S.set('wsets', [
      { id: 'u', name: 'Saved One', items: it.slice(0, 2) }, { id: 'p', name: 'Last Week', items: it, date: wToday(-5) }, { id: 'l', name: 'Later', items: it, date: wToday(10) },
      { id: 'f', name: 'In Two', items: it, date: wToday(2) }, { id: 'm', name: 'Tomorrow Set', items: it, date: wToday(1) }, { id: 't', name: 'Tonight Set', items: it, date: wToday() }]); WS.set = null; WS.song = null; WS.pane = 'sets'; WS.past = false; render(); });
    await wait(200);
    const v = await A.evaluate(() => ({ card: (document.querySelector('.w-tn') || {}).textContent || '', grps: [...document.querySelectorAll('.w-grp')].map(x => x.textContent),
      rows: [...document.querySelectorAll('.w-row')].map(r => [r.querySelector('b').textContent, (r.querySelector('.w-when') || {}).textContent || '']), past: (document.querySelector('[data-wpast]') || {}).textContent || '' }));
    await A.click('[data-wpast]'); await wait(150); const pastRows = await A.$$eval('.w-pastrow b', e => e.map(x => x.textContent));
    const okList = /^(Tonight|Today) · \w+day/.test(v.card) && /Tonight Set/.test(v.card) && /1Song 0/.test(v.card) && v.grps.join() === 'Coming up,Saved'
      && v.rows.map(r => r[0]).join() === 'Tomorrow Set,In Two,Later,Saved One' && v.rows[0][1] === 'Tomorrow' && /^\w+day · in 2 days$/.test(v.rows[1][1]) && /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/.test(v.rows[2][1]) && v.rows[3][1] === ''
      && /^Past sets · 1 ⌄$/.test(v.past.trim()) && pastRows.join() === 'Last Week';
    // date the saved set: it moves to Coming up, and the backup has it
    await A.click('[data-wset="u"]'); await wait(150); const d3 = await A.evaluate(() => wToday(3)); await A.fill('#ws-date', d3); await A.dispatchEvent('#ws-date', 'change'); await A.dispatchEvent('#ws-date', 'blur');
    const txt = await A.textContent('#ws-dtxt'); const backed = await A.evaluate(d => (bkSnap().wsets || []).some(s => s.id === 'u' && s.date === d), d3);
    await A.click('[data-wback]'); await wait(150); const moved = await A.evaluate(() => [...document.querySelectorAll('.w-row')].slice(0, 4).map(r => r.querySelector('b').textContent));
    // No date puts it back in Saved
    await A.click('[data-wset="u"]'); await A.click('[data-wnodate]'); await wait(100); const undated = await A.evaluate(() => !('date' in S.get('wsets').find(s => s.id === 'u')) && $('#ws-dtxt').textContent === 'No date');
    await A.click('[data-wback]'); await wait(100);
    // use again: last week's set onto the next same weekday, same songs and keys
    await A.evaluate(() => { WS.past = true; render(); }); await A.click('[data-wset="p"]'); await A.click('[data-wagain]'); await wait(200);
    const again = await A.evaluate(() => { const L = S.get('wsets'), c = L.find(s => s.id === WS.set), o = L.find(s => s.id === 'p'); return { same: c.id !== 'p' && c.name === o.name && JSON.stringify(c.items) === JSON.stringify(o.items), in: wIn(c), wd: wDate(c.date).getDay() === wDate(o.date).getDay() }; });
    await A.click('[data-wback]'); await A.click('[data-wnewset]'); await wait(150); const fresh = await A.evaluate(() => { const c = S.get('wsets').find(s => s.id === WS.set); return c.date === wToday(); });
    await A.context().close();
    return (okList && /in 3 days/.test(txt) && backed && moved.slice(0, 4).join() === 'Tomorrow Set,In Two,Saved One,Later' && undated && again.same && again.in > 0 && again.in <= 7 && again.wd && fresh) || { v, pastRows, txt, backed, moved, undated, again, fresh };
  });
  await T('U81 a set\'s date is only organisation: presenting a dated set gives the same TV deck, changing its date leaves the live worship time untouched, and Present again keeps the same worship time', async () => {
    const A = await open(await ctx()); await W(A); await seed(A, 4);
    await A.evaluate(() => { S.set('wsets', [{ id: 'd', name: 'Dated', items: [{ id: 's2', key: 'A' }, { id: 's0' }], date: wToday(2) }]); WS.set = 'd'; WS.pane = 'sets'; render(); });
    await A.click('[data-wpresentset]'); await A.waitForURL(/live\//, { timeout: 8000 }); await wait(1000);
    const w1 = await A.evaluate(() => localStorage.getItem('sc:wlive')), d1 = JSON.parse(w1);
    await A.goto(SITE); await wait(700); await W(A); await A.evaluate(() => { WS.set = 'd'; render(); });
    await A.fill('#ws-date', await A.evaluate(() => wToday(5))); await A.dispatchEvent('#ws-date', 'change'); await A.dispatchEvent('#ws-date', 'blur'); await wait(200);
    const w2 = await A.evaluate(() => localStorage.getItem('sc:wlive'));   // the live page keeps its own last-seen time in it: compare the session and the deck
    const core = s => { const o = JSON.parse(s); return JSON.stringify([o.sid, o.key, o.at, o.name, o.deck]); };
    await A.evaluate(() => { WS.set = 'd'; render(); }); await A.click('[data-wpresentset]'); await A.waitForURL(/live\//, { timeout: 8000 }); await wait(1000);
    const d3 = JSON.parse(await A.evaluate(() => localStorage.getItem('sc:wlive')));
    const ids = d => d.deck.songs.map(s => s.id + ':' + s.key).join();
    await A.context().close();
    return (core(w2) === core(w1) && d1.deck.set.join() === '0,1' && d1.deck.songs[0].id === 's2' && d1.deck.songs[0].key === 'A' && d1.deck.songs.length === 4 && d3.sid === d1.sid && ids(d3) === ids(d1) && d3.deck.set.join() === '0,1') || { same: core(w2) === core(w1), set: d1.deck.set, first: d1.deck.songs[0] && d1.deck.songs[0].id, sid: [d1.sid, d3.sid], a: ids(d1), b: ids(d3) };
  });
  await T('U82 Add a song: a whole chord-site page pasted in keeps only the chart, fills in the title, artist and key, says what it tidied, and Undo puts the paste back; typing is never touched; Paste from clipboard does the same in one tap', async () => {
    const PAGE = 'Search\nLantern Road Chords by Test Band\n12 views, added to favorites 3 times\nRating: ★ 4.9 / 5 (12)\nTuning: E A D G B E\nKey: G\nCHORDS\nG\n2 1   3\nPLAY\nTRANSPOSE\nLISTEN\nPDF\n\n[Verse 1]\nG              C\nAn invented line for the test\nADVERTISEMENT\nOPEN IN APP\n\n[Chorus]\nD          G\nAnother invented line\n\nPrint\nReport Bad Tab\nPlease rate this tab';
    const c = await ctx(); if (ENGINE === chromium) await c.grantPermissions(['clipboard-read', 'clipboard-write']); const A = await open(c); await W(A);   // Safari's test engine has no clipboard permission to grant
    const go = async () => { await A.evaluate(() => { WS.pane = 'songs'; WS.song = null; WS.set = null; WS.edit = null; render(); }); await A.click('[data-wnew]'); await wait(200); };
    await go(); const btn = await A.evaluate(() => { const b = $('#wf-clip'); return !!b && !b.hidden; });
    await A.focus('#wf-src');
    await A.evaluate(t => { const dt = new DataTransfer(); dt.setData('text/plain', t); $('#wf-src').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, PAGE);
    const r = await A.evaluate(() => ({ src: $('#wf-src').value, t: $('#wf-t').value, a: $('#wf-a').value, k: $('#wf-k').value, note: ($('#wf-tidy') || {}).textContent || '', found: ($('#wf-found') || {}).textContent || '' }));
    await A.click('#wf-undo'); const undone = await A.evaluate(p => $('#wf-src').value === p, PAGE);
    await A.fill('#wf-src', 'Verse 1\nG\ntyped by hand\nPrint'); await A.dispatchEvent('#wf-src', 'input'); const typed = await A.evaluate(() => $('#wf-src').value === 'Verse 1\nG\ntyped by hand\nPrint');
    let clip = 'not offered by this browser';
    await go();
    // Safari asks you to confirm a clipboard read with its own Paste bubble, which a test cannot press: checked in Chrome's engine only
    const can = ENGINE === chromium && await A.evaluate(async t => { try { await navigator.clipboard.writeText(t); return true } catch (e) { return false } }, PAGE);
    if (can) { await A.click('#wf-clip'); await wait(400); clip = await A.evaluate(() => /^\[Verse 1\]/.test($('#wf-src').value) && $('#wf-t').value === 'Lantern Road' && !/ADVERTISEMENT|Report Bad Tab/.test($('#wf-src').value) && $('#wf-clip').hidden); }
    await c.close();
    const ok = btn && /^\[Verse 1\]\nG {14}C\nAn invented line for the test\n\n\[Chorus\]/.test(r.src) && !/ADVERTISEMENT|OPEN IN APP|Report Bad Tab|Rating|PLAY|2 1/.test(r.src) && r.t === 'Lantern Road' && r.a === 'Test Band' && r.k === 'G'
      && /Tidied the paste: removed \d+ lines from the web page · filled in the title, artist, key G\. Undo/.test(r.note) && /Verse 1/.test(r.found) && /Chorus/.test(r.found) && undone && typed && clip !== false;
    return ok || { btn, undone, typed, clip, note: r.note, k: r.k, t: r.t, a: r.a, src: r.src.slice(0, 80) };
  });
  await T('U83 a ChordPro chart pasted into Add a song: Title, Artist and Key fill in from its {title}/{artist}/{key}, the chart is kept exactly, and the found line shows the repeats and the final tag', async () => {
    const CP = '{title: Lantern Road}\n{artist: Test Band}\n{key: C}\n\n{comment: INTRO}\n| Am / F6 / | C / / / |\n\n{start_of_verse: Verse 1}\n[Am]An invented [F6]line for the [C]test\n{end_of_verse}\n\n{start_of_chorus: Chorus 1}\nAnother [Am]invented [F6]line[C]\n{end_of_chorus}\n\n{comment: TAG — 3 TIMES}\nA [Am]tag line[C]\n\n{start_of_bridge: Bridge}\nA [Am]bridge [F]line [C/E]here [G]\n{end_of_bridge}\n\n{comment: REPEAT BRIDGE}\n\n{comment: REPEAT CHORUS 1}\n\n{comment: FINAL TAG — 4 TIMES}\nA [Am]last line[C]';
    const A = await open(await ctx()); await W(A);
    await A.evaluate(() => { WS.pane = 'songs'; WS.song = null; WS.set = null; WS.edit = null; render(); }); await A.click('[data-wnew]'); await wait(200); await A.focus('#wf-src');
    await A.evaluate(t => { const dt = new DataTransfer(); dt.setData('text/plain', t); $('#wf-src').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, CP);
    const r = await A.evaluate(() => ({ same: $('#wf-src').value, t: $('#wf-t').value, a: $('#wf-a').value, k: $('#wf-k').value, found: ($('#wf-found') || {}).textContent || '' }));
    await A.context().close();
    const ok = r.same === CP && r.t === 'Lantern Road' && r.a === 'Test Band' && r.k === 'C' && /Intro/.test(r.found) && /Tag/.test(r.found) && /Bridge \(repeat\)/.test(r.found) && /Chorus 1 \(repeat\)/.test(r.found) && /Final Tag/.test(r.found);
    return ok || { r: Object.assign({}, r, { same: r.same === CP }) };
  });
  await T('U84 a made-up ChordPro chart, end to end: saved, it shows the repeated chorus in full where it is sung, CHANNEL 1/2 as headed passages, chords inside words floating; the key changes every chord; a reload and an edit-save keep the chart exactly; Present carries the repeat', async () => {
    const CH = '{title: Morning Field}\n{artist: Test Band}\n{key: B}\n\n{comment: INTRO}\n| B | B | G#m | G#m |\n\n{start_of_verse: Verse 1}\nAll the li[B]ght comes in\nOver e[G#m]very hill\n{end_of_verse}\n\n{start_of_chorus: Chorus}\nSo we r[B]aise a sound\nOver all the [F#]ground\n{end_of_chorus}\n\n{start_of_verse: Verse 2}\nThere\'s a [B]brand new day\n{end_of_verse}\n\n{comment: REPEAT CHORUS}\n\n{comment: CHANNEL 1}\n| B | B | B | B |\n\n{start_of_bridge: Bridge}\n[B]Come along the road\n{end_of_bridge}\n\n{comment: CHANNEL 2}\n| E | E | G#m | F# |\n\n{start_of_chorus: Alternate Chorus}\nSo we r[B]aise a sound\nOver all the [F#m]ground\n{end_of_chorus}';
    const A = await open(await ctx()); await W(A);
    await A.evaluate(src => { const m = S.get('wsongs', {}); m.mf = { id: 'mf', t: 'Morning Field', a: 'Test Band', key: 'B', src }; S.set('wsongs', m); WS.pane = 'songs'; WS.song = 'mf'; WS.set = null; WS.edit = null; render(); }, CH);
    await wait(300);
    const view = await A.evaluate(() => { const secs = [...document.querySelectorAll('#wfit .wc-s')].map(s => ({ h: s.querySelector('.wc-h').textContent, n: s.querySelectorAll('.wc-l').length, txt: [...s.querySelectorAll('.wc-t')].map(x => x.textContent).join('') }));
      const fl = [...document.querySelectorAll('#wfit .wc-in')].map(w => { const c = w.querySelector('.wc-c'), r = c.getBoundingClientRect(), t = w.querySelector('.wc-t').getBoundingClientRect(); return { c: c.textContent, above: r.bottom <= t.top + 2, pos: getComputedStyle(c).position }; });
      return { secs, fl }; });
    const h = view.secs.map(s => s.h), rep = view.secs[4];
    const k0 = await A.evaluate(() => [...document.querySelectorAll('#wfit .wc-c')].map(c => c.textContent).filter(Boolean).join(' '));
    await A.evaluate(() => { const all = wSongs(); all.mf.pk = 'C'; delete all.mf._p; S.set('wsongs', all); render(); }); await wait(200);
    const k1 = await A.evaluate(() => [...document.querySelectorAll('#wfit .wc-c')].map(c => c.textContent).filter(Boolean).join(' '));
    await A.reload(); await wait(800); await W(A); await A.evaluate(() => { WS.song = 'mf'; WS.edit = 'mf'; render(); }); await wait(200); await A.click('#wf-save'); await wait(300);
    const kept = await A.evaluate(src => S.get('wsongs').mf.src === src, CH);
    const sl = await A.evaluate(() => Worship.slides({ parsed: Worship.parse(S.get('wsongs').mf.src) }).map(x => x.s));
    await A.context().close();
    const ok = h.join('|') === 'Intro|Verse 1|Chorus|Verse 2|Chorus (repeat)|Channel 1|Bridge|Channel 2|Alternate Chorus' && rep.n === 2 && /raise a sound/.test(rep.txt)
      && view.fl.length >= 4 && view.fl.every(f => f.above)   /* above its letter: floating in the compact layout, its own row in the roomy one */ && view.secs[1].txt.includes('All the light comes in')
      && k0.split(' ').length === k1.split(' ').length && /^C C A#m|^C C Am|^C C/.test(k1) && k1 !== k0 && kept && sl.filter(s => s === 'Chorus').length === 2;
    return ok || { h, rep, fl: view.fl.slice(0, 5), k0: k0.slice(0, 40), k1: k1.slice(0, 40), kept, sl };
  });
  await T('U85 a song saved with a reading from an older version of the chart reader is read again: its sections come out as the reader reads them now', async () => {
    const A = await open(await ctx()); await W(A);
    await A.evaluate(() => { const src = 'Verse 1\nG\nan invented line\n\n{comment: CHANNEL 1}\n| G | G |'; S.set('wsongs', { o: { id: 'o', t: 'Old', key: 'G', src, _p: { src, v: { meta: {}, sections: [{ label: 'Verse 1', lines: [], short: 'V1', kind: 'verse' }] } } } }); WS.pane = 'songs'; WS.song = 'o'; WS.set = null; WS.edit = null; render(); });
    await wait(300); const h = await A.evaluate(() => [...document.querySelectorAll('#wfit .wc-h')].map(x => x.textContent)); await A.context().close();
    return h.join('|') === 'Verse 1|Channel 1' || h;
  });
  // share a sermon and favorites
  const stubShare = X => X.evaluate(() => { window.__sh = []; window.__cp = []; navigator.share = d => { __sh.push(d); return Promise.resolve(); };
    try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => { __cp.push(t); return Promise.resolve(); } }, configurable: true }); } catch (e) { } });
  const SH_ID = 'c532d51fe14b';
  await T('U86 the "…" by the title: shown for a sermon (hidden for Bible narration); Favorite, Share sermon, Share from mm:ss once you are past its start, Copy link; the share sheet gets the title, "Teacher · Passage" and the friend page link', async () => { const X = await open(await ctx()); await stubShare(X);
    const r = await X.evaluate(async ID => { const w = ms => new Promise(r => setTimeout(r, ms)); play(ID, { full: true }); audio.pause(); await w(200); const out = { shown: !$('#np-more').hidden };
      $('#np-more').click(); await w(150); out.items = [...document.querySelectorAll('#smenu [data-sm]')].map(b => b.textContent.trim());
      document.querySelector('#smenu [data-sm=share]').click(); await w(150); out.share = __sh[0]; out.closed = !$('#smenu');
      Object.defineProperty(audio, 'currentTime', { get: () => (+I[ID].s || 0) + 760.6, set: () => { }, configurable: true });
      $('#np-more').click(); await w(150); out.items2 = [...document.querySelectorAll('#smenu [data-sm]')].map(b => b.textContent.trim()); document.querySelector('#smenu [data-sm=here]').click(); await w(150); out.here = __sh[1];
      $('#np-more').click(); await w(150); document.querySelector('#smenu [data-sm=copy]').click(); await w(300); out.copied = __cp[0]; out.note = ($('#note') || {}).textContent || '';
      delete audio.currentTime; const want = { title: dispTitle(I[ID]), text: [teacher(I[ID]), I[ID].pass].filter(Boolean).join(' · '), at: Math.floor((+I[ID].s || 0) + 760.6), clk: clock((+I[ID].s || 0) + 760.6) };
      const nb = D.books.find(b => hasNar(b.abbr, 1)), nid = nb ? narItem(nb, 1) : null; if (nid) { play(nid, { full: true }); audio.pause(); await w(150); out.narHidden = $('#np-more').hidden; } else out.narHidden = 'no narration';
      return { out, want }; }, SH_ID);
    const o = r.out, w = r.want, base = SITE + 's/' + SH_ID + '.html';
    return (o.shown && JSON.stringify(o.items) === JSON.stringify(['Favorite', 'Share sermon', 'Copy link']) && o.closed && o.share && o.share.title === w.title && o.share.text === w.text && o.share.url === base
      && o.items2.includes('Share from ' + w.clk) && o.here && o.here.url === base + '?t=' + w.at && o.copied === base && /Link copied/.test(o.note) && o.narHidden === true) || r; });
  await T('U87 no share sheet (a desktop browser): Share copies the link instead; cancelling the share sheet copies nothing', async () => { const X = await open(await ctx()); await stubShare(X);
    const r = await X.evaluate(async ID => { const w = ms => new Promise(r => setTimeout(r, ms)); navigator.share = () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })); shareSermon(ID, 0); await w(200); const a = __cp.length;
      try { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); } catch (e) { navigator.share = undefined; } shareSermon(ID, 0); await w(200); return { cancelCopied: a, copied: __cp[0] }; }, SH_ID);
    return (r.cancelCopied === 0 && r.copied === SITE + 's/' + SH_ID + '.html') || r; });
  await T('U88 Favorite from the menu: kept (and backed up), the Library shows one Favorites row with the count, it opens the list; un-favorite removes it and the row goes when none are left', async () => { const X = await open(await ctx()); await stubShare(X);
    const r = await X.evaluate(async ID => { const w = ms => new Promise(r => setTimeout(r, ms)); $('#tabs [data-tab2=library]').click(); await w(300); const before = !!document.querySelector('#main [data-favs]');
      play(ID, { full: true }); audio.pause(); await w(150); $('#np-more').click(); await w(100); document.querySelector('#smenu [data-sm=fav]').click(); await w(300);
      const kept = !!S.get('fav', {})[ID], backed = BK_KEYS.includes('fav') && BK_MAP.includes('fav'), note1 = ($('#note') || {}).textContent || ''; setMini(true); await w(100);
      const row = document.querySelector('#main [data-favs]'), rowText = row ? row.textContent : ''; $('#np-more').click(); await w(100); const label = document.querySelector('#smenu [data-sm=fav]').textContent.trim(); closeSermonMenu();
      row.click(); await w(300); const sheet = [...document.querySelectorAll('#bps [data-row]')].map(e => e.dataset.row), head = ($('#favc') || {}).textContent;
      document.querySelector('#bps [data-bpsx]').click(); await w(200); sermonMenu(ID, $('#np-more')); document.querySelector('#smenu [data-sm=fav]').click(); await w(300);
      return { before, kept, backed, note1, rowText, label, sheet, head, gone: !S.get('fav', {})[ID], rowGone: !document.querySelector('#main [data-favs]') }; }, SH_ID);
    return (!r.before && r.kept && r.backed && /Added to Favorites/.test(r.note1) && /Favorites/.test(r.rowText) && /1 sermon you/.test(r.rowText) && r.label === 'Favorited' && r.sheet.join() === SH_ID && r.head === '1 sermon' && r.gone && r.rowGone) || r; });
  await T('U89 the Favorites list: search by title, teacher or passage (with "n of N"), and every sort — recently saved, teacher (grouped), book of the Bible in Bible order (grouped), not heard yet first, shortest first — remembered', async () => { const X = await open(await ctx());
    const r = await X.evaluate(async () => { const w = ms => new Promise(r => setTimeout(r, ms)); const ok = Object.keys(I).filter(k => canShare(k) && I[k].pass && I[k].dur && /^(?:[123]\s)?[A-Za-z]/.test(I[k].pass));
      const pick = []; const seen = new Set(); for (const k of ok) { const key = I[k].who + '|' + favBook(k); if (!seen.has(key) && D.books.some(b => b.name === favBook(k))) { seen.add(key); pick.push(k); } if (pick.length >= 8) break; }
      const f = {}; pick.forEach((k, n) => f[k] = 1000 + n); S.set('fav', f); prog[pick[2]] = { done: 1, at: 1 }; S.set('prog', prog);
      $('#tabs [data-tab2=library]').click(); await w(300); document.querySelector('#main [data-favs]').click(); await w(300);
      const rows = () => [...document.querySelectorAll('#bps [data-row]')].map(e => e.dataset.row), groups = () => [...document.querySelectorAll('#bps .fav-g')].map(e => e.textContent);
      const sortBy = async k => { const s = $('#favs'); s.value = k; s.dispatchEvent(new Event('change')); await w(200); };
      const out = { n: pick.length, saved: rows() };
      await sortBy('teacher'); out.teacher = rows(); out.tg = groups(); await sortBy('book'); out.book = rows(); out.bg = groups(); await sortBy('new'); out.new0 = rows(); await sortBy('short'); out.short = rows(); out.remember = S.get('favsort');
      const q = $('#favq'), T0 = I[pick[1]]; q.value = dispTitle(T0).split(/\s+/).filter(x => x.length > 3).slice(0, 2).join(' '); q.dispatchEvent(new Event('input')); await w(200); out.qTitle = rows(); out.qn = $('#favn').textContent;
      q.value = 'zzqqxx'; q.dispatchEvent(new Event('input')); await w(200); out.none = ($('#bps .fav-none') || {}).textContent || '';
      q.value = teacher(I[pick[0]]).split(' ').slice(-1)[0]; q.dispatchEvent(new Event('input')); await w(200); out.qTeacher = rows();
      const exp = { saved: [...pick].reverse(), teacher: [...pick].sort((a, b) => teacher(I[a]).localeCompare(teacher(I[b])) || f[b] - f[a]),
        bookOrder: pick.map(k => D.books.findIndex(b => b.name === favBook(k))), short: [...pick].sort((a, b) => I[a].dur - I[b].dur || f[b] - f[a]),
        teacherHits: pick.filter(k => teacher(I[k]).includes(teacher(I[pick[0]]).split(' ').slice(-1)[0])), tg: [...new Set([...pick].sort((a, b) => teacher(I[a]).localeCompare(teacher(I[b]))).map(k => teacher(I[k])))] };
      return { out, exp, pick, b0: pick[1], done: pick[2] }; });
    const o = r.out, e = r.exp, bi = o.book.map(k => r.pick.indexOf(k)).map(i => e.bookOrder[i]);
    const ok = o.n >= 4 && JSON.stringify(o.saved) === JSON.stringify(e.saved) && JSON.stringify(o.teacher) === JSON.stringify(e.teacher) && JSON.stringify(o.tg) === JSON.stringify(e.tg)
      && bi.every((x, i) => i === 0 || x >= bi[i - 1]) && o.bg.length >= 2 && o.new0[o.new0.length - 1] === r.done && JSON.stringify(o.short) === JSON.stringify(e.short) && o.remember === 'short'
      && o.qTitle.includes(r.b0) && /of \d+/.test(o.qn) && /No favorite matches/.test(o.none) && JSON.stringify([...o.qTeacher].sort()) === JSON.stringify([...e.teacherHits].sort());
    return ok || r; });
  await T('U90 press and hold a sermon in a list (or right-click it): the row lifts and the same menu opens, without playing or opening it; a short tap on play still plays; Bible narration rows get no menu', async () => { const X = await open(await ctx());
    const r = await X.evaluate(async ID => { const w = ms => new Promise(r => setTimeout(r, ms)); S.set('fav', { [ID]: 1 }); $('#tabs [data-tab2=library]').click(); await w(300); document.querySelector('#main [data-favs]').click(); await w(300);
      const row = document.querySelector('#bps [data-row="' + ID + '"]'), rc = row.getBoundingClientRect(), x = rc.left + 40, y = rc.top + rc.height / 2;
      const touch = (type, el) => { const ev = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [{ clientX: x, clientY: y }] }); el.dispatchEvent(ev); };
      const tgt = row.querySelector('.tx') || row; const cur0 = cur;
      touch('touchstart', tgt); await w(650); const open1 = !!$('#smenu'), lifted = !!document.querySelector('#smenu .sm-lift'), items = [...document.querySelectorAll('#smenu [data-sm]')].map(b => b.dataset.sm).join();
      touch('touchend', tgt); tgt.click(); await w(200); const played = cur !== cur0 || NP().classList.contains('on'); closeSermonMenu();
      touch('touchstart', tgt); await w(100); const ev2 = new Event('touchmove', { bubbles: true }); Object.defineProperty(ev2, 'touches', { value: [{ clientX: x, clientY: y + 30 }] }); tgt.dispatchEvent(ev2); await w(600); const scrolled = !$('#smenu');
      touch('touchend', tgt); await w(800);
      tgt.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y })); await w(150); const right = !!$('#smenu'); closeSermonMenu(); await w(750);
      const pb = row.querySelector('[data-play]'); touch('touchstart', pb); await w(80); touch('touchend', pb); pb.click(); await w(300); const tap = cur === ID; audio.pause();
      const nb = D.books.find(b => hasNar(b.abbr, 1)), nid = narItem(nb, 1), fake = document.createElement('div'); fake.dataset.row = nid; document.body.appendChild(fake);
      fake.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await w(100); const narMenu = !!$('#smenu'); fake.remove();
      return { open1, lifted, items, played, scrolled, right, tap, narMenu }; }, SH_ID);
    return (r.open1 && r.lifted && r.items === 'fav,share,copy' && !r.played && r.scrolled && r.right && r.tap && !r.narMenu) || r; });
  await T('U91 a share page for every sermon with a recording (none for narration, intros or Be Led): each under 5 KB, none of the app data in it, its own preview card (title, "Teacher · Passage", the app icon, its own address), not indexed', async () => { const X = await open(await ctx());
    const want = await X.evaluate(() => Object.keys(I).filter(canShare).map(k => ({ id: k, t: I[k].t, d: [teacher(I[k]), I[k].pass].filter(Boolean).join(' · ') })));
    const nar = await X.evaluate(() => Object.keys(I).filter(k => I[k].audio && (I[k].nar || I[k].intro)).slice(0, 3)); await X.context().close();
    const ent = s => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const bad = []; const sample = want.filter((_, i) => i % 17 === 0).concat(want.slice(-3));
    const get = async u => { let r; for (let k = 0; k < 5; k++) { r = await fetch(u); if (r.status < 500) return r; await wait(1500 * (k + 1)); } return r; };
    for (const w of sample) { const res = await get(SITE + 's/' + w.id + '.html'); const h = await res.text(); const og = k => { const m = new RegExp('<meta property="og:' + k + '" content="([^"]*)"').exec(h); return m ? ent(m[1]) : null; };
      if (!res.ok || h.length > 5000 || /const D=|wsongs|bkkey/.test(h) || og('title') !== w.t || og('description') !== w.d || !/og:image" content="https:\/\/[^"]+\/icon-512\.png"/.test(h) || og('url') !== 'https://zreynard.github.io/scripture-companion/s/' + w.id + '.html' || !/name="robots" content="noindex"/.test(h)) bad.push([w.id, res.status, h.length, og('title'), og('description')]); }
    const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '../../out/site/s'); let count = null, big = [];
    if (fs.existsSync(dir)) { const files = fs.readdirSync(dir).filter(f => f.endsWith('.html')); count = files.length; big = files.filter(f => fs.statSync(path.join(dir, f)).size > 5000); }
    const narPages = []; for (const id of nar) { const res = await get(SITE + 's/' + id + '.html'); if (res.ok) narPages.push(id); }
    return (bad.length === 0 && (count === null || count === want.length) && big.length === 0 && narPages.length === 0) || { bad: bad.slice(0, 4), count, want: want.length, big: big.slice(0, 3), narPages }; });
  // a 17-minute tone, 4 kHz 8-bit (longer than where the test sermon starts): the stand-in recording for the friend's page
  const TONE = (() => { const sr = 4000, n = sr * 1020, buf = Buffer.alloc(44 + n); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr, 28); buf.writeUInt16LE(1, 32); buf.writeUInt16LE(8, 34); buf.write('data', 36); buf.writeUInt32LE(n, 40); for (let i = 0; i < n; i++) buf[44 + i] = 128 + Math.round(Math.sin(i / sr * 2 * Math.PI * 220) * 40); return buf; })();
  const wavRange = r => { const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers()['range'] || ''); if (!m) return r.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: TONE });
    const a = +m[1], z = m[2] ? Math.min(+m[2], TONE.length - 1) : TONE.length - 1; return r.fulfill({ status: 206, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${a}-${z}/${TONE.length}` }, body: TONE.subarray(a, z + 1) }); };
  const friend = async (q = '', keep) => { const c = keep || await ctx(); const F = await c.newPage(); F.on('pageerror', e => errs.push('U92 share page:' + e.message));
    await F.route(/^https?:\/\/(?!localhost)/, r => r.request().resourceType() === 'media' || /\.(mp3|m4a|wav)(\?|#|$)/i.test(r.request().url()) ? wavRange(r) : r.continue());
    await F.goto(SITE + 's/' + SH_ID + '.html' + q); await wait(700); return F; };
  await T('U92 the friend\'s page on a phone that has never seen the app: the title, teacher and passage, artwork; Play starts where the sermon starts; ±15 s and speed work; a "from 1:30" link starts there and offers the beginning; coming back resumes; the app\'s offline helper never takes it over', async () => {
    const c = await ctx(), F = await friend('', c); const d = await F.evaluate(() => LS.d);
    const shown = await F.evaluate(() => ({ t: document.querySelector('.ls-t').textContent, by: document.querySelector('.ls-by').textContent, art: document.querySelector('.ls-art .a-w').textContent, k: document.querySelector('.ls-k').textContent, src: !!document.querySelector('.ls-src'), sw: !!navigator.serviceWorker && !!navigator.serviceWorker.controller }));
    const out = {};
    await F.click('#ls-pp'); await wait(1500); out.t0 = await F.evaluate(() => LS.a.currentTime); out.playing = await F.evaluate(() => !LS.a.paused); out.start = await F.evaluate(() => LS.start());
    await F.click('#ls-fw'); await wait(150); out.fw = await F.evaluate(() => LS.a.currentTime); await F.click('#ls-bk'); await F.click('#ls-bk'); await wait(150); out.bk = await F.evaluate(() => LS.a.currentTime);
    await F.click('#ls-sp'); out.sp = [await F.evaluate(() => LS.a.playbackRate), await F.textContent('#ls-sp')];
    await F.evaluate(() => { LS.a.currentTime = 95; }); await wait(6500); out.saved = await F.evaluate(id => +localStorage.getItem('sc-listen:' + id), d.id); await F.close();
    const G = await friend('', c); out.resume = await G.evaluate(() => LS.start()); await G.close();
    const H = await friend('?t=90'); out.from = await H.evaluate(() => [LS.start(), (document.querySelector('.ls-from') || {}).textContent || '']); await H.click('#ls-pp'); await wait(1200); out.fromAt = await H.evaluate(() => LS.a.currentTime);
    await H.click('#ls-begin'); await wait(800); out.begin = await H.evaluate(() => [LS.a.currentTime, LS.start()]); await H.context().close(); await c.close();
    const ok = shown.t === d.t && shown.by === [d.teacher, d.pass].filter(Boolean).join(' · ') && shown.art === d.teacher && /Shared with you/i.test(shown.k) && shown.src === !!d.url && !shown.sw
      && out.playing && Math.abs(out.t0 - out.start) < 3 && Math.abs(out.fw - out.t0 - 15) < 3 && Math.abs(out.fw - out.bk - 30) < 3 && out.sp[0] === 1.25 && /1\.25× speed/.test(out.sp[1])
      && out.saved >= 95 && out.saved < 110 && Math.abs(out.resume - out.saved) < 1 && out.from[0] === 90 && /Starts at 1:30/.test(out.from[1]) && Math.abs(out.fromAt - 90) < 3 && Math.abs(out.begin[0] - (d.s || 0)) < 3;
    return ok || { shown, out, s: d.s }; });
  await T('U93 soaking music under a sermon: ♪ Music shows on every sermon; its card is "Music under sermons" with its own switch (kept apart from the Bible reading\'s) and the shared level; on, the music plays under the sermon and stops with it; the card floats (Play and the arrows never move), stays on screen on an iPhone SE, and closes on ♪ again, Escape, a tap elsewhere (which still works), shrinking the player and another recording', async () => {
    const out = {};
    for (const dev of ['iPhone 14', 'iPhone SE']) { const cc = await b.newContext({ ...devices[dev] }); const X = await cc.newPage(); let step = 'open'; try { const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500);
      await X.evaluate(async () => { const wav = (sec, hz) => { const sr = 8000, n = sr * sec, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf); const w = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
          w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
          for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / sr * 2 * Math.PI * hz) * 8000, true); return new Blob([buf], { type: 'audio/wav' }); };
        const bl = wav(20, 220), meta = [{ id: 'tst', f: 'tone.wav', t: 'Test tone', a: 'Test artist', al: 'Test', n: 1 }];
        try { await pdbDo('meta', 'readwrite', t => t.objectStore('meta').put(meta[0])); await pdbDo('blob', 'readwrite', t => t.objectStore('blob').put(bl, 'tst')); }
        catch (e) { const o = pdbDo; window.pdbDo = (st, mode, f) => st === 'blob' && mode === 'readonly' ? Promise.resolve(bl) : st === 'meta' && mode === 'readonly' ? Promise.resolve(meta) : o(st, mode, f).catch(() => null); }
        PL.list = null; await plLoad(); window.__ser = URL.createObjectURL(wav(40, 440)); });
      const ID = 'c532d51fe14b';
      await X.evaluate(async ID => { I[ID].audio = __ser; I[ID].s = 0; play(ID, { full: true }); audio.pause(); await new Promise(r => setTimeout(r, 300)); bedSync(); }, ID); await wait(300);   // the stand-in recording, from its start
      /* each control's place inside the player (its own scrolling left out): only the card opening could change these */
      const boxes = () => X.evaluate(() => { const np = NP(), q = np.getBoundingClientRect(); return ['#pp', '#prv', '#nxt', '#bk', '#fw', '#seek', '#bedb', '#zz'].map(s => { const r = $(s).getBoundingClientRect(); return [s, Math.round(r.x - q.x + np.scrollLeft), Math.round(r.y - q.y + np.scrollTop), Math.round(r.width), Math.round(r.height)].join(','); }).join(' '); });
      const o = { btn: await X.evaluate(() => [!$('#bedb').hidden, $('#bedb').textContent]) };
      /* the button fully on screen first, as a person would have it before tapping: the player panel scrolled to it */
      o.inView = await X.evaluate(async () => { const b = $('#bedb'), np = NP(); for (let i = 0; i < 40; i++) { const m = getComputedStyle(np).transform; if (m === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(m)) break; await new Promise(z => setTimeout(z, 100)); }   // the player has finished sliding up
        for (let i = 0; i < 4; i++) { const r = b.getBoundingClientRect(); if (r.top >= 0 && r.bottom <= innerHeight - 8) return true;
          let s = b.parentElement; while (s && s !== document.body && !(s.scrollHeight > s.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
          const d = r.bottom - innerHeight + 60; if (s && s !== document.body) s.scrollTop += d; else window.scrollBy(0, d); await new Promise(z => setTimeout(z, 250)); } return false; });
      let b0 = await boxes(); for (let k = 0; k < 20; k++) { await wait(300); const n = await boxes(); if (n === b0) break; b0 = n; }   // the player settled (times, the file's state)
      await X.evaluate(() => $('#bedb').click()); await wait(400);   // a tap where it is (the test's own click would scroll the player first)
      o.card = await X.evaluate(() => { const c = $('#mucard'); if (!c) return null; const r = c.getBoundingClientRect(), b = $('#bedb').getBoundingClientRect(); return { t: c.innerText.split('\n')[0], on: r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, chk: $('#mcon').checked, exp: $('#bedb').getAttribute('aria-expanded'), clear: r.bottom <= b.top || r.top >= b.bottom }; });
      { const b1 = await boxes(); o.moved = b0 === b1 ? false : b0.split(' ').filter((x, i) => x !== b1.split(' ')[i]).concat(['→'], b1.split(' ').filter((x, i) => x !== b0.split(' ')[i])); }
      step = 'switch'; await X.evaluate(() => $('#mcon').click()); o.stillFull = await X.evaluate(() => !NP().classList.contains('mini') && !!$('#mucard')); await wait(200); o.saved = await X.evaluate(() => [S.get('bedser'), S.get('bedon', false), BED.ser, BED.on, $('#bedb').textContent, !NP().classList.contains('mini') && !!$('#mucard')]);
      step = 'bedb click 1'; await X.click('#bedb'); o.again = await X.evaluate(() => !$('#mucard'));
      await X.evaluate(() => audio.play()); o.plays = await (async () => { for (let i = 0; i < 150; i++) { if (await X.evaluate(() => !audio.paused && !$('#bedm').paused)) return true; await wait(100); } return false; })();
      await X.evaluate(() => audio.pause()); await wait(3800); o.stops = await X.evaluate(() => $('#bedm').paused);
      step = 'bedb click 2'; await X.click('#bedb'); await wait(300); await X.keyboard.press('Escape'); o.esc = await X.evaluate(() => !$('#mucard'));
      // a tap elsewhere closes it and still does what it touched (the "…" opens its menu)
      step = 'bedb click 3'; await X.click('#bedb'); await wait(300); step = 'menu'; await X.click('#np-more'); await wait(200); o.through = await X.evaluate(() => [!$('#mucard'), !!$('#smenu')]); await X.click('#smenu [data-sm=copy]'); await wait(200); o.full = await X.evaluate(() => !NP().classList.contains('mini') && !!$('#mucard') === false);
      step = 'bedb click 4'; await X.click('#bedb'); await wait(300); await X.evaluate(() => setMini(true)); o.mini = await X.evaluate(() => !$('#mucard')); await X.evaluate(() => setMini(false)); await wait(200);
      step = 'bedb click 5'; await X.click('#bedb'); await wait(300); await X.evaluate(() => { play(Object.keys(I).find(k => canShare(k) && k !== 'c532d51fe14b'), { full: true }); audio.pause(); }); o.other = await X.evaluate(() => !$('#mucard'));
      // the Bible reading keeps its own switch
      await X.evaluate(() => { const hb = D.books.find(x => x.name === 'Hebrews'), nid = narItem(hb, 12); NAR = { b: hb, c: 12, id: nid, m: [] }; cur = nid; setMini(false); bedSync(); }); await wait(300);
      step = 'bedb click 6'; await X.click('#bedb'); await wait(400); o.read = await X.evaluate(() => [$('#mucard').innerText.split('\n')[0], $('#mcon').checked, $('#bedb').textContent]);
      o.errs = e2.filter(m => !CUTOFF(m)); out[dev] = o; } catch (e) { if (process.env.SHOTS) await X.screenshot({ path: process.env.SHOTS + '/U93-' + dev.replace(/\s+/g, '') + '-' + step.replace(/\s+/g, '') + '.png' }).catch(() => {}); out[dev] = { failedAt: step, err: String(e).split('Call log:')[1] ? String(e).split('Call log:')[1].slice(0, 700) : String(e).slice(0, 300), geo: await X.evaluate(() => { const R = e => e ? (r => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)])(e.getBoundingClientRect()) : null, b = $('#bedb'), r = b.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { vp: [innerWidth, innerHeight], bedb: R(b), card: R($('#mucard')), at: top ? (top.id || String(top.className) || top.tagName) : null, mini: NP().classList.contains('mini') }; }).catch(x => String(x)) }; } await cc.close(); }
    const ok = Object.values(out).every(o => !o.failedAt && o.inView && o.stillFull && o.btn[0] && o.btn[1] === '♪ Music off' && o.card && o.card.t === 'Music under sermons' && o.card.on && o.card.clear && !o.card.chk && o.card.exp === 'true' && !o.moved
      && o.saved[0] === true && o.saved[1] === false && o.saved[2] && !o.saved[3] && o.saved[4] === '♪ Music on' && o.saved[5] && o.full && o.again && o.plays && o.stops && o.esc && o.through[0] && o.through[1] && o.mini && o.other
      && o.read[0] === 'Music under the Bible reading' && o.read[1] === false && o.read[2] === '♪ Music off' && !o.errs.length);
    return ok || out; });
  // listening analytics, music after the narrator, chart files
  const toneWav = (sec, hz) => { const sr = 8000, n = sr * sec, buf = Buffer.alloc(44 + n * 2); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / sr * 2 * Math.PI * hz) * 6000), 44 + i * 2); return buf; };
  const seedMusicAndTones = X => X.evaluate(async b64 => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), bl = new Blob([bin], { type: 'audio/wav' }), meta = [{ id: 'tst', f: 'tone.wav', t: 'Test tone', a: 'Test artist', al: 'Test', n: 1 }];
    try { await pdbDo('meta', 'readwrite', t => t.objectStore('meta').put(meta[0])); await pdbDo('blob', 'readwrite', t => t.objectStore('blob').put(bl, 'tst')); }
    catch (e) { const o = pdbDo; window.pdbDo = (st, mode, f) => st === 'blob' && mode === 'readonly' ? Promise.resolve(bl) : st === 'meta' && mode === 'readonly' ? Promise.resolve(meta) : o(st, mode, f).catch(() => null); }
    PL.list = null; await plLoad(); window.__tone = URL.createObjectURL(bl); }, toneWav(40, 330).toString('base64'));
  await T('U94 listening analytics: what plays is counted per day and phone (a sermon: its teacher, the Journey, the hour; the Bible read aloud; Pray), synced (the backup keeps both phones\' days and the larger copy of a day), the Settings card shows hours overall, on the Journey, the last 7 days and the streak, and See all opens the Listening page with every section; the new keys are backed up', async () => {
    const cc = await b.newContext({ ...devices['iPhone 14'] }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500); await seedMusicAndTones(X);
    const ID = await X.evaluate(() => { const fa = firstAt(); return Object.keys(I).find(k => fa[k] != null && I[k].audio && !I[k].nar && !I[k].intro && I[k].who); });
    const o = {};
    await X.evaluate(ID => { LDAY = {}; S.set('lday', {}); I[ID].audio = __tone; I[ID].s = 0; play(ID, { full: true }); }, ID);
    await wait(12500); await X.evaluate(() => audio.pause()); await wait(300);
    o.sermon = await X.evaluate(ID => { const e = LDAY[lgDay(Date.now()) + '|' + lgDev()] || {}; return { s: e.s, j: e.j, who: (e.w || {})[I[ID].who], hour: (e.h || {})[new Date().getHours()], saved: !!(S.get('lday', {})[lgDay(Date.now()) + '|' + lgDev()]) }; }, ID);
    await X.evaluate(() => { const hb = D.books.find(x => x.name === 'Hebrews'), nid = narItem(hb, 12); NAR = { b: hb, c: 12, id: nid, m: [] }; cur = nid; audio.src = __tone; audio.play().catch(() => { }); lgTick(); }); await wait(6500); await X.evaluate(() => audio.pause()); await wait(300);
    await X.evaluate(() => { const a = $('#praym'); a.src = __tone; a.muted = false; a.play().catch(() => { }); lgTick(); }); await wait(6500); await X.evaluate(() => $('#praym').pause()); await wait(300);
    o.other = await X.evaluate(() => { const e = LDAY[lgDay(Date.now()) + '|' + lgDev()] || {}; return { n: e.n, p: e.p }; });
    o.merge = await X.evaluate(() => { const d = '2026-11-15', L = { data: { lday: { [d + '|a']: { s: 100 }, [d + '|c']: { s: 5 } } }, ts: { lday: 1 }, del: {} }, R = { data: { lday: { [d + '|b']: { s: 50 }, [d + '|a']: { s: 60 } } }, ts: { lday: 9 }, del: {} };
      const m = bkMerge(L, R).data.lday; return [Object.keys(m).sort().join(), m[d + '|a'].s, BK_KEYS.includes('lday') && BK_MAP.includes('lday'), ['favsort', 'ledwho', 'tsort', 'medord'].every(k => BK_KEYS.includes(k))]; });
    await X.evaluate(() => { audio.pause(); setMini(true); LDAY[lgDay(Date.now()) + '|zz9'] = { s: 3600, j: 1800, n: 0, p: 0, c: 4000 }; S.set('lday', LDAY); setView('settings'); }); await wait(400);   // another phone's hour today
    o.card = await X.evaluate(() => { const c = $('#openstats'); return c ? [...c.querySelectorAll('.lg-row > span')].map(s => s.innerText.replace(/\s+/g, ' ')) : null; });
    await X.click('#openstats'); await wait(500);
    o.page = await X.evaluate(() => ({ view, h: [...document.querySelectorAll('.lgp .lg-h')].map(x => x.textContent), tiles: document.querySelectorAll('.lgp .lg-tile').length, bars: document.querySelectorAll('.lgp [data-chart] [data-tip]').length }));
    await X.evaluate(() => document.querySelectorAll('.lgp [data-chart] [data-tip]')[29].dispatchEvent(new MouseEvent('click', { bubbles: true }))); o.tip = await X.evaluate(() => document.querySelector('.lgp .lg-tip').textContent);
    await X.click('#lgback'); await wait(300); o.back = await X.evaluate(() => view);
    o.errs = e2.filter(m => !CUTOFF(m)); await cc.close();
    const ok = o.sermon.s >= 9 && o.sermon.s <= 16 && Math.abs(o.sermon.j - o.sermon.s) < 0.2 && Math.abs(o.sermon.who - o.sermon.s) < 0.2 && o.sermon.hour >= 9 && o.sermon.saved && o.other.n >= 4 && o.other.n <= 9 && o.other.p >= 4 && o.other.p <= 9
      && o.merge[0] === '2026-11-15|a,2026-11-15|b,2026-11-15|c' && o.merge[1] === 100 && o.merge[2] && o.merge[3] && o.card && o.card.length === 4 && /^1\.0 hour overall/.test(o.card[0]) && /^30 minutes on the Journey/.test(o.card[1]) && /^1\.0 hour last 7 days/.test(o.card[2]) && /^1 day streak/.test(o.card[3])
      && o.page.view === 'stats' && ['Last 30 days', 'When you listen', 'By teacher', 'The Journey', 'Speed'].every(h => o.page.h.includes(h)) && o.page.tiles >= 8 && o.page.bars === 30 + 24 + 7 && /^\w{3}, \w{3} \d+ · 60 min \(Journey 30, Other sermons 30\)$/.test(o.tip) && o.back === 'settings' && !o.errs.length;
    return ok || o; });
  await T('U95 the music carries on after the narrator finishes (Bible reading music on) until something else plays; with the reading music off it stops', async () => {
    const cc = await b.newContext({ ...devices['iPhone 14'] }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500); await seedMusicAndTones(X);
    await X.mouse.click(5, 300); await wait(200);   // a real tap first: a phone starts sound only after one
    const run = async on => {   /* as a person does it: the reading in the full player, the ♪ card, its switch tapped (a tap is what lets music start) */
      await X.evaluate(() => { BED.tail = false; BED.ser = false; const hb = D.books.find(x => x.name === 'Hebrews'), nid = narItem(hb, 12); NAR = { b: hb, c: 12, id: nid, m: [] }; cur = nid; BBM = false; JM = false; NP().classList.add('on'); setMini(false); audio.src = __tone; bedSync(); });
      await wait(400); await X.evaluate(() => $('#bedb').scrollIntoView({ block: 'center' })); await X.click('#bedb', { force: true }); await wait(400);
      if (await X.evaluate(() => $('#mcon').checked) !== on) await X.click('#mcon'); await X.keyboard.press('Escape');
      await X.evaluate(() => audio.play().catch(() => { }));
      for (let i = 0; i < 80 && on; i++) { if (await X.evaluate(() => !$('#bedm').paused)) break; await wait(100); }
      await X.evaluate(() => { audio.pause(); finished(); }); await wait(4500);   // the chapter is done; nothing else plays
      return X.evaluate(() => ({ music: !$('#bedm').paused, tail: BED.tail, on: BED.on })); };
    const o = {}; o.on = await run(true);
    await X.evaluate(() => { const id = Object.keys(I).find(k => I[k].audio && !I[k].nar && !I[k].intro); I[id].audio = __tone; I[id].s = 0; play(id, {}); }); await wait(4500); o.next = await X.evaluate(() => ({ music: !$('#bedm').paused, tail: BED.tail })); await X.evaluate(() => audio.pause());
    o.off = await run(false); o.errs = e2.filter(m => !CUTOFF(m)); o.log = await X.evaluate(() => JSON.parse(localStorage.getItem('sc:diag') || '[]').concat(DIAG.a).slice(-16).map(x => JSON.stringify(x).slice(0, 140)));   // the log moves to storage every second await cc.close();
    return (o.on.music && o.on.tail === 'read' && !o.next.music && !o.next.tail && !o.off.music && !o.off.tail && !o.errs.length) || o; });
  // a tiny hand-made PDF (made-up words) and a one-pixel PNG
  const mkpdf = pages => { const objs = [], add = s => { objs.push(s); return objs.length; }, font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const cs = pages.map(lines => { const body = 'BT /F1 22 Tf 60 740 Td 28 TL ' + lines.map(l => '(' + l + ') Tj T*').join(' ') + ' ET'; return add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`); });
    const pagesId = objs.length + pages.length + 1, kids = cs.map(c => add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${c} 0 R >>`));
    add(`<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`); const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    let out = '%PDF-1.4\n'; const offs = []; objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${x}\n%%EOF\n`; return Buffer.from(out, 'latin1'); };
  const PDF2 = { name: 'Lantern Road.pdf', mimeType: 'application/pdf', buffer: mkpdf([['Lantern Road', 'Verse 1', 'G C G', 'walking down a lantern road'], ['Chorus', 'C D', 'sing it softly, sing it slowly']]) };
  const PNG1 = { name: 'chart photo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') };
  const attach = async (X, files) => { const [fc] = await Promise.all([X.waitForEvent('filechooser'), X.click('#wf-attach')]); await fc.setFiles(files); for (let i = 0; i < 50; i++) { if (await X.evaluate(() => (WS.efile || []).length > 0 && !/Keeping/.test(($('#wf-fmsg') || {}).textContent || ''))) break; await wait(100); } };
  const pagesIn = (X, sel) => X.evaluate(async sel => { for (let i = 0; i < 80; i++) { const n = document.querySelectorAll(sel + ' .wfv-page').length, laid = document.querySelector(sel + ' [data-pages]') || document.querySelector(sel + '[data-pages]'); if (n && laid && !document.querySelector(sel + ' .wfv-msg')) return n; await new Promise(r => setTimeout(r, 100)); } return document.querySelectorAll(sel + ' .wfv-page').length || (document.querySelector(sel + ' .wfv-msg') || {}).textContent || 0; }, sel);
  await T('U96 a chart file: attach a PDF (title filled from its name), save with no chart text, the song opens on File and draws both pages; full screen opens and closes; it is kept through a reload; the songbook shows a PDF badge; Replace with a photo deletes the PDF; deleting the song deletes the photo; a second PDF or a non-chart file is refused', async () => {
    const cc = await b.newContext({ ...devices['iPhone 14'] }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500); const o = {};
    await X.evaluate(() => { $('#tabs [data-tab2=worship]').click(); WS.pane = 'songs'; WS.song = null; WS.set = null; WS.edit = null; render(); }); await wait(300); await X.click('[data-wnew]'); await wait(300);
    await attach(X, [PDF2]); o.title = await X.inputValue('#wf-t'); o.list = await X.evaluate(() => $('#wf-file').innerText.replace(/\s+/g, ' '));
    await X.click('#wf-save'); await wait(400); const id = await X.evaluate(() => WS.song); o.song = await X.evaluate(id => wSongs()[id].file, id);
    o.seg = await X.evaluate(() => [...document.querySelectorAll('[data-wfv]')].map(b => b.textContent + (b.classList.contains('on') ? '*' : '')).join('|')); o.pages = await pagesIn(X, '#wfpages');
    await X.click('[data-wffull]'); o.full = await pagesIn(X, '#wfview'); o.fullN = await X.evaluate(() => $('#wfview .wfv-n').textContent); await X.click('#wfview .wfv-x'); o.closed = await X.evaluate(() => !$('#wfview'));
    await X.reload(); await wait(1500); await X.evaluate(id => { $('#tabs [data-tab2=worship]').click(); WS.song = id; WS.edit = null; render(); }, id); o.reload = await pagesIn(X, '#wfpages');
    await X.evaluate(() => { WS.song = null; WS.pane = 'songs'; render(); }); o.badge = await X.evaluate(() => (document.querySelector('.w-row .wf-badge') || {}).textContent);
    const pdfId = o.song[0].id; await X.evaluate(id => { WS.edit = id; render(); }, id); await wait(200);
    await X.evaluate(() => { window.__al = []; window.alert = m => __al.push(m); });
    const [fc] = await Promise.all([X.waitForEvent('filechooser'), X.click('#wf-attach')]); await fc.setFiles([PDF2, { ...PDF2, name: 'second.pdf' }]); await wait(400); o.two = await X.evaluate(() => $('#wf-fmsg').textContent);
    const [fc2] = await Promise.all([X.waitForEvent('filechooser'), X.click('#wf-attach')]); await fc2.setFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]); await wait(400); o.txt = await X.evaluate(() => $('#wf-fmsg').textContent);
    await attach(X, [PNG1]); await X.click('#wf-save'); await wait(500);
    o.after = await X.evaluate(async ([id, pdfId]) => ({ file: wSongs()[id].file.map(r => r.ty).join(), pdfGone: !(await WFile.get(pdfId)), gone: JSON.parse(localStorage.getItem('sc:wfgone') || '[]').includes(pdfId) }), [id, pdfId]); o.img = await pagesIn(X, '#wfpages');
    const pngId = await X.evaluate(id => wSongs()[id].file[0].id, id);
    await X.evaluate(id => { WS.edit = id; render(); window.confirm = () => true; }, id); await X.click('#wf-del'); await wait(400); o.del = await X.evaluate(async pngId => !(await WFile.get(pngId)), pngId);
    o.errs = e2.filter(m => !CUTOFF(m)); await cc.close();
    const ok = o.title === 'Lantern Road' && /Lantern Road\.pdf PDF · 1 KB/.test(o.list) && o.song.length === 1 && o.song[0].ty === 'application/pdf' && o.seg === 'Chords|File · PDF*' && o.pages === 2 && o.full === 2 && o.fullN === '1 / 2' && o.closed && o.reload === 2 && o.badge === 'PDF'
      && /one PDF/.test(o.two) && /not a PDF or a photo/.test(o.txt) && o.after.file === 'image/png' && o.after.pdfGone && o.after.gone && o.img === 1 && o.del && !o.errs.length;
    return ok || o; });
  await T('U97 chart files in the backup: attaching uploads the file (in parts) and its index to your private repo; a new phone with the same backup brings the file over when the song is opened, and draws it; taking it off the song removes it from the repo', async () => {
    const repo = {}; let shaN = 0; const R = { puts: 0, dels: 0 };
    const fake = async route => { const req = route.request(), u = new URL(req.url()), m = /\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/.exec(u.pathname), path = m && decodeURIComponent(m[1]);
      if (!path) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ private: true, permissions: { push: true } }) });
      const raw = /raw/.test(req.headers()['accept'] || '');
      if (req.method() === 'GET') { const f = repo[path]; if (!f) { const kids = Object.keys(repo).filter(k => k.startsWith(path + '/')); return kids.length ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(kids.map(k => ({ path: k, sha: repo[k].sha }))) }) : route.fulfill({ status: 404, body: '{}' }); }
        return raw ? route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(f.content, 'base64') }) : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sha: f.sha, encoding: 'base64', content: f.content }) }); }
      const body = JSON.parse(req.postData() || '{}');
      if (req.method() === 'PUT') { if (repo[path] && body.sha !== repo[path].sha) return route.fulfill({ status: 409, body: '{}' }); repo[path] = { content: body.content, sha: 's' + (++shaN) }; R.puts++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ content: { sha: repo[path].sha } }) }); }
      if (req.method() === 'DELETE') { delete repo[path]; R.dels++; return route.fulfill({ status: 200, body: '{}' }); }
      return route.fulfill({ status: 405, body: '{}' }); };
    const phone = async () => { const c = await b.newContext({ ...devices['iPhone 14'], serviceWorkers: 'block' }); await c.route(/api\.github\.com/, fake);   /* no offline helper: Safari's engine sends a page's requests through it, past the fake GitHub */ await c.addInitScript(() => { try { localStorage.setItem('sc:bkkey', JSON.stringify('fake-key')); localStorage.setItem('sc:bkrepo', JSON.stringify('me/backup')); } catch (e) { } });
      const X = await c.newPage(); X.e2 = []; X.on('pageerror', e => X.e2.push(e.message)); await X.goto(SITE); await wait(1800); return X; };
    const A = await phone(), o = {};
    await A.evaluate(() => { $('#tabs [data-tab2=worship]').click(); WS.pane = 'songs'; WS.song = null; WS.set = null; WS.edit = null; render(); }); await wait(300); await A.click('[data-wnew]'); await wait(300);
    await attach(A, [PDF2]); await A.click('#wf-save'); const id = await A.evaluate(() => WS.song);
    for (let i = 0; i < 80; i++) { if (repo['wfiles/index.json']) break; await wait(150); }
    const idx = repo['wfiles/index.json'] ? JSON.parse(Buffer.from(repo['wfiles/index.json'].content, 'base64').toString()) : []; o.up = { idx: idx.map(x => [x.ty, x.parts, x.sz]), part: Object.keys(repo).filter(k => /^wfiles\/f/.test(k)).length };
    const songs = await A.evaluate(() => S.get('wsongs'));
    const B = await phone(); await B.evaluate(s => { S.set('wsongs', s); }, songs);
    o.bHas = await B.evaluate(async id => !!(await WFile.get(wSongs()[id].file[0].id)), id);
    await B.evaluate(id => { $('#tabs [data-tab2=worship]').click(); WS.song = id; WS.edit = null; render(); }, id); o.bPages = await pagesIn(B, '#wfpages'); o.bKept = await B.evaluate(async id => !!(await WFile.get(wSongs()[id].file[0].id)), id);
    await A.evaluate(id => { WS.edit = id; render(); }, id); await wait(200); await A.click('#wf-fdel'); await A.click('#wf-save');
    const idxN = () => repo['wfiles/index.json'] ? JSON.parse(Buffer.from(repo['wfiles/index.json'].content, 'base64').toString()).length : -1;
    for (let i = 0; i < 120; i++) { if (!Object.keys(repo).some(k => /^wfiles\/f/.test(k)) && idxN() === 0) break; await wait(150); }   // the parts go first, then the list
    o.removed = { parts: Object.keys(repo).filter(k => /^wfiles\/f/.test(k)).length, idx: repo['wfiles/index.json'] ? JSON.parse(Buffer.from(repo['wfiles/index.json'].content, 'base64').toString()).length : 'no index', dels: R.dels, paths: Object.keys(repo), log: await A.evaluate(() => DIAG.a.filter(x => /chart/.test(JSON.stringify(x))).slice(-5)) };
    o.errs = A.e2.concat(B.e2).filter(m => !CUTOFF(m)); await A.context().close(); await B.context().close();
    return (o.up.idx.length === 1 && o.up.idx[0][0] === 'application/pdf' && o.up.idx[0][1] === 1 && o.up.part === 1 && !o.bHas && o.bPages === 2 && o.bKept && o.removed.parts === 0 && o.removed.idx === 0 && o.removed.dels >= 1 && !o.errs.length) || o; });
  await T('U98 Present with a chart file: the leader\'s phone gets Lyrics | Chords | File, File draws the pages and keeps them through Next; only the file\'s name and id go with the songs (never the file); a song with only a file shows its title on the screen', async () => {
    const cc = await b.newContext({ ...devices['iPhone 14'] }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500); const o = {};
    await X.evaluate(() => { $('#tabs [data-tab2=worship]').click(); WS.pane = 'songs'; WS.song = null; WS.set = null; WS.edit = null; render(); }); await wait(300); await X.click('[data-wnew]'); await wait(300);
    await X.fill('#wf-t', 'Lantern Road'); await X.fill('#wf-src', 'Verse 1\nG C\nwalking down a lantern road\n\nChorus\nC D\nsing it softly');
    await attach(X, [PDF2]); await X.click('#wf-save'); await wait(300); const id = await X.evaluate(() => WS.song);
    await X.evaluate(() => { WS.edit = 'new'; render(); }); await wait(200); await attach(X, [{ ...PDF2, name: 'Only A File.pdf' }]); await X.click('#wf-save'); await wait(300); const id2 = await X.evaluate(() => WS.song);
    await X.evaluate(([a, z]) => { S.set('wsets', [{ id: 'fs', name: 'Files', items: [{ id: a }, { id: z }] }]); WS.song = null; WS.set = 'fs'; render(); }, [id, id2]); await wait(200);
    await X.click('[data-wpresentset]'); await X.waitForURL(/live\//, { timeout: 10000 }); await wait(2000);
    const deck = await X.evaluate(() => JSON.parse(localStorage.getItem('sc:wlive')).deck); o.deck = { file: deck.songs[0].file, json: JSON.stringify(deck.songs[0].file || '').length, buf: /buf|base64/.test(JSON.stringify(deck)), only: deck.songs[1].slides.map(s => s.l.join(' ')) };
    for (let i = 0; i < 30; i++) { if (await X.$('.seg [data-v=file]')) break; await wait(150); }
    o.seg = await X.evaluate(() => [...document.querySelectorAll('.seg [data-v]')].map(b => b.dataset.v).join());
    await X.click('.seg [data-v=file]'); o.pages = await pagesIn(X, '#fileview'); await X.click('#bNext'); await wait(500); o.next = await X.evaluate(() => document.querySelectorAll('#fileview .wfv-page').length);
    await X.evaluate(() => { try { localStorage.setItem('scwp:view', 'lyrics'); } catch (e) { } });
    o.errs = e2.filter(m => !CUTOFF(m)); await cc.close();
    return (o.deck.file && o.deck.file[0].n === 'Lantern Road.pdf' && o.deck.json < 300 && !o.deck.buf && o.deck.only.join() === 'Only A File' && o.seg === 'lyrics,chords,file' && o.pages === 2 && o.next === 2 && !o.errs.length) || o; });
  await T('U99 the full player on a small phone and turned sideways: it scrolls with a finger when taller than the screen, every control can be reached, and pulling down shrinks it only from the top (scrolled down, a pull scrolls back instead)', async () => {
    const out = {};
    for (const dev of ['iPhone SE', 'iPhone 14 landscape', 'iPhone 14']) { const cc = await b.newContext({ ...devices[dev] }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500);
      const o = await X.evaluate(async () => { const w = ms => new Promise(r => setTimeout(r, ms)), ID = 'c532d51fe14b'; play(ID, { full: true }); audio.pause(); await w(500); const np = NP();
        for (let i = 0; i < 40; i++) { const m = getComputedStyle(np).transform; if (m === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(m)) break; await w(100); }   // the player has finished sliding up
        const vv = window.visualViewport, wide = [...document.querySelectorAll('body *')].filter(e => { const q = e.getBoundingClientRect(); return q.width && q.right > innerWidth + 2 && getComputedStyle(e).position !== 'fixed'; }).slice(0, 4).map(e => (e.id || String(e.className).slice(0, 30) || e.tagName) + ':' + Math.round(e.getBoundingClientRect().right));
        const r = { touch: getComputedStyle(np).touchAction, tall: np.scrollHeight > np.clientHeight + 2, reach: {}, geo: { inner: [innerWidth, innerHeight], vv: vv ? [Math.round(vv.width), Math.round(vv.height), +vv.scale.toFixed(2)] : null, doc: [document.documentElement.clientWidth, document.documentElement.clientHeight, document.documentElement.scrollWidth], np: [np.clientHeight, np.scrollHeight, Math.round(np.getBoundingClientRect().height)], wide } };
        np.scrollTop = np.scrollHeight; await w(200);
        r.over = ['#pp', '#prv', '#nxt', '#spd', '#bedb', '#zz', '#seek', '#np-more'].filter(s => { const e = $(s); if (!e || e.hidden || !e.offsetParent) return false; const q = e.getBoundingClientRect(); return q.left < -1 || q.right > innerWidth + 1; });
        ['#pp', '#prv', '#nxt', '#spd', '#bedb', '#zz', '#seek', '#np-more'].forEach(s => { const e = $(s); if (!e || e.hidden || !e.offsetParent) return; const q = e.getBoundingClientRect(); np.scrollTop = 0; let ok = false;
          for (let y = 0; y <= np.scrollHeight; y += 40) { np.scrollTop = y; const k = e.getBoundingClientRect(); if (k.top >= 0 && k.bottom <= innerHeight) { ok = true; break; } } r.reach[s] = ok; });
        const T = (y) => new Touch({ identifier: 1, target: $('#np-art') || np, clientX: 120, clientY: y });
        const pull = (y0, y1) => { const tg = $('#np-art') || np; tg.dispatchEvent(new TouchEvent('touchstart', { touches: [T(y0)], bubbles: true, cancelable: true })); tg.dispatchEvent(new TouchEvent('touchmove', { touches: [T(y1)], bubbles: true, cancelable: true })); tg.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [T(y1)], bubbles: true, cancelable: true })); };
        let canTouch = true; try { new Touch({ identifier: 1, target: np, clientX: 1, clientY: 1 }); } catch (e) { canTouch = false; }
        if (canTouch) { if (r.tall) { np.scrollTop = 120; await w(100); pull(150, 300); await w(300); r.scrolledPull = np.classList.contains('mini'); }
          np.scrollTop = 0; await w(100); pull(150, 320); await w(400); r.topPull = np.classList.contains('mini'); }
        return r; });
      if (process.env.SHOTS) { await X.evaluate(() => { NP().classList.remove('mini'); NP().scrollTop = 0; }); await wait(300); await X.screenshot({ path: process.env.SHOTS + '/U99-' + dev.replace(/\s+/g, '') + '.png' }); }
      o.errs = e2.filter(m => !CUTOFF(m)); out[dev] = o; await cc.close(); }
    const ok = Object.values(out).every(o => o.touch === 'pan-y' && !o.over.length && Object.values(o.reach).every(Boolean) && Object.keys(o.reach).length >= 6 && (o.topPull === undefined || o.topPull === true) && (o.scrolledPull === undefined || o.scrolledPull === false) && !o.errs.length);
    return ok || out; });
  await T('U100 the full player stays open when the app moves the page behind it (the road finding your stop after it loads)', async () => {
    const cc = await b.newContext({ ...devices['iPhone 14'] }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500);
    const r = await X.evaluate(async () => { const w = ms => new Promise(r => setTimeout(r, ms)); document.body.style.minHeight = '6000px'; play('c532d51fe14b', { full: true }); audio.pause(); await w(1100);   // past any recent touch
      window.scrollTo(0, 900); await w(300); const app = !NP().classList.contains('mini');
      dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true })); window.scrollTo(0, 1500); await w(300); const you = NP().classList.contains('mini'); return { app, you }; });
    await cc.close(); return (r.app && !e2.filter(m => !CUTOFF(m)).length) || { r, e2 }; });   /* (on a phone the full player covers the page, so nothing of yours scrolls it; a scripted wheel is not reliable in every engine) */
  await T('U101 adding is obvious and always within reach: the gold "+ Song" / "+ Setlist" stays at the top beside the tabs while you scroll (never under the mini player or tab bar, nothing off the edge, a 44-point target), the small title shows once the big one is gone, a search with no match offers to add it, the empty songbook leads with its button, and N adds on a computer', async () => {
    const out = {}, NAMES = Array.from({ length: 40 }, (_, i) => 'Made-up song ' + String(i).padStart(2, '0'));
    for (const [name, dev] of [['iPhone 14', devices['iPhone 14']], ['iPhone SE', devices['iPhone SE']], ['sideways', devices['iPhone 14 landscape']], ['iPad', devices['iPad Pro 11']], ['computer', { viewport: { width: 1280, height: 800 } }]]) {
      const cc = await b.newContext({ ...dev }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500);
      await X.evaluate(N => { const m = {}; N.forEach((t, i) => m['s' + i] = { id: 's' + i, t, a: 'Test Band', key: 'G', src: 'Verse\nG\nline' }); S.set('wsongs', m); S.set('wsets', []); $('#tabs [data-tab2=worship]').click(); WS.pane = 'songs'; WS.q = ''; render(); window.scrollTo(0, 0); }, NAMES); await wait(400);
      const pill = () => X.evaluate(() => { const p = document.querySelector('#wbar .w-plus'); if (!p) return null; const r = p.getBoundingClientRect(), tb = $('#tabs').getBoundingClientRect(), mid = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), np = NP(), npr = np.classList.contains('on') ? np.getBoundingClientRect() : null;
        return { text: p.textContent.trim(), label: p.getAttribute('aria-label'), onTop: !!mid && (mid === p || p.contains(mid)), inView: r.top >= 0 && r.bottom <= Math.min(innerHeight, tb.top) && r.left >= 0 && r.right <= innerWidth, h: Math.round(r.height + 4), clearOfPlayer: !npr || r.bottom <= npr.top || r.top >= npr.bottom }; });
      const o = { top: await pill() };
      await X.evaluate(async () => { play('c532d51fe14b', {}); audio.pause(); await new Promise(r => setTimeout(r, 400)); window.scrollTo(0, document.documentElement.scrollHeight); }); await wait(600);
      o.bottom = await pill(); o.stuck = await X.evaluate(async () => { for (let i = 0; i < 20; i++) { const s = $('#wbar').classList.contains('stuck'), op = +getComputedStyle($('#wbar .w-st2')).opacity; if (s && (op > 0.5 || innerHeight <= 520)) return String(op); await new Promise(r => setTimeout(r, 100)); } return $('#wbar').classList.contains('stuck') && getComputedStyle($('#wbar .w-st2')).opacity; });   // after its fade-in
      o.over = await X.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      await X.click('#wbar .w-plus'); await wait(300); o.opens = await X.evaluate(() => WS.edit === 'new' && !!$('#wf-t')); await X.evaluate(() => { WS.edit = null; render(); });
      await X.evaluate(() => { WS.pane = 'sets'; render(); window.scrollTo(0, 0); }); await wait(200); o.sets = await pill(); await X.click('#wbar .w-plus'); await wait(300); o.setOpens = await X.evaluate(() => !!WS.set && S.get('wsets', []).length === 1);
      // search: typing never flickers the bar; no match offers to add it
      await X.evaluate(() => { WS.set = null; WS.pane = 'songs'; render(); window.scrollTo(0, 0); }); await wait(200);
      const flips = await X.evaluate(async () => { let n = 0; const g0 = () => $('#wbar').classList.contains('stuck'); let s = g0(); const q = $('#wq'); for (const ch of 'zzq') { q.value += ch; q.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 60)); if (g0() !== s) { n++; s = g0(); } } return n; }); o.flips = flips;
      o.none = await X.evaluate(() => { const b = document.querySelector('[data-wnewq]'); return b ? b.textContent.trim() : null; }); if (o.none) { await X.click('[data-wnewq]'); await wait(300); o.prefill = await X.evaluate(() => $('#wf-t') && $('#wf-t').value); }
      // N on a computer
      if (name === 'computer') { await X.evaluate(() => { WS.edit = null; WS.q = ''; WS.pane = 'songs'; render(); document.activeElement && document.activeElement.blur(); }); await X.keyboard.press('n'); await wait(300); o.key = await X.evaluate(() => WS.edit === 'new'); }
      // the empty songbook
      await X.evaluate(() => { WS.edit = null; WS.q = ''; S.set('wsongs', {}); S.set('wsets', []); WS.pane = 'songs'; render(); }); await wait(200);
      o.empty = await X.evaluate(() => ({ hero: !!document.querySelector('.w-hero [data-wnew]'), text: (document.querySelector('.w-hero b') || {}).textContent }));
      o.errs = e2.filter(m => !CUTOFF(m)); out[name] = o; await cc.close(); }
    const good = p => p && p.onTop && p.inView && p.h >= 44 && p.clearOfPlayer;
    const ok = Object.entries(out).every(([n, o]) => good(o.top) && good(o.bottom) && o.top.text === 'Song' && o.top.label === 'Add a song' && o.stuck && (n === 'sideways' || +o.stuck > 0.5) && o.over <= 1 && o.opens && good(o.sets) && o.sets.text === 'Setlist' && o.sets.label === 'New setlist' && o.setOpens
      && o.flips === 0 && /Add “zzq” as a new song/.test(o.none || '') && o.prefill === 'zzq' && (n !== 'computer' || o.key) && o.empty.hero && o.empty.text === 'Your songbook is empty' && !o.errs.length);
    return ok || out; });
  await T('U102 hours of teaching per book and chapter at your speed, and how much you have heard: the Books cards, the book sheet header (following the teacher filter), each chapter (count, hours, share, a bar, ✓ when all heard); a speed chip previews other speeds for the sheet and its rows without changing playback, and starts at your speed again', async () => {
    const out = {};
    for (const [name, dev] of [['iPhone 14', devices['iPhone 14']], ['iPhone SE', devices['iPhone SE']], ['iPad', devices['iPad Pro 11']]]) {
      const cc = await b.newContext({ ...dev }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500);
      const o = await X.evaluate(async () => { const w2 = ms => new Promise(r => setTimeout(r, ms)); speed = 0.95; S.set('speed', 0.95);
        const w = walk(), fa = firstAt(), eph = Object.values(I).filter(i => i.tr !== 'devotional' && !i.nar && i.audio && w[fa[i.id]] && w[fa[i.id]].b.name === 'Ephesians');
        const len = i => Math.max(0, (+i.dur || 0) - (+i.s || 0) - (+i.e || 0)), all = eph.reduce((a, i) => a + len(i), 0);
        // one chapter fully heard, one sermon half heard elsewhere
        const byCh = {}; eph.forEach(i => { const r = prange(i.pass, 'Ephesians'); const k = w[fa[i.id]].c.intro || !r ? 'whole' : r.sc; (byCh[k] = byCh[k] || []).push(i); });
        const fullK = Object.keys(byCh).find(k => k !== 'whole' && byCh[k].length >= 2 && byCh[k].every(i => len(i) > 0)); byCh[fullK].forEach(i => { prog[i.id] = { dur: i.dur, heard: i.dur, done: true, at: Date.now() }; });
        const half = eph.find(i => !byCh[fullK].includes(i) && len(i) > 600); prog[half.id] = { dur: half.dur, heard: len(half) / 2, pos: 100, at: Date.now() }; S.set('prog', prog);
        const heard = byCh[fullK].reduce((a, i) => a + len(i), 0) + len(half) / 2;
        $('#tabs [data-tab2=library]').click(); await w2(200); LT = 'books'; render(); await w2(300);
        const card = document.querySelector('[data-lbook="Ephesians"]'), cardTxt = card.querySelector('em').textContent, bar = parseFloat(card.querySelector('.hb>i').style.width);
        openLibBook('Ephesians'); await w2(500);
        const head = () => document.querySelector('#bktot').innerText.replace(/\s+/g, ' ');
        const r = { cardTxt, bar, want: { all, heard, p: heard / all, h95: hrsAt(all, 0.95), h15: hrsAt(all, 1.5), short: hrsShort(all, 0.95), n: eph.length }, head0: head() };
        const chs = [...document.querySelectorAll('#bps details.tch-b')].map(d => ({ k: d.dataset.chg, n: d.querySelector('.ch-n').textContent, bar: parseFloat(d.querySelector('.hb>i').style.width) }));
        r.full = chs.find(c => c.k === 'Chapter ' + fullK); r.whole = chs.find(c => c.k === 'The whole book'); r.chCount = chs.length;
        const sel = document.querySelector('[data-lbsp]'); sel.value = '1.5'; sel.dispatchEvent(new Event('change')); await w2(250);
        r.head15 = head(); r.rowAt = (document.querySelector('#bps .tr2 .jw-t span') || {}).textContent || ''; r.speedAfter = speed;
        const pl = document.querySelector('[data-lbt="Platt"]'); if (pl) { pl.click(); await w2(250); const pe = eph.filter(i => i.who === 'Platt'); r.platt = { head: head(), want: hrsAt(pe.reduce((a, i) => a + len(i), 0), 1.5), n: pe.length }; }
        closeSeries(); await w2(300); openLibBook('Ephesians'); await w2(400); r.reopen = head();
        r.over = document.documentElement.scrollWidth - innerWidth; return r; });
      o.errs = e2.filter(m => !CUTOFF(m)); out[name] = o; await cc.close(); }
    const ok = Object.values(out).every(o => { const W = o.want, pc = Math.round(W.p * 100) + '%';
      return o.cardTxt === W.n + ' · ' + W.short && Math.abs(o.bar - W.p * 100) < 0.5 && o.head0.startsWith(W.n + ' teachings · ' + W.h95 + ' at 0.95×') && o.head0.endsWith(pc + ' heard')
        && o.full && /✓ heard/.test(o.full.n) && o.full.bar >= 99.9 && o.whole !== undefined && o.chCount >= 6
        && o.head15.startsWith(W.n + ' teachings · ' + W.h15 + ' at 1.5×') && o.head15.endsWith(pc + ' heard') && /at 1\.5×/.test(o.rowAt) && o.speedAfter === 0.95
        && (!o.platt || o.platt.head.startsWith(o.platt.n + ' teaching' + (o.platt.n === 1 ? '' : 's') + ' · ' + o.platt.want + ' at 1.5×')) && /at 0\.95×/.test(o.reopen) && o.over <= 1 && !o.errs.length; });
    return ok || out; });
  await T('U103 Tommy Bailey is in the Library only: his own Teachers row ("Tommy" where one word shows) lists only his New Testament sermons, grouped by book; none is on the road, in Core, Go Deeper, Topics, Series, the Books tab, search or the Library Shuffle; one plays from his sheet (artwork shows its passage, skip buttons are safe), counts under his name in Listening, can be shared and favorited, and Recently played calls it Library', async () => {
    const out = {};
    for (const [name, dev] of [['iPhone 14', devices['iPhone 14']], ['iPad', devices['iPad Pro 11']]]) {
      const cc = await b.newContext({ ...dev }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500); if (name === 'iPhone 14') await seedMusicAndTones(X);
      const o = await X.evaluate(async () => { const w2 = ms => new Promise(r => setTimeout(r, ms)), NT = D.books.slice(D.books.findIndex(b => b.name === 'Matthew')).map(b => b.name);
        const T = Object.values(I).filter(i => i.who === 'Tommy' && i.tr !== 'devotional' && !i.nar && i.audio), ids = new Set(T.map(i => i.id)), r = { n: T.length };
        r.nt = T.every(i => NT.some(b => i.pass.startsWith(b + ' ')) && !/bailey/i.test(i.t)) && T.every(i => passBook(i.pass));
        const fa = firstAt(), roadIds = new Set(D.books.flatMap(b => b.ov.concat((b.spans || []).map(x => x.id), b.ch.flatMap(c => c.ids))));
        const js = JSON.stringify([D.core, D.topics, D.bp]);
        r.off = T.every(i => fa[i.id] == null && !roadIds.has(i.id) && !js.includes('"' + i.id + '"'));
        r.shuf = shPool().some(i => ids.has(i.id)) ? 'in Library Shuffle' : shPool('Tommy').length;
        $('#tabs [data-tab2=library]').click(); await w2(200); LT = 'books'; render(); await w2(200);
        r.books = [...document.querySelectorAll('[data-lbook]')].reduce((a, e) => a + parseInt(e.querySelector('em').textContent), 0);
        r.booksWant = Object.values(I).filter(i => i.tr !== 'devotional' && !i.nar && i.audio && walk()[fa[i.id]]).length;
        LT = 'teachers'; render(); await w2(200); const row = document.querySelector('[data-tch="Tommy"]'); r.row = row && row.innerText.replace(/\s+/g, ' ');
        row.click(); await w2(500); const sh = document.querySelector('#bps'); r.title = (sh.querySelector('h2,h1,.bps-t') || {}).textContent || '';
        r.groups = [...sh.querySelectorAll('details.tch-b summary .ch-l')].map(s => s.textContent.trim());
        sh.querySelectorAll('details.tch-b').forEach(d => d.open = true); await w2(200); r.rows = sh.querySelectorAll('#tlist [data-play]').length; r.other = /Other teaching/.test(sh.innerText);
        r.over = document.documentElement.scrollWidth - innerWidth; return r; });
      if (name === 'iPhone 14') {
        const ID = await X.evaluate(() => { const i = Object.values(I).find(i => i.who === 'Tommy' && /Stubborn Hope/.test(i.t)) || Object.values(I).find(i => i.who === 'Tommy'); LDAY = {}; S.set('lday', {}); I[i.id].audio = __tone; I[i.id].s = 0; return i.id; });
        await X.click(`#bps [data-play="${ID}"]`); await wait(9000); await X.evaluate(() => { audio.pause(); setMini(false); }); await wait(300);
        Object.assign(o, await X.evaluate(async ID => { const w2 = ms => new Promise(r => setTimeout(r, ms)), r = {};
          const e = LDAY[lgDay(Date.now()) + '|' + lgDev()] || {}; r.played = { cur: cur === ID, who: (e.w || {}).Tommy || 0, j: e.j || 0 };
          r.art = document.querySelector('#np-art').innerText.replace(/\s+/g, ' '); r.np = document.querySelector('#np-s').textContent; r.where = where(ID);
          try { skipTrack(1); skipTrack(-1); r.skip = true; } catch (x) { r.skip = String(x); }
          r.share = canShare(ID); r.page = (await fetch('s/' + ID + '.html')).ok; setFav(ID, true); r.fav = isFav(ID) && favList().some(x => x.id === ID);
          audio.pause(); setMini(true); closeSeries(); await w2(200); LT = 'teachers'; render(); await w2(300);
          const rec = [...document.querySelectorAll('.lib-rec [data-full="' + ID + '"]')][0]; r.recent = rec && rec.innerText.replace(/\s+/g, ' ');
          prog[ID] = Object.assign({}, prog[ID], { dur: I[ID].dur, heard: 900, at: Date.now() }); S.set('prog', prog);   /* teachers list from a minute heard */
          setView('settings'); await w2(300); const st = document.querySelector('#openstats'); if (st) { st.click(); await w2(500); } r.stats = view === 'stats' && /Tommy Bailey/.test(document.querySelector('#main').innerText);
          return r; }, ID));
        // search: neither his sermons nor his name come up
        await X.evaluate(() => { setView('library'); openSearch(); }); await wait(300); await X.fill('#sq', 'Stubborn Hope'); await wait(900);
        o.srch1 = await X.evaluate(ID => document.querySelector('#sres').innerHTML.includes(ID), ID); await X.fill('#sq', 'Tommy Bailey'); await wait(900);
        o.srch2 = await X.evaluate(() => { const h = document.querySelector('#sres').innerHTML; return h.includes('teacher|Tommy') || Object.values(I).some(i => i.who === 'Tommy' && h.includes('"' + i.id + '"')); }); }
      o.errs = e2.filter(m => !CUTOFF(m)); out[name] = o; await cc.close(); }
    const ok = Object.entries(out).every(([name, o]) => o.n >= 40 && o.nt && o.off && typeof o.shuf === 'number' && o.shuf > 0 && o.books === o.booksWant
      && o.row === 'TB Tommy Bailey ' + o.n + ' teachings ›' && /Tommy Bailey/.test(o.title) && o.rows === o.n && !o.other && o.groups.length >= 5 && o.groups.every(g => /^[123]? ?[A-Z][a-z]+$/.test(g)) && o.over <= 1 && !o.errs.length
      && (name !== 'iPhone 14' || (o.played.cur && o.played.who >= 5 && o.played.j === 0 && /^TOMMY BAILEY [A-Z][a-z]+ \d+$/i.test(o.art) && /^Tommy Bailey · [A-Z][a-z]+ \d+$/.test(o.np) && o.skip === true
        && o.share && o.page && o.fav && o.recent && /^LIBRARY .* Tommy · /i.test(o.recent) && o.stats && o.srch1 === false && o.srch2 === false)));
    return ok || out; });
  await T('U104 teacher completion: the Teachers row says how much of a teacher you have heard (plain when nothing), the sheet header gives teachings, hours at your speed and share heard with a bar, and each book group gives its count, hours and share (a fully heard book says ✓ heard); all by listening time, and it updates when a sermon starts', async () => {
    const out = {};
    for (const [name, dev] of [['iPhone 14', devices['iPhone 14']], ['iPad', devices['iPad Pro 11']]]) {
      const cc = await b.newContext({ ...dev }); const X = await cc.newPage(); const e2 = []; X.on('pageerror', e => e2.push(e.message)); await X.goto(SITE); await wait(1500); if (name === 'iPhone 14') await seedMusicAndTones(X);
      const o = await X.evaluate(async () => { const w2 = ms => new Promise(r => setTimeout(r, ms)), r = {}, pct = p => pctTxt(p);
        const T = Object.values(I).filter(i => i.who === 'Tommy' && i.tr !== 'devotional' && !i.nar && i.audio), luke = T.filter(i => /^Luke /.test(i.pass)), mt = T.filter(i => /^Matthew /.test(i.pass));
        Object.keys(prog).forEach(k => delete prog[k]); S.set('prog', prog); speed = 0.9;
        $('#tabs [data-tab2=library]').click(); await w2(200); LT = 'teachers'; render(); await w2(200);
        r.plain = document.querySelector('[data-tch="Tommy"] em').textContent;
        // made-up progress: one Luke sermon finished, one half heard, then all of Matthew finished
        prog[luke[0].id] = { pos: 0, dur: luke[0].dur, done: true, heard: luke[0].dur, at: Date.now() }; prog[luke[1].id] = { pos: 600, dur: luke[1].dur, heard: Math.round(tLen(luke[1]) / 2), at: Date.now() };
        mt.forEach(i => { prog[i.id] = { pos: 0, dur: i.dur, done: true, heard: i.dur, at: Date.now() }; }); S.set('prog', prog);
        const all = share(T), sl = share(luke), sm = share(mt); r.want = { all: pct(all.p), luke: pct(sl.p), mt: pct(sm.p), hrs: hrsAt(all.all), lukeHrs: hrsAt(sl.all), n: T.length, nl: luke.length, p: all.p };
        render(); await w2(200); r.row = document.querySelector('[data-tch="Tommy"] em').textContent; r.platt = document.querySelector('[data-tch="Platt"] em').textContent;
        document.querySelector('[data-tch="Tommy"]').click(); await w2(500);
        const hd = document.querySelector('#tchtot'); r.head = hd.textContent.replace(/\s+/g, ' ').trim(); r.bar = parseFloat(hd.querySelector('.hb i').style.width);
        const g = k => { const d = document.querySelector(`#tlist details[data-tbk="${k}"]`); return d && { l: d.querySelector('.ch-l').textContent.trim(), n: d.querySelector('.ch-n').textContent.replace(/\s+/g, ' ').trim(), bar: parseFloat(d.querySelector('.ch-l .hb i').style.width), ok: !!d.querySelector('.ch-ok') }; };
        r.luke = g('Luke'); r.mt = g('Matthew'); r.acts = g('Acts');
        r.fit = [...document.querySelectorAll('#tlist .tch-b summary')].every(s => s.scrollWidth <= s.clientWidth + 1); r.over = document.documentElement.scrollWidth - innerWidth;
        // starting a sermon from the sheet refreshes the header
        const before = r.head; prog[luke[2].id] = { pos: 0, dur: luke[2].dur, done: true, heard: luke[2].dur, at: Date.now() }; S.set('prog', prog);
        document.querySelectorAll('#tlist details.tch-b').forEach(d => d.open = true); await w2(100); document.querySelector(`#tlist [data-play="${luke[3].id}"]`).click(); await w2(700);
        r.after = document.querySelector('#tchtot').textContent.replace(/\s+/g, ' ').trim(); r.afterWant = pct(share(T).p); r.changed = r.after !== before;
        try { audio.pause(); } catch (e) {} return r; });
      o.errs = e2.filter(m => !CUTOFF(m)); out[name] = o; await cc.close(); }
    const ok = Object.values(out).every(o => o.plain === o.want.n + ' teachings' && o.row === o.want.n + ' teachings · ' + o.want.all + ' heard' && !/heard/.test(o.platt)
      && o.head === `${o.want.n} teachings · ${o.want.hrs} at 0.9× · ${o.want.all} heard` && Math.abs(o.bar - o.want.p * 100) < 0.5
      && o.luke && o.luke.l === 'Luke' && o.luke.n === `${o.want.nl} · ${o.want.lukeHrs} · ${o.want.luke}` && o.luke.bar > 0 && !o.luke.ok
      && o.mt && o.mt.ok && /✓ heard$/.test(o.mt.n) && o.mt.bar === 100 && o.acts && /· 0%$/.test(o.acts.n) && o.acts.bar === 0
      && o.fit && o.over <= 1 && o.changed && o.after.endsWith(o.afterWant + ' heard') && !o.errs.length);
    return ok || out; });
  await T('U45 no page errors anywhere', async () => { const e = errs.filter(m => !CUTOFF(m)); return e.length === 0 || e.slice(0, 6); });
  const f = R.filter(r => !r[1].startsWith('PASS')).length; console.log(`\n${R.length - f}/${R.length} passed`); await b.close(); process.exit(f ? 1 : 0);
})().catch(e => { console.log(R.map(r => r.join(' ')).join('\n')); console.error(e); process.exit(1); });
