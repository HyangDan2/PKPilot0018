# Statelia v1.0.0 — 배포 기록 (FIX-05 1~7단계 실행 결과)

문서: `docs/STATELIA_V1_0_0_DEPLOYMENT_RECORD.md`
작업지시: `RELEASE ORDER — STATELIA v1.0.0` (PO Decision: GO)
근거 절차: `docs/STATELIA_DEPLOYMENT_SEQUENCE.md` (FIX-05)
실행일: 2026-11-28 (Asia/Seoul) · 상태 **RELEASED**

---

## 0. 결과

| 항목 | 값 |
| --- | --- |
| 제품 | Statelia v1.0.0 (Sigrdrifa Engine v1.0) |
| PKPilot0018 `main` 머지 | `905b50b` — `feat/statelia-branding` 을 fast-forward (히스토리 보존, 강제 push 없음) |
| PKPilot0018 `main` 최종 tip | `c53b816` — 릴리스 산출물 재빌드 커밋 |
| 빌드 기준 코드 SHA | `9c267ff` — `build-info.json` · `VERSION.txt` · About의 Commit SHA |
| Release tag | `v1.0.0` → `c53b816` |
| Release URL | https://github.com/HyangDan2/PKPilot0018/releases/tag/v1.0.0 |
| 운영 URL (제품) | https://hyangdan2.github.io/PKPilot0018/ |
| ApplicationHub `main` 머지 | `a7519d9` — `feat/statelia-branding` 을 fast-forward |
| 운영 URL (허브) | https://hyangdan2.github.io/ApplicationHub/ |
| Portable 다운로드 | https://github.com/HyangDan2/PKPilot0018/releases/download/v1.0.0/Statelia-v1.0.0-Portable.zip |

---

## 1. 1단계 — PKPilot0018 `main` 병합

    $ git push origin feat/statelia-branding:main
      42d5df1..905b50b  feat/statelia-branding -> main

**게이트 결과: 첫 CI에서 회귀 1건 실패 → 수정 후 통과.**

| 실행 | 커밋 | build | browser-regression | deploy |
| --- | --- | --- | --- | --- |
| 최초 머지 | `905b50b` | success | **failure** (Stage 3 · 174/176) | skipped |
| 수정 | `9c267ff` | success | success (176/176) | success |
| 산출물 재빌드 | `c53b816` | success | success | success |

**발견·수정한 결함 (브랜드 개편의 부작용):** 제품명이 `HD2Lab Sigrún` → `Statelia` 로
바뀌면서 개발사 이름이 `APP_NAME` 에서 `BRAND_NAME` 으로 옮겨 갔고, 헤더 마크(개발사의
듀얼 스큐 마크)의 접근성 이름이 `Statelia — Statistical Engineering Suite` 로 줄어
개발사가 사라졌다. Stage 3 회귀 검사(`the brand keeps its accessible name`, 2건)가 이를
잡았다. `src/components/Header.tsx` 에 `brandLabel()` 을 두어
`Statelia — HD2Lab Statistical Engineering Suite` (문서 제목과 같은 락업)로 되돌리고
About 배너도 같은 함수를 쓰게 했다 — `9c267ff`.

되돌리기 대신 앞으로 고친 이유: 지시가 `main` 강제 push 를 금지하므로(`--force-with-lease`
롤백도 강제 push 다) 게이트 실패는 정상 커밋으로 교정하고 CI를 다시 통과시키는 방식이
유일하게 허용된 경로다.

---

## 2. 2단계 — Final Release Gate

`SOURCE_DATE_EPOCH=$(git log -1 --format=%ct 9c267ff)` = `1795868348` (2026-11-28T12:19:08Z).

| 게이트 | 결과 |
| --- | --- |
| `RELEASE_ID=v1.0.0 node tools/release.mjs check` | **PASS** — 공개 `CONTACT_EMAIL` = `hyperdimensionaldesignlab@gmail.com`, 사내 edition = `''` |
| `RELEASE_ID=v1.0.0 node tools/release.mjs build` | **PASS** — `release/v1.0.0/` 11 파일, 3종 산출물 이름 정상 |
| `RELEASE_ID=v1.0.0 node tools/release.mjs verify --repro` | **PASS** · 11 files · portable HTML 바이트 동일 |
| brand sweep (verify 내장) | 릴리스 텍스트·포터블 페이지에 이전 제품명 0건 |
| `build-info.json` | `commit 9c267ff`, `artifacts` 3종 = 실제 파일명 |
| `SHA256SUMS.txt` | 전 파일 해시 일치 |

산출물 (게시된 자산과 동일):

| 파일 | 바이트 | SHA256 |
| --- | ---: | --- |
| `Statelia-v1.0.0.html` | 2,649,054 | `f3aaa777ccc29f5087634dc3b4e774dd5be783218505f87d6e3ae44b3119bbc3` |
| `Statelia-v1.0.0-Portable.zip` | 1,252,280 | `fd8fe5bc17524479f1ee21b9557be31afad9c5bcc7fc03760d43a607072dcb6e` |
| `Statelia-v1.0.0-Web.zip` | 2,623,398 | `1fd953e0f466976eeab7165a9317abdc7b8c3582d5258791a88c8332b8f100bc` |
| `build-info.json` | 954 | `3fce1a76cde5366028ab25171f69f805166711559a2447ef12cedecea564f50b` |
| `VERSION.txt` | 184 | `c99ba809b23f8d7a5c7914fe9dc56f5b0326333f11fc38b765e8050ab36c3613` |

