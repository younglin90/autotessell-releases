# AutoTessell 랜딩 사이트 (autotessell.younglinyoo.org)

2026-12-26에 라이브 사이트에서 복원한 정적 소스다. 이전에는 GitHub에 소스가 없었다.
복원 시점에 SEO/GEO/AEO 패치를 적용했다
(canonical, OG/Twitter 보완, SoftwareApplication+FAQPage JSON-LD, FAQ 섹션,
robots.txt, sitemap.xml, llms.txt).

실제 배포 대상은 Cloudflare Worker `autotessell-site`의 정적 자산이다
(Pages 프로젝트가 아니다). 커스텀 도메인 `autotessell.younglinyoo.org`는
대시보드에 이미 연결돼 있다.

## 구성

- `index.html` 랜딩 페이지 (인라인 CSS/JS)
- `img/` 아이콘, 앱 스크린샷, 격자 예제 SVG
- `fonts/` Big Shoulders, Martian Mono 가변 폰트
- `robots.txt`, `sitemap.xml`, `llms.txt`
- `demo/` 웹 데모 (noindex). 라이브에서 자산 전수를 복원해 함께 포함했다.
  `demo/data/`에는 예제 형상(naca0012, sphere)의 사전 계산 결과가 들어 있다.
  demo-api.js가 /api와 /health 요청을 이 데이터로 가로채 답하므로
  서버 API 없이 정적 자산만으로 동작한다.
- `wrangler.jsonc` Worker 배포 설정 (assets.directory ".")

## 배포

Workers Builds Git 연결 방식:

- 저장소: `younglin90/autotessell-releases`, 브랜치 `main`
- 루트 디렉터리: `site`
- 빌드 명령: 없음
- 배포 명령: `npx wrangler deploy`

로컬에서 직접 배포할 때도 같은 명령을 `site/` 안에서 실행한다.
demo/가 폴더 안에 포함돼 있으므로 별도 동반 배포는 필요 없다.

Workers Builds Git connection enabled 2026-12-26; pushes to `main` deploy automatically.
