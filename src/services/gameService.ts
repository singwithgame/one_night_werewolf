import { get, push, ref, set, update } from 'firebase/database';
import { db } from '../lib/firebase';
import { appendPublicLog, getRoleLabel } from '../lib/gameMeta';

export type Role =
  | 'WEREWOLF'
  | 'MINION'
  | 'MASON'
  | 'SEER'
  | 'ROBBER'
  | 'TROUBLEMAKER'
  | 'DRUNK'
  | 'INSOMNIAC'
  | 'HUNTER'
  | 'TANNER'
  | 'VILLAGER'
  | 'DOPPELGANGER';

export interface NightActionIntent {
  type: 'SEER' | 'ROBBER' | 'TROUBLEMAKER' | 'DRUNK' | 'NONE';
  targets?: string[];
  target?: string;
  centers?: number[];
  centerIndex?: number;
}

export interface DoppelgangerCopyResult {
  target: string;
  copiedRole: Role;
}

export interface LoneWolfRevealResult {
  centerIndex: number;
  role: Role;
}

export interface PlayerNightResult {
  message?: string;
  isLoneWolf?: boolean;
  doppelgangerCopy?: DoppelgangerCopyResult;
  loneWolfReveal?: LoneWolfRevealResult;
}

export interface HostSecretState {
  initialRoles: Record<string, Role>;
  currentRoles: Record<string, Role>;
  centerRoles: Role[];
  initialCenterRoles: Role[];
  resolved?: boolean;
}

// 역할 목록 (3인플용 기본 덱)
export const getDefaultDeck = (playerCount: number): Role[] => {
  const base: Role[] = ['WEREWOLF', 'WEREWOLF', 'SEER', 'ROBBER', 'TROUBLEMAKER', 'VILLAGER'];
  for (let i = 3; i < playerCount; i++) {
    base.push('VILLAGER');
  }
  return base;
};

// 배열 셔플 (Fisher-Yates)
const shuffle = <T,>(array: T[]): T[] => {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
};

/**
 * 게임 시작 및 비밀 역할 분배 (방장 전용)
 * - 전체 역할은 roomSecrets/$roomId/hostState(방장 전용)와 playerRoles/$uid(본인·방장 전용)에만 저장합니다.
 * - 공개 경로 rooms/$roomId/game에는 진행 상태 플래그만 두어 타인 직업 열람을 차단합니다.
 */
export const startGame = async (
  roomId: string,
  players: { uid: string; nickname: string }[],
  deck: Role[]
): Promise<void> => {
  const shuffledDeck = shuffle(deck);

  const initialRoles: Record<string, Role> = {};
  const playerRoles: Record<string, Role> = {};
  const centerRoles: Role[] = [
    shuffledDeck[players.length],
    shuffledDeck[players.length + 1],
    shuffledDeck[players.length + 2],
  ];

  players.forEach((p, i) => {
    initialRoles[p.uid] = shuffledDeck[i];
    playerRoles[p.uid] = shuffledDeck[i];
  });

  const updates: Record<string, unknown> = {};

  // 비밀 역할 저장소 초기화 및 분배
  updates[`roomSecrets/${roomId}/hostState`] = {
    initialRoles,
    currentRoles: initialRoles,
    centerRoles,
    initialCenterRoles: centerRoles,
    resolved: false,
  } satisfies HostSecretState;
  updates[`roomSecrets/${roomId}/playerRoles`] = playerRoles;
  updates[`roomSecrets/${roomId}/playerActions`] = null;
  updates[`roomSecrets/${roomId}/playerResults`] = null;
  updates[`roomSecrets/${roomId}/doppelgangerRequests`] = null;
  updates[`roomSecrets/${roomId}/loneWolfChoices`] = null;
  updates[`roomSecrets/${roomId}/votes`] = null;

  // 공개 게임 상태 초기화 (비밀 역할·행동·투표 대상 제외)
  updates[`rooms/${roomId}/game`] = {
    resolved: false,
  };
  updates[`rooms/${roomId}/info/phase`] = 'NIGHT';

  await update(ref(db), updates);
  await appendPublicLog(roomId, `게임 시작 · 밤 페이즈 진입 (${players.length}명)`, 'PHASE');
};