`release/v1.0.0/` 변경분은 `c53b816` 으로 `main` 에 커밋했다.

---

## 3. 3단계 — Release 게시와 Pages

- Release: `v1.0.0` → `c53b816`, 자산 **11개** 업로드(3종 산출물 + `SHA256SUMS.txt` +
  `build-info.json` + `LICENSES.txt` + `README-EN/KO` + `RELEASE_NOTES.md` +
  `KNOWN_LIMITATIONS.md` + `VERSION.txt`), 본문 = `RELEASE_NOTES.md`.
- 태그 push 로 `Release candidate (tag)` 워크플로가 실행됐다(§5).
- 자산을 실제로 내려받아 검증: `sha256sum -c SHA256SUMS.txt` → **10/10 OK**
  (받은 폴더: `/workspace/downloads/statelia-v1.0.0/`).
- 다운로드 주소: `302 → release-assets.githubusercontent.com` → `200`,
  `content-disposition: attachment; filename=Statelia-v1.0.0-Portable.zip`,
  `content-length: 1252280`.
- Portable ZIP 내부 `statelia-portable/statelia-portable.html` 의 SHA256 이
  `Statelia-v1.0.0.html` 과 **동일**(`f3aaa777…`), 내부 `build-info.json` = `commit 9c267ff`.
- `main` Pages 배포: `c53b816` 에서 success — https://hyangdan2.github.io/PKPilot0018/
  응답 200, `<title>Statelia — HD2Lab Statistical Engineering Suite`.

---

## 4. 4단계 — 운영 Live Smoke Test

브라우저: Playwright Chromium(로컬, `CHROME_LIBS=/workspace/tmp/pwlibs`).
스크립트: `/workspace/qa/statelia-release/live-smoke.cjs`.

| 검사 | 결과 |
| --- | --- |
| HTTP 200 · 문서 제목 | **PASS** — `Statelia — HD2Lab Statistical Engineering Suite` |
| 스플래시 | **PASS** — `data-phase=showing`, `data-art=official` (공식 아트워크) |
| 헤더 마크 접근성 이름 | **PASS** — `Statelia — HD2Lab Statistical Engineering Suite` |
| About | **PASS** — `Statelia v1.0.0`, `Sigrdrifa Engine v1.0`, 이전 제품명 0건 |
| About 연락처/홈페이지 | **PASS** — `mailto:hyperdimensionaldesignlab@gmail.com`, `https://hyangdan2.github.io/` |
| 파비콘 · 매니페스트 | **PASS** — `200 image/vnd.microsoft.icon`, manifest `Statelia — …` |
| 구 빌드 프로젝트 호환 | **PASS** — `tools/fixtures/guard-original.sigrun.json`(`app: HD2Lab Sigrún`) → 29행·시트명 표시 |
| 콘솔/페이지/요청 실패 | **PASS** — 0건 |
| 모바일 390×844 | **PASS** — 가로 넘침 0px, 오류 0건, About 정상 |
| **합계** | **19/19 PASS** |

릴리스 자산 기준 검사:

| 검사 | 결과 |
| --- | --- |
| `PORTABLE=<릴리스 html> node tools/e2e_portable_offline.cjs` | **63/63 PASS** |
| `PORTABLE=<ZIP에서 푼 html> node tools/e2e_portable_offline.cjs` | **63/63 PASS** |
| `node tools/qa_network_audit.cjs` | **13/13 PASS** (자기 origin 밖 요청 0건) |
| `node /workspace/qa/brand-fix/shots.cjs <릴리스 html>` | **10/10 PASS** (About 라이트·다크·mailto·홈페이지·이전 이름 0건) |

스크린샷 (`/workspace/qa/statelia-release/live/`):

- `live-splash-desktop-1440x900.png` — 공식 아트워크 스플래시(`Statelia v1.0.0 | Developed by HD²Lab`)
- `live-workspace-desktop-1440x900.png`
- `live-about-desktop-1440x900.png` — About: `Statelia v1.0.0`, `Powered by Sigrdrifa Engine v1.0`, Commit `c53b816`
- `live-legacy-project.png` — 구 빌드 프로젝트 복원
- `live-splash-mobile-390x844.png`, `live-workspace-mobile-390x844.png`, `live-about-mobile-390x844.png`

---

## 5. 5·6단계 — ApplicationHub Stable 전환과 배포

`data/apps.json` 의 `statelia`:

    "releaseState": "stable",
    "releaseNote": "v1.0.0 is published — the portable build downloads from the release.",
    "releaseUrl": "https://github.com/HyangDan2/PKPilot0018/releases/tag/v1.0.0",
    "downloadUrl": "https://github.com/HyangDan2/PKPilot0018/releases/download/v1.0.0/Statelia-v1.0.0-Portable.zip"

