# 수평적 사고 퍼즐 게임 (바다거북 수프)

이상한 이야기 뒤에 숨은 진짜 사연을 **예 / 아니오 질문**만으로 맞히는 추리 게임 사이트예요.

- 기본 문제 11개 (원조 "바다거북 수프" 포함, 어두운 문제는 시작 전 경고)
- **AI가 진행**: AI(Gemini 또는 Claude)가 질문을 "예 / 아니오 / 상관없음 / 부분적으로 맞아요"로 판정하고, 정답 추측도 채점해요
- **친구가 진행**: 진행자가 진상을 몰래 보고 버튼으로 답해요 (AI 없이도 동작)
- 힌트, 포기하고 정답 보기
- **문제 보내기 + 운영자 승인**: 누구나 문제를 보내면 승인 대기로 들어가고, 운영자가 `/admin.html`에서 승인한 문제만 "모두의 문제"로 올라가요

## 구조

```
index.html      게임 화면 (HTML/CSS/JS 한 파일)
admin.html      관리자 페이지 — 보낸 문제 승인/거절, 올라간 문제 내리기
api/judge.js    AI 진행자 서버 함수 — Gemini 또는 Claude API를 호출 (키는 서버에만 있음)
api/puzzles.js  "모두의 문제" 목록 / 문제 제출 (승인 대기열)
api/admin.js    관리자용 승인 API (ADMIN_PASSWORD로 보호)
api/_db.js      Upstash Redis 연결 도우미
package.json
```

## Vercel에 배포하기

1. **AI 키 만들기 (무료)**: [Google AI Studio](https://aistudio.google.com/apikey)에 구글 계정으로 로그인 → **Create API key**.
   - 무료 등급은 결제 등록 없이 쓸 수 있지만 분당·일당 요청 수 제한이 있어요.
   - 무료 등급에서 보낸 내용은 구글 제품 개선에 쓰일 수 있어요.
2. [vercel.com](https://vercel.com)에 GitHub 계정으로 로그인 → **Add New → Project** → 이 저장소를 **Import**.
3. **Settings → Environment Variables**에 추가:

   | 이름 | 값 |
   | --- | --- |
   | `GEMINI_API_KEY` | 1번에서 만든 키 |
   | `GEMINI_MODEL` (선택) | 기본값 `gemini-3.5-flash-lite` |
   | `RATE_LIMIT_PER_MINUTE` (선택) | IP당 분당 요청 수, 기본값 `20` |

   Claude를 쓰고 싶으면 `GEMINI_API_KEY` 대신 `ANTHROPIC_API_KEY`(선택: `ANTHROPIC_MODEL`)를 넣으세요. 둘 다 있으면 Gemini를 먼저 써요.
4. **문제 보내기/승인 기능 켜기**
   - Vercel 프로젝트의 **Storage → Create Database → Upstash (Redis)** 로 무료 데이터베이스를 만들고 이 프로젝트에 연결해요. `KV_REST_API_URL`, `KV_REST_API_TOKEN` 환경 변수가 자동으로 생겨요.
   - 환경 변수 `ADMIN_PASSWORD`에 관리자 비밀번호(8자 이상, 다른 곳에서 안 쓰는 것)를 넣어요.
   - 승인 페이지: `https://<사이트 주소>/admin.html`
5. 키를 넣은 뒤 **Deployments → 최신 배포 → Redeploy**. 이후 `main`에 올리는 변경은 자동으로 다시 배포돼요.

> API 키를 코드나 커밋에 절대 넣지 마세요. 키는 Vercel 환경 변수에만 둡니다.
> 키가 없으면 사이트는 "친구가 진행" 방식으로만 동작해요.

## 로컬에서 실행

```bash
npm i -g vercel
vercel dev          # 처음 한 번은 vercel link, vercel env pull 로 키를 가져와요
```

## 알아 둘 점

- 기본 문제의 진상은 `index.html` 안에 들어 있어서, 페이지 소스를 열면 볼 수 있어요.
- 요청 제한은 서버 인스턴스별로 세는 간단한 방식이에요. 유료 키를 쓸 때는 제공사 콘솔에서 사용 한도를 꼭 걸어 두세요.

## 저작권

© blank1016926. All rights reserved.
코드는 공개되어 있어 볼 수 있지만, 허락 없이 복제·수정·재배포할 수 없어요.
