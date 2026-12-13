# 픽셀 아트 에셋 엔진 작업 보고

작성일 2026-12-13. 브랜치 `pixel-engine`. 이 문서의 수치는 모두 아래 "측정 환경"에서 실제로 실행해 얻은 값이다.
실행하지 않았거나 확인하지 않은 항목은 "하지 않은 것"으로 따로 적었다.

## 1. 기존 앱 분석

- 기존 ZoetroPixel은 Tauri v2 앱이다. 화면은 `src/app`(vanilla JS)과 `src/chat`(React)이고, Rust(`src-tauri`)는 파일·프로세스·MCP·창 캡처만 맡았다.
- 3D 모델은 에이전트가 작성하는 `model.mjs`(복셀 또는 메시)였고, `src/app/voxel.js`가 JS로 정사영 렌더링을 했다. 출력은 색 한 장(baked)뿐이었고 Normal·Depth 같은 채널, 60fps 타임라인, 실시간 조명은 없었다.
- 통합 지점으로 `renderApp()`(`src/app/view.js`), `MENUS()`(`src/app/main.js`), Tauri `invoke_handler`(`src-tauri/src/lib.rs`), 앱 MCP 도구 목록(`src/app/mcp.js`), 번역 사전(`src/i18n/ko`)을 사용했다.

## 2. 구조

| 계층 | 위치 | 내용 |
|---|---|---|
| 엔진 | `engine/` (크레이트 `zpx_engine`, 실행 파일 `zpx`) | 모델링, 애니메이션, 렌더링, 채널 출력, 내보내기, CPU 기준 조명 |
| 작성 키트 | `src/engine/kit.mjs`, `assets/src/*.mjs`, `assets/build.mjs` | 에셋 문서(`*.zpa.json`)를 코드로 작성 |
| 앱 명령 | `src-tauri/src/engine.rs` | `engine_render`, `engine_check`, `engine_export`, `engine_list`; 앱 실행 파일의 `--zpx` CLI 모드 |
| 앱 화면 | `src/app/studio.js` | Engine studio 작업 공간 |
| 런타임 | `runtime/` | 2D 텍스처만 쓰는 WebGL2 조명 모듈, 참조 셰이더, 테스트 장면 |

엔진의 의존 크레이트는 `serde`, `serde_json`, `rayon`(스레드), `png`, `gif`뿐이다. Blender, Three.js, 범용 3D 엔진은 쓰지 않았다.
최종 이미지를 만든 뒤의 외부 후처리, AI 보정, 수작업 수정은 없다.

## 3. Codex 협업

Codex CLI(`codex exec`, 읽기 전용)를 실제로 두 번 호출했다. 원문은 `docs/engine/reviews/`에 있다.

- 설계 검토(`codex-design-review.md`). 채택: 작은 특징이 픽셀 블록을 직접 차지하는 landmark, AO는 환경광에만·투영 그림자는 직사광에만, 뼈대별 스냅 금지(루트만), 주광 우세의 제한된 실시간 조명, 미리보기와 최종 출력에 같은 엔진 사용. 채택하지 않음: 메시 래스터라이저 혼합 방식(SDF 직접 추적을 유지했다).
- 시각 검토(`codex-visual-review.md`, 실제 렌더 이미지 11장 첨부). 반영: 그림자 탐색이 외곽선 텍셀을 차폐물로 보던 문제, 탐색이 점광 위치를 지나치던 문제, 스펙큘러가 광원 세기를 무시하던 문제. 반영하지 못함: 윤곽 추적 기반 계단 정리, 작은 해상도의 특징 크기 규칙 확장, 윤곽을 따라가는 띠 감소, 광원 색의 램프 양자화, 16bit 깊이의 런타임 사용.

## 4. 엔진 선택

- 언어는 Rust다. 기존 앱의 네이티브 쪽이 Rust(Tauri)여서 같은 프로세스에 직접 연결된다.
- 제작용 렌더러는 CPU 방식이다. 16~256px 스프라이트는 화소 수가 적고, 픽셀 단위의 의미 판정(부위·재질 투표, 클러스터 정리, 프레임 간 단계 유지)이 분기가 많은 정수 연산이어서 CPU에서 구현했다. GPU 제작 렌더러와 하이브리드 방식은 구현하지 않았고 비교 측정도 하지 않았다.
- 게임 쪽 조명은 GPU(WebGL2 프래그먼트 셰이더)다.

