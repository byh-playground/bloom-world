# BLOOM World 관리자 앱 최초 연결

조직 소유자가 최초 한 번만 수행합니다. 게임 저장소나 조직 전체에 설치할 필요가 없습니다.

1. Node.js 26과 npm을 설치한 컴퓨터에서 `npx --yes wrangler@4.171.0 whoami`로 Cloudflare 계정을 확인합니다. 사전에 `bloom-world-admin` Worker를 배포하고 [상태 확인](https://bloom-world-admin.byh-playground.workers.dev/health)에서 `ok`가 참이고 `configured`가 거짓인지 확인합니다.
2. 저장소 루트에서 `node admin/setup.mjs`를 실행합니다. 표시되는 주소는 이 컴퓨터에서만 사용하며 1시간 뒤 닫힙니다. 브라우저에서 주소를 열고 등록을 클릭합니다. 작업이 끝날 때까지 터미널을 유지합니다.
3. GitHub에서 `byh-playground` 조직의 비공개 앱 생성을 승인합니다. 앱은 World 설정 파일과 변경 PR에 쓰기, Actions와 검사 결과에 읽기 권한이 필요합니다. 구독하는 이벤트는 `workflow_run`입니다.
4. GitHub가 생성한 키는 로컬 설치 도구가 받아 Wrangler의 표준 입력으로 전달합니다. 자동으로 열린 GitHub 설치 화면에서 **Only select repositories**를 선택하고 **byh-playground/bloom-world**만 지정해 설치합니다.
5. [관리자 로그인](https://bloom-world-admin.byh-playground.workers.dev/login)을 승인합니다. 대시보드에서 현재 로그인 계정과 프로젝트 목록을 확인합니다. 설치 자체로 게임 등급은 변경되지 않습니다.

## 배포 확인

Cloudflare의 `bloom-metrics`에 GameKit 0.75.0 이상의 `MetricsReader` 진입점이 필요합니다. World는 서비스 바인딩으로만 집계와 리플레이를 읽습니다. World에 수집 DB나 조회 키를 복제하지 않습니다.

관리자 화면 빌드에는 형제 폴더의 `bloom-takraw`와 `bloom-gamekit` 전체 Git 이력(게임킷 dist 포함), GameKit 고정 npm 의존성이 필요합니다. 위치는 `TAKRAW_REPO`, `GAMEKIT_REPO`로 지정할 수 있습니다. `node admin/stage.mjs --verify`로 지원 버전별 재현을 점검합니다. `--check`는 게임 저장소 없이 실행하는 관리 설정 CI 전용입니다.

저장소 루트에서 `node admin/stage.mjs` 실행 후 `npx --yes wrangler@4.171.0 deploy --config admin/wrangler.jsonc`로 게시합니다. GitHub 요청은 리디렉션을 거부하므로 `fetch_redirect_error` 호환 설정이 필요합니다. 공개 관리 화면과 Worker의 정적 파일을 함께 갱신합니다. 배포 후 `/health`와 실제 로그인을 별도로 확인합니다.

## 오류와 재시도

- 설치 페이지를 연 브라우저에서 계속 진행합니다. 다른 브라우저의 요청과 잘못된 상태 값, 이미 교환한 코드는 거부됩니다. 일회용 주소와 리다이렉트된 주소를 공유하지 않습니다.
- Worker 설정 전송 실패 시 Wrangler 로그인과 계정을 확인하고 같은 창에서 **다시 전송**을 누릅니다. 설치 도구는 해당 프로세스 메모리에만 값을 보관합니다. 이미 설정이 완료됐다면 덮어쓰지 않습니다.
- 상태 확인의 `configured`는 Worker 비밀 값의 존재만 판정합니다. GitHub 설치나 권한 확인은 로그인 후 실제 관리 목록을 읽을 때 이뤄집니다. 키 입력을 마쳤지만 설치가 중단됐다면 GitHub 조직 설정의 기존 앱에서 설치를 이어갑니다.
- 앱이 만들어진 뒤 Worker로 전송하기 전에 창이 만료됐거나 터미널을 닫았다면 새 앱을 중복 생성하기 전에 조직 소유자가 기존 앱의 키와 설정 상태를 점검합니다. PEM, 웹훅 시크릿, OAuth 시크릿과 세션 서명 키는 저장소·관리 보고서·채팅·작업 로그에 붙이지 않습니다.

[GitHub 공식 등록 절차](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest) · [Cloudflare Worker 비밀 관리](https://developers.cloudflare.com/workers/configuration/secrets/)

## 웹훅과 누락 복구

`/webhooks/github`는 서명한 workflow_run 완료 이벤트만 처리합니다. 변경 PR을 열기 전과 10분마다 기존 앱의 웹훅 URL과 JSON 형식을 확인합니다. 같은 Worker 출처의 설정만 갱신합니다. 저장소 권한을 확대하지 않습니다.

복구 작업은 90초 이상 지난 미완료 변경 중 관리자 서명, 기준 브랜치, 대상 SHA, 성공한 관리 검사와 실행 회차가 일치하는 경우에만 GitHub의 원본 전송 기록을 찾아 재전송을 요청합니다. HTTP 수신 성공 후 내부 처리 실패도 포함합니다. 재전송은 같은 GUID당 최대 두 번이며 두 번째는 이전 전송 20분 후부터 가능합니다. 실제 병합은 다시 전달된 웹훅이 권한과 검사, 파일 범위 및 커밋을 확인한 뒤 수행합니다.

GitHub 전송 기록이 없거나 재전송 한도를 넘겼다면 해당 PR의 관리 검사를 다시 실행해 새 완료 이벤트를 발행합니다. 기준이 바뀌면 이전 PR을 반영하지 않고 최신 설정에서 변경을 새로 검토합니다. 등록용 일일 예약 작업은 별도로 유지합니다.
