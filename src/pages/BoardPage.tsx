import { useEffect, useMemo, useRef, useState } from 'react';
import { onValue, ref } from 'firebase/database';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  EyeOff,
  Layers,
  Maximize2,
  Minimize2,
  Moon,
  ScrollText,
  Shield,
  Skull,
  Sparkles,
  Sun,
  Trophy,
  Users,
  Vote,
} from 'lucide-react';
import { db } from '../lib/firebase';
import type { Role } from '../services/gameService';
import {
  ROLE_META,
  computeEndgameSummary,
  getRoleLabel,
  type PublicLogEntry,
  type PublicLogKind,
} from '../lib/gameMeta';

type RoomPhase = 'SETUP' | 'NIGHT' | 'NIGHT_RESULT' | 'DAY' | 'VOTING' | 'END';

interface RoomInfo {
  phase: RoomPhase;
  timeLimit: number;
  dayStartTime?: number;
  round?: number;
  createdAt?: number;
  hostUid?: string;
}

interface PublicPlayer {
  uid: string;
  nickname: string;
  isHost: boolean;
  ready?: boolean;
}

interface EndRevealData {
  initialRoles: Record<string, string>;
  finalRoles: Record<string, string>;
  centerRoles: string[];
  initialCenterRoles: string[];
  votes: Record<string, string>;
}

interface BoardPageProps {
  initialRoomId: string | null;
}

const PHASE_STEPS: { id: RoomPhase; label: string }[] = [
  { id: 'SETUP', label: '대기' },
  { id: 'NIGHT', label: '밤 행동' },
  { id: 'NIGHT_RESULT', label: '결과 확인' },
  { id: 'DAY', label: '낮 토론' },
  { id: 'VOTING', label: '투표' },
  { id: 'END', label: '종료' },
];

const PHASE_META: Record<
  RoomPhase,
  { badge: string; title: string; subtitle: string }
> = {
  SETUP: {
    badge: '대기실',
    title: '게임 준비 중',
    subtitle: '모든 참가자가 스마트폰으로 입장하고 준비를 마치면 밤이 시작됩니다.',
  },
  NIGHT: {
    badge: '밤 페이즈',
    title: '마을에 밤이 내렸습니다',
    subtitle: '각자 스마트폰에서 비밀리에 밤 행동을 진행하세요.',
  },
  NIGHT_RESULT: {
    badge: '밤 결과 확인',
    title: '밤의 행동을 확인하는 중',
    subtitle: '각자 스마트폰에서 밤 결과를 확인하고 기억해 두세요.',
  },
  DAY: {
    badge: '낮 토론',
    title: '진실을 가려내세요',
    subtitle: '제한 시간 동안 자유롭게 대화하고 늑대인간을 추리하세요.',
  },
  VOTING: {
    badge: '처형 투표',
    title: '처형 대상을 지목하세요',
    subtitle: '모든 투표는 비공개로 집계됩니다. 스마트폰에서 투표하세요.',
  },
  END: {
    badge: '게임 종료',
    title: '모든 진실이 밝혀졌습니다',
    subtitle: '최종 역할과 투표 결과를 확인하세요.',
  },
};

function formatClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function getPlayerGridClass(count: number): string {
  if (count <= 3) return 'grid-cols-3';
  if (count === 4) return 'grid-cols-4';
  if (count === 5) return 'grid-cols-5';
  if (count === 6) return 'grid-cols-3';
  if (count <= 8) return 'grid-cols-4';
  return 'grid-cols-5';
}

function getTeamBadgeStyle(team: 'WEREWOLF' | 'VILLAGE' | 'TANNER', isDark: boolean): string {
  if (team === 'WEREWOLF') {
    return isDark
      ? 'bg-red-500/15 text-red-300 border-red-500/30'
      : 'bg-red-500/10 text-red-700 border-red-500/30';
  }
  if (team === 'TANNER') {
    return isDark
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : 'bg-amber-500/10 text-amber-800 border-amber-500/30';
  }
  return isDark
    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    : 'bg-emerald-500/10 text-emerald-800 border-emerald-500/30';
}