## 5. 모델링

SDF(암시적 곡면: 공간의 각 점에서 표면까지의 거리로 형태를 정의하는 방식)를 정사영 광선으로 직접 추적한다.

- 프리미티브: sphere, ellipsoid, box(둥근 모서리), capsule(양 끝 반경이 다른 원뿔형), cone, torus, bezier tube, lathe(단면 회전), extrude(윤곽 돌출, bevel), tri(이펙트 리본).
- 결합: 그룹 안 smooth union(유기 곡면), 그룹 사이 hard union, 빼기·교차, mirror, radial·linear repeat, bend, twist.
- 표면: pattern 변위(scales, plates, fur, noise, ridges), region(stripes, spots, above, below, front, noise로 두 번째 재질), 부위별 재질.
- 계층: 뼈대 트리, 도형이 뼈대에 붙는 강체 스키닝과 그룹 blend로 관절부 연결, 재사용은 키트의 JS 함수로 한다.
- 해상도 적응: `min_px`(가는 형태의 두께 하한), `landmark`(눈 같은 특징이 정확한 픽셀 블록을 차지), `lod`(해상도 범위별 도형 표시, 뼈대별 비율 변경), 1/3픽셀 미만 요철 생략.
- 없는 것: 정점 단위 가중 스키닝(SDF라 정점이 없다), 원근 투영(정사영과 경사 투영만), 반투명 재질, 도형별 표시 키, 두 뼈대 사이 신축 도형.

## 6. 픽셀 아트 렌더링

목표 해상도에서 직접 렌더링한다. 큰 이미지를 줄이지 않는다.

- 픽셀 점유: 40px 이하는 전 픽셀 5×5 부표본, 41~96px은 경계 픽셀만 3×3, 그 이상은 경계 픽셀만 5점. 부표본을 평균하지 않고 (부위, 재질) 단위로 투표해 한 픽셀에 한 표면을 정한다.
- 명암: 재질 종류 10개(matte, cloth, skin, metal, chitin, wood, stone, liquid, energy, flat)마다 임계값과 램프 규칙이 다르다. 램프는 OKLCH에서 만들고 어두운 쪽은 그림자 색상으로, 밝은 쪽은 빛 색상으로 색상을 이동한다(hue shifting). 단 수는 해상도에 따라 3~5단이다.
- 정리: 고립 픽셀 흡수, 밴드 고립·돌기 정리, 선택적 외곽선(selout/재질색/어두운 색, 바깥/안쪽/없음), 내부선(깊이 차가 있고 색 대비가 낮을 때만).
- 선택 사항: 재질별 디더링(Bayer), 팔레트 스냅, 반사광.
- 없는 것: 선택적 안티에일리어싱, 윤곽 추적 기반 계단 재분배.

## 7. 채널

한 번의 렌더에서 같은 표면 점으로부터 모든 채널을 만든다. 테스트가 모든 채널의 실루엣 일치를 확인한다.

Baked, Albedo, Normal(예술적), Normal(기하), Alpha, Depth(16bit), AO, Emission, Material(R=ID, G=gloss, B=플래그), Motion vector, Packed(R=AO, G=depth, B=재질 ID+플래그, A=0/255), 램프 LUT.
좌표계, 인코딩, Y축, 깊이 범위, 색공간, 피벗은 메타 JSON의 `conventions`에 기록한다. 데이터 PNG에는 감마·sRGB 청크를 넣지 않는다.

Roughness, Metallic, Specular, Height는 개별 맵으로 내보내지 않는다. gloss, 재질 종류, depth로 대신한다.

## 8. 실시간 조명 (palette-ramp relighting)

