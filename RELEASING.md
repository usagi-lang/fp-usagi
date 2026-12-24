# 새 버전 내기

언어의 문법이나 동작이 바뀌면 아래 순서대로 챙깁니다. 대부분은 `pnpm test`가 빠뜨린 곳을 찾아 줍니다.

## 1. 바꾸는 동안

문법을 더하거나 바꿀 때는 아래 파일을 함께 고칩니다.

| 무엇 | 파일 | 테스트가 잡아 주나요 |
|---|---|---|
| 키워드 | [src/language.ts](src/language.ts), [src/words.ts](src/words.ts) | |
| 동작 | [src/interpreter.ts](src/interpreter.ts) | |
| 문법 색 | [web/src/highlight.ts](web/src/highlight.ts) | `pnpm typecheck`가 빠진 키워드를 잡습니다 |
| 사전 | [web/src/dictionary.ts](web/src/dictionary.ts)의 `DICTIONARY`, [README.md](README.md)의 사전 표 | 모든 키워드가 두 곳에 있는지 봅니다 |
| 튜토리얼 | [web/src/lessons.ts](web/src/lessons.ts) | 정답은 통과하고 시작 코드는 통과하지 않는지, 정답에 오류나 경고가 없는지, 레슨마다 새 개념이 둘을 넘지 않고 고칠 단어가 다섯 개 이내인지 봅니다 |
| 문법 페이지 | [web/src/tour.ts](web/src/tour.ts) | 적힌 결과와 실제 출력이 같은지, 예제마다 이어지는 레슨이 있는지 봅니다 |
| 둘러보기 | README의 둘러보기 | 적힌 결과와 실제 출력이 같은지 봅니다 |
| 명세 | README의 문장 · 식 · 평가 규칙 표 | |
| 예제 | [examples/](examples), [web/src/examples.ts](web/src/examples.ts), README의 예제 표 | 모든 예제가 오류 없이 돌고, 세 곳에 다 있는지 봅니다. 여러 파일로 된 예제는 `main.yaha`가 있는 폴더 하나로 둡니다 |
| 검사 | [src/check.ts](src/check.ts)의 `NEEDS` 표와 키워드 처리 | 예제 · 문서 · 표준 모듈의 코드에서 문제를 찾지 않는지 봅니다 |
| 표준 모듈 | [src/std.ts](src/std.ts)의 코드와 함수 설명 | 정리된 모양인지, 검사에서 문제가 없는지 봅니다 |
| 임베딩 | [src/embed.ts](src/embed.ts)의 공개 API, README의 임베딩 절. 호스트가 쓰는 함수를 바꾸면 CHANGELOG의 **변경**에 적습니다 | API와 호스트 모듈이 도는지, 그 API로 프레임 루프와 요청 처리 호스트를 만들 수 있는지 봅니다 |
| npm 패키지 | [package.json](package.json)의 `bin` · `exports` · `files`, [tsconfig.build.json](tsconfig.build.json). `src/`의 코드가 다른 소스 파일을 `.ts` 이름으로 직접 가리키면 빌드한 패키지에서 깨집니다 | `bin`과 `exports`가 소스와 짝이 맞는지 보고, `pnpm pack:check`가 패키지 파일 목록과 설치 후 동작을 봅니다 |
| 단계 실행 | [src/trace.ts](src/trace.ts), `interpreter.ts`의 `tracer` 호출. 새 문이나 분기를 만들면 그 자리에서도 단계를 남깁니다 | 모든 예제를 기록해도 출력이 같고 끝까지 가는지 봅니다 |
| 테스트 | [test/usagi.test.ts](test/usagi.test.ts), 검사는 [test/check.test.ts](test/check.test.ts), 단계 실행은 [test/trace.test.ts](test/trace.test.ts), 임베딩은 [test/embed.test.ts](test/embed.test.ts), 튜토리얼은 [test/tutorial.test.ts](test/tutorial.test.ts) | |
| 바뀐 점 | [CHANGELOG.md](CHANGELOG.md)의 `## 다음 버전` | |

입력이 있어야 도는 코드는 README에서 결과 줄을 ``입력 `3 4\n` → `7` ``처럼 쓰고, 레슨에서는 `input`에 입력을 적습니다. 테스트가 그 입력을 넣고 결과를 확인합니다.

모듈을 불러오는 코드는 README에서 모듈 파일을 ```` ```우라랏.yaha ````처럼 파일 이름을 붙인 코드 블록으로 바로 앞에 두고, 레슨에서는 `modules`에 파일 이름과 시작 코드, 정답을 적습니다. 테스트가 그 파일들을 모듈로 읽어 결과를 확인합니다.

전에 돌던 코드가 다르게 돌게 되면 CHANGELOG의 **변경** 항목에 적고, 어떻게 고치면 되는지도 씁니다.

평가기를 고쳤다면 바꾸기 전과 후에 아래 명령으로 실행 시간을 재서 비교합니다.

```bash
pnpm bench
```

## 2. 버전 정하기

[유의적 버전](https://semver.org/lang/ko/)을 따릅니다. 1.0 전에는 이렇게 올립니다.

- 문법이 늘거나 바뀜: 가운데 자리 (`0.2.0` → `0.3.0`)
- 버그 수정, 문서, 플레이그라운드나 튜토리얼만 바뀜: 끝자리 (`0.2.0` → `0.2.1`)

## 3. 버전 올리기

1. [package.json](package.json)의 `version`을 고칩니다. `ura --version`, 대화형 모드, 플레이그라운드가 모두 이 값을 씁니다.
2. CHANGELOG의 `## 다음 버전` 아래 내용을 `## [0.3.0] - 2026-12-01`처럼 새 제목 아래로 옮기고, 빈 `## 다음 버전`을 맨 위에 다시 둡니다.
3. 파일 맨 아래에 `[0.3.0]: https://github.com/usagi-lang/fp-usagi/releases/tag/v0.3.0` 링크를 더합니다.
4. 릴리스 노트가 잘 나오는지 봅니다.