export default function BoardPage({ initialRoomId }: BoardPageProps) {
  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomId || '');
  const [roomStatus, setRoomStatus] = useState<'IDLE' | 'LOADING' | 'CONNECTED' | 'NOT_FOUND'>(
    initialRoomId ? 'LOADING' : 'IDLE'
  );

  // Strictly public room data
  const [roomInfo, setRoomInfo] = useState<RoomInfo | null>(null);
  const [playersMap, setPlayersMap] = useState<Record<string, Omit<PublicPlayer, 'uid'>>>({});
  const [deck, setDeck] = useState<Role[]>([]);
  const [serverLogs, setServerLogs] = useState<PublicLogEntry[]>([]);
  const [localLogs, setLocalLogs] = useState<PublicLogEntry[]>([]);

  // Public completion status UIDs ONLY (never stores role/action/vote target!)
  const [nightReadyUids, setNightReadyUids] = useState<string[]>([]);
  const [resultReadyUids, setResultReadyUids] = useState<string[]>([]);
  const [votedUids, setVotedUids] = useState<string[]>([]);

  // Populated ONLY when phase === 'END'
  const [endReveal, setEndReveal] = useState<EndRevealData | null>(null);

  // Local view-only UI states
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const milestoneRef = useRef<Set<string>>(new Set());

  const activeRoomId = initialRoomId ? initialRoomId.trim().toUpperCase() : null;
  const effectiveRoomStatus = activeRoomId ? roomStatus : 'IDLE';
  const phase: RoomPhase = roomInfo?.phase || 'SETUP';
  const roundNumber = roomInfo?.round || 1;
  const isDarkPhase =
    effectiveRoomStatus !== 'CONNECTED' || ['SETUP', 'NIGHT', 'NIGHT_RESULT'].includes(phase);

  // Strict phase-gated views (zero stale cross-phase leakage)
  const activeNightReadyUids = phase === 'NIGHT' ? nightReadyUids : [];
  const activeResultReadyUids = phase === 'NIGHT_RESULT' ? resultReadyUids : [];
  const activeVotedUids = phase === 'VOTING' ? votedUids : [];
  const activeEndReveal = phase === 'END' ? endReveal : null;

  // Sync dark/light mode with current phase
  useEffect(() => {
    const root = document.documentElement;
    if (isDarkPhase) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDarkPhase]);

  // Track fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Push deduplicated client-side public milestone log
  const pushMilestoneLog = (key: string, message: string, kind: PublicLogKind) => {
    if (milestoneRef.current.has(key)) return;
    milestoneRef.current.add(key);
    setLocalLogs((prev) => [
      ...prev.slice(-30),
      {
        id: `local-${key}-${Date.now()}`,
        timestamp: Date.now(),
        kind,
        message,
      },
    ]);
  };

  // Subscribe to strictly public room nodes (info, players, settings/deck, publicLog)
  useEffect(() => {
    if (!activeRoomId) return;

    milestoneRef.current.clear();

    const infoRef = ref(db, `rooms/${activeRoomId}/info`);
    const unsubInfo = onValue(infoRef, (snap) => {
      if (!snap.exists()) {
        setRoomInfo(null);
        setRoomStatus('NOT_FOUND');
        return;
      }
      setRoomInfo(snap.val());
      setRoomStatus('CONNECTED');
    });

    const playersRef = ref(db, `rooms/${activeRoomId}/players`);
    const unsubPlayers = onValue(playersRef, (snap) => {
      setPlayersMap(snap.exists() ? snap.val() : {});
    });

    const deckRef = ref(db, `rooms/${activeRoomId}/settings/deck`);
    const unsubDeck = onValue(deckRef, (snap) => {
      setDeck(snap.exists() ? snap.val() : []);
    });

    const logRef = ref(db, `rooms/${activeRoomId}/publicLog`);
    const unsubLogs = onValue(logRef, (snap) => {
      if (!snap.exists()) {
        setServerLogs([]);
        return;
      }
      const raw = snap.val() as Record<string, { timestamp: number; kind: PublicLogKind; message: string }>;
      const list: PublicLogEntry[] = Object.entries(raw).map(([id, item]) => ({
        id,
        timestamp: item.timestamp || Date.now(),
        kind: item.kind || 'INFO',
        message: item.message || '',
      }));
      setServerLogs(list);
    });

    return () => {
      unsubInfo();
      unsubPlayers();
      unsubDeck();
      unsubLogs();
      setLocalLogs([]);
      setRoomStatus('LOADING');
    };
  }, [activeRoomId]);

  // Phase-scoped subscriptions: NEVER subscribe to secret role/action/target paths until END!
  useEffect(() => {
    if (!activeRoomId || effectiveRoomStatus !== 'CONNECTED') return;

    if (phase === 'NIGHT') {
      const readyRef = ref(db, `rooms/${activeRoomId}/game/readyPlayers`);
      const unsub = onValue(readyRef, (snap) => {
        setNightReadyUids(snap.exists() ? Object.keys(snap.val()) : []);
      });
      return () => {
        unsub();
        setNightReadyUids([]);
      };
    }

    if (phase === 'NIGHT_RESULT') {
      const resReadyRef = ref(db, `rooms/${activeRoomId}/game/resultReady`);
      const unsub = onValue(resReadyRef, (snap) => {
        setResultReadyUids(snap.exists() ? Object.keys(snap.val()) : []);
      });
      return () => {
        unsub();
        setResultReadyUids([]);
      };
    }

    if (phase === 'VOTING') {
      const votedRef = ref(db, `rooms/${activeRoomId}/game/votedPlayers`);
      const unsub = onValue(votedRef, (snap) => {
        // Security boundary: ONLY public votedPlayers flags (never reads secret vote targets)
        setVotedUids(snap.exists() ? Object.keys(snap.val()) : []);
      });
      return () => {
        unsub();
        setVotedUids([]);
      };
    }

    if (phase === 'END') {
      const gameRef = ref(db, `rooms/${activeRoomId}/game`);
      const unsub = onValue(gameRef, (snap) => {
        if (!snap.exists()) {
          setEndReveal(null);
          return;
        }
        const data = snap.val();
        setEndReveal({
          initialRoles: data.initialRoles || {},
          finalRoles: data.currentRoles || {},
          centerRoles: data.centerRoles || [],
          initialCenterRoles: data.initialCenterRoles || data.centerRoles || [],
          votes: data.votes || {},
        });
      });
      return () => {
        unsub();
        setEndReveal(null);
      };
    }
  }, [activeRoomId, effectiveRoomStatus, phase]);

  // Day timer (read-only 1s clock tick)
  useEffect(() => {
    if (phase !== 'DAY' || !roomInfo?.dayStartTime) return;

    const limitSec = roomInfo.timeLimit || 300;
    const endTime = roomInfo.dayStartTime + limitSec * 1000;

    const timer = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      const remaining = Math.max(0, Math.floor((endTime - now) / 1000));

      const roundKey = `r${roundNumber}-${roomInfo.dayStartTime}`;
      if (remaining === 60) {
        pushMilestoneLog(`${roundKey}-60`, '토론 종료까지 1분 남았습니다.', 'ALERT');
      } else if (remaining === 30) {
        pushMilestoneLog(`${roundKey}-30`, '토론 종료까지 30초 남았습니다!', 'ALERT');
      } else if (remaining === 0) {
        pushMilestoneLog(`${roundKey}-0`, '토론 시간이 종료되었습니다. 투표를 준비하세요.', 'ALERT');
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [phase, roomInfo?.dayStartTime, roomInfo?.timeLimit, roundNumber]);

  const timeLeft = useMemo(() => {
    const limitSec = roomInfo?.timeLimit || 300;
    if (phase !== 'DAY' || !roomInfo?.dayStartTime) return limitSec;
    const endTime = roomInfo.dayStartTime + limitSec * 1000;
    return Math.max(0, Math.floor((endTime - nowMs) / 1000));
  }, [phase, roomInfo?.dayStartTime, roomInfo?.timeLimit, nowMs]);

  const players: PublicPlayer[] = useMemo(() => {
    return Object.entries(playersMap)
      .map(([uid, p]) => ({
        uid,
        nickname: p.nickname,
        isHost: Boolean(p.isHost),
        ready: Boolean(p.ready),
      }))
      .sort((a, b) => {
        if (a.isHost && !b.isHost) return -1;
        if (!a.isHost && b.isHost) return 1;
        return a.nickname.localeCompare(b.nickname, 'ko');
      });
  }, [playersMap]);

  // Live completion milestones in log
  useEffect(() => {
    if (effectiveRoomStatus !== 'CONNECTED' || players.length === 0) return;
    if (phase === 'NIGHT' && activeNightReadyUids.length === players.length) {
      pushMilestoneLog(
        `r${roundNumber}-night-all`,
        `모든 플레이어가 밤 행동을 완료했습니다. (${players.length}/${players.length})`,
        'INFO'
      );
    }
    if (phase === 'NIGHT_RESULT' && activeResultReadyUids.length === players.length) {
      pushMilestoneLog(
        `r${roundNumber}-result-all`,
        `모든 플레이어가 밤 결과를 확인했습니다. (${players.length}/${players.length})`,
        'INFO'
      );
    }
    if (phase === 'VOTING' && activeVotedUids.length === players.length) {
      pushMilestoneLog(
        `r${roundNumber}-vote-all`,
        `모든 플레이어가 투표를 마쳤습니다. (${players.length}/${players.length})`,
        'ALERT'
      );
    }
  }, [
    effectiveRoomStatus,
    phase,
    roundNumber,
    players.length,
    activeNightReadyUids.length,
    activeResultReadyUids.length,
    activeVotedUids.length,
  ]);

  // Grouped Role Pool sorted by Night Resolution Order
  const rolePoolSummary = useMemo(() => {
    const counts = new Map<Role, number>();
    deck.forEach((role) => {
      counts.set(role, (counts.get(role) || 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([role, count]) => ({
        meta: ROLE_META[role],
        role,
        count,
      }))
      .filter((item) => Boolean(item.meta))
      .sort((a, b) => a.meta.priority - b.meta.priority);
  }, [deck]);

  // Night wake order roles currently in this deck (public rule reference)
  const activeNightOrder = useMemo(() => {
    return rolePoolSummary.filter((item) => item.meta.wakeOrder !== null);
  }, [rolePoolSummary]);

  // Combined public timeline (newest first so top items are always visible with zero scrolling)
  const mergedLogs = useMemo(() => {
    const combined = [...serverLogs, ...localLogs];
    combined.sort((a, b) => b.timestamp - a.timestamp);
    return combined.slice(0, 14);
  }, [serverLogs, localLogs]);

  // End game calculation (only when phase === 'END' && activeEndReveal exists)
  const endgameSummary = useMemo(() => {
    if (phase !== 'END' || !activeEndReveal) return null;
    return computeEndgameSummary(playersMap, activeEndReveal.finalRoles, activeEndReveal.votes);
  }, [phase, activeEndReveal, playersMap]);

  // Sorted players for END phase (sorted by initial role resolution priority, matching EndPage)
  const displayPlayers = useMemo(() => {
    if (phase === 'END' && activeEndReveal) {
      return [...players].sort((a, b) => {
        const pa = ROLE_META[activeEndReveal.initialRoles[a.uid] as Role]?.priority ?? 99;
        const pb = ROLE_META[activeEndReveal.initialRoles[b.uid] as Role]?.priority ?? 99;
        return pa - pb;
      });
    }
    return players;
  }, [phase, activeEndReveal, players]);

  const handleConnectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomCodeInput.trim().toUpperCase();
    if (!cleaned) return;
    window.location.hash = `#/board/${encodeURIComponent(cleaned)}`;
  };

  const handleCopyBoardUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored silently
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen unavailable in some embedded contexts
    }
  };

  const renderRoomConnectScreen = (notFound: boolean) => (
    <div className="board-viewport bg-background text-foreground select-none">
      <div className="board-stage relative flex flex-col items-center justify-center p-[4cqi] bg-background border border-border/60 shadow-2xl">
        <div className="absolute top-[2.2cqi] right-[2.5cqi] flex items-center gap-[1cqi]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-[clamp(0.7rem,1.05cqi,0.85rem)] text-text-secondary">
            <EyeOff className="w-3.5 h-3.5" />
            공용 보드 · 보기 전용
          </span>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? '전체화면 종료' : '전체화면'}
            className="inline-flex items-center justify-center rounded-lg border border-border bg-card p-2 text-text-secondary hover:text-foreground hover:bg-muted transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>

        <div className="w-full max-w-[44cqi] bg-card border border-border rounded-2xl p-[3cqi] shadow-xl text-center space-y-[1.8cqi]">
          <div className="space-y-1">
            <h1 className="font-display text-[clamp(2rem,4.2cqi,3.6rem)] font-bold text-primary leading-none tracking-tight">
              One Night
            </h1>
            <p className="text-[clamp(0.95rem,1.6cqi,1.35rem)] text-text-secondary font-medium tracking-wide">
              Ultimate Werewolf · 공용 테이블 보드
            </p>
          </div>

          {notFound && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-2.5 text-[clamp(0.75rem,1.15cqi,0.95rem)] text-destructive font-medium">
              방 코드 <span className="font-bold tracking-widest">{activeRoomId}</span>을(를) 찾을 수 없거나 종료되었습니다.
            </div>
          )}

          <form onSubmit={handleConnectSubmit} className="space-y-[1.4cqi]">
            <div className="space-y-2">
              <label
                htmlFor="board-room-code"
                className="block text-[clamp(0.7rem,1cqi,0.8rem)] uppercase tracking-widest text-text-tertiary font-semibold"
              >
                연결할 6자리 방 코드
              </label>
              <input
                id="board-room-code"
                type="text"
                value={roomCodeInput}
                onChange={(e) => setRoomCodeInput(e.target.value)}
                maxLength={6}
                placeholder="123456"
                className="w-full bg-input-background border-2 border-border rounded-xl px-4 py-[1.1cqi] text-center font-display text-[clamp(1.5rem,2.8cqi,2.4rem)] font-bold tracking-[0.45em] text-primary uppercase focus:outline-none focus:border-primary"
              />
            </div>

            <button
              type="submit"
              disabled={!roomCodeInput.trim()}
              className="w-full bg-primary text-primary-foreground rounded-xl py-[1cqi] font-bold text-[clamp(0.85rem,1.25cqi,1.05rem)] hover:opacity-90 disabled:opacity-40 transition-opacity shadow-md"
            >
              공용 보드 연결하기
            </button>
          </form>

          <p className="text-[clamp(0.7rem,1cqi,0.82rem)] text-text-tertiary leading-relaxed">
            개인 역할·밤 행동 결과·비밀 투표 내역은 이 화면에 절대 표시되지 않습니다.
          </p>

          <button
            type="button"
            onClick={() => {
              window.location.hash = '';
            }}
            className="text-[clamp(0.68rem,0.95cqi,0.8rem)] text-text-tertiary underline hover:text-primary transition-colors"
          >
            플레이어 화면으로 이동
          </button>
        </div>
      </div>
    </div>
  );

  if (effectiveRoomStatus === 'IDLE') {
    return renderRoomConnectScreen(false);
  }

  if (effectiveRoomStatus === 'NOT_FOUND') {
    return renderRoomConnectScreen(true);
  }

  if (effectiveRoomStatus === 'LOADING' || !roomInfo) {
    return (
      <div className="board-viewport bg-background text-foreground">
        <div className="board-stage flex flex-col items-center justify-center gap-3 bg-background border border-border/50">
          <Moon className="w-10 h-10 text-primary animate-pulse" />
          <p className="font-display text-[clamp(1.1rem,2cqi,1.6rem)] font-bold text-primary">
            방 {activeRoomId} 보드 동기화 중...
          </p>
        </div>
      </div>
    );
  }

  const readyPlayersCount = players.filter((p) => p.ready).length;
  const requiredCards = players.length >= 3 ? players.length + 3 : 6;
  const totalLimitSec = roomInfo.timeLimit || 300;
  const timerRatio = totalLimitSec > 0 ? Math.min(100, Math.max(0, (timeLeft / totalLimitSec) * 100)) : 0;
  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const currentStepIdx = PHASE_STEPS.findIndex((s) => s.id === phase);

  const renderCenterCards = (compact = false) => {
    const isRevealed = phase === 'END' && Boolean(activeEndReveal);
    return (
      <div className="flex items-center justify-center gap-[1.1cqi]">
        {[0, 1, 2].map((idx) => {
          const finalCard = activeEndReveal?.centerRoles?.[idx];
          const initCard = activeEndReveal?.initialCenterRoles?.[idx];
          const swapped = isRevealed && initCard && finalCard && initCard !== finalCard;
          const cardMeta = finalCard ? ROLE_META[finalCard as Role] : null;

          return (
            <div
              key={idx}
              className={`relative rounded-xl border-2 flex flex-col items-center justify-center text-center transition-all duration-500 shadow-sm ${
                compact
                  ? 'w-[7.2cqi] h-[9.4cqi] px-[0.5cqi]'
                  : 'w-[8.4cqi] h-[11cqi] px-[0.6cqi]'
              } ${
                isRevealed
                  ? 'bg-card border-primary/40 text-foreground'
                  : isDarkPhase
                  ? 'bg-background/80 border-border/80 text-text-secondary'
                  : 'bg-secondary border-border text-text-secondary'
              }`}
            >
              {/* Inner decorative frame for tabletop card feel */}
              <div className="pointer-events-none absolute inset-[4px] rounded-lg border border-border/40" />

              {isRevealed ? (
                <div className="relative z-10 flex flex-col items-center gap-[0.35cqi]">
                  <span className="text-[clamp(0.55rem,0.8cqi,0.7rem)] uppercase tracking-wider text-text-tertiary font-semibold">
                    중앙 {idx + 1}
                  </span>
                  <span className="font-bold text-[clamp(0.75rem,1.2cqi,1.05rem)] text-foreground leading-tight">
                    {getRoleLabel(finalCard)}
                  </span>
                  {cardMeta && (
                    <span
                      className={`text-[clamp(0.52rem,0.75cqi,0.65rem)] px-1.5 py-0.5 rounded-full border font-medium ${getTeamBadgeStyle(
                        cardMeta.team,
                        isDarkPhase
                      )}`}
                    >
                      {cardMeta.team === 'WEREWOLF'
                        ? '늑대 팀'
                        : cardMeta.team === 'TANNER'
                        ? '무두장이'
                        : '마을 팀'}
                    </span>
                  )}
                  {swapped && (
                    <span className="text-[clamp(0.5rem,0.72cqi,0.64rem)] text-text-tertiary line-through">
                      {getRoleLabel(initCard)}
                    </span>
                  )}
                </div>
              ) : (
                <div className="relative z-10 flex flex-col items-center gap-[0.5cqi]">
                  <div className="w-[2.4cqi] h-[2.4cqi] rounded-full border border-border/80 bg-muted/60 flex items-center justify-center">
                    <Sparkles className="w-[1.15cqi] h-[1.15cqi] text-text-tertiary" />
                  </div>
                  <span className="font-display font-bold text-[clamp(0.7rem,1.05cqi,0.92rem)] text-text-secondary tracking-wide">
                    중앙 {idx + 1}
                  </span>
                  <span className="text-[clamp(0.5rem,0.72cqi,0.64rem)] text-text-tertiary uppercase tracking-widest">
                    비공개
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderPhaseHero = () => {
    if (phase === 'SETUP') {
      const pct = players.length > 0 ? Math.round((readyPlayersCount / players.length) * 100) : 0;
      return (
        <div className="h-full grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-[1.5cqi] items-center">
          <div className="flex flex-col justify-center gap-[1cqi] text-left min-w-0">
            <div className="inline-flex items-center gap-2 text-[clamp(0.7rem,1cqi,0.85rem)] text-text-secondary font-medium">
              <Users className="w-[1.1cqi] h-[1.1cqi] text-primary" />
              스마트폰에서 아래 코드로 방에 입장하세요
            </div>
            <div className="flex items-baseline gap-[1.2cqi]">
              <span className="font-display text-[clamp(2.4rem,5.2cqi,4.8rem)] font-bold tracking-[0.22em] text-primary leading-none tabular-nums">
                {activeRoomId}
              </span>
            </div>
            <div className="space-y-[0.45cqi] pt-[0.3cqi]">
              <div className="flex items-center justify-between text-[clamp(0.72rem,1.05cqi,0.9rem)]">
                <span className="text-text-secondary font-medium">
                  참가자 준비 현황 ({players.length}명 참여 / 최소 3명)
                </span>
                <span className="font-bold text-primary tabular-nums">
                  {readyPlayersCount} / {players.length} 준비 완료
                </span>
              </div>
              <div className="w-full h-[0.6cqi] rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[clamp(0.65rem,0.92cqi,0.8rem)] text-text-tertiary">
                카드 설정: {deck.length}장 / 필요 {requiredCards}장 (플레이어 수 + 중앙 카드 3장)
              </p>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center gap-[0.8cqi] bg-background/40 border border-border/60 rounded-xl p-[1.2cqi] h-full">
            <span className="text-[clamp(0.62rem,0.9cqi,0.78rem)] uppercase tracking-widest text-text-tertiary font-semibold">
              중앙 테이블 카드 (3장)
            </span>
            {renderCenterCards(true)}
          </div>
        </div>
      );
    }

    if (phase === 'NIGHT' || phase === 'NIGHT_RESULT') {
      const doneCount = phase === 'NIGHT' ? activeNightReadyUids.length : activeResultReadyUids.length;
      const total = players.length;
      const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
      const isResult = phase === 'NIGHT_RESULT';

      return (
        <div className="h-full grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-[1.5cqi] items-center">
          <div className="flex flex-col justify-center gap-[1cqi] text-left min-w-0">
            <div className="flex items-center gap-[0.8cqi]">
              <div className="w-[3cqi] h-[3cqi] rounded-xl bg-primary/10 border border-primary/25 flex items-center justify-center shrink-0">
                <Moon className="w-[1.5cqi] h-[1.5cqi] text-primary" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-[clamp(1.3rem,2.4cqi,2.2rem)] font-bold text-primary leading-tight">
                  {PHASE_META[phase].title}
                </h2>
                <p className="text-[clamp(0.7rem,1cqi,0.88rem)] text-text-secondary">
                  {PHASE_META[phase].subtitle}
                </p>
              </div>
            </div>

            <div className="space-y-[0.5cqi] bg-background/50 border border-border/70 rounded-xl p-[1.1cqi]">
              <div className="flex items-center justify-between text-[clamp(0.75rem,1.1cqi,0.95rem)]">
                <span className="text-text-secondary font-medium">
                  {isResult ? '밤 결과 확인 완료' : '밤 행동 진행 현황'}
                </span>
                <span className="font-bold text-primary tabular-nums">
                  {doneCount} / {total}명 완료
                </span>
              </div>
              <div className="w-full h-[0.65cqi] rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[clamp(0.65rem,0.9cqi,0.78rem)] text-text-tertiary flex items-center gap-1.5">
                <EyeOff className="w-[0.95cqi] h-[0.95cqi] shrink-0" />
                {isResult
                  ? '개별 밤 결과는 낮이 되면 사라집니다. 스마트폰에서 꼭 기억하세요.'
                  : '개인 역할과 선택 대상은 공용 보드에 노출되지 않습니다.'}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center gap-[0.8cqi] bg-background/40 border border-border/60 rounded-xl p-[1.2cqi] h-full">
            <span className="text-[clamp(0.62rem,0.9cqi,0.78rem)] uppercase tracking-widest text-text-tertiary font-semibold">
              중앙 테이블 카드 (비공개)
            </span>
            {renderCenterCards(true)}
          </div>
        </div>
      );
    }

    if (phase === 'DAY') {
      const isUrgent = timeLeft <= 30;
      return (
        <div className="h-full grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] gap-[1.5cqi] items-center">
          <div className="flex flex-col justify-center gap-[0.8cqi] text-left min-w-0">
            <div className="flex items-center gap-[0.65cqi]">
              <Sun className="w-[1.5cqi] h-[1.5cqi] text-amber-500 shrink-0" />
              <span className="text-[clamp(0.75rem,1.1cqi,0.95rem)] font-bold text-text-secondary">
                낮 토론 남은 시간
              </span>
              {isUrgent && (
                <span className="text-[clamp(0.6rem,0.85cqi,0.75rem)] font-bold px-2 py-0.5 rounded-full bg-red-500/15 text-destructive animate-pulse">
                  마감 임박
                </span>
              )}
            </div>

            <div
              className={`font-display text-[clamp(3rem,6.8cqi,6rem)] font-bold leading-none tracking-tight tabular-nums ${
                isUrgent ? 'text-destructive animate-pulse' : 'text-foreground'
              }`}
            >
              {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
            </div>

            <div className="space-y-[0.45cqi]">
              <div className="w-full h-[0.65cqi] rounded-full bg-muted overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-700 ${
                    isUrgent ? 'bg-destructive' : 'bg-primary'
                  }`}
                  style={{ width: `${timerRatio}%` }}
                />
              </div>
              <p className="text-[clamp(0.65rem,0.92cqi,0.8rem)] text-text-tertiary break-keep leading-relaxed">
                밤 행동 해결 순서:{' '}
                {activeNightOrder.map((r) => r.meta.label).join(' → ') || '없음'}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center gap-[0.8cqi] bg-secondary border border-border rounded-xl p-[1.2cqi] h-full">
            <span className="text-[clamp(0.62rem,0.9cqi,0.78rem)] uppercase tracking-widest text-text-tertiary font-semibold">
              중앙 테이블 카드 (토론 참고용)
            </span>
            {renderCenterCards(true)}
          </div>
        </div>
      );
    }

    if (phase === 'VOTING') {
      const total = players.length;
      const done = activeVotedUids.length;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;

      return (
        <div className="h-full grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-[1.5cqi] items-center">
          <div className="flex flex-col justify-center gap-[1cqi] text-left min-w-0">
            <div className="flex items-center gap-[0.8cqi]">
              <div className="w-[3cqi] h-[3cqi] rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center shrink-0">
                <Vote className="w-[1.5cqi] h-[1.5cqi] text-destructive" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-[clamp(1.4rem,2.5cqi,2.3rem)] font-bold text-destructive leading-tight">
                  처형 투표 진행 중
                </h2>
                <p className="text-[clamp(0.7rem,1cqi,0.88rem)] text-text-secondary">
                  누구를 지목했는지는 모든 투표가 집행된 뒤 공개됩니다.
                </p>
              </div>
            </div>

            <div className="space-y-[0.5cqi] bg-secondary border border-border rounded-xl p-[1.1cqi]">
              <div className="flex items-center justify-between text-[clamp(0.75rem,1.15cqi,0.98rem)]">
                <span className="font-semibold text-text-secondary">비밀 투표 완료 현황</span>
                <span className="font-bold text-destructive tabular-nums">
                  {done} / {total}명 투표 완료
                </span>
              </div>
              <div className="w-full h-[0.7cqi] rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-destructive transition-all duration-500"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[clamp(0.65rem,0.9cqi,0.78rem)] text-text-tertiary">
                최다 득표자 처형 (동률 시 모두 처형 · 전원 1표 이하 시 아무도 처형되지 않음)
              </p>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center gap-[0.8cqi] bg-secondary border border-border rounded-xl p-[1.2cqi] h-full">
            <span className="text-[clamp(0.62rem,0.9cqi,0.78rem)] uppercase tracking-widest text-text-tertiary font-semibold">
              중앙 테이블 카드 (집행 후 공개)
            </span>
            {renderCenterCards(true)}
          </div>
        </div>
      );
    }

    // END Phase
    return (
      <div className="h-full grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-[1.5cqi] items-center">
        <div className="flex flex-col justify-center gap-[0.85cqi] text-left min-w-0">
          <div className="flex items-center gap-[0.75cqi]">
            <div className="w-[3cqi] h-[3cqi] rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0 shadow-sm">
              <Trophy className="w-[1.5cqi] h-[1.5cqi]" />
            </div>
            <div className="min-w-0">
              <p className="text-[clamp(0.65rem,0.9cqi,0.78rem)] uppercase tracking-widest text-text-tertiary font-semibold">
                Round {roundNumber} Final Result
              </p>
              <h2 className="font-display text-[clamp(1.5rem,2.8cqi,2.5rem)] font-bold text-primary leading-tight">
                {endgameSummary ? `${endgameSummary.winningTeam} 승리!` : '결과 집계 중...'}
              </h2>
            </div>
          </div>

          {endgameSummary && (
            <p className="text-[clamp(0.75rem,1.1cqi,0.95rem)] font-medium text-text-secondary">
              {endgameSummary.winReason}
            </p>
          )}

          <div className="flex items-center flex-wrap gap-[0.55cqi] pt-[0.2cqi]">
            <span className="inline-flex items-center gap-1 text-[clamp(0.68rem,0.95cqi,0.82rem)] font-semibold text-text-tertiary">
              <Skull className="w-[0.95cqi] h-[0.95cqi]" />
              처형 결과:
            </span>
            {endgameSummary && endgameSummary.deadPlayers.length > 0 ? (
              endgameSummary.deadPlayers.map((deadUid) => (
                <span
                  key={deadUid}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/10 border border-red-500/30 px-2.5 py-1 text-[clamp(0.72rem,1cqi,0.88rem)] font-bold text-destructive"
                >
                  {playersMap[deadUid]?.nickname || '알 수 없음'}
                  <span className="text-[clamp(0.62rem,0.85cqi,0.74rem)] opacity-80">
                    ({endgameSummary.voteCounts[deadUid]}표)
                  </span>
                </span>
              ))
            ) : (
              <span className="rounded-lg bg-muted px-2.5 py-1 text-[clamp(0.7rem,0.95cqi,0.84rem)] font-medium text-text-secondary">
                아무도 처형되지 않음 (평화 마을)
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col items-center justify-center gap-[0.75cqi] bg-secondary border border-border rounded-xl p-[1.1cqi] h-full">
          <span className="text-[clamp(0.62rem,0.9cqi,0.78rem)] uppercase tracking-widest text-text-tertiary font-semibold">
            중앙 카드 최종 공개
          </span>
          {renderCenterCards(true)}
        </div>
      </div>
    );
  };

  const renderPlayerCard = (player: PublicPlayer, index: number) => {
    const isSetupReady = Boolean(player.ready);
    const isNightReady = activeNightReadyUids.includes(player.uid);
    const isResultReady = activeResultReadyUids.includes(player.uid);
    const hasVoted = activeVotedUids.includes(player.uid);

    const isEnd = phase === 'END' && Boolean(activeEndReveal);
    const initRole = activeEndReveal?.initialRoles?.[player.uid];
    const finalRole = activeEndReveal?.finalRoles?.[player.uid];
    const roleChanged = Boolean(initRole && finalRole && initRole !== finalRole);
    const isExecuted = Boolean(endgameSummary?.deadPlayers.includes(player.uid));
    const receivedVotes = endgameSummary?.voteCounts?.[player.uid] || 0;
    const voteTargetUid = activeEndReveal?.votes?.[player.uid];
    const voteTargetName = voteTargetUid ? playersMap[voteTargetUid]?.nickname : '미투표';

    let statusBadge: React.ReactNode = null;
    let cardHighlight = 'border-border bg-card';

    if (phase === 'SETUP') {
      statusBadge = isSetupReady ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-400 px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-bold">
          <CheckCircle2 className="w-[0.85cqi] h-[0.85cqi]" />
          준비 완료
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted text-text-tertiary px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-medium">
          대기 중
        </span>
      );
      if (isSetupReady) cardHighlight = 'border-emerald-500/40 bg-card';
    } else if (phase === 'NIGHT') {
      statusBadge = isNightReady ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-400 px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-bold">
          <CheckCircle2 className="w-[0.85cqi] h-[0.85cqi]" />
          행동 완료
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted text-text-secondary px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-medium animate-pulse">
          진행 중...
        </span>
      );
      if (isNightReady) cardHighlight = 'border-emerald-500/40 bg-card';
    } else if (phase === 'NIGHT_RESULT') {
      statusBadge = isResultReady ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-400 px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-bold">
          <CheckCircle2 className="w-[0.85cqi] h-[0.85cqi]" />
          확인 완료
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted text-text-secondary px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-medium animate-pulse">
          확인 중...
        </span>
      );
      if (isResultReady) cardHighlight = 'border-emerald-500/40 bg-card';
    } else if (phase === 'DAY') {
      statusBadge = (
        <span className="inline-flex items-center gap-1 rounded-full bg-secondary border border-border text-text-secondary px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-medium">
          토론 중
        </span>
      );
    } else if (phase === 'VOTING') {
      statusBadge = hasVoted ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 text-red-600 px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-bold">
          <Check className="w-[0.85cqi] h-[0.85cqi]" />
          투표 완료
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted text-text-tertiary px-2 py-0.5 text-[clamp(0.6rem,0.85cqi,0.75rem)] font-medium animate-pulse">
          투표 대기
        </span>
      );
      if (hasVoted) cardHighlight = 'border-red-500/40 bg-card';
    } else if (isEnd) {
      if (isExecuted) {
        cardHighlight = 'border-destructive bg-red-500/10';
      } else {
        cardHighlight = 'border-border bg-card';
      }
    }

    return (
      <div
        key={player.uid}
        className={`rounded-xl border px-[0.9cqi] py-[0.65cqi] flex flex-col justify-between min-w-0 min-h-0 transition-all shadow-sm ${cardHighlight}`}
      >
        <div className="flex items-center justify-between gap-1 min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-[clamp(0.58rem,0.82cqi,0.72rem)] font-bold text-text-tertiary tabular-nums shrink-0">
              #{index + 1}
            </span>
            <span className="font-bold text-[clamp(0.76rem,1.12cqi,0.98rem)] text-foreground truncate">
              {player.nickname}
            </span>
            {player.isHost && (
              <Crown className="w-[0.95cqi] h-[0.95cqi] text-amber-500 shrink-0" aria-label="방장" />
            )}
          </div>
          {isEnd && receivedVotes > 0 && (
            <span
              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[clamp(0.54rem,0.76cqi,0.68rem)] font-bold tabular-nums whitespace-nowrap ${
                isExecuted
                  ? 'bg-destructive text-destructive-foreground'
                  : 'bg-red-500/10 text-destructive'
              }`}
            >
              {isExecuted ? `처형 · ${receivedVotes}표` : `${receivedVotes}표`}
            </span>
          )}
        </div>

        {isEnd ? (
          <div className="mt-[0.35cqi] space-y-[0.25cqi] min-w-0">
            <div className="flex items-center gap-1 flex-wrap text-[clamp(0.66rem,0.96cqi,0.84rem)] leading-tight">
              {roleChanged ? (
                <>
                  <span className="text-text-tertiary line-through">
                    {getRoleLabel(initRole)}
                  </span>
                  <ArrowRight className="w-[0.8cqi] h-[0.8cqi] text-text-tertiary shrink-0" />
                  <span className="font-bold text-primary">{getRoleLabel(finalRole)}</span>
                </>
              ) : (
                <span className="font-bold text-primary">{getRoleLabel(finalRole)}</span>
              )}
            </div>
            <div className="text-[clamp(0.58rem,0.82cqi,0.72rem)] text-text-tertiary truncate">
              투표 → <span className="text-text-secondary font-medium">{voteTargetName}</span>
            </div>
          </div>
        ) : (
          <div className="mt-[0.4cqi] flex items-center justify-between gap-1.5 min-w-0">
            <div className="shrink-0 whitespace-nowrap">{statusBadge}</div>
            <span className="inline-flex items-center gap-0.5 text-[clamp(0.54rem,0.76cqi,0.66rem)] text-text-tertiary whitespace-nowrap shrink-0">
              <Shield className="w-[0.72cqi] h-[0.72cqi] opacity-65" />
              비공개
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="board-viewport bg-background text-foreground select-none">
      <div className="board-stage grid grid-rows-[auto_minmax(0,1fr)] gap-[1.1cqi] p-[1.4cqi] bg-background">
        {/* === TOP HEADER BAR === */}
        <header className="flex items-center justify-between gap-[1.2cqi] bg-card border border-border rounded-xl px-[1.4cqi] py-[0.8cqi] shadow-sm min-w-0">
          {/* Left: Brand & Round */}
          <div className="flex items-center gap-[1cqi] min-w-0">
            <div className="flex items-baseline gap-[0.55cqi] shrink-0">
              <h1 className="font-display text-[clamp(1.1rem,1.9cqi,1.7rem)] font-bold text-primary leading-none tracking-tight">
                One Night
              </h1>
              <span className="text-[clamp(0.68rem,0.95cqi,0.82rem)] text-text-secondary font-medium hidden sm:inline">
                Ultimate Werewolf
              </span>
            </div>
            <span className="h-[1.3cqi] w-px bg-border shrink-0" />
            <span className="rounded-md bg-muted px-2 py-0.5 text-[clamp(0.62rem,0.88cqi,0.76rem)] font-bold text-foreground tabular-nums shrink-0">
              ROUND {roundNumber}
            </span>
          </div>

          {/* Center: Phase Stepper */}
          <nav
            aria-label="게임 진행 단계"
            className="flex items-center gap-[0.35cqi] min-w-0"
          >
            {PHASE_STEPS.map((step, idx) => {
              const isCurrent = step.id === phase;
              const isPast = idx < currentStepIdx;
              return (
                <div key={step.id} className="flex items-center gap-[0.35cqi]">
                  <span
                    className={`rounded-full px-[0.75cqi] py-[0.25cqi] text-[clamp(0.6rem,0.86cqi,0.76rem)] font-semibold transition-all whitespace-nowrap ${
                      isCurrent
                        ? phase === 'VOTING'
                          ? 'bg-destructive text-destructive-foreground shadow-sm'
                          : 'bg-primary text-primary-foreground shadow-sm'
                        : isPast
                        ? 'bg-muted text-foreground'
                        : 'text-text-tertiary'
                    }`}
                  >
                    {step.label}
                  </span>
                  {idx < PHASE_STEPS.length - 1 && (
                    <span className="text-[clamp(0.55rem,0.75cqi,0.68rem)] text-text-disabled">
                      ›
                    </span>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Right: Room Code, Read-Only Badge, Fullscreen */}
          <div className="flex items-center gap-[0.65cqi] shrink-0">
            <button
              type="button"
              onClick={handleCopyBoardUrl}
              title="공용 보드 주소 복사"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-input-background px-[0.75cqi] py-[0.35cqi] text-[clamp(0.65rem,0.92cqi,0.8rem)] font-bold text-foreground hover:bg-muted transition-colors tabular-nums"
            >
              <span className="text-text-tertiary font-medium">방</span>
              <span className="tracking-widest text-primary">{activeRoomId}</span>
              {copied ? (
                <Check className="w-[0.9cqi] h-[0.9cqi] text-success" />
              ) : (
                <Copy className="w-[0.9cqi] h-[0.9cqi] text-text-tertiary" />
              )}
            </button>

            <span className="inline-flex items-center gap-1 rounded-lg border border-border/80 bg-muted/60 px-[0.65cqi] py-[0.35cqi] text-[clamp(0.58rem,0.82cqi,0.72rem)] font-semibold text-text-secondary">
              <EyeOff className="w-[0.85cqi] h-[0.85cqi]" />
              보기 전용
            </span>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? '전체화면 종료' : '전체화면'}
              className="inline-flex items-center justify-center rounded-lg border border-border bg-input-background p-[0.4cqi] text-text-secondary hover:text-foreground hover:bg-muted transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-[1cqi] h-[1cqi]" />
              ) : (
                <Maximize2 className="w-[1cqi] h-[1cqi]" />
              )}
            </button>
          </div>
        </header>

        {/* === MAIN 2-COLUMN BODY (16:9 ZERO-SCROLL GRID) === */}
        <main className="grid grid-cols-[minmax(0,1.85fr)_minmax(0,0.95fr)] gap-[1.1cqi] min-h-0">
          {/* LEFT COLUMN: Tabletop Hero + Players Seat Grid */}
          <div className="grid grid-rows-[minmax(0,1.08fr)_minmax(0,1fr)] gap-[1.1cqi] min-h-0">
            {/* Tabletop Stage Hero */}
            <section className="bg-card border border-border rounded-2xl p-[1.5cqi] shadow-sm min-h-0 overflow-clip">
              {renderPhaseHero()}
            </section>

            {/* Public Players Status Board */}
            <section className="bg-card border border-border rounded-2xl p-[1.2cqi] shadow-sm flex flex-col gap-[0.8cqi] min-h-0 overflow-clip">
              <div className="flex items-center justify-between shrink-0">
                <h3 className="flex items-center gap-1.5 text-[clamp(0.75rem,1.05cqi,0.92rem)] font-bold text-foreground">
                  <Users className="w-[1.05cqi] h-[1.05cqi] text-primary" />
                  참가자 현황 ({players.length}명)
                </h3>
                <span className="text-[clamp(0.62rem,0.88cqi,0.76rem)] text-text-tertiary">
                  {phase === 'END'
                    ? '능력 해결 순서대로 정렬됨'
                    : '모든 개인 역할 및 비밀 선택은 숨겨집니다'}
                </span>
              </div>

              {displayPlayers.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-[clamp(0.75rem,1.1cqi,0.95rem)] text-text-tertiary">
                  참가자를 기다리고 있습니다...
                </div>
              ) : (
                <div
                  className={`flex-1 grid ${getPlayerGridClass(
                    displayPlayers.length
                  )} auto-rows-fr gap-[0.75cqi] min-h-0`}
                >
                  {displayPlayers.map((player, idx) => renderPlayerCard(player, idx))}
                </div>
              )}
            </section>
          </div>

          {/* RIGHT SIDEBAR: Role Pool + Real-Time Public Log */}
          <aside className="grid grid-rows-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-[1.1cqi] min-h-0">
            {/* Panel 1: Public Role Pool */}
            <section className="bg-card border border-border rounded-2xl p-[1.2cqi] shadow-sm flex flex-col gap-[0.75cqi] min-h-0 overflow-clip">
              <div className="flex items-center justify-between shrink-0">
                <h3 className="flex items-center gap-1.5 text-[clamp(0.75rem,1.05cqi,0.92rem)] font-bold text-foreground">
                  <Layers className="w-[1.05cqi] h-[1.05cqi] text-primary" />
                  이번 게임 직업 구성
                </h3>
                <span className="text-[clamp(0.62rem,0.86cqi,0.75rem)] font-semibold text-text-tertiary tabular-nums">
                  총 {deck.length}장
                </span>
              </div>

              {rolePoolSummary.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-[clamp(0.72rem,1cqi,0.85rem)] text-text-tertiary">
                  방장이 직업을 구성 중입니다...
                </div>
              ) : (
                <div className="flex-1 grid grid-cols-2 content-start gap-[0.5cqi] min-h-0 overflow-clip">
                  {rolePoolSummary.map(({ meta, count }) => {
                    const isCompact = rolePoolSummary.length > 8;
                    return (
                      <div
                        key={meta.id}
                        title={meta.shortDesc}
                        className={`rounded-xl border border-border/80 bg-input-background px-[0.7cqi] flex flex-col justify-center min-w-0 ${
                          isCompact ? 'py-[0.36cqi]' : 'py-[0.46cqi] gap-[0.16cqi]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 min-w-0">
                          <div className="flex items-center gap-1 min-w-0">
                            {meta.wakeOrder !== null && (
                              <span className="w-[1.15cqi] h-[1.15cqi] rounded-full bg-muted text-text-secondary text-[clamp(0.5rem,0.72cqi,0.64rem)] font-bold flex items-center justify-center shrink-0 tabular-nums">
                                {meta.wakeOrder}
                              </span>
                            )}
                            <span className="font-bold text-[clamp(0.66rem,0.94cqi,0.82rem)] text-foreground truncate">
                              {meta.label}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-1.5 py-0.5 leading-none text-[clamp(0.55rem,0.78cqi,0.68rem)] font-bold tabular-nums ${getTeamBadgeStyle(
                              meta.team,
                              isDarkPhase
                            )}`}
                          >
                            ×{count}
                          </span>
                        </div>
                        {!isCompact && (
                          <p className="text-[clamp(0.52rem,0.74cqi,0.65rem)] text-text-tertiary truncate">
                            {meta.shortDesc}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Panel 2: Real-Time Public Progress Log */}
            <section className="bg-card border border-border rounded-2xl p-[1.2cqi] shadow-sm flex flex-col gap-[0.75cqi] min-h-0 overflow-clip">
              <div className="flex items-center justify-between shrink-0">
                <h3 className="flex items-center gap-1.5 text-[clamp(0.75rem,1.05cqi,0.92rem)] font-bold text-foreground">
                  <ScrollText className="w-[1.05cqi] h-[1.05cqi] text-primary" />
                  실시간 공개 진행 로그
                </h3>
                <span className="inline-flex items-center gap-1 text-[clamp(0.58rem,0.82cqi,0.72rem)] text-emerald-500 font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  LIVE
                </span>
              </div>

              {mergedLogs.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-1 text-[clamp(0.7rem,0.95cqi,0.84rem)] text-text-tertiary text-center">
                  <Clock className="w-[1.4cqi] h-[1.4cqi] opacity-50" />
                  <span>게임 진행 상황이 실시간으로 기록됩니다.</span>
                </div>
              ) : (
                <ul className="flex-1 flex flex-col gap-[0.4cqi] min-h-0 overflow-clip">
                  {mergedLogs.slice(0, 6).map((entry, idx) => {
                    const dotColor =
                      entry.kind === 'ALERT'
                        ? 'bg-destructive'
                        : entry.kind === 'RESULT'
                        ? 'bg-amber-500'
                        : entry.kind === 'PHASE'
                        ? 'bg-primary'
                        : entry.kind === 'PLAYER'
                        ? 'bg-emerald-500'
                        : 'bg-text-tertiary';

                    return (
                      <li
                        key={entry.id}
                        className={`flex items-start gap-[0.55cqi] rounded-lg px-[0.65cqi] py-[0.42cqi] border transition-colors ${
                          idx === 0
                            ? 'bg-primary/5 border-primary/25'
                            : 'bg-input-background/70 border-border/50'
                        }`}
                      >
                        <span
                          className={`mt-[0.35cqi] w-[0.45cqi] h-[0.45cqi] rounded-full shrink-0 ${dotColor}`}
                        />
                        <div className="min-w-0 flex-1 flex items-baseline justify-between gap-2">
                          <span
                            className={`text-[clamp(0.62rem,0.88cqi,0.78rem)] leading-snug line-clamp-1 ${
                              idx === 0
                                ? 'font-semibold text-foreground'
                                : 'text-text-secondary'
                            }`}
                          >
                            {entry.message}
                          </span>
                          <span className="text-[clamp(0.54rem,0.74cqi,0.66rem)] text-text-tertiary tabular-nums shrink-0">
                            {formatClockTime(entry.timestamp)}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </aside>
        </main>
      </div>
    </div>
  );
}
