# BLOOM World

[월드 대시보드](https://byh-playground.github.io/bloom-world/)에서 현재 관리하는 프로젝트, 공통 과제와 후속 작업을 확인합니다. 게임은 [블룸 커뮤니티](https://byh-playground.github.io/bloom-community/)에서 엽니다.

## 프로젝트 관리

- [상세 보고서](https://byh-playground.github.io/bloom-world/management/)에서 GitHub 공개 정보를 조회합니다. 권한이 필요한 점검은 로컬에서 `node management/scripts/status.mjs`를 실행합니다.
- [관리 대상과 등급](management/projects.json)은 공통 유지보수의 기준입니다. 작업 전에 `node management/scripts/status.mjs --targets`로 대상을 확인합니다. 게임이 미분류·보류·레거시인 경우 자동 업데이트에서 제외합니다. [관리자 연결](admin/SETUP.md) 후 대시보드에서 등급을 변경합니다.
- [공통 과제와 후속 작업](management/initiatives/index.json)은 과제별 범위와 다음 조치의 원본입니다. 수정 방법은 [운영 안내](management/README.md)를 참고하세요.

## 세계관과 게임

[세계관 위키](https://byh-playground.github.io/bloom-world/wiki/)에서 블룸의 역사와 세계 설정을 읽을 수 있습니다. [위키 원본](wiki/index.html)에 공통 설정을 기록하고, 작품별 규칙과 세부 설정은 각 게임 저장소에서 관리합니다.

기존 전시장 주소는 커뮤니티로 연결됩니다. [게임 정보 스키마](playground/bloom-game.schema.json)는 이를 참조하는 게임의 배포 검사를 위해 현재 주소를 유지합니다.

## 게시

GitHub Pages는 `main` 브랜치 루트를 게시합니다. 변경은 작업 브랜치의 PR에서 검증한 뒤 병합합니다. 로컬에서 확인할 때는 저장소 루트에서 `python -m http.server 8000 --bind 127.0.0.1`을 실행하고 [대시보드](http://127.0.0.1:8000/)를 엽니다.
