# BLOOM 프로젝트 관리

[관리 화면](https://byh-playground.github.io/bloom-world/management/) · [관리 대상](projects.json) · [공통 과제와 후속 작업](initiatives/index.json) · [보고서](reports/README.md)

## 어디를 먼저 보나

| 요청 | 범위와 처리 |
| --- | --- |
| 전체 점검·공통 업데이트 | 주력·상시·최근에 등록된 저장소만 기본 대상으로 삼는다. 먼저 대상을 확인한 뒤 조사 또는 변경을 수행한다. |
| 한 게임 작업 | 해당 게임의 저장소에서 그 게임의 AGENTS.md와 기획을 기준으로 진행한다. |
| 관찰 목록까지 조사 | `--all`로 조회한다. 관찰 대상의 실패는 기본 작업과 분리한다. |
| 특정 공통 기능 보급 | 해당 과제의 적용 범위와 기본 관리 대상의 교집합만 확인한다. |

주력은 현재 개발의 중심, 상시는 공통 기반, 최근은 함께 유지보수하는 게임이다. 관찰은 나머지 저장소의 기본값이며 중단이나 폐기를 뜻하지 않는다. 전시장 목록과 GitHub 최근 활동은 관리 등급을 자동 변경하지 않는다. 관리 도구가 있는 bloom-world도 자체적으로는 관찰에 속한다. 이 도구를 수정할 때는 bloom-world를 직접 대상으로 삼는다.

## 실행

저장소 루트에서 Node.js 26 LTS를 사용한다. 설정 검사와 대상 출력은 오프라인으로 동작한다. 실제 조회에는 GitHub CLI의 로그인과 대상 저장소 읽기 권한이 필요하다. npm 패키지 설치가 필요 없다.

```sh
node management/scripts/status.mjs --check
node management/scripts/status.mjs --targets
node management/scripts/status.mjs
node management/scripts/status.mjs --initiative relay --targets
node management/scripts/status.mjs --initiative node26
node management/scripts/status.mjs --all
```

명령은 대상 목록을 출력하거나 현황을 읽는다. 하위 저장소에 쓰거나 병합·배포하지 않는다. `--all`과 `--targets`를 함께 사용할 수 없다. 공개 화면은 로그인 없이 공개 정보만 조회하며, 저장소별 PR 링크와 과제 대상을 표시한다. 실제 워크플로 설정 검사와 권한이 필요한 정보는 로컬 보고서에서 확인한다.

## 관리 대상·과제 변경

1. 게임을 다시 관리하려면 `projects.json`의 해당 그룹 `repos`에 저장소 이름과 표시명을 넣는다. 등급 이동 시 이전 그룹에서는 뺀다. 관찰로 돌리면 명시적 과제 범위에서도 뺀다.
2. `initiatives/index.json`에서 `scope`를 `managed` 또는 저장소 이름 배열로 정한다. 새 자동 점검은 `scripts/github.mjs`의 검사와 `scripts/status.mjs`의 유효성 검사에 함께 등록한다. 서버가 없는 게임은 Worker 과제에 추가하지 않는다.
3. 프로젝트 재개 시 기존 공통 과제의 적용 상태와 남겨둔 후속 작업부터 검토한다. 설정 누락은 게임별 실제 설정을 확인한 뒤 변경한다. 미적용과 적용 불필요를 구분한다.
4. 확인이 필요한 건은 `followUps`에 저장소, 과제 ID, 요약, 다음 조치와 공개 근거 링크를 하나씩 기록한다. 해결하면 해당 항목을 제거하고 변경 PR에 완료 근거를 남긴다. 관찰로 전환된 항목은 기본 보고서에서 제외한다.
5. `--check`와 `--targets`로 중복·누락과 변경 범위를 확인한다. PR과 배포는 각 저장소별로 마무리하고 문제가 남은 항목만 이곳에 다시 기록한다.

## 판정 기준

- 기본 CI는 기본 브랜치 최신 커밋의 GitHub 검사 상태다. PR 검사는 PR 최신 커밋에서 별도로 읽는다. CI 성공만으로 운영 배포를 확정하지 않는다.
- `node26`은 직접 호출하는 setup-node 단계의 `node-version: 26`과 `check-latest: true`를 확인한다. `relay`는 공통 Worker 워크플로의 호출 여부를 확인한다. 변수·행렬·다른 래퍼를 통해 간접 지정한 설정은 직접 확인이 필요할 수 있다.
- 공개 화면의 ‘대상’은 적용 계획이다. 로컬 보고서의 ‘설정됨’과 ‘연결됨’은 소스에 설정이 존재한다는 뜻이다. 배포 버전, 공개 URL, 사용자 시나리오와 실제 적용 여부는 각 게임에서 검증한다.
