# BLOOM 프로젝트 관리

[월드 대시보드](https://byh-playground.github.io/bloom-world/) · [상세 보고서](https://byh-playground.github.io/bloom-world/management/) · [관리 대상](projects.json) · [공통 과제와 후속 작업](initiatives/index.json) · [보고서](reports/README.md)

## 대시보드와 관리 권한

[관리자 로그인](https://bloom-world-admin.byh-playground.workers.dev/login)으로 인증하면 같은 대시보드에 선택 상자와 등급 메뉴가 표시됩니다. 최초 설치는 [GitHub App 연결](../admin/SETUP.md)을 따릅니다. 현재 관리자는 World 저장소의 관리자이면서 등록한 GitHub 사용자 ID와 일치해야 합니다. 공개 화면에는 쓰기 권한이 없습니다.

공개 게임을 레거시로 전환할 때는 변경 검토에서 GitHub에 배포된 커밋을 확인합니다. 관리자 앱이 선택한 게임을 묶어 조회하고, 적용 전에 다시 확인합니다. 한 게임이라도 배포가 실패했거나 확인 중 버전이 바뀌면 전체 변경을 중단합니다. 선택한 등급을 유지한 채 배포를 다시 확인할 수 있습니다.

게임을 검색하고 한 개씩 등급을 바꾸거나 여러 항목에 같은 등급을 지정합니다. 적용 전 요약에서 영향을 확인하세요. 변경은 한 PR로 처리하며 World의 관리 검사가 성공해야 반영됩니다. 다른 변경이 먼저 병합되면 최신 설정을 다시 불러옵니다. 이력에서 선택한 변경을 되돌리면 새 검증 PR을 만듭니다. 이후 등급이 달라진 게임이 포함되면 덮어쓰지 않습니다. 이력 화면은 프로젝트 설정을 수정한 최근 100개 커밋 중 관리 도구가 만든 등급 변경을 표시합니다.

## 데이터 보관 원칙

관리자는 **저장소 관리 → 보관 정책**에서 기한, 검증과 정리 상태를 확인합니다. 조회로 정리를 실행하지 않습니다. 보관·집계·검증은 [GameKit 수집 서버](https://github.com/byh-playground/bloom-gamekit/tree/main/modules/metrics)가 담당합니다.

| 대상 | 원칙 |
| --- | --- |
| 세션 상세와 이벤트 묶음 | 첫 수신일이 끝나고 마지막 수신까지 만 90일이 지나면 하루 단위로 집계·대조하고 성공한 범위만 정리 |
| 경기 재생 본문 | 최대 30일. 용량이 부족하면 먼저 수신한 본문부터 조기 정리 |
| 경기 ID·결과·점수 | 기존 통계와 중복 방지를 위해 유지 |
| 확정 통계와 최소 키 | 게임·날짜·빌드·집계 대상별 장기 보존. 신규 회선과 늦은 재전송 판정 유지 |
| 운영 표본과 정리 이력 | 각각 91일과 90일 |

한 날짜에 늦게 수신한 묶음이나 아직 보관 중인 경기 본문이 있으면 해당 게임의 그날 전체를 미룹니다. 검증 실패 시 원본과 기존 통계를 유지하고 다시 시도합니다. 용량이 부족해도 세션과 이벤트의 기한을 앞당기지 않습니다.

## 게임 지표와 리플레이

[게임 지표](https://bloom-world-admin.byh-playground.workers.dev/metrics)는 월드 소유자 전용입니다. 게임과 기간, 빌드, 집계 대상을 선택합니다. 일반 플레이, 소유자, 개발 환경, 자동화 기록을 따로 봅니다. 회선 수는 사용자 수와 다릅니다. 날짜는 한국 시간의 세션 시작일로 구분합니다.

최근 90일은 기존 원본 통계를 봅니다. 이전 통계가 확정된 게임에만 기간 선택에 **일별 확정 통계**가 나타납니다. 날짜와 선택 버전을 지정하면 같은 지표를 하루 단위로 봅니다. 자료가 없는 날에는 기록 없음으로 표시합니다. 분류는 확정 당시 기준이며 단일 날짜의 재방문 회선 수는 정의상 0입니다. 확정일의 원본 이벤트 순서와 개별 속성은 남기지 않습니다.

리플레이는 무료 D1에 보관하며 서버가 수신한 시각부터 최대 30일만 조회할 수 있습니다. 90일 통계에서도 이전 재생 본문을 복원하지 않습니다. 용량이 부족하면 일찍 정리될 수 있습니다. 기간이 지난 경기의 본문은 자동으로 정리하고, 경기 결과와 세션 통계는 유지합니다. 최근 경기부터 20건씩 표시하며 선택한 한 건만 읽습니다. 재생 속도와 진행 막대, 이전·다음 명령으로 플레이를 확인합니다. 입력과 시드를 당시 버전으로 다시 계산하고 결과가 일치할 때만 경기 화면을 표시합니다. 같은 버전이라도 실행 환경 차이로 일치하지 않을 수 있습니다. 저장되지 않은 장면과 미완주 경기, 플레이어의 의도는 추정하지 않습니다. 내보낸 JSON은 공개 저장소나 이슈에 첨부하지 않습니다.

### 새 게임 연결

- [GameKit 지표](https://github.com/byh-playground/bloom-gamekit/tree/main/modules/metrics)의 `createGameMetrics`에 월드 프로젝트 ID와 제품 버전을 전달합니다. 실제 공개 플레이에서만 전송을 활성화합니다. 수집 서버 허용 목록과 등록 게임의 교집합이 자동으로 연결됩니다. 등급 변경만으로 수집을 시작하거나 기존 기록을 지우지 않습니다.
- 확정 입력을 기록하는 세션에 `SessionReplayRecorder`를 연결합니다. 시작과 종료에 같은 경기 ID를 사용합니다. 빌드별 입력 규약과 개인정보 제외, 저장 용량을 점검합니다. 리플레이가 없는 게임도 기존 집계를 볼 수 있습니다.
- [재생 연결 규격](replay.md)에 따라 게임에서 재생 모듈과 빌드 목록을 게시합니다. 월드는 게임 코드와 이전 빌드를 보관하지 않습니다.

## 저장소 관리

[관리자 대시보드](https://bloom-world-admin.byh-playground.workers.dev/)의 저장소 카드는 게임 지표 DB 한 곳을 표시합니다. 계정 전체 사용량과 구별합니다. 새로고침은 읽기만 수행합니다. 1 MB는 1,000,000바이트입니다.

- 실제 DB 사용량은 D1이 보고한 물리 크기입니다. 게임별 논리 용량은 세션 문자열, 이벤트, 경기 정보, 재생 본문과 일별 확정 통계 JSON을 UTF-8 바이트로 합산합니다. 공용 공간은 그 차이로 색인·참조·숫자·관리 표 등을 포함합니다. 연결된 신규 게임은 기록이 없어도 0으로 표시하고 과거 데이터가 남은 게임도 포함합니다.
- 정리 기록에는 기간 만료와 용량 확보를 구분합니다. 제거한 본문 크기와 전후에 측정한 실제 확보량은 다를 수 있습니다. 측정 실패는 0으로 표시하지 않습니다.
- 7일·30일 전 한국 시간 표본과 현재 크기를 비교합니다. 지난 7일 순증가율을 기준으로 남은 기간을 추정합니다. 표본이 부족하거나 증가하지 않으면 예측하지 않습니다. 일별 표본은 91일, 정리 이력은 90일 보관합니다.
- 정책은 [GameKit 수집 서버](https://github.com/byh-playground/bloom-gamekit/tree/main/modules/metrics/server)가 소유합니다. 저장소 용량 경고는 300 MB, 자동 정리는 400 MB, 신규 본문 저장 중단은 450 MB부터입니다. 정리 목표와 저장 재개 기준은 350 MB 이하입니다. 경기 결과와 통계는 유지합니다.

## 관리자 HTTP API

관리자 인증 후 같은 출처에서 호출합니다. 로그인과 콜백은 `/login`, `/callback`을 사용합니다. 응답 캐시는 허용하지 않습니다. 변경과 로그아웃에는 `X-Bloom-Admin: 1`과 같은 출처 검사가 적용됩니다.

| 메서드와 경로 | 용도 |
|---|---|
| GET /api/storage | 현재 총량, 공용 공간, 상태와 사유, 7·30일 증감과 예상 기간 |
| GET /api/storage/projects | 게임별 용량, 본문 수와 가장 오래된 기록 시각 |
| GET /api/storage/history | 한국 시간 일별 크기 표본 |
| GET /api/storage/retention | 현재 보관 기간, 용량 임계값과 일별 확정 상태 |
| GET /api/storage/cleanups | 최근 정리 이력 최대 50건 |
| GET /api/metrics | 월드 게임별 수집 허용 상태와 확정 통계의 날짜 범위 |
| GET /api/projects/{id}/metrics?day=YYYY-MM-DD | 한국 시간의 확정일 통계. build는 선택 가능하며 days와 동시 요청은 거절 |
| GET /api/projects/{id}/metrics | 기간과 빌드별 집계. days는 1~90, 기본 7, build는 선택 |
| GET /api/projects/{id}/replays | 기간, 빌드와 audience별 최신 목록. 다음 페이지는 cursor 사용 |
| GET /api/projects/{id}/replays/{matchId} | 선택한 게임의 경기 한 건 |
| GET /api/session · DELETE /api/session | 로그인 사용자 조회 · 세션 종료(204) |
| GET /api/projects · GET /api/projects/{id} | 목록과 상세 조회. 목록에 `?include=policy,initiatives,session`을 붙이면 대시보드 자료를 한 번에 읽습니다. |
| GET /api/lifecycle-policies · GET /api/initiatives | 등급 정책과 공통 과제 조회 |
| GET /api/deployments?ids=pinmori | 선택한 게임 배포 조회. 여러 저장소는 쉼표로 구분합니다. |
| GET /api/lifecycle-changes | 반영된 변경 이력과 복원 기준 커밋 조회 |
| POST /api/lifecycle-changes | 변경 또는 이력 복원 요청 생성 |
| GET /api/lifecycle-changes/{id} | PR 번호로 pending, merged, closed, failed, conflict 조회 |
| POST /webhooks/github | 서명한 GitHub workflow_run 완료 이벤트 수신 |

변경 요청은 UUID로 만든 `Idempotency-Key`를 포함합니다. JSON 본문에는 `baseRevision`과 `changes` 배열(각 원소는 `projectId`와 `lifecycle`) 또는 `baseRevision`과 `restoreRevision`을 보냅니다. 레거시 전환 검토 결과는 `deployments`에 포함합니다. 202 응답의 `Location`과 본문의 `id`, `status`, `url`로 상태를 확인합니다. 동일 사용자의 동일 키와 본문은 기존 요청을 반환하며 내용이 바뀌면 409로 거부합니다. 오류는 `application/problem+json` 형식입니다.

브라우저는 10초, 15초, 20초 후부터 30초 간격으로 GET만 수행합니다. 탭을 숨기면 중단하고 다시 표시하면 즉시 확인합니다. 요청별 3분 이후에는 수동으로 한 번씩 확인할 수 있습니다. 병합은 웹훅이 담당합니다. 검증에 실패하면 해당 PR의 검사 결과와 기준 커밋을 확인합니다.

## 공통 작업 범위

대상은 [프로젝트 목록](projects.json)과 [정책](policies.json)을 [공통 선택기](policy.mjs)로 계산합니다. 최신 main에서 작업 시작 전과 병합 직전에 확인합니다. 기본 등급은 미분류입니다. 개별 지정 작업은 해당 요청에 한정합니다. 등급 변경은 게임 배포, 서버, 커뮤니티 등록, GitHub 저장소 보관을 변경하지 않습니다.

| 구분 | 공통 변경 | 정기 검사 |
|---|---|---|
| 주력 | 관련 기능·업데이트·회귀 대상 | 공개 배포 6시간, QA 대상 매일 |
| 유지보수 | 영향이 확인된 저장소만, 신규 기능은 직접 지정 | 공개 배포 매일, QA 대상 주간 |
| 보류·미분류 | 제외 | 제외 |
| 레거시 | 제외, 전환 시 공개 중인 배포 커밋 기록 | 공개 중일 때만 주 1회 가용성 |
| 공통 기반 | 게임 자동 변경과 분리 | 상세 관리 보고서에 포함 |

가용성 일정은 Reference의 기존 배포 점검에서 사용합니다. QA는 대상 선정을 지원하며 별도 버그 탐지나 자동 수정 작업을 만들지 않습니다. 개별 PR과 배포의 필수 검사는 등급과 관계없이 실행합니다. 보류·레거시에서 개발을 재개하면 상세 정보에 재개 점검 표시가 붙습니다. 버전과 기존 후속 작업을 검토한 뒤 설정 PR에서 `reviewRequired`를 제거합니다.

## 새 채팅과 자동 작업

등급과 이력은 공개 Git에 보관합니다. AI는 읽기 전용으로 대상을 확인하며 관리자 세션이나 쓰기 토큰이 필요하지 않습니다. 대시보드 변경은 본인 인증을 거친 Worker가 처리합니다. 공개 파일에 비공개 자료나 토큰을 넣지 마세요.

새 채팅에서 일괄 작업을 할 때 아래 명령으로 원격 main의 한 커밋에 고정된 설정을 읽습니다. `--live`는 기존 검증과 대상 선정을 거쳐 JSON으로 기준 커밋과 대상만 출력합니다. 로컬의 예전 등급표는 사용하지 않습니다. `--repo`는 영향이 확인된 모든 후보에 반복 지정합니다. 병합 전 같은 요청에 `--expect`와 최초 SHA를 추가합니다. 커밋이 달라졌으면 다시 선정해 제외 대상 작업을 중단합니다. 네트워크나 검증 실패는 중단, 빈 배열은 정상 0건입니다.

```sh
node management/scripts/status.mjs --live --targets --operation update
node management/scripts/status.mjs --live --targets --operation sdk --repo pinmori
```

## CLI

```sh
node management/scripts/status.mjs --check
node management/scripts/status.mjs --targets --operation update
node management/scripts/status.mjs --targets --operation sdk --repo pinmori --repo bloom-soulmori
node management/scripts/status.mjs --targets --operation qa
node management/scripts/status.mjs --initiative relay
node management/scripts/status.mjs
```

`--repo`는 영향이 있는 전체 집합을 전달하는 필터입니다. 등록되지 않은 이름을 넣거나 설정 검증이 실패하면 중단합니다. 정상 출력이 비어 있으면 대상은 0개입니다. 기본 보고서는 주력·유지보수와 공통 기반만 조회합니다. `--all`은 사용자가 요청한 전수 조회 전용입니다. 설정과 대상 검사는 Node.js 26만 사용하고 실제 보고서에는 GitHub CLI 인증이 필요합니다. 로컬 보고서는 관리 저장소에 게시하지 않습니다.

## 신규 게임과 운영

조직의 공개 게임 저장소에 실제 [매니페스트](../playground/MANIFEST.md)를 기본 브랜치에 올립니다. 관리자 앱 연결 후 Worker가 매일 08:13 KST에 새 후보를 읽고 미분류 등록 PR을 생성합니다. 후보가 많으면 하루 최대 24개씩 순환합니다. 등록 후 첫 게시 워크플로를 다시 실행합니다. 직접 등록할 때도 `projects.json`에 미분류로 추가합니다. 과제, 상시 검사, 완료 이력과 후속 조치는 [관리 설정](initiatives/index.json)에서 관리합니다. 공개 화면의 최근 업데이트는 GitHub 푸시 날짜이고 등록은 광장 지도 기준입니다. 공개 조회 제한이 발생하면 CLI 보고서를 사용하세요.

## 진행 과제, 완료 이력과 상시 검사

[관리 설정](initiatives/index.json)의 `initiatives`에는 진행 중인 일회성 과제만 둡니다. 완료하면 해당 항목을 빼고 `history`에 ID, 이름, 완료일, 당시 대상 목록과 검증 링크를 남깁니다. 이후 등급 변경이나 위반이 있어도 완료 당시의 기록을 유지합니다. `followUps`는 별도 후속 작업입니다.

지속적으로 확인할 규칙은 `checks`에 둡니다. `managed`는 현재 주력·유지보수와 공통 기반 전체에 적용합니다. 저장소를 명시한 규칙은 해당 목록과 현재 관리 대상의 교집합만 확인합니다. 대시보드를 열거나 새로고침하면 공개 기본 브랜치를 직접 검사합니다. 위반은 첫 화면에 나타나며 다음 검사에서 해소되면 사라집니다. 캐시된 본문과 목록이 다르면 지정된 Git 객체를 한 번 더 확인합니다. 접근 실패, 한도 초과, 최종 리비전 불일치는 확인 불가로 표시합니다.

[예약 검사](../.github/workflows/compliance.yml)는 매일 08:37 KST에 같은 규칙을 읽기 전용으로 실행합니다. 수동 실행도 가능합니다. 공유 실행기의 익명 조회 제한을 피하기 위해 GitHub API에는 해당 실행에서만 유효한 읽기 전용 토큰을 사용합니다. 공개 페이지와 원문 CDN에는 토큰을 보내지 않습니다. 위반이나 확인 불가가 있으면 해당 실행이 실패하고 결과를 실행 로그에 남깁니다. 검사 중 프로젝트 설정이나 완료 이력을 변경하지 않습니다. `node management/scripts/audit.mjs`는 최신 World main에서 실행하세요.

## 판정 기준

- 기본 CI는 기본 브랜치 최신 커밋의 GitHub 검사 상태다. PR 검사는 PR 최신 커밋에서 별도로 읽는다. CI 성공만으로 운영 배포를 확정하지 않는다.
- `node26`은 직접 호출하는 setup-node 단계의 `node-version: 26`과 `check-latest: true`를 확인한다. `relay`는 공통 Worker 워크플로의 호출 여부를 확인한다. 변수·행렬·다른 래퍼를 통해 간접 지정한 설정은 직접 확인이 필요할 수 있다.
- 상세 보고서의 ‘대상’은 조회 전의 적용 범위다. GitHub 현황 조회를 누르면 실제 판정으로 바뀐다. 로컬 보고서의 ‘설정됨’과 ‘연결됨’은 소스에 설정이 존재한다는 뜻이다. 배포 버전, 공개 URL, 사용자 시나리오와 실제 적용 여부는 각 게임에서 검증한다.