/**
 * 도플갱어가 선택한 1명의 초기 직업만 방장이 조회해 당사자 개인 결과 경로로 전달합니다.
 */
export const fulfillDoppelgangerRequest = async (
  roomId: string,
  requesterUid: string,
  targetUid: string
): Promise<void> => {
  const [hostSnap, existingSnap] = await Promise.all([
    get(ref(db, `roomSecrets/${roomId}/hostState/initialRoles`)),
    get(ref(db, `roomSecrets/${roomId}/playerResults/${requesterUid}/doppelgangerCopy`)),
  ]);

  if (!hostSnap.exists() || existingSnap.exists()) return;

  const initialRoles = hostSnap.val() as Record<string, Role>;
  if (initialRoles[requesterUid] !== 'DOPPELGANGER') return;

  const copiedRole = initialRoles[targetUid];
  if (!copiedRole) return;

  await set(ref(db, `roomSecrets/${roomId}/playerResults/${requesterUid}/doppelgangerCopy`), {
    target: targetUid,
    copiedRole,
  } satisfies DoppelgangerCopyResult);
};

// React StrictMode 이중 실행 방지용 모듈 락 (방별 관리)
const calculatingRooms = new Set<string>();

/**
 * 밤 행동 일괄 계산 (방장 전용, 2중 멱등성 가드)
 * - roomSecrets/$roomId/hostState와 playerActions를 읽어 원작 우선순위로 계산합니다.
 * - 결과는 각 플레이어의 roomSecrets/$roomId/playerResults/$uid에만 개별 분배합니다.
 */
