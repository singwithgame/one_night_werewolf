import { useCallback, useEffect, useRef, useState } from 'react';
import { onDisconnect, onValue, ref, set } from 'firebase/database';
import { AlertTriangle, Crown, Monitor, RefreshCw } from 'lucide-react';
import { db, ensureAnonymousAuth } from './lib/firebase';
import { useGameStore, type GamePhase } from './store/gameStore';
import { openBoardWindow } from './lib/gameMeta';
import { claimHost, pickNextHostUid, type RoomPlayerRecord } from './services/roomService';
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

const IN_ROOM_PHASES: GamePhase[] = ['SETUP', 'NIGHT', 'NIGHT_RESULT', 'DAY', 'VOTING', 'END'];
const EMPTY_PLAYERS: Record<string, RoomPlayerRecord> = {};
const EMPTY_PRESENCE: Record<string, boolean> = {};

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
  const {
    uid,
    phase,
    roomId,
    hostUid,
    isHost,
    roomMissing,
    setUid,
    setHostUid,
    setHost,
    setPhase,
    setRoomMissing,
    resetGame,
  } = useGameStore();

  const [boardRoute, setBoardRoute] = useState<BoardRouteMatch>(() =>
    parseBoardHash(window.location.hash)
  );
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [roomSnapshot, setRoomSnapshot] = useState<{
    roomId: string | null;
    players: Record<string, RoomPlayerRecord>;
    presence: Record<string, boolean>;
  }>({ roomId: null, players: {}, presence: {} });
  const [claimingHost, setClaimingHost] = useState(false);

  const autoClaimingRef = useRef(false);
  const roomExistsRef = useRef(false);

  const handleRetryAuth = useCallback(async () => {
    setAuthError(null);
    try {
      const authedUid = await ensureAnonymousAuth();
      setUid(authedUid);
      setAuthReady(true);
    } catch (err) {
      console.error('Firebase 익명 인증 실패:', err);
      setAuthError('서버 인증에 실패했습니다. 네트워크 연결을 확인한 뒤 다시 시도해주세요.');
    }
  }, [setUid]);

  // 앱 최초 구동 시 Firebase 익명 인증을 완료한 뒤 DB 구독을 허용
  useEffect(() => {
    let active = true;
    ensureAnonymousAuth()
      .then((authedUid) => {
        if (!active) return;
        setUid(authedUid);
        setAuthReady(true);
      })
      .catch((err) => {
        console.error('Firebase 익명 인증 실패:', err);
        if (active) {
          setAuthError('서버 인증에 실패했습니다. 네트워크 연결을 확인한 뒤 다시 시도해주세요.');
        }
      });
    return () => {
      active = false;
    };
  }, [setUid]);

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
    // 로비, 셋업, 밤, 밤 결과(및 방 종료 복구 화면)는 다크모드
    // 낮, 투표, 종료(과거기록 포함)는 라이트모드
    if (roomMissing || ['LOBBY', 'SETUP', 'NIGHT', 'NIGHT_RESULT'].includes(phase)) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [phase, boardRoute.isBoard, roomMissing]);

  const isInRoomPhase = !boardRoute.isBoard && IN_ROOM_PHASES.includes(phase);
  const roomPlayers =
    isInRoomPhase && roomId && roomSnapshot.roomId === roomId ? roomSnapshot.players : EMPTY_PLAYERS;
  const roomPresence =
    isInRoomPhase && roomId && roomSnapshot.roomId === roomId ? roomSnapshot.presence : EMPTY_PRESENCE;

  // 진행 중인 방의 존재 여부·페이즈·방장 변경·참가자 목록을 통합 감시 (W2)
  useEffect(() => {
    if (!authReady || !isInRoomPhase) {
      roomExistsRef.current = false;
      return;
    }

    if (!roomId) {
      roomExistsRef.current = false;
      setRoomMissing(true);
      return;
    }

    const infoRef = ref(db, `rooms/${roomId}/info`);
    const unsubInfo = onValue(infoRef, (snap) => {
      if (!snap.exists()) {
        roomExistsRef.current = false;
        setRoomMissing(true);
        setHostUid(null);
        setHost(false);
        return;
      }

      roomExistsRef.current = true;
      setRoomMissing(false);
      const info = snap.val() as { hostUid?: string; phase?: GamePhase };
      const currentHostUid = info.hostUid || null;
      setHostUid(currentHostUid);
      setHost(Boolean(uid && currentHostUid === uid));

      if (info.phase && info.phase !== useGameStore.getState().phase) {
        setPhase(info.phase);
      }
    });

    const playersRef = ref(db, `rooms/${roomId}/players`);
    const unsubPlayers = onValue(playersRef, (snap) => {
      const nextPlayers = snap.exists() ? (snap.val() as Record<string, RoomPlayerRecord>) : {};
      setRoomSnapshot((prev) => ({
        roomId,
        players: nextPlayers,
        presence: prev.roomId === roomId ? prev.presence : {},
      }));
    });

    const presenceRef = ref(db, `rooms/${roomId}/presence`);
    const unsubPresence = onValue(presenceRef, (snap) => {
      const nextPresence = snap.exists() ? (snap.val() as Record<string, boolean>) : {};
      setRoomSnapshot((prev) => ({
        roomId,
        players: prev.roomId === roomId ? prev.players : {},
        presence: nextPresence,
      }));
    });

    return () => {
      unsubInfo();
      unsubPlayers();
      unsubPresence();
    };
  }, [authReady, isInRoomPhase, roomId, uid, setHost, setHostUid, setPhase, setRoomMissing]);

  // 현재 방 참가자 접속 상태(presence) 유지 및 연결 종료 시 자동 해제
  const isMemberOfRoom = Boolean(uid && roomPlayers[uid]);
  useEffect(() => {
    if (!authReady || !isInRoomPhase || !roomId || !uid || !isMemberOfRoom || roomMissing) {
      return;
    }

    const connectedRef = ref(db, '.info/connected');
    const myPresenceRef = ref(db, `rooms/${roomId}/presence/${uid}`);
    const unsubConnected = onValue(connectedRef, (snap) => {
      if (snap.val() === true && roomExistsRef.current) {
        void onDisconnect(myPresenceRef)
          .remove()
          .then(() => {
            if (roomExistsRef.current) {
              return set(myPresenceRef, true);
            }
          })
          .catch(() => {});
      }
    });

    return () => {
      unsubConnected();
    };
  }, [authReady, isInRoomPhase, roomId, uid, isMemberOfRoom, roomMissing]);

  // 방장이 players 목록에서 사라진 경우 첫 번째 활성 플레이어에게 방장 권한 자동 위임 (W2)
  const hostMissingFromPlayers = Boolean(
    isInRoomPhase &&
      roomId &&
      !roomMissing &&
      hostUid &&
      Object.keys(roomPlayers).length > 0 &&
      !roomPlayers[hostUid]
  );
  const hostOffline = Boolean(
    isInRoomPhase &&
      roomId &&
      !roomMissing &&
      hostUid &&
      roomPlayers[hostUid] &&
      !roomPresence[hostUid]
  );

  useEffect(() => {
    if (!roomId || !uid || !isMemberOfRoom || !hostMissingFromPlayers) return;
    if (autoClaimingRef.current) return;

    const firstCandidateUid = pickNextHostUid(roomPlayers);
    if (firstCandidateUid !== uid) return;

    autoClaimingRef.current = true;
    void claimHost(roomId, uid)
      .catch((err) => {
        console.error('방장 자동 위임 실패:', err);
      })
      .finally(() => {
        autoClaimingRef.current = false;
      });
  }, [roomId, uid, isMemberOfRoom, hostMissingFromPlayers, roomPlayers]);

  const handleManualClaimHost = async () => {
    if (!roomId || !uid || claimingHost) return;
    setClaimingHost(true);
    try {
      await claimHost(roomId, uid);
    } catch (err) {
      console.error('방장 이어받기 실패:', err);
    } finally {
      setClaimingHost(false);
    }
  };

  // 인증 대기 또는 오류 화면
  if (!authReady) {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center p-4 bg-background text-foreground">
        <div className="w-full max-w-sm bg-surface-card border border-border rounded-xl p-8 text-center space-y-4 shadow-lg">
          <h1 className="font-display text-3xl font-bold text-primary">One Night</h1>
          {authError ? (
            <>
              <p className="text-sm text-destructive bg-destructive/10 py-2.5 px-3 rounded-lg">
                {authError}
              </p>
              <button
                type="button"
                onClick={() => void handleRetryAuth()}
                className="inline-flex items-center justify-center gap-2 w-full bg-primary text-primary-foreground py-3 rounded-xl font-bold hover:opacity-90 active:scale-95 transition-all"
              >
                <RefreshCw className="w-4 h-4" />
                다시 시도하기
              </button>
            </>
          ) : (
            <p className="text-sm text-text-secondary animate-pulse">서버 연결 중...</p>
          )}
        </div>
      </div>
    );
  }

  // 전용 공용 보드 URL (#/board 또는 #/board/방코드)
  if (boardRoute.isBoard) {
    return <BoardPage initialRoomId={boardRoute.roomId} />;
  }

  // 방이 삭제되었거나 존재하지 않게 된 경우 빈 화면 갇힘 복구 (W2)
  if (isInRoomPhase && (roomMissing || !roomId)) {
    return (
      <div className="min-h-[100dvh] w-full flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-surface-card border border-border rounded-xl p-8 text-center space-y-6 shadow-lg animate-in fade-in duration-300">
          <div className="w-14 h-14 mx-auto rounded-full bg-destructive/15 border border-destructive/30 flex items-center justify-center">
            <AlertTriangle className="w-7 h-7 text-destructive" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-2xl font-bold text-foreground">
              방이 종료되었거나 찾을 수 없습니다
            </h2>
            <p className="text-sm text-text-secondary leading-relaxed">
              방장이 방을 닫았거나 유효 기간이 만료되어 더 이상 진행할 수 없는 방입니다.
            </p>
          </div>
          <button
            type="button"
            onClick={() => resetGame()}
            className="w-full bg-primary text-primary-foreground py-4 rounded-xl font-bold tracking-wide hover:opacity-90 active:scale-95 transition-all shadow-md"
          >
            로비로 돌아가기
          </button>
        </div>
      </div>
    );
  }

  const showHostBoardShortcut =
    isHost && Boolean(roomId) && !['LOBBY', 'SETUP', 'HISTORY'].includes(phase);
  const showTakeoverBanner =
    isInRoomPhase && isMemberOfRoom && !isHost && (hostMissingFromPlayers || hostOffline);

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

      {showTakeoverBanner && (
        <div className="w-full max-w-md mx-auto mb-4 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 flex items-center justify-between gap-3 shadow-sm">
          <div className="text-left">
            <p className="text-xs font-bold text-primary flex items-center gap-1.5">
              <Crown className="w-3.5 h-3.5" />
              방장이 자리를 비웠습니다
            </p>
            <p className="text-[11px] text-text-secondary mt-0.5">
              게임 진행이 멈췄다면 방장 권한을 이어받을 수 있습니다.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleManualClaimHost()}
            disabled={claimingHost}
            className="shrink-0 bg-primary text-primary-foreground px-3.5 py-2 rounded-lg text-xs font-bold hover:opacity-90 active:scale-95 transition-all disabled:opacity-50"
          >
            {claimingHost ? '위임 중...' : '방장 이어받기'}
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