```bash
pnpm release:notes
```

5. 테스트와 타입 검사를 돌리고, npm 패키지가 제대로 설치되는지 봅니다.

```bash
pnpm test && pnpm typecheck && pnpm pack:check
```

## 4. 내보내기

버전을 올린 PR을 `main`에 머지하면 나머지는 자동으로 됩니다. **머지하는 순간 공개 배포로 이어지고, 한 번 npm에 올라간 버전 번호는 다시 쓸 수 없습니다.**

- [pages.yml](.github/workflows/pages.yml)이 플레이그라운드를 다시 배포합니다.
- [release.yml](.github/workflows/release.yml)이 `package.json`의 버전에 맞는 태그가 있는지 봅니다. 태그가 이미 있으면 아무것도 하지 않으므로, 버전을 올리지 않은 PR은 배포하지 않습니다.
- 새 버전이면 테스트, 타입 검사, `pnpm pack:check`를 돌립니다. 모두 통과하면 태그를 달고, CHANGELOG의 해당 버전 내용으로 GitHub 릴리스를 만듭니다. 하나라도 실패하면 태그를 달지 않고 멈춥니다.
- 이어서 `npm` job이 npm에 `@usagi-lang/fp-usagi`를 올립니다. 토큰 없이 npm의 trusted publishing(OIDC)으로 올리고, 출처 증명(provenance)이 자동으로 붙습니다. npm에 이미 있는 버전이면 건너뜁니다.

`npm` job만 실패했다면 원인을 고친 뒤 GitHub Actions에서 그 실행의 **Re-run failed jobs**를 누릅니다. 태그와 릴리스는 그대로 두고 npm 배포만 다시 합니다.

## npm 배포 설정

패키지 이름은 `@usagi-lang/fp-usagi`이고, npm의 `usagi-lang` 조직에 속합니다. npm 조직은 범위(`@usagi-lang/`)가 붙은 패키지만 가질 수 있고, 같은 조직에 다른 우사기 언어가 들어와도 헷갈리지 않도록 저장소 이름을 패키지 이름으로 씁니다. 범위 패키지는 기본값이 비공개라서 `package.json`의 `publishConfig.access`를 `public`으로 둡니다.

npm의 trusted publishing은 npm에 이미 있는 패키지에만 설정할 수 있습니다. 그래서 첫 버전(0.15.1)은 조직 멤버가 직접 올리고, 그다음에 CI가 올릴 수 있도록 한 번 등록합니다.

1. npmjs.com에서 조직 `usagi-lang`을 만듭니다. 공개 패키지만 올리므로 무료 요금제(Unlimited public packages)면 됩니다.
2. 올릴 버전의 커밋을 새로 클론하고 `pnpm install --frozen-lockfile`을 실행합니다.
3. 그 폴더에서 `npm login`을 하고 `npm publish`를 실행합니다. `prepack`이 `lib/`을 빌드해서 함께 올립니다.
4. 아래 명령으로 `release.yml`을 trusted publisher로 등록합니다. npm CLI 11.15.0 이상과 2단계 인증이 필요합니다.

```bash
npm trust github @usagi-lang/fp-usagi --file release.yml --repo usagi-lang/fp-usagi --allow-publish
```

등록은 한 번만 하면 됩니다. 다만 등록한 뒤 2일 안에 첫 배포가 성공하지 않으면 만료되므로, 새 버전을 머지하기 직전에 합니다. 만료되면 `npm trust list`로 id를 찾아 `npm trust revoke`로 지우고 다시 등록합니다. `--allow-publish`가 없으면 `npm publish`가 막힙니다. 워크플로 파일 이름을 바꾸면 다시 등록해야 합니다. 워크플로의 npm CLI는 11.5.1 이상이어야 해서, `npm` job이 버전을 확인하고 낮으면 올립니다.

## 미리보기 그림 바꾸기

링크를 붙였을 때 뜨는 카드 그림은 [web/public/og.png](web/public/og.png)입니다. [scripts/og-card.html](scripts/og-card.html)을 고친 뒤 1200×630 크기로 찍어서 덮어씁니다. macOS의 Chrome이라면 아래 명령으로 찍을 수 있습니다.

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --hide-scrollbars --window-size=1200,630 --virtual-time-budget=8000 --screenshot="$PWD/web/public/og.png" "file://$PWD/scripts/og-card.html"
```

SNS는 카드 그림을 한동안 저장해 두므로, 바꾼 그림이 바로 보이지 않을 수 있습니다.

## 5. 내보낸 뒤

- [플레이그라운드](https://usagi-lang.github.io/fp-usagi/) 아래쪽 버전이 바뀌었는지 봅니다.
- 새 문법을 쓴 예제를 플레이그라운드에서 한 번 돌려 보고, 튜토리얼의 첫 레슨이 통과되는지 봅니다.
- 전에 만든 공유 링크가 그대로 열리는지 하나쯤 확인합니다.
