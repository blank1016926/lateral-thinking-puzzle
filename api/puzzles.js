// GET  /api/puzzles  → 기본 문제 + 승인된 "모두의 문제" 목록 (진상·힌트 내용 제외)
// POST /api/puzzles  → 새 문제 제출 (승인 대기열로 들어감)

import { hasDb, redis, listHash, readBody, clientIp, PENDING, APPROVED } from './_db.js';
import { PUZZLES, publicView } from './_puzzles.js';

const MAX_PENDING = 200;
const PER_HOUR = 5;
const LEVELS = ['쉬움', '보통', '어려움'];
const MOODS = ['가벼움', '으스스'];

const str = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const builtin = PUZZLES.map((p) => publicView(p));
      const approved = hasDb() ? (await listHash(APPROVED)).map((p) => publicView(p, { custom: true })) : [];
      res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
      return res.status(200).json({ puzzles: [...builtin, ...approved] });
    }

    if (!hasDb()) return res.status(503).json({ error: 'no_db' });

    if (req.method === 'POST') {
      // IP별 시간당 제출 제한 (Redis에 저장해서 서버가 여러 대여도 공유)
      const ip = clientIp(req);
      const rlKey = `stsoup:rl:${ip}`;
      const n = await redis('INCR', rlKey);
      if (n === 1) await redis('EXPIRE', rlKey, 3600);
      if (n > PER_HOUR) return res.status(429).json({ error: 'rate_limited' });

      const b = readBody(req);
      if (!b) return res.status(400).json({ error: 'bad_request' });
      const p = {
        title: str(b.title, 40),
        story: str(b.story, 500),
        answer: str(b.answer, 800),
        level: LEVELS.includes(b.level) ? b.level : '보통',
        mood: MOODS.includes(b.mood) ? b.mood : '가벼움',
        hints: (Array.isArray(b.hints) ? b.hints : []).map((h) => str(h, 100)).filter(Boolean).slice(0, 3),
        author: str(b.author, 20),
      };
      if (!p.title || !p.story || !p.answer) return res.status(400).json({ error: 'bad_request' });

      const count = await redis('HLEN', PENDING);
      if (count >= MAX_PENDING) return res.status(503).json({ error: 'full' });

      const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await redis('HSET', PENDING, id, JSON.stringify({ id, ...p, createdAt: Date.now(), ip }));
      return res.status(201).json({ ok: true });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server_error' });
  }
}
