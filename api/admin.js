// 관리자 전용: 대기 중인 문제 승인/거절, 올라간 문제 삭제, 문의·피드백 확인/삭제
// 요청 헤더 x-admin-key 가 Vercel 환경 변수 ADMIN_PASSWORD 와 같아야 해요.

import crypto from 'node:crypto';
import { hasDb, redis, listHash, readBody, clientIp, PENDING, APPROVED } from './_db.js';
import { FEEDBACK } from './feedback.js';

function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export default async function handler(req, res) {
  const secret = process.env.ADMIN_PASSWORD;
  if (!secret || secret.length < 8) return res.status(503).json({ error: 'no_admin_password' });
  if (!hasDb()) return res.status(503).json({ error: 'no_db' });

  try {
    // 비밀번호 무차별 대입 방지: IP당 10분에 실패 10번까지
    const ip = clientIp(req);
    const failKey = `stsoup:adminfail:${ip}`;
    const fails = Number((await redis('GET', failKey)) || 0);
    if (fails >= 10) return res.status(429).json({ error: 'rate_limited' });

    if (!sameSecret(req.headers['x-admin-key'] || '', secret)) {
      const n = await redis('INCR', failKey);
      if (n === 1) await redis('EXPIRE', failKey, 600);
      return res.status(401).json({ error: 'unauthorized' });
    }

    if (req.method === 'GET') {
      const [pending, approved, feedback] = await Promise.all([listHash(PENDING), listHash(APPROVED), listHash(FEEDBACK)]);
      return res.status(200).json({ pending, approved, feedback });
    }

    if (req.method === 'POST') {
      const b = readBody(req);
      const id = String(b?.id || '');
      if (!id) return res.status(400).json({ error: 'bad_request' });

      if (b.action === 'approve') {
        const raw = await redis('HGET', PENDING, id);
        if (!raw) return res.status(404).json({ error: 'not_found' });
        const p = JSON.parse(raw);
        delete p.ip;
        p.approvedAt = Date.now();
        await redis('HSET', APPROVED, id, JSON.stringify(p));
        await redis('HDEL', PENDING, id);
        return res.status(200).json({ ok: true });
      }
      if (b.action === 'reject') {
        await redis('HDEL', PENDING, id);
        return res.status(200).json({ ok: true });
      }
      if (b.action === 'fbDone') {
        const raw = await redis('HGET', FEEDBACK, id);
        if (!raw) return res.status(404).json({ error: 'not_found' });
        const f = JSON.parse(raw);
        f.done = !f.done;
        await redis('HSET', FEEDBACK, id, JSON.stringify(f));
        return res.status(200).json({ ok: true });
      }
      if (b.action === 'fbDelete') {
        await redis('HDEL', FEEDBACK, id);
        return res.status(200).json({ ok: true });
      }
      if (b.action === 'delete') {
        await redis('HDEL', APPROVED, id);
        return res.status(200).json({ ok: true });
      }
      return res.status(400).json({ error: 'bad_request' });
    }

    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server_error' });
  }
}
