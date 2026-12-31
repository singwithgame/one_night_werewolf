import {
  ref,
  set,
  get,
  remove,
  update,
  query,
  orderByChild,
  endAt,
  runTransaction,
} from 'firebase/database';
import { db, ensureAnonymousAuth } from '../lib/firebase';
import { appendPublicLog } from '../lib/gameMeta';

const CLEANUP_STORAGE_KEY = 'werewolf_last_cleanup';
const CLEANUP_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12시간 스로틀
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000; // 7일 TTL

export interface RoomPlayerRecord {
  nickname: string;
  isHost?: boolean;
  ready?: boolean;
  joinedAt?: number;
}

// 6자리 랜덤 숫자 방 코드 생성
const generateRoomCode = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return String(100000 + (arr[0] % 900000));
  }
  return String(Math.floor(100000 + Math.random() * 900000));
};

/**
 * 7일 이상 지난 오래된 방만 인덱스 쿼리로 조회해 정리합니다.
 * 무료 티어 트래픽 절감을 위해 브라우저당 12시간에 최대 1회만 실행합니다.
 */
export const cleanupOldRooms = async (): Promise<void> => {
  const now = Date.now();
  try {
    const lastCleanup = Number(localStorage.getItem(CLEANUP_STORAGE_KEY) || 0);
    if (now - lastCleanup < CLEANUP_INTERVAL_MS) {
      return;
    }
    localStorage.setItem(CLEANUP_STORAGE_KEY, String(now));
  } catch {
    // localStorage 접근 불가 환경에서는 1회 시도만 진행
  }

  try {
    await ensureAnonymousAuth();
    const expiredQuery = query(
      ref(db, 'rooms'),
      orderByChild('createdAt'),
      endAt(now - ONE_WEEK_MS)
    );
    const snapshot = await get(expiredQuery);
    if (!snapshot.exists()) return;

    const rooms = snapshot.val() as Record<string, { createdAt?: number; info?: { createdAt?: number } }>;
    const cleanupTasks = Object.keys(rooms)
      .filter((roomId) => {
        const createdAt = rooms[roomId]?.createdAt ?? rooms[roomId]?.info?.createdAt;
        return typeof createdAt === 'number' && now - createdAt > ONE_WEEK_MS;
      })
      .map(async (roomId) => {
        await remove(ref(db, `rooms/${roomId}`));
        await remove(ref(db, `roomSecrets/${roomId}`)).catch(() => {});
      });

    await Promise.allSettled(cleanupTasks);
  } catch (e) {
    console.error('오래된 방 정리 실패:', e);
  }
};

/**
 * 남은 플레이어 중 다음 방장 후보 UID를 결정적으로 선택합니다.
 * 입장 시각(joinedAt)이 빠른 순, 동일하면 UID 사전순으로 선택합니다.
 */
export const pickNextHostUid = (
  players: Record<string, RoomPlayerRecord>,
  excludeUid?: string
): string | null => {
  const candidates = Object.entries(players)
    .filter(([uid]) => uid !== excludeUid)
    .sort(([uidA, a], [uidB, b]) => {
      const timeA = typeof a?.joinedAt === 'number' ? a.joinedAt : Number.MAX_SAFE_INTEGER;
      const timeB = typeof b?.joinedAt === 'number' ? b.joinedAt : Number.MAX_SAFE_INTEGER;
      if (timeA !== timeB) return timeA - timeB;
      return uidA.localeCompare(uidB);
    });

  return candidates.length > 0 ? candidates[0][0] : null;
};

// 방 생성
export const createRoom = async (
  hostUid: string,
  nickname: string,
  timeLimit: number
): Promise<string> => {
  const authedUid = hostUid || (await ensureAnonymousAuth());
  const cleanNickname = nickname.trim().slice(0, 30);

  // 오래된 방 정리는 12시간 스로틀로 백그라운드 실행 (방 생성을 지연시키지 않음)
  void cleanupOldRooms();

  let roomCode = '';
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateRoomCode();
    const snapshot = await get(ref(db, `rooms/${candidate}`));
    if (!snapshot.exists()) {
      roomCode = candidate;
      break;
    }
  }

  if (!roomCode) {
    throw new Error('방 코드 생성에 실패했습니다. 잠시 후 다시 시도해주세요.');
  }

  const now = Date.now();
  await set(ref(db, `rooms/${roomCode}`), {
    createdAt: now, // RTDB .indexOn("createdAt") TTL 청소용 최상위 타임스탬프
    info: {
      hostUid: authedUid,
      timeLimit,
      phase: 'SETUP',
      round: 1,
      createdAt: now,
    },
    players: {
      [authedUid]: {
        nickname: cleanNickname,
        isHost: true,
        ready: false,
        joinedAt: now,
      },
    },
    presence: {
      [authedUid]: true,
    },
  });

  await appendPublicLog(roomCode, `방 ${roomCode} 생성 (방장: ${cleanNickname})`, 'INFO');

  return roomCode;
};

