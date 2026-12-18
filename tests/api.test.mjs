// API 서버 함수 테스트 — 외부 서비스(AI, Redis)는 가짜 fetch로 대신합니다.
// 실행: npm test   (Node 18+ 내장 테스트 러너 사용, 설치할 패키지 없음)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KV_REST_API_URL = 'https://redis.test';
process.env.KV_REST_API_TOKEN = 'token';
process.env.ADMIN_PASSWORD = 'correct-horse-battery';
process.env.GEMINI_API_KEY = 'gemini-test-key';

// ---- 가짜 Redis + 가짜 AI ----
let hashes, counters, aiReply, aiStatus, lastAiUrl, aiQueue, aiUrls;
beforeEach(() => {
  hashes = {}; counters = {}; aiReply = '{"verdict":"예","note":"","solved":false}'; aiStatus = 200; lastAiUrl = ''; aiQueue = []; aiUrls = [];
});
globalThis.fetch = async (url, opts) => {
  if (url.startsWith('https://redis.test')) {
    const [cmd, ...a] = JSON.parse(opts.body);
    let result = null;
    const h = (hashes[a[0]] ??= {});
    if (cmd === 'HSET') { h[a[1]] = a[2]; result = 1; }
    else if (cmd === 'HGET') result = h[a[1]] ?? null;
    else if (cmd === 'HDEL') { delete h[a[1]]; result = 1; }
    else if (cmd === 'HLEN') result = Object.keys(h).length;
    else if (cmd === 'HGETALL') result = Object.entries(h).flat();
    else if (cmd === 'INCR') result = counters[a[0]] = (counters[a[0]] || 0) + 1;
    else if (cmd === 'GET') result = counters[a[0]] ?? null;
    else if (cmd === 'EXPIRE') result = 1;
    return { ok: true, status: 200, json: async () => ({ result }) };
  }
  lastAiUrl = url; aiUrls.push(url);
  const status = aiQueue.length ? aiQueue.shift() : aiStatus;
  return {
    ok: status === 200, status,
    text: async () => 'error',
    json: async () => ({ candidates: [{ content: { parts: [{ text: aiReply }] } }] }),
  };
};

const judge = (await import('../api/judge.js')).default;
const puzzles = (await import('../api/puzzles.js')).default;
const admin = (await import('../api/admin.js')).default;

const res = () => ({ code: 0, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const call = async (fn, req) => { const r = res(); await fn({ headers: {}, ...req }, r); return r; };
const PUZ = { story: '이야기', answer: '진상' };

// ---- AI 진행자 ----
test('judge: 질문을 판정해 verdict만 돌려준다', async () => {
  const r = await call(judge, { method: 'POST', body: { type: 'ask', ...PUZ, question: '키가 작나요?' } });
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { verdict: '예', note: '', solved: false });
  assert.match(lastAiUrl, /generativelanguage\.googleapis\.com/);
});

test('judge: AI가 JSON 앞뒤에 말을 붙여도 JSON만 뽑아낸다', async () => {
  aiReply = '판정 결과입니다 {"result":"정답","comment":"좋아요"} 끝';
  const r = await call(judge, { method: 'POST', body: { type: 'guess', ...PUZ, guess: '추측' } });
  assert.deepEqual(r.body, { result: '정답', comment: '좋아요' });
});

test('judge: 잘못된 요청과 AI 한도 초과를 구분한다', async () => {
  assert.equal((await call(judge, { method: 'GET' })).code, 405);
  assert.equal((await call(judge, { method: 'POST', body: { type: 'ask', ...PUZ } })).code, 400);
  aiStatus = 429;
  const r = await call(judge, { method: 'POST', body: { type: 'ask', ...PUZ, question: 'q' } });
  assert.equal(r.code, 429);
});

test('judge: AI가 붐비면(503) 잠깐 뒤 다시 시도해서 성공한다', async () => {
  aiQueue = [503];
  const r = await call(judge, { method: 'POST', body: { type: 'ask', ...PUZ, question: 'q' } });
  assert.equal(r.code, 200);
  assert.equal(aiUrls.length, 2);
});

test('judge: 계속 붐비면 예비 모델까지 시도하고, 그래도 안 되면 busy로 알린다', async () => {
  aiStatus = 503;
  const r = await call(judge, { method: 'POST', body: { type: 'ask', ...PUZ, question: 'q' } });
  assert.equal(r.code, 503);
  assert.equal(r.body.error, 'busy');
  assert.equal(aiUrls.length, 3);
  assert.match(aiUrls[2], /gemini-3\.1-flash-lite/);
});

// ---- 문제 제출 → 승인 흐름 ----
test('puzzles: 제출한 문제는 승인 전까지 공개되지 않는다', async () => {
  const sub = await call(puzzles, { method: 'POST', headers: { 'x-forwarded-for': '1.1.1.1' }, body: { title: '제목', ...PUZ, level: '이상한값', hints: ['힌트', ''] } });
  assert.equal(sub.code, 201);
  const pub = await call(puzzles, { method: 'GET' });
  assert.equal(pub.body.puzzles.length, 0);
});

test('admin: 비밀번호가 틀리면 거부한다', async () => {
  const r = await call(admin, { method: 'GET', headers: { 'x-admin-key': 'wrong' } });
  assert.equal(r.code, 401);
});

test('admin: 승인하면 공개 목록에 올라가고, 입력값은 정리되고, IP는 노출되지 않는다', async () => {
  await call(puzzles, { method: 'POST', headers: { 'x-forwarded-for': '2.2.2.2' }, body: { title: '제목', ...PUZ, level: '이상한값', hints: ['힌트', ''] } });
  const key = { 'x-admin-key': 'correct-horse-battery' };
  const list = await call(admin, { method: 'GET', headers: key });
  assert.equal(list.body.pending.length, 1);
  const { id } = list.body.pending[0];

  const ok = await call(admin, { method: 'POST', headers: key, body: { action: 'approve', id } });
  assert.equal(ok.code, 200);

  const pub = await call(puzzles, { method: 'GET' });
  const [p] = pub.body.puzzles;
  assert.equal(p.title, '제목');
  assert.equal(p.level, '보통');          // 허용되지 않은 값은 기본값으로
  assert.deepEqual(p.hints, ['힌트']);    // 빈 힌트 제거
  assert.equal(p.ip, undefined);          // 제출자 IP 비공개
});

test('puzzles: 한 IP가 시간당 5개를 넘게 보내면 막는다', async () => {
  let last;
  for (let i = 0; i < 6; i++) {
    last = await call(puzzles, { method: 'POST', headers: { 'x-forwarded-for': '3.3.3.3' }, body: { title: 't', ...PUZ } });
  }
  assert.equal(last.code, 429);
});

test('admin: 비밀번호를 10번 틀리면 잠시 잠긴다', async () => {
  const h = { 'x-forwarded-for': '4.4.4.4', 'x-admin-key': 'nope' };
  for (let i = 0; i < 10; i++) await call(admin, { method: 'GET', headers: h });
  const r = await call(admin, { method: 'GET', headers: { ...h, 'x-admin-key': 'correct-horse-battery' } });
  assert.equal(r.code, 429);
});
