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
    else if (cmd === 'HEXISTS') result = a[1] in h ? 1 : 0;
    else if (cmd === 'HINCRBY') { h[a[1]] = String(Number(h[a[1]] || 0) + Number(a[2])); result = Number(h[a[1]]); }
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
const stats = (await import('../api/stats.js')).default;
const reveal = (await import('../api/reveal.js')).default;
const feedback = (await import('../api/feedback.js')).default;
const { PUZZLES } = await import('../api/_puzzles.js');

const res = () => ({ code: 0, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
const call = async (fn, req) => { const r = res(); await fn({ headers: {}, ...req }, r); return r; };
const PUZ = { id: 'elev' };
const SUB = { story: '이야기', answer: '진상' }; // 사용자가 보내는 새 문제
const ELEV = PUZZLES.find((p) => p.id === 'elev');

// ---- AI 진행자 ----
test('judge: 질문을 판정해 verdict만 돌려준다', async () => {
  const r = await call(judge, { method: 'POST', body: { type: 'ask', ...PUZ, question: '키가 작나요?' } });
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { verdict: '예', note: '', solved: false });
  assert.match(lastAiUrl, /generativelanguage\.googleapis\.com/);
});

test('judge: AI가 JSON 앞뒤에 말을 붙여도 JSON만 뽑아내고, 정답일 때만 진상을 준다', async () => {
  aiReply = '판정 결과입니다 {"result":"정답","comment":"좋아요"} 끝';
  const r = await call(judge, { method: 'POST', body: { type: 'guess', ...PUZ, guess: '추측' } });
  assert.deepEqual(r.body, { result: '정답', comment: '좋아요', answer: ELEV.answer });
  aiReply = '{"result":"아님","comment":"아쉬워요"}';
  const r2 = await call(judge, { method: 'POST', body: { type: 'guess', ...PUZ, guess: '추측' } });
  assert.equal(r2.body.answer, undefined);
});

test('judge: 브라우저가 보낸 진상은 무시하고 서버의 진상으로 판정한다', async () => {
  let prompt = '';
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { if (!url.startsWith('https://redis.test')) prompt = opts.body; return orig(url, opts); };
  await call(judge, { method: 'POST', body: { type: 'ask', id: 'elev', answer: '가짜 진상', question: 'q' } });
  globalThis.fetch = orig;
  assert.ok(prompt.includes(JSON.stringify(ELEV.answer).slice(1, 20)));
  assert.ok(!prompt.includes('가짜 진상'));
});

test('judge: 잘못된 요청과 AI 한도 초과를 구분한다', async () => {
  assert.equal((await call(judge, { method: 'GET' })).code, 405);
  assert.equal((await call(judge, { method: 'POST', body: { type: 'ask', ...PUZ } })).code, 400);
  assert.equal((await call(judge, { method: 'POST', body: { type: 'ask', id: 'nope', question: 'q' } })).code, 404);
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
  const sub = await call(puzzles, { method: 'POST', headers: { 'x-forwarded-for': '1.1.1.1' }, body: { title: '제목', ...SUB, level: '이상한값', hints: ['힌트', ''] } });
  assert.equal(sub.code, 201);
  const pub = await call(puzzles, { method: 'GET' });
  assert.equal(pub.body.puzzles.filter((p) => p.custom).length, 0);
});

test('admin: 비밀번호가 틀리면 거부한다', async () => {
  const r = await call(admin, { method: 'GET', headers: { 'x-admin-key': 'wrong' } });
  assert.equal(r.code, 401);
});

test('admin: 승인하면 공개 목록에 올라가고, 입력값은 정리되고, IP는 노출되지 않는다', async () => {
  await call(puzzles, { method: 'POST', headers: { 'x-forwarded-for': '2.2.2.2' }, body: { title: '제목', ...SUB, level: '이상한값', mood: '  가슴이 따뜻해지는 이야기  ', hints: ['힌트', ''] } });
  const key = { 'x-admin-key': 'correct-horse-battery' };
  const list = await call(admin, { method: 'GET', headers: key });
  assert.equal(list.body.pending.length, 1);
  const { id } = list.body.pending[0];

  const ok = await call(admin, { method: 'POST', headers: key, body: { action: 'approve', id } });
  assert.equal(ok.code, 200);

  const pub = await call(puzzles, { method: 'GET' });
  const p = pub.body.puzzles.find((x) => x.custom);
  assert.equal(p.title, '제목');
  assert.equal(p.level, '보통');          // 허용되지 않은 값은 기본값으로
  assert.equal(p.hintCount, 1);           // 빈 힌트 제거, 내용은 비공개
  assert.equal(p.mood, '가슴이 따뜻해지는'); // 분위기는 직접 입력, 10자까지 (앞뒤 공백 정리)
  assert.equal(p.answer, undefined);      // 진상 비공개
  assert.equal(p.ip, undefined);          // 제출자 IP 비공개
  const stored = JSON.parse(hashes['stsoup:approved'][id]);
  assert.deepEqual(stored.hints, ['힌트']);
  assert.equal(stored.ip, undefined);
});

test('puzzles: 한 IP가 시간당 5개를 넘게 보내면 막는다', async () => {
  let last;
  for (let i = 0; i < 6; i++) {
    last = await call(puzzles, { method: 'POST', headers: { 'x-forwarded-for': '3.3.3.3' }, body: { title: 't', ...SUB } });
  }
  assert.equal(last.code, 429);
});

test('admin: 비밀번호를 10번 틀리면 잠시 잠긴다', async () => {
  const h = { 'x-forwarded-for': '4.4.4.4', 'x-admin-key': 'nope' };
  for (let i = 0; i < 10; i++) await call(admin, { method: 'GET', headers: h });
  const r = await call(admin, { method: 'GET', headers: { ...h, 'x-admin-key': 'correct-horse-battery' } });
  assert.equal(r.code, 429);
});

// ---- 통계 ----
const post = (body, ip = '9.9.9.9') => call(stats, { method: 'POST', headers: { 'x-forwarded-for': ip }, body });

test('stats: 시작·정답·포기·오답을 문제별로 집계하고 최소 기록을 남긴다', async () => {
  await post({ id: 'elev', event: 'start' });
  await post({ id: 'elev', event: 'end', result: 'solved', questions: 7, hints: 1 });
  await post({ id: 'elev', event: 'start' });
  await post({ id: 'elev', event: 'end', result: 'solved', questions: 3, hints: 0 });
  await post({ id: 'elev', event: 'start' });
  await post({ id: 'elev', event: 'wrong' });
  await post({ id: 'elev', event: 'end', result: 'gaveup' });
  const r = await call(stats, { method: 'GET' });
  assert.deepEqual(r.body.stats.elev, { started: 3, solved: 2, gaveup: 1, wrong: 1, qSum: 10, hSum: 1, best: 3, b1: 1, b2: 1 });
});

test('stats: 없는 문제·이상한 값은 받지 않고, 숫자는 범위 안으로 자른다', async () => {
  assert.equal((await post({ id: 'nope', event: 'start' })).code, 400);
  assert.equal((await post({ id: 'elev', event: 'hack' })).code, 400);
  await post({ id: 'elev', event: 'end', result: 'solved', questions: -5, hints: 999 });
  const r = await call(stats, { method: 'GET' });
  assert.equal(r.body.stats.elev.qSum, 0);
  assert.equal(r.body.stats.elev.hSum, 10);
});

test('stats: 승인된 모두의 문제는 기록되고, 승인 전 문제는 거부된다', async () => {
  hashes['stsoup:pending'] = { u1: '{}' };
  hashes['stsoup:approved'] = { u2: '{}' };
  assert.equal((await post({ id: 'u1', event: 'start' })).code, 400);
  assert.equal((await post({ id: 'u2', event: 'start' })).code, 200);
});

test('stats: 한 IP가 시간당 120번을 넘게 보내면 막는다', async () => {
  let last;
  for (let i = 0; i < 121; i++) last = await post({ id: 'elev', event: 'start' }, '8.8.8.8');
  assert.equal(last.code, 429);
});

// ---- 진상 보호 ----
test('index.html에는 진상과 힌트가 들어 있지 않다', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const p of PUZZLES) {
    assert.ok(!html.includes(p.answer.slice(0, 15)), `진상 노출: ${p.id}`);
    for (const h of p.hints) assert.ok(!html.includes(h), `힌트 노출: ${p.id}`);
  }
});