알고리즘과 한계는 `docs/engine/runtime.md`에 있다. 요약: 광원이 albedo를 곱하지 않는다. 광원으로 픽셀의 tone을 계산하고, baked와 같은 임계값으로 재질 램프의 단을 고른 뒤, 광원 색으로 제한된 양만 물들인다.
방향광·점광·스포트, 다색 광원, 환경광 색·세기, 깊이 맵 기반 접촉 그림자, 발광, 외곽선·무광 픽셀 정책을 지원한다.

확인한 것: CPU 구현(`zpx relight`)과 WebGL 구현(헤드리스 Chrome, 앱의 WKWebView)에서 결과 이미지를 직접 보았다. `docs/engine/gallery/*_relight.png`, `runtime_lit_*.png`, `app_studio_live_light.png`.

찾아서 고친 문제: WKWebView가 이미지를 디코딩할 때 알파를 미리 곱해 packed 텍스처의 재질 ID가 손상되었다(앱 캡처에서 발견). 알파를 0/255로만 쓰도록 형식을 바꿨다.

한계: 깊이 층이 하나라 그림자가 짧고 스프라이트 사이 그림자가 없다. 런타임에는 프레임 간 단계 유지가 없다. 광원 색 반영은 연속값이라 `tint > 0`이면 램프 밖 색이 생긴다(`tint = 0`이면 램프 색만 나온다). CPU 구현과 GLSL 구현의 픽셀 단위 일치는 비교하지 않았다.

## 9. 애니메이션

모든 클립은 60fps로 출력한다. 희소 키프레임 + 이징 16종(linear, hold, in/out 계열, back, elastic, bounce, smooth 스플라인), 사인 진동(osc), 포즈 홀드(`on`), hit stop(흔들림·섬광), 2뼈대 IK(pole, 끝 뼈대 방향 유지), 스프링 뼈대(지연·오버슈트), stretch(부피 보존), smear, 무기 궤적 리본, 결정적 파티클(바닥 착지 포함)을 구현했다.

## 10. 시공간 일관성

- 루트 뼈대 픽셀 스냅.
- 재투영 히스테리시스: 현재 표면 점이 이전 프레임에 있던 화면 위치를 계산하고, 그 픽셀이 같은 도형·재질이었으면 그 단계를 조회한다. tone이 임계값의 ±0.045 안일 때만 이전 단계를 유지한다. 프레임 평균이나 블러는 쓰지 않는다.
- 지표(`zpx flicker`): 연속 3프레임에서 색이 A→B→A로 되돌아오는 픽셀 수.

처음 구현(표면 칸 해시)은 측정해 보니 되돌림 픽셀을 늘렸다(검사 idle: 끔 1.21, 켬 11.52개/프레임). 원인 두 가지(칸 충돌, 반사광 적용 후 단계와 비교)를 고친 뒤의 64px 측정값:

| 클립 | 되돌림 픽셀/프레임 (끔 → 켬) | 변경 픽셀/프레임 (끔 → 켬) |
|---|---|---|
| swordsman idle | 1.45 → 0.97 | 15.50 → 12.44 |
| beast idle | 1.90 → 1.37 | 23.53 → 20.92 |
| thornbloom idle | 14.06 → 11.04 | 110.70 → 100.97 |
| crustacean guard | 43.51 → 35.55 | 228.73 → 212.99 |
| mech walk | 33.06 → 29.38 | 228.78 → 214.04 |

25개 클립 전부에서 켠 쪽이 적다(`docs/engine/data/flicker_*.json`). 감소 폭은 약 1~33%다. 공격 클립의 큰 값은 hit stop 화면 흔들림 구간에 집중되어 있다(의도된 움직임). 스냅은 루트 뼈대가 이동하는 클립에서만 작용한다. 실루엣 경계의 부화소 이동에 대한 별도 처리는 없다.

## 11. 앱 통합

View 메뉴 → Engine studio(`S.studio`). 기존 보드와 같은 창에서 전환된다.

