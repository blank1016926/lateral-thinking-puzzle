// POST /api/reveal  → 힌트 하나 또는 진상을 그때그때 받아 오기
//   { id, kind: "hint", index }  → { hint, index, total }
//   { id, kind: "answer" }       → { answer }
// 진상·힌트는 페이지 소스에 들어 있지 않고, 요청한 순간에만 이 API로 내려가요.

import { readBody } from './_db.js';
import { findPuzzle } from './_puzzles.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    const b = readBody(req);
    const p = b && (await findPuzzle(b.id));
    if (!p) return res.status(404).json({ error: 'not_found' });

    res.setHeader('Cache-Control', 'no-store');
    if (b.kind === 'answer') return res.status(200).json({ answer: p.answer });
    if (b.kind === 'hint') {
      const hints = Array.isArray(p.hints) ? p.hints : [];
      const i = Math.floor(Number(b.index));
      if (!(i >= 0 && i < hints.length)) return res.status(400).json({ error: 'bad_request' });
      return res.status(200).json({ hint: hints[i], index: i, total: hints.length });
    }
    return res.status(400).json({ error: 'bad_request' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'server_error' });
  }
}