// 방 입장
export const joinRoom = async (
  roomCode: string,
  uid: string,
  nickname: string
): Promise<boolean> => {
  const authedUid = uid || (await ensureAnonymousAuth());
  const code = roomCode.trim().toUpperCase();
  if (!/^[0-9]{6}$/.test(code)) {
    throw new Error('6자리 숫자 방 코드를 입력해주세요.');
  }

  const cleanNickname = nickname.trim().slice(0, 30);
  const roomRef = ref(db, `rooms/${code}`);
  const snapshot = await get(roomRef);

  if (!snapshot.exists()) {
    throw new Error('방을 찾을 수 없습니다.');
  }

  const roomData = snapshot.val();
  if (roomData.info?.phase !== 'SETUP') {
    throw new Error('이미 게임이 시작된 방입니다.');
  }

  // 보안 규칙에 맞춰 본인 players/$uid 및 presence/$uid 경로에만 기록
  await set(ref(db, `rooms/${code}/players/${authedUid}`), {
    nickname: cleanNickname,
    isHost: false,
    ready: false,
    joinedAt: Date.now(),
  });
  await set(ref(db, `rooms/${code}/presence/${authedUid}`), true);

  await appendPublicLog(code, `${cleanNickname}님이 대기실에 입장했습니다.`, 'PLAYER');

  return true;
};

/**
 * 방장이 이탈했거나 연결이 끊긴 경우, 현재 방의 남은 플레이어가 방장 권한을 안전하게 이어받습니다.
 * 동시 경합 방지를 위해 info/hostUid에 runTransaction을 사용합니다.
 */
export const claimHost = async (roomId: string, myUid: string): Promise<boolean> => {
  if (!roomId || !myUid) return false;

  const [playersSnap, presenceSnap] = await Promise.all([
    get(ref(db, `rooms/${roomId}/players`)),
    get(ref(db, `rooms/${roomId}/presence`)),
  ]);

  if (!playersSnap.exists()) return false;
  const players = playersSnap.val() as Record<string, RoomPlayerRecord>;
  if (!players[myUid]) return false;

  const presence = presenceSnap.exists() ? (presenceSnap.val() as Record<string, boolean>) : {};

  let previousHostUid: string | null = null;
  const txResult = await runTransaction(ref(db, `rooms/${roomId}/info/hostUid`), (currentHostUid) => {
    if (typeof currentHostUid !== 'string' || !currentHostUid) {
      return myUid;
    }
    if (currentHostUid === myUid) {
      return currentHostUid;
    }
    const hostStillInPlayers = Boolean(players[currentHostUid]);
    const hostStillOnline = Boolean(presence[currentHostUid]);
    if (hostStillInPlayers && hostStillOnline) {
      // 기존 방장이 정상 접속 중이면 덮어쓰지 않고 중단
      return;
    }
    previousHostUid = currentHostUid;
    return myUid;
  });

  if (!txResult.committed || txResult.snapshot.val() !== myUid) {
    return false;
  }

  // 이제 본인이 방장이므로 players의 isHost 플래그를 정리
  const flagUpdates: Record<string, boolean> = {
    [`rooms/${roomId}/players/${myUid}/isHost`]: true,
  };
  if (previousHostUid && previousHostUid !== myUid && players[previousHostUid]) {
    flagUpdates[`rooms/${roomId}/players/${previousHostUid}/isHost`] = false;
  }
  await update(ref(db), flagUpdates);

  const myName = players[myUid]?.nickname || '참가자';
  await appendPublicLog(roomId, `방장 권한이 ${myName}님에게 위임되었습니다.`, 'INFO');
  return true;
};

/**
 * 방에서 안전하게 퇴장합니다.
 * - 남은 플레이어가 있으면 방장일 경우 첫 번째 활성 플레이어에게 방장을 자동 위임합니다.
 * - 마지막 플레이어가 나가면 방과 비밀 역할 저장소를 함께 정리합니다.
 */
export const leaveRoom = async (roomId: string, myUid: string): Promise<void> => {
  if (!roomId || !myUid) return;

  const [infoSnap, playersSnap] = await Promise.all([
    get(ref(db, `rooms/${roomId}/info`)),
    get(ref(db, `rooms/${roomId}/players`)),
  ]);

  if (!infoSnap.exists()) return;

  const info = infoSnap.val() as { hostUid?: string };
  const players = playersSnap.exists() ? (playersSnap.val() as Record<string, RoomPlayerRecord>) : {};
  const myName = players[myUid]?.nickname || '참가자';
  const nextHostUid = pickNextHostUid(players, myUid);

  // 마지막 참가자라면 방 전체와 비밀 저장소를 함께 삭제
  if (!nextHostUid) {
    await remove(ref(db, `rooms/${roomId}`)).catch(() => {});
    await remove(ref(db, `roomSecrets/${roomId}`)).catch(() => {});
    return;
  }

  // 방장이 퇴장하면 다음 활성 플레이어에게 권한 자동 위임
  if (info.hostUid === myUid) {
    const nextHostName = players[nextHostUid]?.nickname || '참가자';
    await appendPublicLog(
      roomId,
      `방장(${myName})이 퇴장하여 ${nextHostName}님이 새 방장이 되었습니다.`,
      'INFO'
    );
    await update(ref(db, `rooms/${roomId}`), {
      'info/hostUid': nextHostUid,
      [`players/${nextHostUid}/isHost`]: true,
      [`players/${myUid}`]: null,
      [`presence/${myUid}`]: null,
    });
    return;
  }

  // 일반 플레이어 퇴장: 권한이 있는 동안 로그를 먼저 남기고 자신 노드 삭제
  await appendPublicLog(roomId, `${myName}님이 방을 나갔습니다.`, 'PLAYER');
  await Promise.allSettled([
    remove(ref(db, `rooms/${roomId}/players/${myUid}`)),
    remove(ref(db, `rooms/${roomId}/presence/${myUid}`)),
  ]);
};