| 요구 기능 | 구현 |
|---|---|
| 모델 생성·편집, 구조 파라미터 | 모델 탭: 프레임, 도형(복제·삭제·뼈대·재질·모든 필드), 뼈대, 스프링. 새 에셋의 시작은 기존 에셋의 사본 저장 또는 키트 코드다. |
| 재질 | 재질 탭: 색, 종류, 발광, 광택, 대비, 둥글림, 생성된 램프 표시 |
| 미리보기, 타임라인, 재생 | 60fps 재생, 프레임 이동, 스크럽, 0.1~1배속, 키 위치·홀드 구간 표시 |
| 카메라, 투영, 해상도 | 방향 0~345°, 고도, 정사영/경사 투영, 16/32/64/128/256 |
| 스타일, 팔레트, 명암 | 외곽선, 내부선, 단 수, 팔레트, 색상 이동, 대비, 채도, 디더링, 차폐, 반사광 |
| 조명 | Baked 광 방향, 실시간 광원 최대 8개, 환경광 |
| 채널 확인 | Baked, 실시간 조명, Albedo, Normal, 기하 Normal, Depth, AO, Emission, 재질, Motion |
| 저장·불러오기·재사용 | 앱 홈 폴더의 `assets/*.zpa.json`에 저장, 사본 저장, 파일 열기, 기본 제공 8종 |
| 내보내기 | 크기 여러 개, 개별 프레임, GIF 배율 |
| 외부 에이전트 | 앱 MCP에 `engine` 도구 추가 |

실행 확인: dev 앱을 실제로 띄워 MCP로 조작하고 창을 캡처했다(`docs/engine/gallery/app_*.png`). 렌더, 조명 보기, 탭 전환, 내보내기(slime 32·64px), 보드 복귀를 확인했다. 기존 테스트 35개가 통과한다.

하지 않은 것:
- 기존 파이프라인(프롬프트 → 계획 → 이미지 → 3D → 애니메이션)에 엔진을 세 번째 3D 방식으로 연결하지 않았다. 에이전트가 프롬프트에서 엔진 에셋을 자동 작성하는 경로는 앱에 없다. 8종 에셋은 이 세션의 하위 에이전트가 키트로 작성했다.
- 스튜디오의 모델·애니메이션 편집은 폼과 JSON 입력이다. 3D 뷰포트에서 끌어서 편집하는 기능은 없다.
- 마우스로 직접 누르는 조작, 저장·파일 열기 대화상자, Windows, 릴리스 번들(`npm run bundle`)은 확인하지 않았다.

## 12. 에셋 (8종, 클립 25개)

모두 `assets/src/<name>.mjs`에서 엔진만으로 만든다. 미리보기: `docs/engine/gallery/<name>_sizes.png`, `<name>_<clip>_strip.png`, `gif/`.

| 에셋 | 뼈대 / 도형 / 재질 | 클립 |
|---|---|---|
| swordsman (인간형 검사) | 30 / 46 / 16 | idle, run, attack(3연타) |
| crustacean (갑각류 전사) | 29 / 38 / 14 | walk, guard, attack |
| beast (사족 야수) | 30 / 38 / 9 | idle, gallop, leap, bite |
| wyvern (비행 몬스터) | 28 / 44 / 8 | flap, glide, dive |
| mech (중장갑 로봇) | 16 / 46 / 13 | walk, fire, powerup |
| slime (슬라임) | 13 / 25 / 10 | idle, jump, attack |
| wisp (마법 생명체) | 22 / 31 / 12 | float, cast, burst |
| thornbloom (식물 몬스터) | 26 / 55 / 14 | idle, grow, whip |

## 13. 시각 검증과 반복

- 에셋마다 하위 에이전트가 렌더 → 확인 → 수정을 5~10회 반복했다(에이전트 보고 기준).
- 이 세션에서 직접 본 것: 8종 중 7종의 해상도 비교 이미지(wyvern은 flap 스트립만 봄), 검사 attack·wyvern flap 스트립, mech 조명 비교, 런타임 조명 장면 4장, 앱 캡처 5장. 나머지 스트립과 GIF는 생성만 하고 열어 보지 않았다.
- 평가: 64px 이상에서는 실루엣, 재질 구분, 외곽선이 정돈되어 읽힌다. 16px은 프레임에 동작 여백이 들어 있어 피사체가 약 10px이고 식별이 어렵다. 32px은 특징이 합쳐진다. 참고로 든 상용 게임 수준과 비교한 평가는 하지 않았다.
- 알려진 약점: wyvern은 날개가 접히는 프레임에서 막 패널이 겹친다. 검사는 프레임 높이의 약 45%만 차지한다. 일부 형태에서 띠가 윤곽을 따라간다(Codex 지적).