- `schema/apps.schema.json` 에 선택 필드 `releaseUrl`·`downloadUrl` 추가,
  `scripts/validate-catalog.mjs` 가 두 값의 안전성(`https`, 자격증명 없음)을 검사.
- `js/app.js`: 두 값이 있을 때만 `.card-actions` 행을 카드 **옆에** 그린다(`.card-shell`
  래퍼). 카드는 여전히 하나의 `<a>` 이므로 중첩 링크가 없다. 값이 없는 11개 카드는
  이전과 같은 마크업으로 그리드에 바로 붙는다.
- 검증: `npm run validate` PASS(12 apps/12 published) · `npm test` **10/10** ·
  `npm run build` PASS · `npx playwright test` **22/22** (중첩 링크 0, 12개 카드,
  좌우 넘침 0 검사 포함).
- 커밋 `a7519d9` → `main` fast-forward 머지, CI(`Verify and deploy EduHub`) success,
  Pages deploy success.

---

## 6. 7단계 — 허브에서 끝까지

스크립트: `/workspace/qa/statelia-release/live-hub.cjs` — **13/13 PASS**

| 검사 | 결과 |
| --- | --- |
| 허브 HTTP 200 · 카드 12개 | **PASS** |
| Statelia 카드 | **PASS** — `v1.0.0 is published …`, `Preview build` 없음, 엔진 표기 |
| 카드 = 하나의 링크 · 중첩 링크 0 | **PASS** |
| `Release notes` → 태그 | **PASS** |
| `Portable download` | **PASS** — 내려받은 ZIP 1,252,280 bytes, SHA256 `fd8fe5bc…` = 게시 자산 |
| `OPEN APP` | **PASS** — https://hyangdan2.github.io/PKPilot0018/ · 제목 Statelia |
| 모바일 390×844 | **PASS** — 넘침 0px, 오류 0건 |
| 콘솔/페이지 오류 | **PASS** — 0건 |

스크린샷: `/workspace/qa/statelia-release/live/live-hub-desktop-1440x900.png`,
`live-hub-card-statelia.png`, `live-hub-mobile-390x844.png`
(허브 저장소 증적: `docs/evidence/hub-card-statelia.png`, `docs/evidence/apphub-desktop.png`).

---

## 7. 잔존 위험 · 알려진 제한

| # | 항목 | 상태 |
| --- | --- | --- |
| 1 | `.github/workflows/deploy.yml` 의 `name: Deploy Sigrún to GitHub Pages` | **남음** — GitHub App `workflows` 권한이 없어 이 한 줄을 push 할 수 없다. Actions 화면의 이름만 이전 브랜드다(사용자 화면·문서·산출물 0건). 해결: 연결에서 Actions/워크플로 쓰기 허용 후 한 줄 커밋, 또는 GitHub 웹에서 직접 수정 |
| 2 | 6대 허브(Web-HQ·Apps·Play·Tech·Diary·Info) 상단 내비의 `Statelia` 항목 | **미충족 — 이번 작업 범위 밖.** 현재 허브 카탈로그(ApplicationHub)만 Statelia를 싣고 있고, Web-HQ·GameHub·TechnicalHub·diary·InformationHub의 `index.html` 내비(데스크톱 드롭다운 + 모바일 드로어, 각 2줄)에는 `PKPilot0015 FrameBuilder` 다음 항목이 없다. 지시서의 대상 저장소가 두 곳이어서 이번에 고치지 않았다 — 후속 작업 1건으로 처리 권장 |
| 3 | 태그와 빌드 SHA | 태그 `v1.0.0` = `c53b816`(산출물 커밋), `build-info.commit` = `9c267ff`(부모). 산출물이 자기 커밋 SHA를 담을 수 없어 생기는 구조이고, `verify` 가 "빌드 입력 동일"을 검사해 통과한다. 태그 트리의 `release/v1.0.0/` 는 게시 자산과 바이트 동일 |
| 4 | OG 카드 | 확인 — `https://hyangdan2.github.io/PKPilot0018/branding/statelia-og.webp` → 200 `image/webp`, 157,670 bytes |
| 5 | `docs/audit` CSV 컬럼명 `Sigrún Feature` | 남음 — 감사 데이터를 다시 만들 때 함께 바꾸는 편이 좋다(과거 증적) |
| 6 | `release/v1.0.0-rc.1/` | 보존 — 과거 RC 증적 |
| 7 | 구 명칭 호환 | 의도적 유지 — `sigrun-project` 포맷, `.sigrun.json`, 저장 키, 사내 `Sigrún Enterprise` 에디션, 테스트 fixture |

---

## 8. 종료 선언

Phase 3(최종 안정화)와 WO-BRAND-001(Statelia 브랜딩·허브 연동)을 위 결과로 **종결**한다.
제품은 `RELEASED` 상태이며, 이후 변경은 새 버전(Phase 4 백로그)으로 다룬다.
