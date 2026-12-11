// farm-verified-swarm.mjs - runner shard for verified-referral farming (authorized testing).
// Creates accounts, requests an OTP to the controlled number for each, waits for the
// operator to commit otps/<shard>.txt, then verifies, educates and enrolls (-pses).
// The OTP file format: one OTP per line, in the same order as the accounts were created
// (a leading "shard-N:" label is tolerated; any 4-8 digit run is read).
// Usage (runner): SHARD=1 node farm-verified-swarm.mjs
const RESMAN = 'https://www.naukri.com/cloudgateway-mynaukri/resman-aggregator-services/v0';
const PROFILE = 'https://www.naukri.com/cloudgateway-ncjobseeker/fn-jobseeker-profile-services/v0';
const ASSESS = 'https://www.naukri.com/cloudgateway-ncjobseeker/fn-assessment-services/v0';
const H309 = { 'Content-Type': 'application/json', appid: '309', systemid: '104' };
const H801 = { 'Content-Type': 'application/json', AppId: '801', SystemId: 'nc-jobseeker' };
const HC = { 'Content-Type': 'application/json', appid: '309', systemid: 'naukri-campus' };
const TRACKING = 'e2000132-rBDEHTE-pses';

const SHARD = process.env.SHARD || '1';
const ACCOUNTS = parseInt(process.env.ACCOUNTS || '30', 10);
const CONTROLLED = process.env.CONTROLLED || '7898005957';
const OTP_REPO = process.env.OTP_REPO || 'deepakarya2823-hub/data-sync-cron';
const OTP_BRANCH = process.env.OTP_BRANCH || 'main';
const OTP_WAIT_MS = parseInt(process.env.OTP_WAIT_MS || String(5 * 60 * 60 * 1000), 10);
const TAG = `[shard-${SHARD}]`;
const log = (...a) => console.log(TAG, ...a);
const rnd = (a, b) => Math.floor(a + Math.random() * (b - a));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(url, { method = 'GET', headers = {}, body, cookie = '' } = {}) {
  try {
    const r = await fetch(url, { method, headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* non-JSON */ }
    return { status: r.status, json, text, setCookie: (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ') };
  } catch (e) { return { status: 'ERR', json: null, text: String(e).slice(0, 100), setCookie: '' }; }
}

// 1. accounts
const accounts = [];
for (let i = 0; i < ACCOUNTS; i++) {
  const tag = `${Date.now().toString().slice(-7)}${rnd(10, 99)}`;
  const c = await api(`${RESMAN}/account`, {
    method: 'POST', headers: H309,
    body: { name: 'Farm User', email: `farm.${SHARD}.${tag}${i}@gmail.com`, password: 'Campus@2027', mobile: `9${tag}${String(i).padStart(2, '0')}`.slice(0, 10), userType: 'fresher', cityId: '17', isFresher: true }
  });
  if (!c.setCookie) { log(`account ${i} create failed ${c.status}`); continue; }
  accounts.push({ i, userId: c.json?.userId, cookie: c.setCookie, verified: false });
  await sleep(250);
}
log(`created ${accounts.length}/${ACCOUNTS} accounts`);

// 2. sequential: request one OTP, wait for the next pasted line, verify, then next account.
// Batch OTP requests risk invalidating earlier codes, so each account gets its own round.
const repoName = (process.env.GITHUB_REPOSITORY || OTP_REPO).split('/').pop();
const rawUrl = `https://raw.githubusercontent.com/${OTP_REPO}/${OTP_BRANCH}/otps/${repoName}-${SHARD}.txt`;
let verified = 0;
for (const a of accounts) {
  const g = await api(`${RESMAN}/users/self/generate-otp?mobile=${encodeURIComponent(CONTROLLED)}`, { method: 'POST', headers: H309, cookie: a.cookie, body: {} });
  log(`OTP_REQUEST account#${a.i} userId=${a.userId} -> ${g.status}`);
  if (g.status !== 204 && g.status !== 200) { log(`OTP_REQUEST_FAILED account#${a.i} ${g.text.slice(0, 100)}`); break; }

  // wait until the operator's file has line a.i+1 (lines are pasted in creation order)
  let otp = null;
  const deadline = Date.now() + OTP_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${rawUrl}?t=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
      if (r.ok) {
        const lines = ((await r.text()).match(/\b\d{4,8}\b/g) || []);
        if (lines.length >= a.i + 1) { otp = lines[a.i]; break; }
      }
    } catch (e) { /* keep waiting */ }
    await sleep(10000);
  }
  if (!otp) { log(`OTP_TIMEOUT account#${a.i} - stopping`); break; }

  const v = await api(`${RESMAN}/users/self/verify-mobile`, { method: 'POST', headers: H309, cookie: a.cookie, body: { otp, mobile: CONTROLLED } });
  if (v.status !== 204) { log(`VERIFY_FAILED account#${a.i} otp=#${a.i + 1} -> ${v.status} ${v.text.slice(0, 80)}`); continue; }
  a.verified = true; verified++;
  log(`VERIFIED account#${a.i} userId=${a.userId}`);
}
log(`verified ${verified}/${accounts.length}`);

for (const a of accounts.filter((x) => x.verified)) {
  await api(`${PROFILE}/users/self/profile-complete?flowId=mobile-mnj`, {
    method: 'POST', cookie: a.cookie,
    headers: { ...H801, 'X-HTTP-Method-Override': 'PUT' },
    body: { jobseekerData: { educationDetails: { graduationDetails: [{
      instituteLabel: 'Jawaharlal Nehru Technological University (JNTU)', institute: '1043', id: '',
      eduType: '1', eduTypeLabel: 'Graduation/Diploma',
      course: '12', courseLabel: 'B.Tech / B.E.', specLabel: 'Computer Science and Engineering (CSE)', spec: '550', courseType: 'F',
      yearOfStart: '2023', yearOfCompletion: '2027',
      scoreType: '1', scoreTypeLabel: 'Scale 10 Grading System', score: '8.0', courseTypeLabel: 'Full Time'
    }] } } }
  });
  const enr = await api(`${ASSESS}/assessment/contests/2000132/registration/users/self`, {
    method: 'POST', headers: H801, cookie: a.cookie,
    body: { tracking: { trackingType: 'referral', trackingData: TRACKING } }
  });
  log(`ENROLLED account#${a.i} userId=${a.userId} -> ${enr.status}`);
  await sleep(400);
}
log(`DONE verified=${verified} enrolled-ok=${accounts.filter((x) => x.verified).length}`);
