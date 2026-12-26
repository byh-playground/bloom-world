# 게임 매니페스트 규격 (`bloom-game.json`)

각 게임 저장소의 `bloom-game.json`에 담는 설명과 릴리스 정보의 규격입니다. 이 파일과 [JSON 스키마](bloom-game.schema.json)는 기존 배포 검사를 위해 같은 주소를 유지합니다. [커뮤니티 건물 등록](https://github.com/byh-playground/bloom-community/blob/main/docs/integration.md)과 [유지보수 등급 설정](../management/README.md)은 각각 별도로 관리합니다.

## 두 개의 파일, 하나의 규격

| 구분 | 위치 | 누가 만드는가 | 포함 필드 |
| --- | --- | --- | --- |
| **원본** | 게임 저장소 루트 `bloom-game.json` (`main`) | 사람이 직접 관리 | `nightly`를 **제외한** 모든 필드 |
| **게시본** | `https://byh-playground.github.io/<저장소>/bloom-game.json` | Pages 배포가 원본에 `nightly`를 더해 생성 | 모든 필드 |

원본에 `nightly`를 직접 적지 않습니다. 같은 스키마로 둘 다 검증하되, `nightly`는 스키마상 선택이므로 "원본에는 없고 게시본에는 있다"는 점은 CI가 따로 확인합니다.

## 필드

```json
{
  "$schema": "https://byh-playground.github.io/bloom-world/playground/bloom-game.schema.json",
  "schemaVersion": 1,
  "title": "바운코",
  "en": "BOUNKO",
  "genre": "action",
  "tags": ["물리 액션", "성장", "탑다운"],
  "desc": "방향을 조준해 돌진하고, 충돌과 반발력으로 싸우는 탑다운 액션 게임입니다.",
  "points": [
    "조준·충전·돌진 조작",
    "알과 동료를 모으는 성장 시스템",
    "다양한 적과 물리 기반 충돌"
  ],
  "showcase": "https://byh-playground.github.io/bloom-bounko/#/showcase",
  "stable": { "version": "0.19.0", "sha": "0123456789abcdef0123456789abcdef01234567" }
}
```

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| `$schema` | 선택 | 에디터 자동완성용. 위 주소 그대로 |
| `schemaVersion` | 필수 | 정수 `1` |
| `title` | 필수 | 한글 표시 이름, 1~20자 |
| `en` | 필수 | 영문 표시 이름. 대문자·숫자·공백, 30자 이하 |
| `genre` | 필수 | `strategy` · `action` · `sandbox` · `simulation` 중 하나 |
| `tags` | 필수 | 짧은 키워드 1~3개, 각 16자 이하, 중복 금지 |
| `desc` | 필수 | 한두 문장 소개, 80자 이하. 평이한 문장으로 쓰고 전문용어·과장을 피합니다 |
| `points` | 필수 | 특징 **정확히 3개**, 각 40자 이하 |
| `showcase` | 선택 | 게임 소개 화면의 **https 전체 주소**(200자 이하). 주소가 없으면 이 파일에서 소개 경로를 추측하지 않습니다 |
| `stable` | 선택 | 승인된 Stable. 없으면 Stable 미등록 |
| `stable.version` | `stable` 있으면 필수 | `X.Y.Z` (접두어 `v` 없이). 태그는 `v` + 이 값 |
| `stable.sha` | `stable` 있으면 필수 | 태그가 가리키는 **40자 전체 커밋 SHA** |
| `nightly` | 게시본만 필수 | 최신 Nightly 태그 이름. 아래 계산식으로 **배포 단계가 생성**, 손으로 쓰지 않음 |

게임 저장소는 대표 이미지(`art`)를 이 파일에 넣지 않습니다.

모르는 필드는 읽는 쪽이 **무시**하지만 스키마는 `additionalProperties: false`라서 저장소의 검증에서는 실패합니다. 필드를 임의로 추가하지 말고 이 문서를 먼저 고칩니다.

## Nightly 태그 계산식

Nightly는 `main` 푸시마다 자동 발행되는 불변 태그이며, 이름은 커밋만 알면 정해집니다. 이 식은 [`bloom-reference`의 `game-release-tags.yml`](https://github.com/byh-playground/bloom-reference/blob/main/.github/workflows/game-release-tags.yml)과 **동일해야 합니다**.

```
nightly-<커밋 시각 UTC, YYYYMMDDTHHMMSSZ>-<커밋 SHA 앞 12자>
```

Pages 배포 단계의 예시입니다.

```yaml
- name: Publish bloom-game.json
  run: |
    STAMP=$(date -u -d "@$(git show -s --format=%ct "$GITHUB_SHA")" +%Y%m%dT%H%M%SZ)
    jq --arg t "nightly-$STAMP-${GITHUB_SHA:0:12}" '. + {nightly:$t}' bloom-game.json > _site/bloom-game.json
```

배포하는 커밋과 태그가 붙는 커밋은 둘 다 `main`의 푸시 SHA여야 합니다. 서로 다른 커밋에서 만든 값을 섞지 않습니다.

## Stable 기록

Stable 태그는 사람이 `release-tags.yml`을 수동 실행해서 만듭니다(검증 승인 필수). 태그를 만든 뒤 같은 SHA로 `stable` 필드를 갱신하는 PR을 `main`에 머지합니다.

- `stable.sha`는 태그가 가리키는 커밋과 정확히 같아야 합니다. `git rev-parse v0.19.0^{commit}`으로 확인합니다.
- 태그가 실제로 없는 버전을 적지 않습니다.
- Stable은 올리는 방향으로만 바꿉니다. 이전 버전으로 되돌리거나 같은 버전의 SHA를 바꾸지 않습니다(태그는 불변).

## 호환성 정책

- `schemaVersion`이 같으면 필드 추가는 **선택 필드로만** 합니다. 필수 필드를 새로 만들면 `schemaVersion`을 올립니다.
- 읽는 쪽이 새 버전을 지원한 뒤에 게임 저장소의 `schemaVersion`을 올립니다.
- 규격 변경은 이 문서, 스키마, 관련 검증을 **한 PR**에서 같이 고칩니다.

## 게임 저장소의 검증

게임 저장소가 규격을 지키는지는 스키마로 확인합니다. 예(`ajv-cli`):

```bash
curl -fsS https://raw.githubusercontent.com/byh-playground/bloom-world/main/playground/bloom-game.schema.json -o schema.json
npx ajv-cli@5 validate --spec=draft2020 -s schema.json -d bloom-game.json
```

CI에서는 원본을 검증하고, Pages 배포 직전에 게시본(`nightly` 포함)을 한 번 더 검증합니다. [바운코의 Pages 워크플로](https://github.com/byh-playground/bloom-bounko/blob/main/.github/workflows/pages.yml)에서 적용 사례를 확인할 수 있습니다.

## 월드 등록

신규 게임의 `id`는 소문자로 시작하는 2~48자의 영문 소문자·숫자·하이픈으로 구성합니다. 저장소 이름은 `bloom-<id>`이며 `showcase`는 해당 저장소의 `/#/showcase` 주소입니다. 기존에 ID 없이 작성한 파일도 검증합니다. 월드 자동 등록은 기본 브랜치의 공개 파일만 읽고 새 항목은 미분류로 추가합니다.