## 14. 성능

측정 환경: Apple M4(성능 코어 4, 효율 코어 6), 메모리 16GB, macOS 26.6.2, rustc 1.100.0 release 빌드, 스레드 10개. 다른 프로그램이 함께 실행 중이었다(측정 전 부하 평균 4.1).

### 제작용 3D 렌더 (CPU, `zpx bench`, 클립 25개, 해상도별 8,526프레임)

| 해상도 | 평균 ms/프레임 (클립 평균의 평균) | 클립별 최소~최대 | 16.67ms 초과 프레임 | 채운 픽셀 수 |
|---|---|---|---|---|
| 16 | 2.24 | 0.81~5.04 | 0 | 50~118 |
| 32 | 5.86 | 2.56~12.99 | 82 (1.0%) | 150~340 |
| 64 | 5.83 | 2.84~11.75 | 55 (0.6%) | 444~1,191 |
| 128 | 12.11 | 5.69~25.06 | 1,656 (19%) | 1,379~4,340 |
| 256 | 37.46 | 16.32~77.94 | 7,891 (93%) | 5,033~16,508 |

- 60FPS(16.67ms) 기준: 16~64px은 충족한다. 128px은 클립 25개 중 22개의 평균이 기준 안이다. **256px은 충족하지 못한다.**
- 이 시간은 한 프레임의 모든 채널을 함께 만드는 비용이다. 채널별 비용은 따로 측정하지 않았다.
- 애니메이션 연산(포즈·IK·스프링·이펙트, 클립 전체 bake): 클립당 0.26~16.07ms.
- 오브젝트 8개를 한 틱에 순차 렌더: 16px 16.99ms, 32px 42.09ms, 64px 51.81ms, 128px 98.48ms, 256px 276.10ms. 다수 오브젝트의 실시간 3D 렌더는 16px 근처에서만 기준에 가깝다.
- 메모리: bench 종료 시 상주 35.9MiB.
- 장시간(`zpx soak`, 64px, 120초, 19,665프레임): 10초 구간별 평균 5.11~7.53ms, 최대 47.17ms, 상주 메모리 22.6 → 22.8MiB.
- 내보내기(25클립 2,842프레임, 전 채널·GIF·메타 포함): 32px 18.4초, 64px 18.9초, 128px 38.5초. 256px 전체 내보내기 시간은 측정하지 않았다.
- CPU·GPU 사용률, 단일 스레드 성능은 이번에 측정하지 않았다.

### 게임용 2D 조명 (GPU, WebGL2, Chrome 159 헤드리스, ANGLE Metal, 캔버스 1030×633)

| 스프라이트 | 개수 | 장면 광원 | 평균 ms | p95 | p99 |
|---|---|---|---|---|---|
| 32px | 256 | 24 | 2.10 | 2.4 | 2.5 |
| 64px | 8 | 8 | 0.17 | 0.1 | 1.1 |
| 64px | 64 | 24 | 0.92 | 1.2 | 1.3 |
| 64px | 256 | 24 | 2.89 | 3.6 | 3.9 |
| 128px | 64 | 24 | 0.60 | 0.8 | 1.0 |
| 128px | 256 | 24 | 4.17 | 5.7 | 7.3 |

스프라이트 하나에는 가까운 광원 최대 8개가 적용된다. 접촉 그림자 10단계 포함. 측정한 모든 구성이 16.67ms 안이다.
주의: 브라우저 타이머 해상도가 0.1ms이고, 프레임 시간은 `gl.finish()`까지의 CPU 쪽 시간이다. 첫 프레임에는 텍스처 업로드가 포함된다(128px 첫 구성의 최대 435ms). 전체 표: `docs/engine/data/bench_gpu_relight.json`.