test('puzzles: 목록에는 진상·힌트 내용 없이 힌트 개수만 내려간다', async () => {
  hashes['stsoup:approved'] = { u9: JSON.stringify({ id: 'u9', title: 't', story: 's', answer: '비밀', hints: ['h'], level: '보통', mood: '가벼움' }) };
  const r = await call(puzzles, { method: 'GET' });
  assert.equal(r.body.puzzles.length, PUZZLES.length + 1);
  for (const p of r.body.puzzles) {
    assert.equal(p.answer, undefined);
    assert.equal(p.hints, undefined);
    assert.equal(typeof p.hintCount, 'number');
  }
  assert.equal(r.body.puzzles.at(-1).custom, true);
});

test('reveal: 힌트는 하나씩, 진상은 요청할 때만 준다', async () => {
  const h0 = await call(reveal, { method: 'POST', body: { id: 'elev', kind: 'hint', index: 0 } });
  assert.deepEqual(h0.body, { hint: ELEV.hints[0], index: 0, total: ELEV.hints.length });
  assert.equal((await call(reveal, { method: 'POST', body: { id: 'elev', kind: 'hint', index: 99 } })).code, 400);
  const a = await call(reveal, { method: 'POST', body: { id: 'elev', kind: 'answer' } });
  assert.equal(a.body.answer, ELEV.answer);
  assert.equal((await call(reveal, { method: 'POST', body: { id: 'nope', kind: 'answer' } })).code, 404);
});

