import { useEffect, useState } from 'react';
import { Monitor } from 'lucide-react';
import { useGameStore } from './store/gameStore';
import { openBoardWindow } from './lib/gameMeta';
import LobbyPage from './pages/LobbyPage';
import SetupPage from './pages/SetupPage';
import NightPage from './pages/NightPage';
import NightResultPage from './pages/NightResultPage';
import DayPage from './pages/DayPage';
import VotingPage from './pages/VotingPage';
import EndPage from './pages/EndPage';
import HistoryPage from './pages/HistoryPage';
import BoardPage from './pages/BoardPage';

interface BoardRouteMatch {
  isBoard: boolean;
  roomId: string | null;
}

function parseBoardHash(hash: string): BoardRouteMatch {
  const match = hash.match(/^#\/board(?:\/([^/?#]+))?\/?$/i);
  if (!match) {
    return { isBoard: false, roomId: null };
  }
  return {
    isBoard: true,
    roomId: match[1] ? decodeURIComponent(match[1]) : null,
  };
}

function App() {
  const { phase, roomId, isHost } = useGameStore();
  const [boardRoute, setBoardRoute] = useState<BoardRouteMatch>(() =>
    parseBoardHash(window.location.hash)
  );

  // Listen to hash route changes (#/board or #/board/:roomId)
  useEffect(() => {
    const handleHashChange = () => {
      setBoardRoute(parseBoardHash(window.location.hash));
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Handle Dark/Light mode based on Phase (only for normal mobile player view)
  useEffect(() => {
    if (boardRoute.isBoard) return;
    const root = document.documentElement;
    // 로비, 셋업, 밤, 밤 결과까지는 다크모드
    // 낮, 투표, 종료(과거기록 포함)는 라이트모드
    if (['LOBBY', 'SETUP', 'NIGHT', 'NIGHT_RESULT'].includes(phase)) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [phase, boardRoute.isBoard]);

  // 전용 공용 보드 URL (#/board 또는 #/board/방코드)
  if (boardRoute.isBoard) {
    return <BoardPage initialRoomId={boardRoute.roomId} />;
  }

  const showHostBoardShortcut =
    isHost && Boolean(roomId) && !['LOBBY', 'SETUP', 'HISTORY'].includes(phase);

  return (
    <div className="min-h-[100dvh] w-full transition-colors duration-700 ease-in-out flex flex-col items-center justify-center p-4">
      {showHostBoardShortcut && roomId && (
        <div className="w-full max-w-md mx-auto flex justify-end mb-3">
          <button
            type="button"
            onClick={() => openBoardWindow(roomId)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-card px-3 py-1.5 text-xs font-semibold text-text-secondary hover:text-primary hover:border-primary/50 transition-colors shadow-sm"
          >
            <Monitor className="w-3.5 h-3.5" />
            공용 보드 열기
          </button>
        </div>
      )}
      <div className="w-full max-w-md mx-auto">
        {phase === 'LOBBY' && <LobbyPage />}
        {phase === 'SETUP' && <SetupPage />}
        {phase === 'NIGHT' && <NightPage />}
        {phase === 'NIGHT_RESULT' && <NightResultPage />}
        {phase === 'DAY' && <DayPage />}
        {phase === 'VOTING' && <VotingPage />}
        {phase === 'END' && <EndPage />}
        {phase === 'HISTORY' && <HistoryPage />}
      </div>
    </div>
  );
}

export default App;
