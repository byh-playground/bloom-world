# BLOOM World 작업 지침

작업 전에 [BLOOM Reference AGENTS.md](https://raw.githubusercontent.com/byh-playground/bloom-reference/main/AGENTS.md)를 받아 전부 읽고 규칙 줄을 따른다. 상세는 해당 줄의 링크에서 확인한다. 규칙 적용·위반은 ID로 보고한다.

## 원본과 담당 범위

- `bloom-world`는 조직의 프로젝트 분류·공통 과제·후속 조치와 세계관을 관리한다. 첫 화면은 `index.html` 대시보드, 상세 보고서는 `management/`, 세계관은 `wiki/index.html`이다. 관리 대상과 과제를 화면에 복제하지 않고 관리 설정에서 읽는다.
- 게임 노출과 실행은 `bloom-community`가 맡는다. 커뮤니티 등록 여부는 유지보수 등급을 바꾸지 않는다. 기존 `playground/` 주소는 커뮤니티로 연결한다. 게임 저장소의 검증이 참조하는 `playground/MANIFEST.md`와 `playground/bloom-game.schema.json` 경로를 유지한다.
- 개발 규칙과 공통 배포 워크플로는 `bloom-reference`, 재사용 모듈과 적용 예제는 `bloom-gamekit`이 소유한다. 게임 코드·기획·버전·배포 설정·검증은 각 게임 저장소의 지침과 원본을 따른다.
- 조직 관리 작업은 [운영 안내](management/README.md), [관리 대상](management/projects.json), [공통 과제](management/initiatives/index.json)를 먼저 읽는다. 한 게임의 변경 요청은 해당 저장소에만 적용한다.

## 새 채팅 시작

일괄 작업은 로컬 체크아웃이 최신이라고 가정하지 않는다. 아래 검증과 대상 선정을 한 번에 수행하는 `node management/scripts/status.mjs --live --targets --operation 작업`을 사용한다. 결과의 SHA와 대상만 기록하고 병합 직전 같은 명령에 `--expect 최초SHA`를 붙인다. 실패하면 멈추고, 기준이 바뀌면 범위를 새로 계산한다. 등급표와 이력은 공개 읽기, 관리자 변경은 소유자 로그인으로 제한한다.

## 조직 작업 순서

1. PM-017에 따라 개별 저장소를 조사하기 전과 병합 직전에 최신 World main에서 `node management/scripts/status.mjs --check`, 이어서 `node management/scripts/status.mjs --targets --operation 작업`을 실행한다. 업데이트·모듈 적용·SDK·기능·리팩터링·버그 검사·회귀·가용성의 명령은 각각 `update`, `modules`, `sdk`, `feature`, `refactor`, `qa`, `regression`, `availability`다.
2. 유지보수 게임은 변경 영향이 입증된 저장소로 한정한다. 영향이 있는 저장소 전체를 `--repo 이름` 반복으로 전달한다. 명시한 집합과 정책의 교집합만 허용한다. 사용자가 직접 지정한 프로젝트는 그 요청에만 예외로 처리한다. 미분류·보류·레거시 게임과 별도 공통 기반은 자동 게임 수정에서 제외한다.
3. 최신 설정 조회나 검증이 실패하면 작업을 중지한다. 결과가 비어 있으면 0건으로 끝낸다. `--all`은 명시적 전수 조회 전용이다. 신규 게임은 미분류로만 등록한다. 등급 변경은 게임 게시·서버·저장소 보관을 변경하지 않는다.
4. 실행 전 대상·기준 커밋·예외·검증 방법을 기록한다. 각 저장소의 AGENTS.md, 변경 사항과 열린 PR을 확인한다. 독립 작업은 저장소별 담당을 나눠 병렬로 진행한다. 공통 구현이 필요하면 원본에서 먼저 검증한 뒤 소비 저장소에서 검증한 버전을 참조한다.
5. 성공한 저장소는 해당 저장소의 병합·배포 규칙에 따라 개별 완료한다. 실패한 저장소의 검사를 생략하거나 성공으로 표시하지 않는다. 기본 범위 밖 저장소의 실패는 기본 작업을 막지 않는다. 실제 의존성이 있는 경우만 차단 사유와 영향을 기록한다.
6. 결과는 건별로 대상, 적용 여부, PR·커밋, 검사, 배포 확인, 남은 조치로 나눈다. 설정 확인·검사 통과·머지·운영 배포를 구분한다. 일회성 과제 완료 시 관리 설정의 history에 당시 대상과 검증 링크를 남기고 진행 목록에서 제외한다. 상시 검사는 checks에 유지하며 위반 시 완료 이력을 변경하지 않는다. 지속할 공개 후속 항목은 followUps에 기록하고, 비공개 결과와 일회성 자료는 무시되는 `management/reports/`에 둔다.

## 저장소 운영

- `byh-playground/bloom-world`의 통합 브랜치는 `main`이며 작업 브랜치 접두사는 `codex/`다. 한국어 커밋과 문서를 사용한다(PM-007).
- 검증을 마친 PR은 별도 승인을 묻지 않고 `main`에 머지한다(PM-006). GitHub Pages가 `main` 루트를 공개한다. 별도 release 브랜치 승격 절차는 없다. Stable은 검증·승인한 커밋에 불변 태그로 명시 승격할 때만 만든다(PM-005).
- 관리 설정을 변경하면 `node management/scripts/status.mjs --check`와 `--targets`를 실행하고, 조회·화면을 바꾸면 실제 보고서와 해당 화면을 확인한다. 미실행 범위는 PR에 남긴다(PM-010).
- 인증은 기존 GitHub CLI 세션과 조직 시크릿을 사용한다. 토큰·비공개 저장소 정보·수집한 내부 보고서를 공개 파일이나 PR에 넣지 않는다. 개별 게임에서 조직 전수조사를 자동으로 시작하지 않는다.
