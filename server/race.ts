import { randomBytes } from 'node:crypto';
import { query, run, type AdminAccount } from './db';
import { countTotalStrokes, normalizeTypingText } from '../src/utils/hangul';
import {
  compareRaceEntries,
  RACE_COUNTDOWN_MS,
  RACE_MAX_SECONDS,
  RACE_MAX_SENTENCE,
  RACE_MIN_SECONDS,
  scoreRace,
  type RaceEntry,
  type RaceRoom,
  type RaceRoomSummary,
  type RaceState,
} from '../src/utils/race';
import { sameSchool, schoolNameVariants } from '../src/utils/schoolName';

/** 마감 직전에 친 글자가 네트워크를 타고 도착할 여유 */
const SUBMIT_GRACE_MS = 3000;
const ONLINE_MS = 15_000;
const ROOM_LIFETIME_MS = 12 * 60 * 60 * 1000;

type Row = Record<string, unknown>;
type Failure = { success: false; status: number; message: string };
type Result<T> = ({ success: true } & T) | Failure;

const fail = (status: number, message: string): Failure => ({ success: false, status, message });
const ROOM_GONE = fail(404, '대결방이 닫혔습니다.');

function mapSummary(row: Row): RaceRoomSummary {
  return {
    id: String(row.id),
    title: String(row.title),
    teacherUsername: String(row.teacher_username),
    createdAt: Number(row.created_at),
  };
}

function mapRoom(row: Row): RaceRoom {
  return {
    ...mapSummary(row),
    sentence: String(row.sentence || ''),
    round: Number(row.round || 0),
    timeLimit: Number(row.time_limit || 60),
    startedAt: Number(row.started_at || 0),
    endsAt: Number(row.ends_at || 0),
  };
}

async function loadEntries(room: RaceRoom, now: number): Promise<RaceEntry[]> {
  const rows = await query(
    `SELECT e.student_id, e.round, e.strokes, e.accuracy, e.elapsed_ms, e.done, e.last_seen,
            s.name, s.grade, s.class_num, s.student_num
     FROM race_entries e JOIN students s ON s.id = e.student_id
     WHERE e.room_id = ?`,
    [room.id]
  );
  const total = Math.max(1, countTotalStrokes(room.sentence));
  return rows
    .map((row) => {
      const current = room.round > 0 && Number(row.round) === room.round;
      const strokes = current ? Number(row.strokes) : 0;
      const elapsedMs = current ? Number(row.elapsed_ms) : 0;
      return {
        studentId: String(row.student_id),
        name: String(row.name),
        grade: Number(row.grade),
        classNum: Number(row.class_num),
        studentNum: Number(row.student_num),
        strokes,
        progress: Math.min(100, Math.round((strokes / total) * 100)),
        accuracy: current ? Number(row.accuracy) : 0,
        cpm: strokes ? Math.round(strokes / (Math.max(1000, elapsedMs) / 60_000)) : 0,
        elapsedMs,
        done: current && Boolean(Number(row.done)),
        online: now - Number(row.last_seen) < ONLINE_MS,
      };
    })
    .filter((entry) => entry.online || entry.strokes > 0)
    .sort(compareRaceEntries);
}

export async function listRaceRooms(schoolName: string, teacherUsername?: string): Promise<RaceRoomSummary[]> {
  const names = schoolNameVariants(schoolName);
  if (!names.length) return [];
  await run('DELETE FROM race_rooms WHERE created_at < ?', [Date.now() - ROOM_LIFETIME_MS]);
  const rows = await query(
    `SELECT id, title, teacher_username, created_at FROM race_rooms
     WHERE school_name IN (${names.map(() => '?').join(', ')}) ${teacherUsername ? 'AND teacher_username = ?' : ''}
     ORDER BY created_at DESC`,
    teacherUsername ? [...names, teacherUsername] : names
  );
  return rows.map(mapSummary);
}

