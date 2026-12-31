import { useState, useEffect } from 'react';
import { ref, onValue, set, update } from 'firebase/database';
import { db, getCurrentUid } from '../lib/firebase';
import { useGameStore } from '../store/gameStore';
import { appendPublicLog, getRoleLabel } from '../lib/gameMeta';
import {
  calculateNightActions,
  fulfillLoneWolfChoice,
  type PlayerNightResult,
} from '../services/gameService';

export default function NightResultPage() {
  const { roomId, isHost, uid: storeUid, setPhase, setRoomMissing } = useGameStore();
  const uid = storeUid || getCurrentUid() || '';

  const [hasChecked, setHasChecked] = useState(false);
  const [playerResult, setPlayerResult] = useState<PlayerNightResult | null>(null);
  const [isResolved, setIsResolved] = useState(false);
  const [selectedCenter, setSelectedCenter] = useState<number | null>(null);
  const [mathProblem] = useState(() => ({
    x: Math.floor(Math.random() * 90) + 10,
    y: Math.floor(Math.random() * 90) + 10,
  }));
  const [mathAnswer, setMathAnswer] = useState('');
  const [readyCount, setReadyCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);

  // 방장 전용: 밤 행동 일괄 계산 및 외로운 늑대 중앙 카드 1장 요청 응답 (W3)
  useEffect(() => {
    if (!roomId || !isHost) return;

    void calculateNightActions(roomId).catch((err) => {
      console.error('밤 결과 계산 실패:', err);
    });

    const loneWolfRef = ref(db, `roomSecrets/${roomId}/loneWolfChoices`);
    const unsubLoneWolf = onValue(loneWolfRef, (snap) => {
      if (!snap.exists()) return;
      const choices = snap.val() as Record<string, number>;
      Object.entries(choices).forEach(([wolfUid, idx]) => {
        if (typeof idx === 'number') {
          void fulfillLoneWolfChoice(roomId, wolfUid, idx).catch((err) => {
            console.error('외로운 늑대 카드 공개 처리 실패:', err);
          });
        }
      });
    });

    return () => unsubLoneWolf();
  }, [roomId, isHost]);

  // 본인 전용 개인 결과 및 외로운 늑대 선택 상태만 구독 (타인 결과·중앙 카드 전체 열람 불가)
  useEffect(() => {
    if (!roomId || !uid) return;

    const resultRef = ref(db, `roomSecrets/${roomId}/playerResults/${uid}`);
    const unsubResult = onValue(resultRef, (snap) => {
      if (snap.exists()) {
        setPlayerResult(snap.val() as PlayerNightResult);
      } else {
        setPlayerResult(null);
      }
    });

    const choiceRef = ref(db, `roomSecrets/${roomId}/loneWolfChoices/${uid}`);
    const unsubChoice = onValue(choiceRef, (snap) => {
      if (snap.exists() && typeof snap.val() === 'number') {
        setSelectedCenter(snap.val() as number);
      } else {
        setSelectedCenter(null);
      }
    });

    const resolvedRef = ref(db, `rooms/${roomId}/game/resolved`);
    const unsubResolved = onValue(resolvedRef, (snap) => {
      setIsResolved(Boolean(snap.exists() && snap.val() === true));
    });

    return () => {
      unsubResult();
      unsubChoice();
      unsubResolved();
    };
  }, [roomId, uid]);

  // 페이즈 변경 및 방 삭제 감지
  useEffect(() => {
    if (!roomId) return;
    const phaseRef = ref(db, `rooms/${roomId}/info/phase`);
    const unsubscribe = onValue(phaseRef, (snapshot) => {
      if (snapshot.exists()) {
        const newPhase = snapshot.val();
        if (newPhase !== 'NIGHT_RESULT') {
          setPhase(newPhase);
        }
      } else {
        setRoomMissing(true);
      }
    });
    return () => unsubscribe();
  }, [roomId, setPhase, setRoomMissing]);

  // 확인 완료 인원 카운트 및 본인 완료 상태 복구
  useEffect(() => {
    if (!roomId || !uid) return;
    const readyRef = ref(db, `rooms/${roomId}/game/resultReady`);
    const playersRef = ref(db, `rooms/${roomId}/players`);

    const unsubPlayers = onValue(playersRef, (snap) => {
      setTotalCount(snap.exists() ? Object.keys(snap.val()).length : 0);
    });

    const unsubReady = onValue(readyRef, (snap) => {
      if (snap.exists()) {
        const data = snap.val() as Record<string, boolean>;
        setReadyCount(Object.keys(data).length);
        if (data[uid]) setHasChecked(true);
      } else {
        setReadyCount(0);
      }
    });

    return () => {
      unsubPlayers();
      unsubReady();
    };
  }, [roomId, uid]);

  const handleLoneWolfPick = async (idx: number) => {
    if (!roomId || !uid || selectedCenter !== null) return;
    setSelectedCenter(idx);
    try {
      await set(ref(db, `roomSecrets/${roomId}/loneWolfChoices/${uid}`), idx);
    } catch (err) {
      console.error('외로운 늑대 카드 선택 실패:', err);
      setSelectedCenter(null);
    }
  };

  const handleCheckDone = async () => {
    if (!roomId || !uid) return;
    setHasChecked(true);
    await set(ref(db, `rooms/${roomId}/game/resultReady/${uid}`), true);
  };

  const handleMathSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (parseInt(mathAnswer, 10) === mathProblem.x + mathProblem.y) {
      void handleCheckDone();
    } else {
      alert('틀렸습니다!');
    }
  };

  const handleProceedToDay = async () => {
    if (!roomId || !isHost) return;
    // 방장이 즉시 스킵하더라도 밤 결과 계산이 완료되도록 보장
    await calculateNightActions(roomId);
    await update(ref(db, `rooms/${roomId}/info`), { phase: 'DAY', dayStartTime: Date.now() });
    await appendPublicLog(roomId, '아침이 밝았습니다! 낮 토론 시작', 'PHASE');
  };

  const resultMessage = !isResolved
    ? '계산 중입니다...'
    : playerResult?.message || 'NONE';
  const isLoneWolf = Boolean(playerResult?.isLoneWolf);
  const revealedCard = playerResult?.loneWolfReveal ?? null;

  return (
    <div className="flex flex-col items-center justify-center space-y-8 animate-in fade-in duration-500 w-full text-center">
      <div className="space-y-2">
        <h1 className="font-display text-4xl font-bold text-primary tracking-tight">Night Result</h1>
        <p className="text-base text-text-secondary">간밤에 일어난 결과를 확인하세요.</p>
      </div>

      <div className="w-full bg-surface-card border border-border rounded-xl p-8 shadow-sm">
        {isLoneWolf && (
          <div className="mb-6 p-4 bg-primary/10 border border-primary/30 rounded-xl space-y-4">
            <p className="font-bold text-primary">당신은 외로운 늑대입니다! 중앙의 카드 한 장을 확인하세요.</p>
            <div className="flex justify-center gap-3">
              {[0, 1, 2].map((idx) => {
                const isPicked = selectedCenter === idx;
                return (
                  <button
                    key={idx}
                    disabled={selectedCenter !== null}
                    onClick={() => void handleLoneWolfPick(idx)}
                    className={`w-20 h-28 rounded-lg font-bold transition-all shadow-md flex items-center justify-center ${
                      isPicked
                        ? 'bg-primary text-primary-foreground scale-105'
                        : selectedCenter !== null
                        ? 'bg-surface text-text-tertiary opacity-50'
                        : 'bg-card border-2 border-primary/50 text-text-secondary hover:bg-primary/20 active:scale-95'
                    }`}
                  >
                    {isPicked ? (
                      <span className="text-sm">
                        {revealedCard && revealedCard.centerIndex === idx
                          ? getRoleLabel(revealedCard.role)
                          : '확인 중...'}
                      </span>
                    ) : (
                      `중앙 ${idx + 1}`
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {resultMessage === 'NONE' ? (
          <div className="space-y-4">
            <p className="text-lg font-medium text-foreground">간밤에 푹 잤습니다. 아침을 기다리며 몸을 푸세요.</p>
            {!hasChecked ? (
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
            ) : (
              <p className="text-text-tertiary">
                다른 플레이어들이 확인하기를 기다리는 중... ({readyCount} / {totalCount})
              </p>
            )}
          </div>
        ) : (
          <p className="text-lg font-medium text-foreground whitespace-pre-wrap">{resultMessage}</p>
        )}
      </div>

      <p className="text-sm text-destructive font-medium bg-destructive/10 px-4 py-2 rounded-lg">
        ※ 이 내용은 낮이 되면 다시 볼 수 없습니다. 잘 기억해 두세요.
      </p>

      {isResolved && resultMessage !== 'NONE' && (
        !hasChecked ? (
          <button
            onClick={() => void handleCheckDone()}
            className="w-full px-6 py-4 bg-primary text-primary-foreground rounded-full font-medium tracking-wide hover:opacity-90 transition-opacity"
          >
            확인 완료
          </button>
        ) : (
          <p className="text-text-tertiary">
            다른 플레이어들이 확인하기를 기다리는 중... ({readyCount} / {totalCount})
          </p>
        )
      )}

      {isHost && (
        <button
          onClick={() => void handleProceedToDay()}
          className={`px-8 py-4 rounded-full font-bold shadow-md transition-all mt-4 w-full max-w-xs mx-auto block ${
            readyCount === totalCount && totalCount > 0
              ? 'bg-success text-success-foreground text-lg animate-pulse hover:scale-105 active:scale-95'
              : 'border border-border text-text-tertiary hover:bg-muted active:scale-95 text-sm'
          }`}
        >
          {readyCount === totalCount && totalCount > 0 ? '아침으로 넘어가기' : '모두 스킵하고 아침으로'}
        </button>
      )}
    </div>
  );
}
