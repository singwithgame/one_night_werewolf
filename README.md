# One Night Werewolf (Web) 🐺

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

유명 보드게임 **'한밤의 늑대인간 (One Night Ultimate Werewolf)'**을 웹 환경에서 간편하게 플레이할 수 있도록 구현한 오픈소스 프로젝트입니다.  
Firebase Realtime Database 기반의 서버리스 아키텍처로, 별도의 백엔드 서버 구축 없이 프론트엔드만으로 실시간 멀티플레이어 게임을 구동할 수 있습니다.

---

## ✨ 주요 기능

- **회원가입 없는 익명 멀티플레이**: 닉네임과 6자리 방 코드만으로 3~10명이 즉시 실시간 게임 진행
- **16:9 공용 테이블 보드 (보기 전용)**: 태블릿·노트북·모니터에 `#/board/방코드` 화면을 띄워 모두 함께 보며 토론 가능 (선택 사항)
  - 대기실 및 방장 화면에서 버튼 한 번으로 새 창 열기 및 링크 복사 지원
  - 가로 16:9 비율 고정 + 무스크롤 한 화면 구성 (밤/낮 다크·라이트 테마 자동 전환)
  - **비밀 정보 완전 차단**: 개인 역할, 밤 행동/결과, 비밀 투표 대상은 게임 종료(`END`) 전까지 공용 보드에 절대 노출되지 않음
- **모바일 단독 플레이 완벽 지원**: 공용 보드를 띄우지 않고 각자 스마트폰(세로 화면)만으로도 100% 플레이 가능
- **자동화된 밤 행동 처리**: 도플갱어·늑대인간·하수인·프리메이슨·예언자·강도·말썽쟁이·주정뱅이·불면증환자·사냥꾼·무두장이·마을주민 등 12종 직업과 원작 순서 기반 역할 교환 로직 자동 계산
- **과거 게임 기록(History) 열람**: 관리자 비밀번호 인증 후 아코디언 UI로 승패 결과, 처형 대상, 투표 내역, 밤 행동 기록 조회

---

## 🖥 공용 테이블 보드 사용법

1. **방장 / 대기실에서 바로 열기**
   - 대기실 입장 코드 하단의 **`공용 보드 새 창으로 열기`** 버튼을 누르거나, 게임 진행 중 방장 화면 우측 상단의 **`공용 보드 열기`** 버튼을 누르면 `#/board/방코드`가 새 창으로 열립니다.
2. **태블릿·모니터에서 직접 접속하기**
   - 첫 화면 하단의 **`공용 보드 화면 열기`**를 클릭하거나 브라우저 주소창에 `.../one_night_werewolf/#/board/방코드`를 직접 입력해 연결할 수 있습니다.
3. **표시되는 정보 (보기 전용)**
   - **공개 정보만 실시간 동기화**: 현재 라운드/진행 단계, 낮 토론 타이머, 중앙 테이블 카드 3장(종료 시 공개), 참가자별 준비/행동/투표 완료 상태, 이번 게임 직업 구성 및 밤 해결 순서, 실시간 공개 진행 로그
   - **비공개 정보 완전 차단**: 개인 역할, 밤 능력 선택 대상 및 결과, 투표 중 지목 대상은 절대 표시되지 않으며 게임 종료 후에만 최종 결과가 공개됩니다.

---

## 🚀 시작하기 (로컬 환경 세팅)

이 레포지토리를 복제(Clone)하여 나만의 웹 게임 서버를 띄우거나 직업을 커스터마이징할 수 있습니다.

### 1. 레포지토리 클론 및 패키지 설치

```bash
git clone https://github.com/singwithgame/one_night_werewolf.git
cd one_night_werewolf
npm install
```

### 2. Firebase 프로젝트 생성 및 Realtime Database 설정

이 프로젝트는 **Firebase Realtime Database**를 사용합니다.

1. [Firebase Console](https://console.firebase.google.com/)에서 새 프로젝트를 생성합니다.
2. **Realtime Database**를 생성하고, 보안 규칙(`database.rules.json`)을 아래와 같이 설정합니다.
   ```json
   {
     "rules": {
       "rooms": {
         ".read": true,
         ".write": true
       },
       "history": {
         ".read": true,
         ".write": true
       }
     }
   }
   ```
   *(익명 닉네임 접속 기반이므로 게임 데이터 경로인 `rooms`와 `history`만 읽기/쓰기를 허용합니다.)*
3. 프로젝트 설정에서 **웹 앱(Web App)**을 추가하고 Firebase SDK 구성 정보를 확인합니다.

### 3. 환경 변수(`.env`) 설정

프로젝트 루트에 `.env` 파일을 생성하고(`.env.example` 참고) Firebase 구성 정보와 방장/기록 조회용 관리자 비밀번호를 입력합니다.

```env
VITE_FIREBASE_API_KEY="본인의_API_KEY"
VITE_FIREBASE_AUTH_DOMAIN="본인의_AUTH_DOMAIN"
VITE_FIREBASE_DATABASE_URL="본인의_DATABASE_URL"
VITE_FIREBASE_PROJECT_ID="본인의_PROJECT_ID"
VITE_FIREBASE_STORAGE_BUCKET="본인의_STORAGE_BUCKET"
VITE_FIREBASE_MESSAGING_SENDER_ID="본인의_MESSAGING_SENDER_ID"
VITE_FIREBASE_APP_ID="본인의_APP_ID"
VITE_ADMIN_PASSWORD="방_생성_및_기록조회용_관리자_비밀번호"
```

### 4. 로컬 서버 실행

```bash
npm run dev
```

브라우저에서 `http://localhost:5173/one_night_werewolf/` 로 접속해 정상 동작을 확인합니다.

---

## 🛠 배포 (Deployment)

### GitHub Pages (자동 배포 포함)
이 레포지토리에는 `.github/workflows` 배포 워크플로우가 포함되어 있습니다. GitHub 저장소의 **Settings → Secrets and variables → Actions**에 위 `.env` 항목(`VITE_FIREBASE_*`, `VITE_ADMIN_PASSWORD`)을 등록한 뒤 `main` 브랜치에 푸시하면 자동 빌드·배포됩니다.

### 기타 정적 호스팅 (Vercel, Netlify, Firebase Hosting 등)

```bash
npm run build
```

생성된 `dist/` 폴더를 배포하며, 배포 플랫폼 환경 변수에도 동일한 `VITE_*` 값을 설정해야 합니다. (다른 서브 경로에 배포할 경우 `vite.config.ts`의 `base` 옵션을 환경에 맞게 수정하세요.)

---

## 📄 라이선스 (License)

본 레포지토리에 포함된 **소스 코드(Source Code)**는 [MIT 라이선스](LICENSE) 하에 배포됩니다.  
라이선스 전문과 저작권 고지는 [LICENSE](LICENSE) 파일에서 확인할 수 있으며, 저작권 고지를 유지하는 조건으로 자유롭게 사용·수정·배포할 수 있습니다.

> **저작권 유의사항 (Disclaimer)**  
> 본 프로젝트는 오픈소스 웹 애플리케이션 구현 코드입니다. '한밤의 늑대인간(One Night Ultimate Werewolf)'의 상표명, 캐릭터/직업 명칭, 원작 보드게임의 규칙 등 원작 게임 자체의 지식재산권(IP)은 원작사인 **Bézier Games** 및 해당 권리자에게 있습니다. 본 코드를 활용해 공개적인 상업 서비스를 운영할 경우 원작자의 권리를 침해하지 않도록 유의해 주시기 바랍니다.
