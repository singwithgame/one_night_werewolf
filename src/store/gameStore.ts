import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type GamePhase = 'LOBBY' | 'SETUP' | 'NIGHT' | 'NIGHT_RESULT' | 'DAY' | 'VOTING' | 'END' | 'HISTORY';

interface GameState {
  uid: string | null;
  roomId: string | null;
  hostUid: string | null;
  phase: GamePhase;
  players: any[];
  isHost: boolean;
  timeLimit: number; // in seconds
  roomMissing: boolean;
  setUid: (uid: string | null) => void;
  setRoomId: (id: string | null) => void;
  setHostUid: (hostUid: string | null) => void;
  setPhase: (phase: GamePhase) => void;
  setHost: (isHost: boolean) => void;
  setTimeLimit: (seconds: number) => void;
  setRoomMissing: (missing: boolean) => void;
  resetGame: () => void;
}

export const useGameStore = create<GameState>()(
  persist(
    (set) => ({
      uid: null,
      roomId: null,
      hostUid: null,
      phase: 'LOBBY',
      players: [],
      isHost: false,
      timeLimit: 300, // 5 minutes default
      roomMissing: false,
      setUid: (uid) => set({ uid }),
      setRoomId: (id) => set({ roomId: id }),
      setHostUid: (hostUid) => set({ hostUid }),
      setPhase: (phase) => set({ phase }),
      setHost: (isHost) => set({ isHost }),
      setTimeLimit: (seconds) => set({ timeLimit: seconds }),
      setRoomMissing: (roomMissing) => set({ roomMissing }),
      // 로비 복귀 시 세션 상태 초기화 (인증 UID는 유지)
      resetGame: () =>
        set({
          roomId: null,
          hostUid: null,
          phase: 'LOBBY',
          players: [],
          isHost: false,
          roomMissing: false,
        }),
    }),
    {
      name: 'werewolf-game-session',
      partialize: (state) => ({
        roomId: state.roomId,
        phase: state.phase,
        isHost: state.isHost,
        timeLimit: state.timeLimit,
      }), // uid·hostUid·players·roomMissing은 실시간 동기화되므로 저장하지 않음
    }
  )
);