CPU 기준 구현(`relight.rs`, 스프라이트 1개): 64px에서 광원 1/4/8개 0.08/0.20/0.38ms, 256px에서 1.16/2.52/4.65ms.

## 15. 내보내기

`zpx export` 또는 스튜디오의 내보내기 탭. 투명 PNG 시트, 채널별 시트, packed, 램프 LUT, 60fps 개별 프레임(`--frames`), 클립별 GIF, 메타 JSON(프레임 좌표, 클립, 재질, 팔레트, 규약), 편집 가능한 원본(`<name>.asset.json`), 참조 셰이더(`relight.glsl`).
샘플 한 세트: `docs/engine/sample/slime_64/`. 전체 세트는 `node runtime/build-demo.mjs 32 64 128`로 다시 만든다(약 236MB라 저장소에는 넣지 않았다).
없는 것: 영상 파일(mp4 등), 여러 에셋을 한 장에 넣는 아틀라스.

## 16. 테스트

- `cd engine && cargo test --release`: 9개 통과. 채널 실루엣 일치(16~128px), 노멀 단위 길이·가시 반구, 결정성, 색 수 한도, 클러스터 정리의 고립 픽셀 감소, 홀드 프레임 동일성, 조명의 램프 색 유지와 광원 반응, 미리보기 블롭, 오류 문서 거부. 이 테스트가 보이는 픽셀의 노멀이 뒤를 향하는 결함을 찾아 고쳤다.
- `npm test`: 기존 35개 통과. `npx vite build` 통과. `cd src-tauri && cargo check` 통과.
- 스튜디오 화면에 대한 자동화 테스트는 없다.

## 17. 달성하지 못한 요구사항

1. 256px 60FPS 제작 렌더(평균 37.46ms). 128px도 일부 클립이 넘는다.
2. GPU 제작 렌더러, 하이브리드 방식의 구현과 비교.
3. 기존 파이프라인의 3D 방식으로 엔진 연결(에이전트의 엔진 에셋 자동 작성).
4. 3D 뷰포트 직접 편집.
5. 원근 투영, 반투명 재질, 선택적 AA, 가중 스키닝.
6. Roughness·Metallic·Specular·Height 개별 맵, 영상 내보내기, 다중 에셋 아틀라스.
7. 16px에서의 식별 가능한 표현, 32px에서의 특징 분리.
8. 윤곽 계단 재분배, 실루엣 경계의 시간 안정화.
9. CPU·GPU 사용률 측정, 채널별 비용 분리 측정, 256px 내보내기 시간, CPU와 GLSL 조명 결과의 픽셀 일치 검증.
10. 환경 오브젝트·무기 단독 에셋(요구된 8종 범주만 만들었다).

## 18. 실행 방법

```sh
cd engine && cargo build --release            # zpx 실행 파일
node assets/build.mjs                          # assets/src/*.mjs → assets/*.zpa.json
./engine/target/release/zpx sizes assets/mech.zpa.json --out mech_sizes.png
./engine/target/release/zpx clip assets/mech.zpa.json fire --res 64 --out out --gif 4
./engine/target/release/zpx export assets/mech.zpa.json --res 64 --out out/mech_64 --frames
./engine/target/release/zpx relight assets/mech.zpa.json --res 128 --out relight.png
./engine/target/release/zpx flicker assets/mech.zpa.json --res 64
./engine/target/release/zpx bench assets/*.zpa.json --json bench.json
./engine/target/release/zpx soak assets/*.zpa.json --res 64 --seconds 120
cd engine && cargo test --release

npm run app                                    # 앱: View → Engine studio
node runtime/build-demo.mjs 32 64 128          # 조명 테스트 장면용 세트
python3 -m http.server --directory runtime 5391   # http://127.0.0.1:5391/index.html
node runtime/bench-chrome.mjs "http://127.0.0.1:5391/index.html?bench=1" gpu.json
```

문서: `docs/engine/authoring.md`(에셋 작성), `docs/engine/runtime.md`(게임에서 사용), `docs/engine/reviews/`(Codex 검토 원문), `docs/engine/data/`(측정 원자료).