export const calculateNightActions = async (roomId: string): Promise<void> => {
  if (!roomId || calculatingRooms.has(roomId)) return;
  calculatingRooms.add(roomId);

  try {
    const [resolvedSnap, hostSnap, actionsSnap, doppelSnap, playersSnap] = await Promise.all([
      get(ref(db, `roomSecrets/${roomId}/hostState/resolved`)),
      get(ref(db, `roomSecrets/${roomId}/hostState`)),
      get(ref(db, `roomSecrets/${roomId}/playerActions`)),
      get(ref(db, `roomSecrets/${roomId}/doppelgangerRequests`)),
      get(ref(db, `rooms/${roomId}/players`)),
    ]);

    if (resolvedSnap.exists() && resolvedSnap.val() === true) return;
    if (!hostSnap.exists()) return;

    const hostState = hostSnap.val() as HostSecretState;
    const initialRoles: Record<string, Role> = hostState.initialRoles || {};
    const initialCenterRoles: Role[] = [...(hostState.initialCenterRoles || hostState.centerRoles || [])];
    const currentRoles: Record<string, Role> = { ...initialRoles };
    const centerRoles: Role[] = [...initialCenterRoles];

    const actions = (actionsSnap.exists() ? actionsSnap.val() : {}) as Record<string, NightActionIntent>;
    const doppelRequests = (doppelSnap.exists() ? doppelSnap.val() : {}) as Record<
      string,
      { target?: string }
    >;
    const playersData = (playersSnap.exists() ? playersSnap.val() : {}) as Record<
      string,
      { nickname?: string }
    >;

    const results: Record<string, string> = {};
    const loneWolfMap: Record<string, boolean> = {};
    const doppelCopiedMap: Record<string, Role> = {};
    const getNickname = (id: string) => playersData[id]?.nickname || '알 수 없음';

    // 1. 도플갱어 복사 처리 (호스트 비밀 초기 역할 기준으로 확정)
    Object.entries(doppelRequests).forEach(([requesterUid, req]) => {
      if (initialRoles[requesterUid] !== 'DOPPELGANGER') return;
      const targetUid = req?.target;
      if (!targetUid || !initialRoles[targetUid]) return;

      const copiedRole = initialRoles[targetUid];
      doppelCopiedMap[requesterUid] = copiedRole;
      currentRoles[requesterUid] = copiedRole;
      results[requesterUid] = `${getNickname(targetUid)}님의 직업[${getRoleLabel(copiedRole)}]을 복사했습니다.`;
    });

    // 2. 원작 밤 행동 순서 정렬: 예언자 -> 강도 -> 말썽쟁이 -> 주정뱅이 (도플갱어 복사 능력 우선)
    const orderedActions: { uid: string; act: NightActionIntent; priority: number }[] = [];
    Object.entries(actions).forEach(([uid, act]) => {
      if (!act || !act.type) return;
      const isDoppel = initialRoles[uid] === 'DOPPELGANGER';
      let priority = 99;

      if (act.type === 'SEER') priority = isDoppel ? 1 : 2;
      else if (act.type === 'ROBBER') priority = isDoppel ? 3 : 4;
      else if (act.type === 'TROUBLEMAKER') priority = isDoppel ? 5 : 6;
      else if (act.type === 'DRUNK') priority = isDoppel ? 7 : 8;

      orderedActions.push({ uid, act, priority });
    });
    orderedActions.sort((a, b) => a.priority - b.priority);

    // 3. 순서대로 조회·교환 처리 (예언자는 불변 초기 스냅샷 기준)
    orderedActions.forEach(({ uid, act }) => {
      if (act.type === 'SEER') {
        if (act.targets && act.targets.length > 0) {
          const targetId = act.targets[0];
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') +
            `${getNickname(targetId)}님의 카드는 [${getRoleLabel(initialRoles[targetId])}] 입니다.`;
        } else if (act.centers && act.centers.length === 2) {
          const [c1, c2] = act.centers;
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') +
            `중앙 ${c1 + 1}번은 [${getRoleLabel(initialCenterRoles[c1])}], ${c2 + 1}번은 [${getRoleLabel(initialCenterRoles[c2])}] 입니다.`;
        }
      } else if (act.type === 'ROBBER' && act.target && currentRoles[act.target]) {
        const target = act.target;
        const stolenRole = currentRoles[target];
        currentRoles[target] = currentRoles[uid];
        currentRoles[uid] = stolenRole;
        results[uid] =
          (results[uid] ? results[uid] + '\n' : '') +
          `당신은 ${getNickname(target)}님의 카드[${getRoleLabel(stolenRole)}]를 훔쳤습니다.`;
      } else if (act.type === 'TROUBLEMAKER' && act.targets && act.targets.length === 2) {
        const [t1, t2] = act.targets;
        if (currentRoles[t1] && currentRoles[t2]) {
          const temp = currentRoles[t1];
          currentRoles[t1] = currentRoles[t2];
          currentRoles[t2] = temp;
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') +
            `${getNickname(t1)}님과 ${getNickname(t2)}님의 카드를 바꿨습니다.`;
        }
      } else if (act.type === 'DRUNK' && typeof act.centerIndex === 'number') {
        const idx = act.centerIndex;
        if (idx >= 0 && idx < centerRoles.length) {
          const temp = currentRoles[uid];
          currentRoles[uid] = centerRoles[idx];
          centerRoles[idx] = temp;
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') +
            `중앙 ${idx + 1}번 카드와 카드를 교환했습니다.`;
        }
      }
    });

    // 4. 늑대인간·하수인·프리메이슨·불면증환자 확인 (도플갱어 복사 직업 포함)
    const nightRoles: Record<string, Role> = { ...initialRoles, ...doppelCopiedMap };

    Object.keys(nightRoles).forEach((uid) => {
      const r = nightRoles[uid];
      if (r === 'WEREWOLF') {
        const wolves = Object.keys(nightRoles).filter((k) => nightRoles[k] === 'WEREWOLF' && k !== uid);
        if (wolves.length > 0) {
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') +
            `다른 늑대인간: ${wolves.map(getNickname).join(', ')}`;
        } else {
          loneWolfMap[uid] = true;
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') + `당신은 유일한 늑대인간입니다.`;
        }
      } else if (r === 'MINION') {
        const wolves = Object.keys(nightRoles).filter((k) => nightRoles[k] === 'WEREWOLF');
        if (wolves.length > 0) {
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') +
            `당신이 돕고 있는 늑대인간: ${wolves.map(getNickname).join(', ')}`;
        } else {
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') + `마을에 늑대인간이 없습니다! 안심하세요.`;
        }
      } else if (r === 'MASON') {
        const masons = Object.keys(nightRoles).filter((k) => nightRoles[k] === 'MASON' && k !== uid);
        if (masons.length > 0) {
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') +
            `다른 프리메이슨: ${masons.map(getNickname).join(', ')}`;
        } else {
          results[uid] =
            (results[uid] ? results[uid] + '\n' : '') + `당신은 혼자 남은 프리메이슨입니다.`;
        }
      } else if (r === 'INSOMNIAC') {
        let displayRole = currentRoles[uid];
        if (displayRole === 'DOPPELGANGER' && initialRoles[uid] === 'DOPPELGANGER' && doppelCopiedMap[uid]) {
          displayRole = doppelCopiedMap[uid];
        }
        results[uid] =
          (results[uid] ? results[uid] + '\n' : '') +
          `당신의 최종 카드는 [${getRoleLabel(displayRole)}] 입니다.`;
      }
    });

    // 비밀 hostState 갱신 + 각 플레이어별 개인 결과만 분배
    const updates: Record<string, unknown> = {};
    updates[`roomSecrets/${roomId}/hostState/currentRoles`] = currentRoles;
    updates[`roomSecrets/${roomId}/hostState/centerRoles`] = centerRoles;
    updates[`roomSecrets/${roomId}/hostState/initialCenterRoles`] = initialCenterRoles;
    updates[`roomSecrets/${roomId}/hostState/resolved`] = true;

    Object.keys(initialRoles).forEach((pUid) => {
      updates[`roomSecrets/${roomId}/playerResults/${pUid}/message`] = results[pUid] || 'NONE';
      updates[`roomSecrets/${roomId}/playerResults/${pUid}/isLoneWolf`] = Boolean(loneWolfMap[pUid]);
    });

    // 공개 경로에는 계산 완료 플래그만 기록
    updates[`rooms/${roomId}/game/resolved`] = true;

    await update(ref(db), updates);
  } finally {
    calculatingRooms.delete(roomId);
  }
};

