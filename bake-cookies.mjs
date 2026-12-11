// bake-cookies.mjs - runner shard: create accounts slowly and print their nauk_at cookies.
// Usage: SHARD=1 ACCOUNTS=20 node bake-cookies.mjs
const RESMAN = 'https://www.naukri.com/cloudgateway-mynaukri/resman-aggregator-services/v0';
const H309 = { 'Content-Type': 'application/json', appid: '309', systemid: '104' };
const SHARD = process.env.SHARD || '1';
const COUNT = parseInt(process.env.ACCOUNTS || '20', 10);
const DELAY = parseInt(process.env.DELAY_MS || '5000', 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => Math.floor(a + Math.random() * (b - a));

const baked = [];
for (let i = 0; i < COUNT; i++) {
  let cookie = '';
  for (let t = 0; t < 3 && !cookie.includes('nauk_at'); t++) {
    const tag = `${Date.now().toString().slice(-7)}${rnd(10, 99)}`;
    try {
      const r = await fetch(`${RESMAN}/account`, {
        method: 'POST', headers: H309,
        body: JSON.stringify({ name: 'Bake User', email: `bake.${SHARD}.${tag}@gmail.com`, password: 'Campus@2027', mobile: `9${tag}${String(i).padStart(2, '0')}`.slice(0, 10), userType: 'fresher', cityId: '17', isFresher: true })
      });
      cookie = (r.headers.getSetCookie?.() || []).map((x) => x.split(';')[0]).join('; ');
    } catch (e) { /* retry */ }
    if (!cookie.includes('nauk_at')) await sleep(8000);
  }
  if (cookie.includes('nauk_at')) baked.push(cookie);
  console.log(`[bake-${SHARD}] ${i + 1}/${COUNT} ok=${baked.length}`);
  await sleep(DELAY);
}
console.log('COOKIES_JSON=' + JSON.stringify(baked));
