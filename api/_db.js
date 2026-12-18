// Upstash Redis (REST) 작은 도우미 — Vercel에서 Upstash를 연결하면 환경 변수가 자동으로 생깁니다.
// 파일 이름이 _로 시작해서 Vercel이 주소(API)로 만들지 않아요.

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export const hasDb = () => Boolean(URL_ && TOKEN);

export async function redis(...command) {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(command),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`Redis error: ${j.error || r.status}`);
  return j.result;
}

export const PENDING = 'stsoup:pending';
export const APPROVED = 'stsoup:approved';

// 해시 전체를 [{...}, ...] 배열로
export async function listHash(key) {
  const flat = (await redis('HGETALL', key)) || [];
  const out = [];
  for (let i = 0; i < flat.length; i += 2) {
    try { out.push(JSON.parse(flat[i + 1])); } catch { /* 깨진 항목은 건너뜀 */ }
  }
  return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function readBody(req) {
  let b = req.body;
  if (typeof b === 'string') {
    try { b = JSON.parse(b); } catch { b = null; }
  }
  return b && typeof b === 'object' ? b : null;
}

export const clientIp = (req) =>
  String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
