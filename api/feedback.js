// POST /api/feedback → 문의·피드백 보내기 (운영자만 관리자 페이지에서 볼 수 있어요)
// 저장: Redis 해시 stsoup:feedback  (id → JSON)

import { hasDb, redis, readBody, clientIp } from './_db.js';

export const FEEDBACK = 'stsoup:feedback';
const KINDS = ['문의', '피드백', '버그 신고', '문제 제안'];
const PER_HOUR = 5;
const MAX_ITEMS = 500;

const str = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max).trim();

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  if (!hasDb()) return res.status(503).json({ error: 'no_db' });

  try {
    const rlKey = `stsoup:fbrl:${clientIp(req)}`;
    const n = await redis('INCR', rlKey);
    if (n === 1) await redis('EXPIRE', rlKey, 3600);
    if (n > PER_HOUR) return res.status(429).json({ error: 'rate_limited' });

    const b = readBody(req);
    const message = str(b?.message, 1000);
    if (!message) return res.status(400).json({ error: 'bad_request' });

    if ((await redis('HLEN', FEEDBACK)) >= MAX_ITEMS) return res.status(503).json({ error: 'full' });

    const item = {
      id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      kind: KINDS.includes(b.kind) ? b.kind : '피드백',
      message,
      name: str(b.name, 20),
      contact: str(b.contact, 80),
      page: str(b.page, 40),
      createdAt: Date.now(),
    };
    await redis('HSET', FEEDBACK, item.id, JSON.stringify(item));
    return res.status(201).json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server_error' });
  }
}
