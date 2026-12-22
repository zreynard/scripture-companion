// QA: live sync against three FAKE relays inside the test (no internet), so relay faults can be made on demand.
// A fake relay can lose slide updates (leaving an old slide stored on it, as the EMQX relays started doing in Dec 2026)
// or refuse a device. Made-up songs only. SITE=http://localhost:8765/ node tools/qa/livefake.js   (BROWSER=webkit for Safari's engine)
const { chromium, webkit, devices } = require('playwright');
const ENGINE = process.env.BROWSER === 'webkit' ? webkit : chromium;
const SITE = process.env.SITE || 'http://localhost:8765/';
const wait = ms => new Promise(r => setTimeout(r, ms)); let fails = 0; const R = {};
async function T(n, f) { try { const r = await f(); R[n] = r === true ? 'PASS' : 'FAIL ' + JSON.stringify(r).slice(0, 300); if (r !== true) fails++; } catch (e) { R[n] = 'FAIL threw ' + String(e.message).split('\n')[0].slice(0, 200); fails++; } console.log(R[n].slice(0, 4), n, R[n].slice(5)); }
async function until(fn, ms = 15000) { const t0 = Date.now(); for (;;) { try { if (await fn()) return Date.now() - t0; } catch (e) {} if (Date.now() - t0 > ms) return -1; await wait(100); } }
const verse = k => `G        D\n${k} quillfern line one,\nEm       C\n${k} line two.`;
const SONG = n => `Intro: G D\n\nVerse 1\n${verse('first')}\n\nChorus\nC      G\nchorus ${n} sings,\nEm     D\nchorus ends.\n\nVerse 2\n${verse('second')}\n\nChorus\n\nBridge\nC   D\nbridge ${n} here.`;

/* ---- a tiny MQTT 3.1.1 broker per relay: CONNECT, SUBSCRIBE (+ retained copies), PUBLISH (retain), PING ---- */
const relay = name => ({ name, retained: new Map(), clients: new Set(), loseSlides: false, slidePubs: 0 });
const RELAYS = { hivemq: relay('hivemq'), emqx: relay('emqx'), 'emqx-cn': relay('emqx-cn') };
const relayOf = u => /broker-cn/.test(u) ? RELAYS['emqx-cn'] : /hivemq/.test(u) ? RELAYS.hivemq : RELAYS.emqx;
const remLen = n => { const o = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0); return o; };
const pkt = (h, body) => Buffer.concat([Buffer.from([h, ...remLen(body.length)]), body]);
const match = (f, t) => f === t || (f.endsWith('/#') && t.startsWith(f.slice(0, -1)));
function pubPkt(t, payload, retain) { const tb = Buffer.from(t); return pkt(0x30 | (retain ? 1 : 0), Buffer.concat([Buffer.from([tb.length >> 8, tb.length & 255]), tb, payload])); }
function attach(ws, refuse) {
  const rl = relayOf(ws.url()); if (refuse.includes(rl.name)) { ws.close(); return; }
  const cl = { ws, subs: [] }; rl.clients.add(cl); let buf = Buffer.alloc(0);
  ws.onClose(() => rl.clients.delete(cl));
  ws.onMessage(m => {
    buf = Buffer.concat([buf, Buffer.isBuffer(m) ? m : Buffer.from(m)]);
    for (;;) {
      if (buf.length < 2) return; let mul = 1, len = 0, i = 1, ok = false;
      for (let k = 0; k < 4 && i < buf.length; k++) { const d = buf[i++]; len += (d & 127) * mul; mul *= 128; if (!(d & 128)) { ok = true; break; } }
      if (!ok || buf.length - i < len) return;
      const type = buf[0] >> 4, flags = buf[0] & 15, body = buf.subarray(i, i + len); buf = buf.subarray(i + len);
      try {
        if (type === 1) ws.send(Buffer.from([0x20, 2, 0, 0]));
        else if (type === 12) ws.send(Buffer.from([0xd0, 0]));
        else if (type === 8) {
          let p = 2; const fs2 = []; while (p < body.length) { const l = body.readUInt16BE(p); fs2.push(body.subarray(p + 2, p + 2 + l).toString()); p += 2 + l + 1; }
          ws.send(Buffer.from([0x90, 3, body[0], body[1], 0]));
          fs2.forEach(f => { if (!cl.subs.includes(f)) cl.subs.push(f); for (const [t, v] of rl.retained) if (match(f, t)) ws.send(pubPkt(t, v, true)); });
        } else if (type === 3) {
          const l = body.readUInt16BE(0), t = body.subarray(2, 2 + l).toString(), payload = Buffer.from(body.subarray(2 + l));
          if (/\/s$/.test(t)) { rl.slidePubs++; if (rl.loseSlides) continue; }   // this relay "misses" the update: nobody gets it, its stored slide stays old
          if (flags & 1) { if (payload.length) rl.retained.set(t, payload); else rl.retained.delete(t); }
          for (const c of rl.clients) if (c.subs.some(f => match(f, t))) try { c.ws.send(pubPkt(t, payload, false)); } catch (e) {}
        }
      } catch (e) {}
    }
  });
}

