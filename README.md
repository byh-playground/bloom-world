# 블룸 (Bloom)

BLOOM 프로젝트의 관리 범위와 공통 유지보수 과제를 정리하고, 세계관 위키와 게임 전시장을 운영합니다.

[세계관 위키 읽기](https://byh-playground.github.io/bloom-world/) · [게임 전시장 BLOOM PLAYGROUND](https://byh-playground.github.io/bloom-world/playground/) · [HTML 원본](index.html)

## 프로젝트 관리

[프로젝트 관리 화면](https://byh-playground.github.io/bloom-world/management/) · [운영 안내](management/README.md) · [대상과 등급](management/projects.json) · [공통 과제](management/initiatives/index.json)

기본 점검은 주력·상시·최근 그룹에 한정합니다. 다른 저장소는 관찰로 분류하며 각 게임의 구현·검증·배포는 해당 저장소에서 진행합니다. `node management/scripts/status.mjs --targets`로 범위를 확인하고, `node management/scripts/status.mjs`로 로컬 보고서를 만듭니다.

## 세계관과 전시장

공통 세계관의 기준은 `index.html` 한 곳에서 관리합니다. 최초 등록본은 제공된 HTML 원문을 그대로 보존했습니다.

[RALLY FRONTIER](https://github.com/byh-playground/rally-frontier)는 블룸의 문명 확장기를 다루는 작품입니다. 작품별 게임 규칙과 세부 설정은 각 게임 저장소에서 관리하고, 공통 설정은 이 위키를 참조합니다.

GitHub Pages는 `main` 브랜치의 루트(`/`)를 게시합니다. 변경은 작업 브랜치에서 검토해 `main`에 머지하며, 머지가 곧 공개 반영입니다.
