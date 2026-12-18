import { push, ref, set } from 'firebase/database';
import { db } from './firebase';
import type { Role } from '../services/gameService';

export type TeamType = 'WEREWOLF' | 'VILLAGE' | 'TANNER';

export interface RoleMeta {
  id: Role;
  label: string;
  team: TeamType;
  wakeOrder: number | null; // 밤 행동 순서 (null = 밤에 깨어나지 않음)
  priority: number; // 결과 정렬 우선순위
  shortDesc: string; // 공용 보드용 공개 능력 요약
}

export const ROLE_META: Record<Role, RoleMeta> = {
  DOPPELGANGER: {
    id: 'DOPPELGANGER',
    label: '도플갱어',
    team: 'VILLAGE',
    wakeOrder: 1,
    priority: 1,
    shortDesc: '다른 플레이어의 역할을 복사',
  },
  WEREWOLF: {
    id: 'WEREWOLF',
    label: '늑대인간',
    team: 'WEREWOLF',
    wakeOrder: 2,
    priority: 2,
    shortDesc: '동료 확인 (혼자면 중앙 1장 확인)',
  },
  MINION: {
    id: 'MINION',
    label: '하수인',
    team: 'WEREWOLF',
    wakeOrder: 3,
    priority: 3,
    shortDesc: '늑대인간이 누구인지 확인',
  },
  MASON: {
    id: 'MASON',
    label: '프리메이슨',
    team: 'VILLAGE',
    wakeOrder: 4,
    priority: 4,
    shortDesc: '동료 프리메이슨 확인',
  },
  SEER: {
    id: 'SEER',
    label: '예언자',
    team: 'VILLAGE',
    wakeOrder: 5,
    priority: 5,
    shortDesc: '플레이어 1명 또는 중앙 2장 확인',
  },
  ROBBER: {
    id: 'ROBBER',
    label: '강도',
    team: 'VILLAGE',
    wakeOrder: 6,
    priority: 6,
    shortDesc: '타인 카드와 교환 후 확인',
  },
  TROUBLEMAKER: {
    id: 'TROUBLEMAKER',
    label: '말썽쟁이',
    team: 'VILLAGE',
    wakeOrder: 7,
    priority: 7,
    shortDesc: '다른 두 플레이어 카드 교환',
  },
  DRUNK: {
    id: 'DRUNK',
    label: '주정뱅이',
    team: 'VILLAGE',
    wakeOrder: 8,
    priority: 8,
    shortDesc: '중앙 카드 1장과 확인 없이 교환',
  },
  INSOMNIAC: {
    id: 'INSOMNIAC',
    label: '불면증환자',
    team: 'VILLAGE',
    wakeOrder: 9,
    priority: 9,
    shortDesc: '밤 종료 후 자신의 최종 카드 확인',
  },
  HUNTER: {
    id: 'HUNTER',
    label: '사냥꾼',
    team: 'VILLAGE',
    wakeOrder: null,
    priority: 10,
    shortDesc: '처형 시 자신이 지목한 대상도 처형',
  },
  TANNER: {
    id: 'TANNER',
    label: '무두장이',
    team: 'TANNER',
    wakeOrder: null,
    priority: 11,
    shortDesc: '자신이 처형당하면 단독 승리',
  },
  VILLAGER: {
    id: 'VILLAGER',
    label: '마을주민',
    team: 'VILLAGE',
    wakeOrder: null,
    priority: 12,
    shortDesc: '특수 능력 없음 · 늑대인간 색출',
  },
};

export const getRoleLabel = (role?: string): string => {
  if (!role) return '알 수 없음';
  return ROLE_META[role as Role]?.label ?? role;
};

export type PublicLogKind = 'INFO' | 'PHASE' | 'PLAYER' | 'ALERT' | 'RESULT';

export interface PublicLogEntry {
  id: string;
  timestamp: number;
  kind: PublicLogKind;
  message: string;
}

/**
 * 공용 보드용 공개 로그 기록 (비밀 정보 절대 금지)
 */
export const appendPublicLog = async (
  roomId: string,
  message: string,
  kind: PublicLogKind = 'INFO'
): Promise<void> => {
  if (!roomId) return;
  try {
    const logRef = push(ref(db, `rooms/${roomId}/publicLog`));
    await set(logRef, {
      timestamp: Date.now(),
      kind,
      message,
    });
  } catch (e) {
    // 로그 기록 실패가 게임 진행을 막지 않도록 무시
    console.error('공개 로그 기록 실패:', e);
  }
};

export const getBoardUrl = (roomId: string): string => {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#/board/${encodeURIComponent(roomId)}`;
};

export const openBoardWindow = (roomId: string): void => {
  const url = getBoardUrl(roomId);
  window.open(url, `onw-board-${roomId}`, 'noopener,noreferrer');
};

export interface EndgameSummary {
  voteCounts: Record<string, number>;
  maxVotes: number;
  deadPlayers: string[];
  winningTeam: string;
  winReason: string;
}

/**
 * EndPage와 동일한 승패 판정 로직 (게임 종료 후에만 호출)
 */
export const computeEndgameSummary = (
  players: Record<string, any>,
  finalRoles: Record<string, string>,
  votes: Record<string, string>
): EndgameSummary => {
  const voteCounts: Record<string, number> = {};
  Object.values(votes).forEach((targetUid) => {
    voteCounts[targetUid] = (voteCounts[targetUid] || 0) + 1;
  });

  const maxVotes = Math.max(...Object.values(voteCounts), 0);
  const deadPlayers =
    maxVotes > 1
      ? Object.keys(voteCounts).filter((uid) => voteCounts[uid] === maxVotes)
      : [];

  let winningTeam = '';
  let winReason = '';

  const deadRoles = deadPlayers.map((uid) => finalRoles[uid]);
  const isTannerDead = deadRoles.includes('TANNER');
  const isWolfDead = deadRoles.includes('WEREWOLF');

  const wolvesInTown = Object.keys(players).filter((uid) => finalRoles[uid] === 'WEREWOLF');
  const minionsInTown = Object.keys(players).filter((uid) => finalRoles[uid] === 'MINION');

  if (isTannerDead) {
    winningTeam = '무두장이';
    winReason = '무두장이가 처형당했습니다!';
  } else if (isWolfDead) {
    winningTeam = '마을';
    winReason = '늑대인간이 처형당했습니다!';
  } else {
    if (wolvesInTown.length > 0) {
      winningTeam = '늑대인간';
      winReason = '늑대인간이 아무도 처형되지 않았습니다!';
    } else {
      if (minionsInTown.length > 0) {
        if (deadRoles.includes('MINION')) {
          winningTeam = '마을';
          winReason = '늑대인간이 없어서 하수인을 처형했습니다!';
        } else {
          winningTeam = '하수인';
          winReason = '늑대인간이 없는데 하수인이 살아남았습니다!';
        }
      } else {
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

  return { voteCounts, maxVotes, deadPlayers, winningTeam, winReason };
};