(async () => {
  const b = await ENGINE.launch(), errs = [];
  async function ctx(opts, refuse = [], init) {
    const c = await b.newContext(Object.assign({ serviceWorkers: 'block' }, opts));
    await c.routeWebSocket(/hivemq|emqx/, ws => attach(ws, refuse));
    if (init) await init(c);
    return c;
  }
  async function leader() {
    const c = await ctx(devices['iPhone 14']), p = await c.newPage(); p.on('pageerror', e => errs.push('lead:' + e.message)); p.on('dialog', d => d.accept());
    await p.goto(SITE + '?t=' + Date.now()); await wait(1200);
    await p.evaluate(src => { const m = {}, items = []; for (let i = 0; i < 3; i++) { m['q' + i] = { id: 'q' + i, t: 'Song ' + i, key: 'G', src: src.replace(/{N}/g, i) }; items.push({ id: 'q' + i }); } S.set('wsongs', m); wPresent(items, 'QA Set'); }, SONG('{N}'));
    await p.waitForURL(/live\//); await until(() => p.evaluate(() => /screen/i.test(document.querySelector('#pill').textContent)), 20000);
    return { c, p, hash: p.url().split('#')[1].replace('&lead=1', '') };
  }
  async function screen(hash) { const c = await ctx({ viewport: { width: 1280, height: 720 } }), p = await c.newPage(); p.on('pageerror', e => errs.push('tv:' + e.message)); await p.goto(SITE + 'tv/#' + hash); await wait(1500); return { c, p }; }
  async function remote(hash, refuse = [], init, name = 'Friend') {
    const c = await ctx(devices['Pixel 7'], refuse, async c => { await c.addInitScript(n => { try { localStorage.setItem('scwp:name', n); } catch (e) {} }, name); if (init) await init(c); });
    const p = await c.newPage(); p.on('pageerror', e => errs.push(name + ':' + e.message)); await p.goto(SITE + 'live/#' + hash);
    await until(() => p.evaluate(() => document.querySelectorAll('.chip').length > 1), 20000); return { c, p };
  }
  const tvLine = tv => tv.evaluate(() => { const e = document.querySelectorAll('.slide.on .tx'); return e.length ? e[e.length - 1].innerText.split('\n')[0] : '(blank)'; });
  const lab = p => p.evaluate(() => document.querySelector('.mon .lab').textContent + ' @' + document.querySelector('.song small').textContent.split('·')[0].trim());
  const agree = async (ps, ms = 5000) => until(async () => { const l = await Promise.all(ps.map(lab)); return l.every(x => x === l[0]); }, ms);
  // leave an old slide stored on both EMQX relays: they miss the leader's next taps, then work normally again
  async function staleEmqx(A, taps) { RELAYS.emqx.loseSlides = RELAYS['emqx-cn'].loseSlides = true; for (const t of taps) { await t(A.p); await wait(400); } await wait(800); RELAYS.emqx.loseSlides = RELAYS['emqx-cn'].loseSlides = false; }
  const next = p => p.click('#bNext'), toSec = s => p => p.click(`.chip:has-text("${s}")`);

  const A = await leader(); const TV = await screen(A.hash); const F = await remote(A.hash);
  await T('K0 all three relays working: a friend\'s tap reaches the TV and the leader', async () => { await F.p.click('.chip:has-text("Chorus")'); const ms = await until(async () => /^chorus 0 sings/.test(await tvLine(TV.p)), 5000); return (ms >= 0 && await agree([A.p, F.p]) >= 0) || { ms, tv: await tvLine(TV.p) }; });
  await staleEmqx(A, [toSec('Bridge')]);
  await T('K1 (L10) two relays hold an old slide: a friend joining late through only those lands on the current slide', async () => {
    const G = await remote(A.hash, ['hivemq'], null, 'Late'); const ms = await agree([A.p, G.p], 3000); const r = { ms, g: await lab(G.p), a: await lab(A.p) }; await G.c.close(); return ms >= 0 || r; });
  await staleEmqx(A, [toSec('Verse 2')]);   // the leader is on Verse 2; the old copy on EMQX is the Bridge
  await T('K2 (L16) that friend taps Chorus the moment the songs appear: the TV and the leader follow', async () => {
    const H = await remote(A.hash, ['hivemq'], null, 'Kim'); await H.p.click('.chip:has-text("Chorus")');
    const ms = await until(async () => /^chorus \d+ sings/.test(await tvLine(TV.p)) && /^Chorus/.test(await lab(A.p)), 8000); const r = { ms, tv: await tvLine(TV.p), a: await lab(A.p) }; await H.c.close(); return ms >= 0 || r; });
  await T('K3 50 fast taps, then leader and friend tapping against each other: everyone ends on the same slide', async () => {
    for (let i = 0; i < 50; i++) A.p.click('#bNext').catch(() => {}); await wait(3000); const a1 = await agree([A.p, F.p], 6000);
    for (let i = 0; i < 12; i++) { A.p.click('#bPrev').catch(() => {}); F.p.click('#bNext').catch(() => {}); await wait(120); } const a2 = await agree([A.p, F.p], 6000);
    return (a1 >= 0 && a2 >= 0) || { a1, a2, a: await lab(A.p), f: await lab(F.p) }; });
  await A.p.click('.song'); await A.p.click('[data-song="0"]'); await wait(1500);
  await staleEmqx(A, [toSec('Verse 2')]);
  await T('K4 a friend whose clock is a minute slow, with an old slide: it catches up, and its next tap lands', async () => {
    const K = await remote(A.hash, ['hivemq'], c => c.addInitScript(() => { const n = Date.now; Date.now = () => n() - 60000; }), 'Slow');
    const caught = await agree([A.p, K.p], 5000); const before = await lab(A.p); await K.p.click('#bNext');
    const moved = await until(async () => (await lab(A.p)) !== before && (await lab(A.p)) === (await lab(K.p)), 5000); const r = { caught, moved, a: await lab(A.p), k: await lab(K.p) }; await K.c.close(); return (caught >= 0 && moved >= 0) || r; });
  await T('K5 no flood: 20 s with nobody tapping sends the slide again only a few times', async () => {
    await wait(3000); const n0 = RELAYS.hivemq.slidePubs; await wait(20000); const n = RELAYS.hivemq.slidePubs - n0; return n <= 3 || { n }; });
  await T('K6 a friend still on the previous version of the app: taps from both versions agree everywhere', async () => {
    // before Dec 2026 a friend's phone numbered each change "last seen + 1" (the only difference for a friend): the clock reads 0 inside set()
    const O = await remote(A.hash, [], c => c.addInitScript(() => addEventListener('DOMContentLoaded', () => { const P = Live.Session.prototype, o = P.set; P.set = function () { const n = Date.now; Date.now = () => 0; try { return o.apply(this, arguments); } finally { Date.now = n; } }; })), 'Old');
    const out = []; for (const who of [O, A, O, F, O]) { const before = await lab(A.p); await who.p.click('#bNext'); out.push(await until(async () => (await lab(A.p)) !== before, 5000), await agree([A.p, F.p, O.p], 5000)); }
    const r = { out, a: await lab(A.p), o: await lab(O.p) }; await O.c.close(); return out.every(x => x >= 0) || r; });
  await T('K7 no page errors', async () => errs.length === 0 || errs.slice(0, 5));
  await b.close();
  const n = Object.keys(R).length; console.log(`${n - fails}/${n} passed`); process.exit(fails ? 1 : 0);
})();
