# One Night Werewolf (Web) 🐺

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

유명 보드게임 **'한밤의 늑대인간 (One Night Ultimate Werewolf)'**을 웹 환경에서 누구나 쉽게 플레이할 수 있도록 구현한 오픈소스 프로젝트입니다. 
서버리스 아키텍처(Firebase)를 기반으로 하여, 별도의 복잡한 백엔드 서버 구축 없이 프론트엔드 코드만으로 실시간 멀티플레이어 게임을 구동할 수 있습니다.

## ✨ 주요 기능
- **회원가입 없는 익명 멀티플레이**: 닉네임과 방 비밀번호만으로 간편하게 실시간 동기화 게임 진행
- **자동화된 밤 행동 처리 (서버리스 계산)**: 도플갱어, 강도, 주정뱅이 등 복잡한 역할 교환 로직을 호스트(방장) 클라이언트가 자동으로 계산하여 각자에게 결과만 통보
- **다양한 직업 완벽 구현**: 늑대인간, 도플갱어, 예언자, 말썽쟁이, 불면증환자 등 원작의 핵심 직업들 지원
- **과거 기록(History) 열람**: 승패 결과, 처형된 플레이어, 능력 사용 내역 등을 상세하게 기록 및 조회 가능
- **반응형 웹 UI**: 모바일, 태블릿, 데스크톱 어디서든 쾌적하게 즐길 수 있는 직관적인 디자인 (다크 모드 기본)

---

## 🚀 시작하기 (로컬 환경 세팅)

이 레포지토리를 복제(Clone)하여 본인만의 웹 게임 서버를 띄우거나, 코드를 수정하여 새로운 직업을 추가해 볼 수 있습니다.

### 1. 레포지토리 클론 및 패키지 설치
\`\`\`bash
git clone https://github.com/singwithgame/one_night_werewolf.git
cd one_night_werewolf
npm install
\`\`\`

### 2. Firebase 프로젝트 생성 및 설정
이 프로젝트는 **Firebase Realtime Database**를 데이터베이스로 사용합니다.
1. [Firebase Console](https://console.firebase.google.com/)에 접속하여 새 프로젝트를 생성합니다.
2. **Realtime Database**를 활성화하고, 데이터베이스 규칙(Rules)을 다음과 같이 설정합니다.
   \`\`\`json
   {
     "rules": {
       "rooms": { ".read": true, ".write": true },
       "history": { ".read": true, ".write": true }
     }
   }
   \`\`\`
   *(주의: 이 프로젝트는 익명 접속을 기반으로 하므로 `.read`, `.write`를 true로 설정합니다.)*
3. 프로젝트 설정에서 **웹 앱(Web App)**을 추가하고 Firebase SDK 구성(Config) 정보를 확인합니다.

### 3. 환경 변수(.env) 설정
프로젝트 최상단 루트 디렉토리에 `.env` 파일을 생성하고, Firebase에서 발급받은 구성 정보를 아래 양식에 맞게 입력합니다.

\`\`\`env
VITE_FIREBASE_API_KEY="본인의_API_KEY"
VITE_FIREBASE_AUTH_DOMAIN="본인의_AUTH_DOMAIN"
VITE_FIREBASE_DATABASE_URL="본인의_DATABASE_URL"
VITE_FIREBASE_PROJECT_ID="본인의_PROJECT_ID"
VITE_FIREBASE_STORAGE_BUCKET="본인의_STORAGE_BUCKET"
VITE_FIREBASE_MESSAGING_SENDER_ID="본인의_MESSAGING_SENDER_ID"
VITE_FIREBASE_APP_ID="본인의_APP_ID"
\`\`\`

### 4. 로컬 서버 실행
\`\`\`bash
npm run dev
\`\`\`
브라우저에서 \`http://localhost:5173\` 으로 접속하여 게임이 정상적으로 실행되는지 확인합니다.

---

## 🛠 배포 (Deployment)
Vercel, Netlify, Firebase Hosting 등을 이용하여 손쉽게 배포할 수 있습니다.

\`\`\`bash
npm run build
\`\`\`
위 명령어를 통해 생성된 \`dist/\` 폴더를 호스팅 서비스에 업로드하면 됩니다. (단, 배포 플랫폼의 환경 변수 설정란에도 \`.env\`와 동일한 VITE 변수들을 추가해주어야 합니다.)

---

## 📄 라이선스 (License)

본 레포지토리에 포함된 **소스 코드(Source Code)**는 [MIT 라이선스](LICENSE) 하에 배포됩니다. 누구나 자유롭게 코드를 수정하고 상업적/비상업적으로 활용할 수 있습니다.

> **저작권 유의사항 (Disclaimer)**  
> 본 프로젝트는 게임 시스템 구현을 위한 오픈소스 코드 템플릿입니다. '한밤의 늑대인간(One Night Ultimate Werewolf)'이라는 상표명, 직업명, 원작 게임의 규칙 및 고유 명사 등 게임 자체의 지적 재산권(IP)은 원작자인 **Bézier Games** 및 해당 권리자에게 있습니다. 본 프로젝트의 코드를 사용하여 공개적인 상업 서비스를 영위할 경우 원작자의 IP를 침해하지 않도록 주의하시기 바랍니다.
