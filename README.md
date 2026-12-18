# 수평적 사고 퍼즐 게임 (바다거북 수프)

이상한 이야기 뒤에 숨은 진짜 사연을 **예 / 아니오 질문**만으로 맞히는 추리 게임 사이트예요.

- 기본 문제 11개 (원조 "바다거북 수프" 포함, 어두운 문제는 시작 전 경고)
- **AI가 진행**: Claude가 질문을 "예 / 아니오 / 상관없음 / 부분적으로 맞아요"로 판정하고, 정답 추측도 채점해요
- **친구가 진행**: 진행자가 진상을 몰래 보고 버튼으로 답해요 (AI 없이도 동작)
- 힌트, 포기하고 정답 보기, 내 문제 만들기 (브라우저에 저장)

## 구조

```
index.html      게임 화면 (HTML/CSS/JS 한 파일)
api/judge.js    AI 진행자 서버 함수 — Claude API를 호출 (키는 서버에만 있음)
package.json
```

## Vercel에 배포하기

1. [console.anthropic.com](https://console.anthropic.com)에서 **API 키**를 만들어요.
   - 결제 설정에서 **월 사용 한도(Spend limit)** 를 꼭 걸어 두세요. 사이트를 공개하면 누구나 AI 판정을 쓸 수 있어요.
2. [vercel.com](https://vercel.com)에 GitHub 계정으로 로그인 → **Add New → Project** → 이 저장소를 **Import**.
3. 배포 설정의 **Environment Variables**에 추가:

   | 이름 | 값 |
   | --- | --- |
   | `ANTHROPIC_API_KEY` | 1번에서 만든 키 |
   | `ANTHROPIC_MODEL` (선택) | 기본값 `claude-haiku-5-5` |
   | `RATE_LIMIT_PER_MINUTE` (선택) | IP당 분당 요청 수, 기본값 `20` |

4. **Deploy**를 누르면 끝. 이후 `main`에 올리는 변경은 자동으로 다시 배포돼요.

> API 키를 코드나 커밋에 절대 넣지 마세요. 키는 Vercel 환경 변수에만 둡니다.
> 키가 없으면 사이트는 "친구가 진행" 방식으로만 동작해요.

## 로컬에서 실행

```bash
npm i -g vercel
vercel dev          # 처음 한 번은 vercel link, vercel env pull 로 키를 가져와요
```

## 알아 둘 점

- 기본 문제의 진상은 `index.html` 안에 들어 있어서, 페이지 소스를 열면 볼 수 있어요.
- 요청 제한은 서버 인스턴스별로 세는 간단한 방식이에요. 비용 보호는 Anthropic 콘솔의 사용 한도로 하세요.

## 저작권

© blank1016926. All rights reserved.
코드는 공개되어 있어 볼 수 있지만, 허락 없이 복제·수정·재배포할 수 없어요.
