# AutoTessell 랜딩 사이트 (autotessell.younglinyoo.org)

2026-12-26에 라이브 사이트에서 복원한 정적 랜딩 소스다. 이전에는 GitHub에 소스가 없어
Cloudflare Pages 직접 업로드로만 배포되고 있었다. 복원 시점에 SEO/GEO/AEO 패치를 적용했다
(canonical, OG/Twitter 보완, SoftwareApplication+FAQPage JSON-LD, FAQ 섹션,
robots.txt, sitemap.xml, llms.txt).

## 구성

- `index.html` 랜딩 페이지 (인라인 CSS/JS)
- `img/` 아이콘, 앱 스크린샷, 격자 예제 SVG
- `fonts/` Big Shoulders, Martian Mono 가변 폰트
- `robots.txt`, `sitemap.xml`, `llms.txt`
- `demo/` 웹 데모는 이 폴더에 없다. 소스는 Twinos 저장소 `apps/autotessell/web`에 있고
  배포 시 `demo/` 경로로 함께 올려야 한다 (noindex 앱).

## 배포

Cloudflare Pages 프로젝트에 이 폴더를 배포한다.

```bash
npx wrangler pages deploy site --project-name <프로젝트명>
```

또는 Cloudflare 대시보드에서 Pages 프로젝트에 폴더를 직접 업로드한다.
커스텀 도메인 `autotessell.younglinyoo.org`가 해당 Pages 프로젝트에 연결돼 있는지
대시보드에서 확인이 필요하다. demo/를 함께 배포하지 않으면 랜딩의 웹 데모 링크가 깨진다.

## GitHub Actions 자동 배포

현재 저장소에 Cloudflare secret이 없어 워크플로를 넣지 않았다. 자동 배포를 켜려면
저장소 Settings > Secrets and variables > Actions에 아래를 등록한 뒤 워크플로를 추가한다.

- `CLOUDFLARE_API_TOKEN` (Pages 편집 권한)
- `CLOUDFLARE_ACCOUNT_ID`
- Pages 프로젝트명 (변수 또는 워크플로에 직접)

단, demo/ 앱까지 함께 배포하려면 Twinos 저장소 소스를 가져오는 단계가 추가로 필요하다.
