import { useState, useEffect, useMemo } from 'react';
import { ref, onValue, set } from 'firebase/database';
import { db, getCurrentUid } from '../lib/firebase';
import { useGameStore } from '../store/gameStore';
import { finalizeGameAndSaveHistory } from '../services/gameService';

export default function VotingPage() {
  const { roomId, isHost, uid: storeUid, setPhase, setRoomMissing } = useGameStore();
  const uid = storeUid || getCurrentUid() || '';

  const [players, setPlayers] = useState<{ uid: string; nickname: string }[]>([]);
  const [votedPlayers, setVotedPlayers] = useState<Record<string, boolean>>({});
  const [myVote, setMyVote] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  // 기기별 무작위 투표 순서를 유지하기 위한 세션 시드 (P-011)
  const [shuffleSeed] = useState(() => Math.floor(Math.random() * 1_000_000_000));

  // 페이즈 변경 및 방 삭제 감지
  useEffect(() => {
    if (!roomId) return;
    const phaseRef = ref(db, `rooms/${roomId}/info/phase`);
    const unsubPhase = onValue(phaseRef, (snap) => {
      if (snap.exists()) {
        const newPhase = snap.val();
        if (newPhase !== 'VOTING') setPhase(newPhase);
      } else {
        setRoomMissing(true);
      }
    });
    return () => unsubPhase();
  }, [roomId, setPhase, setRoomMissing]);

  // 공개 투표 완료 현황과 본인 비밀 투표 대상만 분리 구독 (W3)
  useEffect(() => {
    if (!roomId || !uid) return;
    const playersRef = ref(db, `rooms/${roomId}/players`);
    const unsubscribePlayers = onValue(playersRef, (snap) => {
      if (snap.exists()) {
        const data = snap.val();
        setPlayers(Object.keys(data).map((key) => ({ uid: key, nickname: data[key].nickname })));
      }
    });

    const votedRef = ref(db, `rooms/${roomId}/game/votedPlayers`);
    const unsubscribeVoted = onValue(votedRef, (snap) => {
      if (snap.exists()) setVotedPlayers(snap.val());
      else setVotedPlayers({});
    });

    const myVoteRef = ref(db, `roomSecrets/${roomId}/votes/${uid}`);
    const unsubscribeMyVote = onValue(myVoteRef, (snap) => {
      setMyVote(snap.exists() ? (snap.val() as string) : null);
    });

    return () => {
      unsubscribePlayers();
      unsubscribeVoted();
      unsubscribeMyVote();
    };
  }, [roomId, uid]);

  // 실제 투표 대상은 비밀 경로에, 투표 완료 여부만 공개 경로에 기록
  const handleVote = async (targetId: string) => {
    if (!roomId || !uid) return;
    setMyVote(targetId);
    await set(ref(db, `roomSecrets/${roomId}/votes/${uid}`), targetId);
    await set(ref(db, `rooms/${roomId}/game/votedPlayers/${uid}`), true);
  };

  const handleEndGame = async () => {
    if (!roomId || !isHost || ending) return;
    setEnding(true);
    try {
      await finalizeGameAndSaveHistory(roomId);
    } catch (e) {
      console.error('투표 집행 실패:', e);
    } finally {
      setEnding(false);
    }
  };

  const votedCount = Object.keys(votedPlayers).length;
  const allVoted = votedCount === players.length && players.length > 0;

  const shuffledPlayers = useMemo(() => {
    const hashOrder = (id: string) => {
      let h = shuffleSeed;
      for (let i = 0; i < id.length; i++) {
        h = (Math.imul(31, h) + id.charCodeAt(i)) | 0;
      }
      return h;
    };
    return [...players].sort((a, b) => hashOrder(a.uid) - hashOrder(b.uid));
  }, [players, shuffleSeed]);

  return (
    <div className="flex flex-col items-center justify-center space-y-8 animate-in fade-in duration-500 w-full text-center">
      <div className="space-y-2">
        <h1 className="font-display text-4xl font-bold text-destructive tracking-tight">Voting</h1>
        <p className="text-base text-text-secondary">누구를 처형할지 지목하세요. (언제든 변경 가능)</p>
        <p className="text-sm font-medium bg-input-background px-4 py-1 rounded-full border border-border inline-block mt-2">
          투표 현황: {votedCount} / {players.length}
        </p>
      </div>

      <div className="w-full max-w-sm relative">
        <div className="bg-surface-card border border-border rounded-xl p-4 shadow-sm h-72 overflow-y-auto space-y-3 snap-y snap-mandatory scrollbar-hide py-8">
          {shuffledPlayers.map((p) => (
            <button
              key={p.uid}
              onClick={() => void handleVote(p.uid)}
              className={`w-full p-4 rounded-xl font-bold transition-all snap-center flex items-center justify-center ${
                myVote === p.uid
                  ? 'bg-destructive text-destructive-foreground scale-[1.02] shadow-md border-transparent'
                  : 'bg-input-background border-border text-foreground hover:bg-muted'
              }`}
            >
              {p.nickname} {p.uid === uid && '(나)'}
            </button>
          ))}
        </div>
        <div className="absolute top-0 left-0 w-full h-8 bg-gradient-to-b from-surface-card to-transparent pointer-events-none rounded-t-xl" />
        <div className="absolute bottom-0 left-0 w-full h-8 bg-gradient-to-t from-surface-card to-transparent pointer-events-none rounded-b-xl" />
      </div>

      <div className="w-full">
        {myVote ? (
          <p className="text-primary font-bold animate-pulse">투표가 반영되었습니다. 방장의 집행을 기다리세요.</p>
        ) : (
          <p className="text-text-tertiary">스크롤하여 투표 대상을 선택하세요.</p>
        )}
      </div>

      {isHost && (
        <div className="w-full pt-4 border-t border-border mt-4">
          <button
            onClick={() => void handleEndGame()}
            disabled={ending}
            className={`w-full px-6 py-4 rounded-full font-bold tracking-wide transition-all shadow-md disabled:opacity-50 ${
              allVoted
                ? 'bg-destructive text-destructive-foreground text-lg animate-pulse hover:scale-105 active:scale-95'
                : 'border border-border text-text-tertiary hover:bg-muted active:scale-95 text-sm'
            }`}
          >
            {ending ? '결과 집계 중...' : allVoted ? '투표 집행 (결과 보기)' : '모두 스킵하고 집행'}
          </button>
        </div>
      )}
    </div>
  );
}
