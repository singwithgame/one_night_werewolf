import { useState, useEffect } from 'react';
import { ref, onValue, set, update } from 'firebase/database';
import { db, getCurrentUid } from '../lib/firebase';
import { useGameStore } from '../store/gameStore';
import {
  fulfillDoppelgangerRequest,
  type DoppelgangerCopyResult,
  type NightActionIntent,
  type Role,
} from '../services/gameService';
import { appendPublicLog, getRoleLabel } from '../lib/gameMeta';

export default function NightPage() {
  const { roomId, isHost, uid: storeUid, setPhase, setRoomMissing } = useGameStore();
  const uid = storeUid || getCurrentUid() || '';

  const [myRole, setMyRole] = useState<Role | null>(null);
  const [doppelCopy, setDoppelCopy] = useState<DoppelgangerCopyResult | null>(null);
  const [doppelPendingTarget, setDoppelPendingTarget] = useState<string | null>(null);
  const [players, setPlayers] = useState<{ uid: string; nickname: string }[]>([]);

  const [seerMode, setSeerMode] = useState<'PLAYER' | 'CENTER'>('PLAYER');
  const [actionDone, setActionDone] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [totalPlayers, setTotalPlayers] = useState(0);

  // 상태 선택용
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [selectedCenters, setSelectedCenters] = useState<number[]>([]);

  // 위장용 더미 액션 (마운트 시 1회 생성)
  const [mathProblem] = useState(() => ({
    x: Math.floor(Math.random() * 90) + 10,
    y: Math.floor(Math.random() * 90) + 10,
  }));
  const [mathAnswer, setMathAnswer] = useState('');

  // 도플갱어 복사 완료 시 복사된 직업을 활성 역할로 사용
  const activeRole: Role | null =
    myRole === 'DOPPELGANGER' && doppelCopy ? doppelCopy.copiedRole : myRole;

  // 페이즈 변경 및 방 삭제 감지
  useEffect(() => {
    if (!roomId) return;
    const phaseRef = ref(db, `rooms/${roomId}/info/phase`);
    const unsubscribe = onValue(phaseRef, (snapshot) => {
      if (snapshot.exists()) {
        const newPhase = snapshot.val();
        if (newPhase !== 'NIGHT') {
          setPhase(newPhase);
        }
      } else {
        setRoomMissing(true);
      }
    });
    return () => unsubscribe();
  }, [roomId, setPhase, setRoomMissing]);

  // 본인 전용 비밀 역할·도플갱어 복사 결과 + 공개 진행 현황만 구독 (W3)
  useEffect(() => {
    if (!roomId || !uid) return;

    const myRoleRef = ref(db, `roomSecrets/${roomId}/playerRoles/${uid}`);
    const unsubRole = onValue(myRoleRef, (snap) => {
      if (snap.exists()) {
        setMyRole(snap.val() as Role);
      }
    });

    const doppelCopyRef = ref(db, `roomSecrets/${roomId}/playerResults/${uid}/doppelgangerCopy`);
    const unsubDoppelCopy = onValue(doppelCopyRef, (snap) => {
      if (snap.exists()) {
        setDoppelCopy(snap.val() as DoppelgangerCopyResult);
      } else {
        setDoppelCopy(null);
      }
    });

    const doppelReqRef = ref(db, `roomSecrets/${roomId}/doppelgangerRequests/${uid}`);
    const unsubDoppelReq = onValue(doppelReqRef, (snap) => {
      if (snap.exists()) {
        const val = snap.val() as { target?: string };
        setDoppelPendingTarget(val?.target || null);
      } else {
        setDoppelPendingTarget(null);
      }
    });

    const playersRef = ref(db, `rooms/${roomId}/players`);
    const unsubPlayers = onValue(playersRef, (snap) => {
      if (snap.exists()) {
        const data = snap.val();
        setPlayers(Object.keys(data).map((key) => ({ uid: key, nickname: data[key].nickname })));
        setTotalPlayers(Object.keys(data).length);
      }
    });

    const readyRef = ref(db, `rooms/${roomId}/game/readyPlayers`);
    const unsubReady = onValue(readyRef, (snap) => {
      if (snap.exists()) {
        const data = snap.val();
        setReadyCount(Object.keys(data).length);
        if (data[uid]) setActionDone(true);
      } else {
        setReadyCount(0);
      }
    });

    return () => {
      unsubRole();
      unsubDoppelCopy();
      unsubDoppelReq();
      unsubPlayers();
      unsubReady();
    };
  }, [roomId, uid]);

  // 방장 전용: 도플갱어의 1회성 복사 요청을 비밀 hostState에서 조회해 당사자 경로로만 응답 (W3)
  useEffect(() => {
    if (!roomId || !isHost) return;
    const reqsRef = ref(db, `roomSecrets/${roomId}/doppelgangerRequests`);
    const unsub = onValue(reqsRef, (snap) => {
      if (!snap.exists()) return;
      const requests = snap.val() as Record<string, { target?: string }>;
      Object.entries(requests).forEach(([requesterUid, req]) => {
        if (req?.target) {
          void fulfillDoppelgangerRequest(roomId, requesterUid, req.target).catch((err) => {
            console.error('도플갱어 복사 처리 실패:', err);
          });
        }
      });
    });
    return () => unsub();
  }, [roomId, isHost]);

  const submitAction = async (intent: NightActionIntent) => {
    if (!roomId || !uid) return;
    await set(ref(db, `roomSecrets/${roomId}/playerActions/${uid}`), intent);
    await set(ref(db, `rooms/${roomId}/game/readyPlayers/${uid}`), true);
  };

  const handleDoppelgangerSelect = async (targetUid: string) => {
    if (!roomId || !uid || doppelPendingTarget) return;
    setDoppelPendingTarget(targetUid);
    try {
      await set(ref(db, `roomSecrets/${roomId}/doppelgangerRequests/${uid}`), {
        target: targetUid,
      });
    } catch (err) {
      console.error('도플갱어 대상 선택 실패:', err);
      setDoppelPendingTarget(null);
    }
  };

  const handleMathSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (parseInt(mathAnswer, 10) === mathProblem.x + mathProblem.y) {
      void submitAction({ type: 'NONE' }); // 능력이 없는 직업의 위장 액션
    } else {
      alert('틀렸습니다. 다시 계산해보세요!');
    }
  };

  const skipToResolution = async () => {
    if (!roomId || !isHost) return;
    await update(ref(db, `rooms/${roomId}/info`), { phase: 'NIGHT_RESULT' });
    await appendPublicLog(roomId, '밤 행동 종료 · 결과 확인 시작', 'PHASE');
  };

  const renderActiveAction = () => {
    if (!activeRole) return null;

    const otherPlayers = players.filter((p) => p.uid !== uid);

    switch (activeRole) {
      case 'DOPPELGANGER':
        if (doppelPendingTarget) {
          const targetName =
            players.find((p) => p.uid === doppelPendingTarget)?.nickname || '선택한 플레이어';
          return (
            <div className="space-y-3 w-full py-6">
              <p className="text-sm font-medium text-primary animate-pulse">
                {targetName}님의 역할을 확인하고 있습니다...
              </p>
              <p className="text-xs text-text-tertiary">
                방장 기기에서 안전하게 역할을 전달하는 중입니다.
              </p>
            </div>
          );
        }
        return (
          <div className="space-y-4 w-full">
            <p className="text-sm text-text-secondary">능력을 복사할 플레이어를 1명 선택하세요.</p>
            <div className="grid grid-cols-2 gap-2">
              {otherPlayers.map((p) => (
                <button
                  key={p.uid}
                  onClick={() => void handleDoppelgangerSelect(p.uid)}
                  className="bg-input-background border border-border p-3 rounded-lg text-foreground hover:bg-muted active:scale-95 transition-all"
                >
                  {p.nickname}
                </button>
              ))}
            </div>
          </div>
        );

      case 'SEER':
        return (
          <div className="space-y-4 w-full">
            <p className="text-sm text-text-secondary">다른 사람의 카드 1장 또는 중앙 카드 2장을 확인하세요.</p>
            <div className="flex gap-4 mb-4">
              <button
                onClick={() => setSeerMode('PLAYER')}
                className={`flex-1 py-2 rounded-lg border font-medium ${
                  seerMode === 'PLAYER'
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card text-foreground border-border'
                }`}
              >
                플레이어 1명
              </button>
              <button
                onClick={() => setSeerMode('CENTER')}
                className={`flex-1 py-2 rounded-lg border font-medium ${
                  seerMode === 'CENTER'
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card text-foreground border-border'
                }`}
              >
                중앙 2장
              </button>
            </div>
            {seerMode === 'PLAYER' ? (
              <div className="grid grid-cols-2 gap-2">
                {otherPlayers.map((p) => (
                  <button
                    key={p.uid}
                    onClick={() => setSelectedTargets([p.uid])}
                    className={`p-3 rounded-lg border ${
                      selectedTargets.includes(p.uid)
                        ? 'border-primary bg-primary/10'
                        : 'border-border bg-input-background'
                    }`}
                  >
                    {p.nickname}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {[0, 1, 2].map((idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      const newCenters = selectedCenters.includes(idx)
                        ? selectedCenters.filter((i) => i !== idx)
                        : [...selectedCenters, idx].slice(-2);
                      setSelectedCenters(newCenters);
                    }}
                    className={`p-3 rounded-lg border ${
                      selectedCenters.includes(idx)
                        ? 'border-primary bg-primary/10'
                        : 'border-border bg-input-background'
                    }`}
                  >
                    중앙 {idx + 1}
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={() => {
                if (seerMode === 'PLAYER') void submitAction({ type: 'SEER', targets: selectedTargets });
                else void submitAction({ type: 'SEER', centers: selectedCenters });
              }}
              disabled={seerMode === 'PLAYER' ? selectedTargets.length !== 1 : selectedCenters.length !== 2}
              className="w-full bg-primary text-primary-foreground py-3 rounded-full font-medium disabled:opacity-50 mt-4"
            >
              선택 완료
            </button>
          </div>
        );

      case 'ROBBER':
        return (
          <div className="space-y-4 w-full">
            <p className="text-sm text-text-secondary">카드를 훔칠 플레이어 1명을 선택하세요.</p>
            <div className="grid grid-cols-2 gap-2">
              {otherPlayers.map((p) => (
                <button
                  key={p.uid}
                  onClick={() => setSelectedTargets([p.uid])}
                  className={`p-3 rounded-lg border ${
                    selectedTargets.includes(p.uid)
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-input-background'
                  }`}
                >
                  {p.nickname}
                </button>
              ))}
            </div>
            <button
              onClick={() => void submitAction({ type: 'ROBBER', target: selectedTargets[0] })}
              disabled={selectedTargets.length !== 1}
              className="w-full bg-primary text-primary-foreground py-3 rounded-full font-medium disabled:opacity-50 mt-4"
            >
              선택 완료
            </button>
          </div>
        );

      case 'TROUBLEMAKER':
        return (
          <div className="space-y-4 w-full">
            <p className="text-sm text-text-secondary">카드를 서로 바꿀 플레이어 2명을 선택하세요.</p>
            <div className="grid grid-cols-2 gap-2">
              {otherPlayers.map((p) => (
                <button
                  key={p.uid}
                  onClick={() => {
                    const newTargets = selectedTargets.includes(p.uid)
                      ? selectedTargets.filter((t) => t !== p.uid)
                      : [...selectedTargets, p.uid].slice(-2);
                    setSelectedTargets(newTargets);
                  }}
                  className={`p-3 rounded-lg border ${
                    selectedTargets.includes(p.uid)
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-input-background'
                  }`}
                >
                  {p.nickname}
                </button>
              ))}
            </div>
            <button
              onClick={() => void submitAction({ type: 'TROUBLEMAKER', targets: selectedTargets })}
              disabled={selectedTargets.length !== 2}
              className="w-full bg-primary text-primary-foreground py-3 rounded-full font-medium disabled:opacity-50 mt-4"
            >
              선택 완료
            </button>
          </div>
        );

      case 'DRUNK':
        return (
          <div className="space-y-4 w-full">
            <p className="text-sm text-text-secondary">자신의 카드와 바꿀 중앙 카드를 선택하세요.</p>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((idx) => (
                <button
                  key={idx}
                  onClick={() => setSelectedCenters([idx])}
                  className={`p-3 rounded-lg border ${
                    selectedCenters.includes(idx)
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-input-background'
                  }`}
                >
                  중앙 {idx + 1}
                </button>
              ))}
            </div>
            <button
              onClick={() => void submitAction({ type: 'DRUNK', centerIndex: selectedCenters[0] })}
              disabled={selectedCenters.length !== 1}
              className="w-full bg-primary text-primary-foreground py-3 rounded-full font-medium disabled:opacity-50 mt-4"
            >
              선택 완료
            </button>
          </div>
        );

      case 'WEREWOLF':
        return (
          <div className="w-full bg-card p-6 rounded-lg border border-border space-y-4 mt-4">
            <p className="text-primary font-bold">늑대인간 대기</p>
            <p className="text-text-primary text-sm font-medium">
              당신의 밤 행동(동료 늑대인간 확인 및 외로운 늑대 능력)은 '결과 확인' 단계에서 진행됩니다!
            </p>
            <p className="text-text-tertiary text-xs">의심을 피하기 위해 다음 문제를 푸세요.</p>
            <form onSubmit={handleMathSubmit} className="flex gap-2">
              <div className="flex-1 bg-input-background text-foreground text-xl font-display flex items-center justify-center rounded-md border border-border">
                {mathProblem.x} + {mathProblem.y} =
              </div>
              <input
                type="number"
                value={mathAnswer}
                onChange={(e) => setMathAnswer(e.target.value)}
                className="w-24 bg-input-background text-foreground text-center text-xl border border-border rounded-md px-2 py-3 focus:outline-none focus:ring-1 focus:ring-ring"
                required
              />
              <button type="submit" className="bg-primary text-primary-foreground px-4 rounded-md font-medium">
                완료
              </button>
            </form>
          </div>
        );

      // 능력이 없거나, 아침에 결과를 확인하는 직업들 (불면증/마을주민 등)
      default:
        return (
          <div className="w-full bg-card p-6 rounded-lg border border-border space-y-4 mt-4">
            <p className="text-text-primary text-sm font-medium">
              당신은 밤에 활동하는 능력이 없거나 위장이 필요합니다.
            </p>
            <p className="text-text-tertiary text-xs">의심을 피하기 위해 다음 문제를 푸세요.</p>
            <form onSubmit={handleMathSubmit} className="flex gap-2">
              <div className="flex-1 bg-input-background text-foreground text-xl font-display flex items-center justify-center rounded-md border border-border">
                {mathProblem.x} + {mathProblem.y} =
              </div>
              <input
                type="number"
                value={mathAnswer}
                onChange={(e) => setMathAnswer(e.target.value)}
                className="w-24 bg-input-background text-foreground text-center text-xl border border-border rounded-md px-2 py-3 focus:outline-none focus:ring-1 focus:ring-ring"
                required
              />
              <button type="submit" className="bg-primary text-primary-foreground px-4 rounded-md font-medium">
                완료
              </button>
            </form>
          </div>
        );
    }
  };

  return (
    <div className="flex flex-col items-center justify-center space-y-8 animate-in fade-in duration-700 w-full">
      <div className="text-center space-y-2">
        <h1 className="font-display text-4xl font-bold text-primary">Night Phase</h1>
        <p className="text-base text-text-secondary">모두가 행동을 마칠 때까지 기다립니다.</p>
      </div>

      <div className="w-full bg-surface-dark-elevated border border-border rounded-xl p-8 flex flex-col items-center justify-start min-h-[400px] transition-all relative overflow-hidden shadow-lg">
        {!actionDone ? (
          <div className="flex flex-col items-center space-y-6 text-center w-full animate-in slide-in-from-bottom-4 duration-300">
            <div className="space-y-2 text-center mb-2">
              <p className="text-text-secondary text-sm uppercase tracking-widest">당신의 역할</p>
              <h2 className="text-5xl font-bold text-primary font-display">
                {myRole ? getRoleLabel(myRole) : '...'}
              </h2>
            </div>

            <div className="w-full border-t border-border/50 pt-6">
              {myRole === 'DOPPELGANGER' && doppelCopy && (
                <div className="bg-primary/10 border border-primary/30 text-primary px-4 py-2 rounded-lg font-medium text-sm mb-6 inline-block">
                  복사한 직업: {getRoleLabel(doppelCopy.copiedRole)}
                </div>
              )}
              {renderActiveAction()}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full space-y-4 flex-1 py-12">
            <div className="w-16 h-16 rounded-full bg-success/20 flex items-center justify-center mb-4">
              <svg className="w-8 h-8 text-success" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <p className="text-text-primary text-xl font-bold">행동을 완료했습니다.</p>
            <p className="text-text-secondary">
              다른 플레이어를 기다리는 중... ({readyCount} / {totalPlayers})
            </p>
          </div>
        )}
      </div>

      {isHost && (
        <button
          onClick={() => void skipToResolution()}
          className={`px-8 py-4 rounded-full font-bold shadow-md transition-all mt-4 w-full max-w-xs ${
            readyCount === totalPlayers && totalPlayers > 0
              ? 'bg-primary text-primary-foreground text-lg animate-pulse hover:scale-105 active:scale-95'
              : 'border border-border text-text-tertiary hover:bg-muted active:scale-95 text-sm'
          }`}
        >
          {readyCount === totalPlayers && totalPlayers > 0
            ? '결과 확인으로 넘어가기'
            : '모든 행동 스킵하고 넘어가기'}
        </button>
      )}
    </div>
  );
}