/**
 * 외로운 늑대가 선택한 중앙 카드 1장만 방장이 조회해 해당 플레이어의 개인 결과 경로로 전달합니다.
 */
export const fulfillLoneWolfChoice = async (
  roomId: string,
  wolfUid: string,
  centerIndex: number
): Promise<void> => {
  if (centerIndex < 0 || centerIndex > 2) return;

  const [hostSnap, resultSnap] = await Promise.all([
    get(ref(db, `roomSecrets/${roomId}/hostState`)),
    get(ref(db, `roomSecrets/${roomId}/playerResults/${wolfUid}`)),
  ]);

  if (!hostSnap.exists() || !resultSnap.exists()) return;
  const playerResult = resultSnap.val() as PlayerNightResult;
  if (!playerResult.isLoneWolf || playerResult.loneWolfReveal) return;

  const hostState = hostSnap.val() as HostSecretState;
  const centers = hostState.initialCenterRoles || hostState.centerRoles || [];
  const role = centers[centerIndex];
  if (!role) return;

  await set(ref(db, `roomSecrets/${roomId}/playerResults/${wolfUid}/loneWolfReveal`), {
    centerIndex,
    role,
  } satisfies LoneWolfRevealResult);
};

/**
 * 투표 집행 및 최종 결과 공개 (방장 전용)
 * - 게임 종료(END) 시점에만 비밀 역할을 공개 요약(rooms/$roomId/game)에 복사하고 history에 기록합니다.
 */
