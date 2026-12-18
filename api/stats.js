// GET  /api/stats  → 모든 문제의 통계
// POST /api/stats  → 게임 기록 한 건 (start / wrong / end)
//
// 저장 구조: Redis 해시 stsoup:stats 하나에 "문제id|항목" 필드로 숫자를 쌓아요.
//   started  첫 질문을 던진 게임 수        solved  정답 수        gaveup  포기 수
//   wrong    오답 제출 수                  qSum/hSum  정답자의 질문·힌트 합계
//   best     정답까지 최소 질문 수         b1~b4   정답자 질문 수 분포(1-5, 6-10, 11-20, 21+)
// 이름, 질문 내용, IP는 저장하지 않아요.

import { hasDb, redis, readBody, clientIp, APPROVED } from './_db.js';

const KEY = 'stsoup:stats';
const PER_HOUR = 120;
// index.html의 기본 문제 id와 같아야 해요.
const BUILTIN = new Set(['turtle', 'elev', 'water', 'snow', 'birthday', 'twins', 'window', 'photo', 'parachute', 'ice', 'light']);
const FIELDS = ['started', 'solved', 'gaveup', 'wrong', 'qSum', 'hSum', 'best', 'b1', 'b2', 'b3', 'b4'];

const int = (v, max) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : 0;
};
const bucket = (q) => (q <= 5 ? 'b1' : q <= 10 ? 'b2' : q <= 20 ? 'b3' : 'b4');

async function validId(id) {
  if (!/^[a-z0-9]{1,40}$/i.test(id)) return false;
  if (BUILTIN.has(id)) return true;
  return (await redis('HEXISTS', APPROVED, id)) === 1;
}

export default async function handler(req, res) {
  if (!hasDb()) return res.status(503).json({ error: 'no_db' });

  try {
    if (req.method === 'GET') {
      const flat = (await redis('HGETALL', KEY)) || [];
      const stats = {};
      for (let i = 0; i < flat.length; i += 2) {
        const [id, field] = String(flat[i]).split('|');
        if (!FIELDS.includes(field)) continue;
        (stats[id] ??= {})[field] = Number(flat[i + 1]) || 0;
      }
      res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=60');
      return res.status(200).json({ stats });
    }

    if (req.method === 'POST') {
      const rlKey = `stsoup:statrl:${clientIp(req)}`;
      const n = await redis('INCR', rlKey);
      if (n === 1) await redis('EXPIRE', rlKey, 3600);
      if (n > PER_HOUR) return res.status(429).json({ error: 'rate_limited' });

      const b = readBody(req);
      const id = String(b?.id || '');
      if (!b || !(await validId(id))) return res.status(400).json({ error: 'bad_request' });

      const inc = (field, by = 1) => redis('HINCRBY', KEY, `${id}|${field}`, by);

      if (b.event === 'start') {
        await inc('started');
      } else if (b.event === 'wrong') {
        await inc('wrong');
      } else if (b.event === 'end' && b.result === 'solved') {
        const q = int(b.questions, 300);
        const h = int(b.hints, 10);
        await inc('solved');
        await inc('qSum', q);
        await inc('hSum', h);
        await inc(bucket(q));
        const best = await redis('HGET', KEY, `${id}|best`);
        if (best === null || q < Number(best)) await redis('HSET', KEY, `${id}|best`, q);
      } else if (b.event === 'end' && b.result === 'gaveup') {
        await inc('gaveup');
      } else {
        return res.status(400).json({ error: 'bad_request' });
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server_error' });
  }
}
