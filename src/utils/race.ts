import { compareCharAccuracy, countTotalStrokes } from './hangul';

export const RACE_COUNTDOWN_MS = 5000;
export const RACE_MIN_SECONDS = 5;
export const RACE_MAX_SECONDS = 600;
export const RACE_MAX_SENTENCE = 300;

export interface RaceRoomSummary {
  id: string;
  title: string;
  teacherUsername: string; // 학생이 만든 방이면 ''
  hostStudentId: string;   // 선생님이 만든 방이면 ''
  hostName: string;        // 방을 만든 학생 이름
  createdAt: number;
}

export interface RaceRoom extends RaceRoomSummary {
  sentence: string;
  round: number;      // 0 = 아직 문장을 내지 않음
  timeLimit: number;  // 초
  startedAt: number;  // 입력 시작 시각 (서버 시계)
  endsAt: number;     // 입력 마감 시각 (서버 시계)
}

export interface RaceEntry {
  studentId: string;
  name: string;
  grade: number;
  classNum: number;
  studentNum: number;
  strokes: number;    // 정확히 친 타수
  progress: number;   // 0~100
  accuracy: number;
  cpm: number;
  elapsedMs: number;
  done: boolean;
  online: boolean;
}

export interface RaceState {
  serverNow: number;
  room: RaceRoom;
  entries: RaceEntry[]; // 순위순
  me?: { typed: string; done: boolean };
}

export type RacePhase = 'waiting' | 'countdown' | 'running' | 'finished';

export function racePhase(room: Pick<RaceRoom, 'round' | 'startedAt' | 'endsAt'>, now: number): RacePhase {
  if (!room.round) return 'waiting';
  if (now >= room.endsAt) return 'finished';
  return now < room.startedAt ? 'countdown' : 'running';
}

export function scoreRace(sentence: string, typed: string): { strokes: number; accuracy: number } {
  const input = typed.slice(0, sentence.length);
  let strokes = 0;
  for (let i = 0; i < input.length; i++) {
    strokes += compareCharAccuracy(sentence[i], input[i]).correctStrokes;
  }
  const attempted = countTotalStrokes(sentence.slice(0, input.length));
  return { strokes, accuracy: attempted ? Math.round((strokes / attempted) * 100) : 0 };
}

/** 정확히 친 타수가 많은 순, 같으면 먼저 도달한 순. */
export function compareRaceEntries(a: RaceEntry, b: RaceEntry): number {
  return (
    b.strokes - a.strokes ||
    a.elapsedMs - b.elapsedMs ||
    a.grade - b.grade ||
    a.classNum - b.classNum ||
    a.studentNum - b.studentNum
  );
}