export const finalizeGameAndSaveHistory = async (roomId: string): Promise<void> => {
  // 밤 결과 계산이 누락되지 않았는지 먼저 보장
  await calculateNightActions(roomId);

  const [roomSnap, hostSnap, resultsSnap, votesSnap] = await Promise.all([
    get(ref(db, `rooms/${roomId}`)),
    get(ref(db, `roomSecrets/${roomId}/hostState`)),
    get(ref(db, `roomSecrets/${roomId}/playerResults`)),
    get(ref(db, `roomSecrets/${roomId}/votes`)),
  ]);

  if (!roomSnap.exists()) return;
  const roomData = roomSnap.val();
  const hostState = (hostSnap.exists() ? hostSnap.val() : {}) as Partial<HostSecretState>;
  const playerResults = (resultsSnap.exists() ? resultsSnap.val() : {}) as Record<
    string,
    PlayerNightResult
  >;
  const votes = (votesSnap.exists() ? votesSnap.val() : {}) as Record<string, string>;

  const initialRoles = hostState.initialRoles || {};
  const currentRoles = hostState.currentRoles || initialRoles;
  const centerRoles = hostState.centerRoles || [];
  const initialCenterRoles = hostState.initialCenterRoles || centerRoles;

  const nightResults: Record<string, string> = {};
  Object.entries(playerResults).forEach(([pUid, res]) => {
    if (res?.message && res.message !== 'NONE') {
      nightResults[pUid] = res.message;
    }
  });

  const endGamePayload = {
    ...(roomData.game || {}),
    resolved: true,
    initialRoles,
    currentRoles,
    centerRoles,
    initialCenterRoles,
    nightResults,
    votes,
  };

  // END 페이즈 진입과 동시에 공개 요약 발행
  const updates: Record<string, unknown> = {
    [`rooms/${roomId}/game`]: endGamePayload,
    [`rooms/${roomId}/info/phase`]: 'END',
  };
  await update(ref(db), updates);

  // 과거 기록은 append-only 경로에 저장
  try {
    const historyRef = push(ref(db, 'history'));
    await set(historyRef, {
      roomId,
      timestamp: Date.now(),
      info: { ...(roomData.info || {}), phase: 'END' },
      players: roomData.players || {},
      settings: roomData.settings || null,
      game: endGamePayload,
    });
  } catch (e) {
    console.error('히스토리 저장 실패:', e);
  }

  await appendPublicLog(roomId, '투표 집행 · 최종 결과 공개', 'RESULT');
};

/**
 * 게임 종료 후 다음 라운드를 위해 대기실(SETUP)로 복귀합니다.
 * roomSecrets/$roomId는 null 삭제 대신 빈 골격을 덮어써 리스너/권한 충돌을 방지합니다.
 */
export const resetRoundToSetup = async (
  roomId: string,
  players: Record<string, unknown>
): Promise<void> => {
  let nextRound = 2;
  try {
    const roundSnap = await get(ref(db, `rooms/${roomId}/info/round`));
    if (roundSnap.exists() && typeof roundSnap.val() === 'number') {
      nextRound = roundSnap.val() + 1;
    }
  } catch {
    nextRound = 2;
  }

  const updates: Record<string, unknown> = {};
  Object.keys(players).forEach((pUid) => {
    updates[`rooms/${roomId}/players/${pUid}/ready`] = false;
  });
  updates[`rooms/${roomId}/game`] = null;
  updates[`roomSecrets/${roomId}`] = { resetAt: Date.now() };
  updates[`rooms/${roomId}/info/phase`] = 'SETUP';
  updates[`rooms/${roomId}/info/round`] = nextRound;

  await update(ref(db), updates);
  await appendPublicLog(roomId, `Round ${nextRound} 준비 · 대기실 복귀`, 'INFO');
};
