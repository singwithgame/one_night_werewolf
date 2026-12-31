import { useState, useEffect } from 'react';
import { ref, onValue } from 'firebase/database';
import { db, getCurrentUid } from '../lib/firebase';
import { useGameStore } from '../store/gameStore';
import { getRoleLabel } from '../lib/gameMeta';
import { resetRoundToSetup } from '../services/gameService';
import { leaveRoom } from '../services/roomService';

export default function EndPage() {
  const { roomId, isHost, uid: storeUid, setPhase, setRoomMissing, resetGame } = useGameStore();
  const uid = storeUid || getCurrentUid() || '';

  const [votes, setVotes] = useState<Record<string, string>>({});
  const [players, setPlayers] = useState<Record<string, any>>({});
  const [initialRoles, setInitialRoles] = useState<Record<string, string>>({});
  const [finalRoles, setFinalRoles] = useState<Record<string, string>>({});
  const [nightResults, setNightResults] = useState<Record<string, string>>({});

  // 페이즈 변경 및 방 삭제 감지 (W2)
  useEffect(() => {
    if (!roomId) return;
    const phaseRef = ref(db, `rooms/${roomId}/info/phase`);
    const unsubPhase = onValue(phaseRef, (snap) => {
      if (snap.exists()) {
        const newPhase = snap.val();
        if (newPhase !== 'END') setPhase(newPhase);
      } else {
        setRoomMissing(true);
      }
    });
    return () => unsubPhase();
  }, [roomId, setPhase, setRoomMissing]);

  // END 페이즈에서만 공개 요약(rooms/$roomId/game)을 읽어 최종 역할을 표시
  useEffect(() => {
    if (!roomId) return;

    const gameRef = ref(db, `rooms/${roomId}/game`);
    const unsub = onValue(gameRef, (snap) => {
      if (snap.exists()) {
        const data = snap.val();
        setVotes(data.votes || {});
        setInitialRoles(data.initialRoles || {});
        setFinalRoles(data.currentRoles || {});
        setNightResults(data.nightResults || {});
      }
    });

    const playersRef = ref(db, `rooms/${roomId}/players`);
    const unsubPlayers = onValue(playersRef, (snap) => {
      if (snap.exists()) setPlayers(snap.val());
    });

    return () => {
      unsub();
      unsubPlayers();
    };
  }, [roomId]);

  // 투표 결과 집계
  const voteCounts: Record<string, number> = {};
  Object.values(votes).forEach((targetUid) => {
    voteCounts[targetUid] = (voteCounts[targetUid] || 0) + 1;
  });

  const maxVotes = Math.max(...Object.values(voteCounts), 0);
  // maxVotes가 1이면 무효표(평화)
  const deadPlayers =
    maxVotes > 1 ? Object.keys(voteCounts).filter((playerUid) => voteCounts[playerUid] === maxVotes) : [];

  // 승패 판정 로직
  let winningTeam = '';
  let winReason = '';

  const deadRoles = deadPlayers.map((playerUid) => finalRoles[playerUid]);
  const isTannerDead = deadRoles.includes('TANNER');
  const isWolfDead = deadRoles.includes('WEREWOLF');

  const wolvesInTown = Object.keys(players).filter((playerUid) => finalRoles[playerUid] === 'WEREWOLF');
  const minionsInTown = Object.keys(players).filter((playerUid) => finalRoles[playerUid] === 'MINION');

  if (isTannerDead) {
    winningTeam = '무두장이';
    winReason = '무두장이가 처형당했습니다!';
  } else if (isWolfDead) {
    winningTeam = '마을';
    winReason = '늑대인간이 처형당했습니다!';
  } else {
    // 늑대가 안죽음
    if (wolvesInTown.length > 0) {
      winningTeam = '늑대인간';
      winReason = '늑대인간이 아무도 처형되지 않았습니다!';
    } else {
      // 마을에 늑대가 없음
      if (minionsInTown.length > 0) {
        if (deadRoles.includes('MINION')) {
          winningTeam = '마을';
          winReason = '늑대인간이 없어서 하수인을 처형했습니다!';
        } else {
          winningTeam = '하수인';
          winReason = '늑대인간이 없는데 하수인이 살아남았습니다!';
        }
      } else {
        // 늑대도 없고 하수인도 없음
        if (deadPlayers.length === 0) {
          winningTeam = '마을';
          winReason = '마을에 늑대가 없어 아무도 처형하지 않았습니다! (평화 마을)';
        } else {
          winningTeam = '아무도 승리하지 못함';
          winReason = '마을에 늑대가 없는데 애먼 주민을 처형했습니다!';
        }
      }
    }
  }

  const handleReturnToLobby = async () => {
    if (!roomId || !isHost) return;
    await resetRoundToSetup(roomId, players);
  };

  // 종료 화면에서 방을 빠져나갈 때도 방장 자동 위임 및 세션 정리 보장 (W2)
  const handleExitToLobby = async () => {
    if (roomId && uid) {
      try {
        await leaveRoom(roomId, uid);
      } catch (e) {
        console.error('방 나가기 실패:', e);
      }
    }
    resetGame();
  };

  return (
    <div className="flex flex-col items-center justify-center space-y-6 animate-in fade-in duration-500 w-full text-center">
      <div className="flex flex-col gap-6 mt-4 w-full">
        <h1 className="font-display text-4xl font-bold text-primary tracking-tight">Game Over</h1>
        <div className="bg-surface-dark-elevated border border-border p-6 rounded-xl shadow-lg w-full">
          <p className="text-xl font-bold text-foreground mb-1">{winningTeam} 승리!</p>
          <p className="text-sm text-text-secondary">{winReason}</p>
        </div>
      </div>

      <div className="w-full bg-surface-card border border-border rounded-xl p-6 shadow-sm space-y-6">
        <div>
          <h3 className="font-medium text-text-primary mb-3">처형된 플레이어</h3>
          {deadPlayers.length > 0 ? (
            <div className="flex flex-wrap gap-2 justify-center">
              {deadPlayers.map((playerUid) => (
                <div
                  key={playerUid}
                  className="bg-destructive/10 border border-destructive/30 text-destructive px-4 py-2 rounded-lg font-bold shadow-sm"
                >
                  {players[playerUid]?.nickname}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-text-tertiary">아무도 처형되지 않았습니다.</p>
          )}
        </div>

        <div className="border-t border-border pt-6">
          <ul className="space-y-3">
            {(() => {
              const rolePriority: Record<string, number> = {
                DOPPELGANGER: 1,
                WEREWOLF: 2,
                MINION: 3,
                MASON: 4,
                SEER: 5,
                ROBBER: 6,
                TROUBLEMAKER: 7,
                DRUNK: 8,
                INSOMNIAC: 9,
                HUNTER: 10,
                TANNER: 11,
                VILLAGER: 12,
              };

              return Object.keys(players)
                .sort((a, b) => (rolePriority[initialRoles[a]] || 99) - (rolePriority[initialRoles[b]] || 99))
                .map((playerUid) => {
                  const initRole = initialRoles[playerUid];
                  const finalRole = finalRoles[playerUid];
                  const changed = initRole !== finalRole;

                  const myVote = votes[playerUid];
                  const myVoteTargetName = myVote ? players[myVote]?.nickname : '투표 안함';
                  const receivedVotes = Object.values(votes).filter((v) => v === playerUid).length;

                  return (
                    <li
                      key={playerUid}
                      className="flex flex-col p-4 rounded-xl bg-input-background border border-border space-y-3 shadow-sm"
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-lg text-foreground flex items-center gap-2">
                          {players[playerUid]?.nickname}
                          {receivedVotes > 0 && (
                            <span className="text-xs bg-destructive/10 text-destructive px-2 py-0.5 rounded-full">
                              {receivedVotes}표 받음
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-2 text-sm">
                          {changed ? (
                            <>
                              <span className="text-text-tertiary line-through">{getRoleLabel(initRole)}</span>
                              <span className="text-text-tertiary">➔</span>
                              <span className="text-primary font-bold">{getRoleLabel(finalRole)}</span>
                            </>
                          ) : (
                            <span className="text-primary font-bold">{getRoleLabel(finalRole)}</span>
                          )}
                        </div>
                      </div>

                      <div className="text-sm text-text-secondary bg-surface-card p-2 rounded border border-border/50">
                        <span className="font-semibold">투표 →</span> {myVoteTargetName}
                      </div>

                      {nightResults[playerUid] && (
                        <div className="text-sm text-text-secondary bg-primary/5 p-2 rounded border border-primary/20 whitespace-pre-wrap">
                          {nightResults[playerUid]}
                        </div>
                      )}
                    </li>
                  );
                });
            })()}
          </ul>
        </div>
      </div>

      {isHost ? (
        <button
          onClick={() => void handleReturnToLobby()}
          className="w-full px-6 py-4 bg-primary text-primary-foreground rounded-full font-bold tracking-wide hover:opacity-90 transition-opacity shadow-md"
        >
          대기실로 돌아가기 (다시하기)
        </button>
      ) : (
        <p className="text-text-tertiary text-sm">방장이 재시작하기를 기다리는 중...</p>
      )}

      <button
        type="button"
        onClick={() => void handleExitToLobby()}
        className="w-full text-text-tertiary underline hover:text-destructive transition-colors text-sm pb-4"
      >
        로비로 나가기
      </button>
    </div>
  );
}