test('reveal: 승인된 문제만 열리고 승인 대기 문제는 열리지 않는다', async () => {
  hashes['stsoup:pending'] = { p1: JSON.stringify({ id: 'p1', answer: '대기' }) };
  hashes['stsoup:approved'] = { a1: JSON.stringify({ id: 'a1', answer: '공개', hints: [] }) };
  assert.equal((await call(reveal, { method: 'POST', body: { id: 'p1', kind: 'answer' } })).code, 404);
  assert.equal((await call(reveal, { method: 'POST', body: { id: 'a1', kind: 'answer' } })).body.answer, '공개');
});

// ---- 문의·피드백 ----
test('feedback: 저장되고, 관리자만 보고 확인/삭제할 수 있다', async () => {
  const sent = await call(feedback, { method: 'POST', headers: { 'x-forwarded-for': '5.5.5.5' }, body: { kind: '버그 신고', message: '  화면이 이상해요  ', contact: 'me@test' } });
  assert.equal(sent.code, 201);
  assert.equal((await call(feedback, { method: 'POST', body: { message: '   ' } })).code, 400);

  const key = { 'x-admin-key': 'correct-horse-battery' };
  const list = await call(admin, { method: 'GET', headers: key });
  const [f] = list.body.feedback;
  assert.equal(f.message, '화면이 이상해요');
  assert.equal(f.kind, '버그 신고');

  await call(admin, { method: 'POST', headers: key, body: { action: 'fbDone', id: f.id } });
  assert.equal((await call(admin, { method: 'GET', headers: key })).body.feedback[0].done, true);
  await call(admin, { method: 'POST', headers: key, body: { action: 'fbDelete', id: f.id } });
  assert.equal((await call(admin, { method: 'GET', headers: key })).body.feedback.length, 0);
});

test('feedback: 한 IP가 시간당 5개를 넘게 보내면 막는다', async () => {
  let last;
  for (let i = 0; i < 6; i++) last = await call(feedback, { method: 'POST', headers: { 'x-forwarded-for': '6.6.6.6' }, body: { message: 'hi' } });
  assert.equal(last.code, 429);
});