export async function createRaceRoom(staff: AdminAccount, title: string): Promise<Result<{ room: RaceRoomSummary }>> {
  const name = String(title || '').trim().slice(0, 40);
  if (!name) return fail(400, '방 이름을 입력해 주세요.');
  const id = `race-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
  const createdAt = Date.now();
  await run(
    'INSERT INTO race_rooms (id, school_name, teacher_username, title, created_at) VALUES (?, ?, ?, ?, ?)',
    [id, staff.schoolName, staff.username, name, createdAt]
  );
  return { success: true, room: { id, title: name, teacherUsername: staff.username, createdAt } };
}

async function loadManagedRoom(id: string, staff: AdminAccount): Promise<Result<{ room: RaceRoom }>> {
  const rows = await query('SELECT * FROM race_rooms WHERE id = ? LIMIT 1', [id]);
  if (!rows[0]) return ROOM_GONE;
  const allowed =
    sameSchool(String(rows[0].school_name), staff.schoolName) &&
    (staff.role === 'school_admin' || String(rows[0].teacher_username) === staff.username);
  return allowed ? { success: true, room: mapRoom(rows[0]) } : fail(403, '직접 만든 대결방만 진행할 수 있습니다.');
}

export async function getRaceState(id: string, staff: AdminAccount): Promise<Result<RaceState>> {
  const found = await loadManagedRoom(id, staff);
  if (found.success === false) return found;
  const now = Date.now();
  return { success: true, serverNow: now, room: found.room, entries: await loadEntries(found.room, now) };
}

export async function startRaceRound(
  id: string,
  staff: AdminAccount,
  sentence: string,
  timeLimit: number
): Promise<Result<RaceState>> {
  const text = normalizeTypingText(String(sentence || '').replace(/\s+/g, ' '));
  const seconds = Math.round(Number(timeLimit));
  if (!text) return fail(400, '제시할 문장을 고르거나 입력해 주세요.');
  if (text.length > RACE_MAX_SENTENCE) return fail(400, `문장은 ${RACE_MAX_SENTENCE}자까지 낼 수 있습니다.`);
  if (!(seconds >= RACE_MIN_SECONDS && seconds <= RACE_MAX_SECONDS)) {
    return fail(400, `입력 시간은 ${RACE_MIN_SECONDS}초에서 ${RACE_MAX_SECONDS}초 사이로 정해 주세요.`);
  }
  const found = await loadManagedRoom(id, staff);
  if (found.success === false) return found;
  if (Date.now() < found.room.endsAt) return fail(409, '진행 중인 대결을 먼저 마감해 주세요.');
  const startedAt = Date.now() + RACE_COUNTDOWN_MS;
  await run(
    'UPDATE race_rooms SET sentence = ?, time_limit = ?, started_at = ?, ends_at = ?, round = round + 1 WHERE id = ?',
    [text, seconds, startedAt, startedAt + seconds * 1000, id]
  );
  return getRaceState(id, staff);
}

export async function stopRaceRound(id: string, staff: AdminAccount): Promise<Result<RaceState>> {
  const found = await loadManagedRoom(id, staff);
  if (found.success === false) return found;
  const now = Date.now();
  await run('UPDATE race_rooms SET ends_at = ? WHERE id = ? AND ends_at > ?', [now, id, now]);
  return getRaceState(id, staff);
}

export async function deleteRaceRoom(id: string, staff: AdminAccount): Promise<Result<object>> {
  const found = await loadManagedRoom(id, staff);
  if (found.success === false) return found;
  await run('DELETE FROM race_rooms WHERE id = ?', [id]);
  return { success: true };
}

/** 학생 입장·입력 전송·순위 수신을 한 번에 처리합니다. */
export async function syncRace(
  studentId: string,
  roomId: string,
  input: { round?: number; typed?: string; done?: boolean }
): Promise<Result<RaceState>> {
  const rows = await query(
    `SELECT r.*, s.school_name AS student_school,
            e.round AS e_round, e.typed AS e_typed, e.strokes AS e_strokes,
            e.accuracy AS e_accuracy, e.elapsed_ms AS e_elapsed, e.done AS e_done
     FROM race_rooms r
     JOIN students s ON s.id = ?
     LEFT JOIN race_entries e ON e.room_id = r.id AND e.student_id = s.id
     WHERE r.id = ? LIMIT 1`,
    [studentId, roomId]
  );
  const row = rows[0];
  if (!row) return ROOM_GONE;
  if (!sameSchool(String(row.school_name), String(row.student_school))) {
    return fail(403, '우리 학교 대결방에만 들어갈 수 있습니다.');
  }
  const now = Date.now();
  const room = mapRoom(row);
  const current = room.round > 0 && Number(row.e_round) === room.round;
  const entry = {
    typed: current ? String(row.e_typed || '') : '',
    strokes: current ? Number(row.e_strokes) : 0,
    accuracy: current ? Number(row.e_accuracy) : 0,
    elapsedMs: current ? Number(row.e_elapsed) : 0,
    done: current && Boolean(Number(row.e_done)),
  };

  const accepts =
    typeof input.typed === 'string' &&
    input.round === room.round &&
    room.round > 0 &&
    !entry.done &&
    room.endsAt > room.startedAt && // 카운트다운 중에 마감한 회차는 받지 않음
    now >= room.startedAt &&
    now <= room.endsAt + SUBMIT_GRACE_MS;
  if (accepts) {
    const typed = normalizeTypingText(String(input.typed), false).slice(0, room.sentence.length);
    const score = scoreRace(room.sentence, typed);
    if (score.strokes !== entry.strokes) entry.elapsedMs = Math.min(now, room.endsAt) - room.startedAt;
    entry.typed = typed;
    entry.strokes = score.strokes;
    entry.accuracy = score.accuracy;
    entry.done = typed === room.sentence || (input.done === true && typed.length === room.sentence.length);
  }

  await run(
    `INSERT INTO race_entries (room_id, student_id, round, typed, strokes, accuracy, elapsed_ms, done, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(room_id, student_id) DO UPDATE SET
       round = excluded.round, typed = excluded.typed, strokes = excluded.strokes, accuracy = excluded.accuracy,
       elapsed_ms = excluded.elapsed_ms, done = excluded.done, last_seen = excluded.last_seen`,
    [roomId, studentId, room.round, entry.typed, entry.strokes, entry.accuracy, entry.elapsedMs, entry.done ? 1 : 0, now]
  );
  return {
    success: true,
    serverNow: now,
    room,
    entries: await loadEntries(room, now),
    me: { typed: entry.typed, done: entry.done },
  };
}
