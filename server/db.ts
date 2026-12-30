import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  BookReport,
  ClassAssignment,
  LeaderboardPeriod,
  StudentAccount,
  StudentRankRecord,
  TypingProgress,
  TypingSessionResult,
} from '../src/types';
import { expandSchoolName, sameSchool, schoolNameVariants } from '../src/utils/schoolName';
import {
  accumulateSessionStats,
  calculateCumulativeEffortScore,
  computeStreakDays,
  getTitleBadge,
  RANKING_MIN_ACCURACY,
  toKstDateKey,
} from '../src/utils/storage';
import { normalizeTypingText, stripHanja } from '../src/utils/hangul';
import {
  DEFAULT_ADMIN_PASSWORD,
  DEFAULT_ADMIN_USERNAME,
  expectedAdminPassword,
  expectedAdminUser,
  readStaffToken,
  secretsEqual,
  signStaffToken,
} from './adminAuth.js';
import { open } from './crypto.js';

export { DEFAULT_ADMIN_PASSWORD, DEFAULT_ADMIN_USERNAME };

export type StaffRole = 'admin' | 'teacher' | 'school_admin';
export type StaffScope = { schoolName?: string; grade?: number; classNum?: number };

export interface StaffSession {
  id: string;
  username: string;
  role: StaffRole;
  schoolName: string;
  createdAt: number;
  lastLoginAt: number;
}

const SCHEMA_CANDIDATES = [
  path.join(import.meta.dirname, 'schema.sql'),
  path.join(import.meta.dirname, '../server/schema.sql'),
  path.join(process.cwd(), 'server/schema.sql'),
];

function readSchema(): string {
  for (const file of SCHEMA_CANDIDATES) {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      // try the next known location
    }
  }
  throw new Error('schema.sql not found');
}

const SCHEMA = readSchema();

type SqlRow = Record<string, unknown>;

function splitStatements(sql: string): string[] {
  return sql
    .split(';')
    .map((part) =>
      part
        .split('\n')
        .map((line) => (line.trim().startsWith('--') ? '' : line))
        .join('\n')
        .trim()
    )
    .filter(Boolean);
}

function toPg(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

function sqlitePath(): string {
  if (process.env.SQLITE_PATH) return process.env.SQLITE_PATH;
  if (process.env.VERCEL) return '/tmp/booktyping.sqlite';
  const dir = path.join(process.cwd(), 'data');
  mkdirSync(dir, { recursive: true });
  return path.join(dir, 'booktyping.sqlite');
}

let sqliteDb: DatabaseSync | null = null;
let schemaReady: Promise<void> | null = null;

function getSqlite(): DatabaseSync {
  if (!sqliteDb) {
    const db = new DatabaseSync(sqlitePath());
    db.exec('PRAGMA foreign_keys = ON');
    sqliteDb = db;
  }
  return sqliteDb;
}

function usePostgres(): boolean {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
  return url.startsWith('postgres');
}

async function queryRaw<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  if (usePostgres()) {
    const { neon } = await import('@neondatabase/serverless');
    const sqlFn = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL || '');
    const rows = await sqlFn.query(toPg(sql), params);
    return (rows as T[]) || [];
  }
  const stmt = getSqlite().prepare(sql);
  return (params.length ? stmt.all(...(params as never[])) : stmt.all()) as T[];
}

async function execParams(sql: string, params: unknown[] = []): Promise<void> {
  if (usePostgres()) {
    const { neon } = await import('@neondatabase/serverless');
    const sqlFn = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL || '');
    await sqlFn.query(toPg(sql), params);
    return;
  }
  getSqlite().prepare(sql).run(...(params as never[]));
}

export async function query<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  await ensureSchema();
  return queryRaw<T>(sql, params);
}

export async function run(sql: string, params: unknown[] = []): Promise<void> {
  await ensureSchema();
  await execParams(sql, params);
}

/** 동시에 들어온 요청은 같은 준비 작업을 함께 기다립니다. */
function ensureSchema(): Promise<void> {
  schemaReady ??= prepareSchema().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

/**
 * 표를 만들고 옛 자료를 고치는 일은 오래 걸리므로, 끝낸 버전을 DB에 적어 두고 다음부터는 건너뜁니다.
 * 버전은 아래 작업들의 코드로 만들어지므로, 내용을 고치면 배포 후 한 번 저절로 다시 실행됩니다.
 */
async function prepareSchema(): Promise<void> {
  const version = hashToken([SCHEMA, migrateDecryptAtRest, migrateExtraColumns].join('\n'));
  try {
    const rows = await queryRaw('SELECT value FROM app_meta WHERE name = ?', ['schema_version']);
    if (rows[0]?.value === version) return;
  } catch {
    // 처음 실행하는 DB에는 app_meta 표가 없습니다.
  }

  for (const statement of splitStatements(SCHEMA)) {
    try {
      await runRaw(statement);
    } catch {
      // already exists, or a unique index is blocked by older duplicate rows
    }
  }
  await migrateDecryptAtRest();
  const complete = await migrateExtraColumns();
  await seedDefaultAdmin();
  if (!complete) return;
  await runRaw('CREATE TABLE IF NOT EXISTS app_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
  await execParams(
    'INSERT INTO app_meta (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value',
    ['schema_version', version]
  );
}

/** 로그인 화면이 열릴 때 서버와 DB를 미리 깨워 둡니다. */
export async function warmUp(): Promise<void> {
  await query('SELECT 1 AS ok');
}

export function buildStudentAccountId(
  schoolYear: string,
  schoolName: string,
  grade: number,
  classNum: number,
  studentNum: number
): string {
  return `${schoolYear.trim()}_${schoolName.trim().replace(/\s+/g, '')}_${grade}_${classNum}_${studentNum}`;
}

function isSchoolAdminValue(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 't' || value === 'true';
}

function isApprovedValue(value: unknown): boolean {
  if (value == null || value === '') return true;
  return !(value === false || value === 0 || value === '0' || value === 'f' || value === 'false');
}

function mapStudent(row: SqlRow): StudentAccount {
  return {
    id: String(row.id),
    schoolYear: String(row.school_year),
    schoolName: String(row.school_name),
    grade: Number(row.grade),
    classNum: Number(row.class_num),
    studentNum: Number(row.student_num),
    name: String(row.name),
    createdAt: Number(row.created_at),
    lastLoginAt: Number(row.last_login_at),
    approved: isApprovedValue(row.approved),
  };
}

function mapSession(row: SqlRow): TypingSessionResult {
  let mistypedLetters: Record<string, number> = {};
  try {
    mistypedLetters = JSON.parse(String(row.mistyped_letters || '{}'));
  } catch {
    mistypedLetters = {};
  }
  return {
    id: String(row.id),
    timestamp: Number(row.created_at),
    excerptId: String(row.excerpt_id),
    bookTitle: stripHanja(String(row.book_title)),
    author: stripHanja(String(row.author)),
    excerptTitle: stripHanja(String(row.excerpt_title)),
    cpm: Number(row.cpm),
    wpm: Number(row.wpm),
    peakCpm: Number(row.peak_cpm),
    accuracy: Number(row.accuracy),
    errorCount: Number(row.error_count),
    totalChars: Number(row.total_chars),
    totalStrokes: Number(row.total_strokes),
    durationSeconds: Number(row.duration_seconds),
    mistypedLetters,
    earnedEffortPoints: Number(row.effort_points || 0),
    repeatCount: Number(row.repeat_count || 1),
    studentProfile: {
      schoolYear: '',
      schoolName: '',
      grade: 0,
      classNum: 0,
      studentNum: 0,
      name: '',
      accountId: String(row.student_id),
    },
  };
}

function mapReport(row: SqlRow): BookReport {
  return {
    id: String(row.id),
    createdAt: Number(row.created_at),
    excerptId: String(row.excerpt_id),
    bookTitle: stripHanja(String(row.book_title)),
    author: stripHanja(String(row.author)),
    excerptTitle: stripHanja(String(row.excerpt_title)),
    studentProfile: {
      schoolYear: '',
      schoolName: '',
      grade: 0,
      classNum: 0,
      studentNum: 0,
      name: '',
      accountId: String(row.student_id),
    },
    cpm: Number(row.cpm),
    accuracy: Number(row.accuracy),
    durationSeconds: Number(row.duration_seconds),
    title: String(row.title),
    rating: Number(row.rating),
    memorableQuote: String(row.memorable_quote),
    quoteReason: String(row.quote_reason),
    content: String(row.content),
    personalTakeaway: String(row.personal_takeaway),
    paragraphNotes: parseParagraphNotes(row.paragraph_notes),
    teacherComment: String(row.teacher_comment || ''),
    teacherStamp: String(row.teacher_stamp || ''),
    reviewedBy: String(row.reviewed_by || ''),
    reviewedAt: Number(row.reviewed_at || 0),
  };
}

function parseParagraphNotes(value: unknown): BookReport['paragraphNotes'] {
  try {
    const parsed = JSON.parse(String(value || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 필요한 열이 모두 있으면 true. 연결 문제로 일부가 빠졌으면 다음에 다시 실행하도록 false를 돌려줍니다. */
async function migrateExtraColumns(): Promise<boolean> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS teachers (
      id TEXT PRIMARY KEY,
      school_name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      grade INTEGER NOT NULL DEFAULT 0,
      class_num INTEGER NOT NULL DEFAULT 0,
      is_school_admin INTEGER NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      last_login_at BIGINT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS typing_progress (
      student_id TEXT NOT NULL,
      excerpt_id TEXT NOT NULL,
      sentence_index INTEGER NOT NULL,
      user_input TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL DEFAULT '{}',
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (student_id, excerpt_id)
    )`,
    `CREATE TABLE IF NOT EXISTS class_assignments (
      id TEXT PRIMARY KEY,
      school_name TEXT NOT NULL,
      grade INTEGER NOT NULL DEFAULT 0,
      class_num INTEGER NOT NULL DEFAULT 0,
      excerpt_id TEXT NOT NULL,
      book_title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      require_report INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      teacher_username TEXT NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS idx_assignments_school ON class_assignments (school_name, created_at DESC)',
  ];
  for (const sql of statements) {
    try {
      await runRaw(sql);
    } catch {
      // already exists
    }
  }
  try {
    await runRaw(`ALTER TABLE book_reports ADD COLUMN paragraph_notes TEXT NOT NULL DEFAULT '[]'`);
  } catch {
    // column already exists
  }
  try {
    await runRaw(`
      DELETE FROM book_reports
      WHERE id NOT IN (
        SELECT keep_id FROM (
          SELECT MIN(id) AS keep_id FROM book_reports GROUP BY student_id, excerpt_id
        ) kept
      )
    `);
  } catch {
    // ignore cleanup failures on empty or already unique tables
  }
  try {
    await runRaw('CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_student_excerpt ON book_reports (student_id, excerpt_id)');
  } catch {
    // duplicates may exist until the next save upserts them
  }
  try {
    const sessionRows = await queryRaw(
      'SELECT id, student_id, excerpt_id FROM typing_sessions ORDER BY created_at DESC, id ASC'
    );
    const seenSessions = new Set<string>();
    for (const row of sessionRows) {
      const key = `${row.student_id}\t${row.excerpt_id}`;
      if (seenSessions.has(key)) {
        await execParams('DELETE FROM typing_sessions WHERE id = ?', [String(row.id)]);
      } else {
        seenSessions.add(key);
      }
    }
  } catch {
    // ignore cleanup failures on empty tables
  }
  try {
    await runRaw('CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_student_excerpt ON typing_sessions (student_id, excerpt_id)');
  } catch {
    // duplicates may exist until the next save upserts them
  }
  const teacherAlters = [
    'ALTER TABLE teachers ADD COLUMN grade INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE teachers ADD COLUMN class_num INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE teachers ADD COLUMN is_school_admin INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE teachers ADD COLUMN approved INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE students ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE teachers ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE admins ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE students ADD COLUMN lock_level INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE students ADD COLUMN locked_until BIGINT NOT NULL DEFAULT 0',
    'ALTER TABLE teachers ADD COLUMN lock_level INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE teachers ADD COLUMN locked_until BIGINT NOT NULL DEFAULT 0',
    'ALTER TABLE typing_sessions ADD COLUMN repeat_count INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE typing_sessions ADD COLUMN score_weight REAL NOT NULL DEFAULT 1',
    'ALTER TABLE students ADD COLUMN approved INTEGER NOT NULL DEFAULT 1',
    `ALTER TABLE students ADD COLUMN practice_days TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE book_reports ADD COLUMN teacher_comment TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE book_reports ADD COLUMN teacher_stamp TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE book_reports ADD COLUMN reviewed_by TEXT NOT NULL DEFAULT ''`,
    'ALTER TABLE book_reports ADD COLUMN reviewed_at BIGINT NOT NULL DEFAULT 0',
    `ALTER TABLE race_rooms ADD COLUMN host_student_id TEXT NOT NULL DEFAULT ''`,
  ];
  for (const sql of teacherAlters) {
    try {
      await runRaw(sql);
    } catch {
      // column already exists
    }
  }
  if (usePostgres()) {
    const timestampAlters = [
      'ALTER TABLE students ALTER COLUMN created_at TYPE BIGINT',
      'ALTER TABLE students ALTER COLUMN last_login_at TYPE BIGINT',
      'ALTER TABLE typing_sessions ALTER COLUMN created_at TYPE BIGINT',
      'ALTER TABLE book_reports ALTER COLUMN created_at TYPE BIGINT',
      'ALTER TABLE teachers ALTER COLUMN created_at TYPE BIGINT',
      'ALTER TABLE teachers ALTER COLUMN last_login_at TYPE BIGINT',
      'ALTER TABLE admins ALTER COLUMN created_at TYPE BIGINT',
      'ALTER TABLE admins ALTER COLUMN last_login_at TYPE BIGINT',
      'ALTER TABLE admin_sessions ALTER COLUMN created_at TYPE BIGINT',
      'ALTER TABLE admin_sessions ALTER COLUMN expires_at TYPE BIGINT',
      'ALTER TABLE book_reports ALTER COLUMN reviewed_at TYPE BIGINT',
      'ALTER TABLE class_assignments ALTER COLUMN created_at TYPE BIGINT',
    ];
    for (const sql of timestampAlters) {
      try {
        await runRaw(sql);
      } catch {
        // table/column may not exist yet
      }
    }
  }
  try {
    for (const sql of teacherAlters) {
      const [, table, column] = /ALTER TABLE (\w+) ADD COLUMN (\w+)/.exec(sql) || [];
      await queryRaw(`SELECT ${column} FROM ${table} LIMIT 1`);
    }
    return true;
  } catch {
    return false;
  }
}

async function runRaw(sql: string): Promise<void> {
  if (usePostgres()) {
    const { neon } = await import('@neondatabase/serverless');
    const sqlFn = neon(process.env.DATABASE_URL || process.env.POSTGRES_URL || '');
    await sqlFn.query(sql);
    return;
  }
  getSqlite().exec(sql);
}

function openRowStrings(row: SqlRow): SqlRow {
  const next: SqlRow = {};
  for (const [key, value] of Object.entries(row)) {
    next[key] = typeof value === 'string' ? open(value) : value;
  }
  return next;
}

async function updateRow(table: string, pk: string, currentPk: string, row: SqlRow, next: SqlRow): Promise<void> {
  if (Object.keys(next).every((column) => next[column] === row[column])) return;
  const columns = Object.keys(next);
  const assignments = columns.map((column) => `${column} = ?`).join(', ');
  await execParams(`UPDATE ${table} SET ${assignments} WHERE ${pk} = ?`, [
    ...columns.map((column) => next[column]),
    currentPk,
  ]);
}

async function migrateDecryptAtRest(): Promise<void> {
  try {
    const students = await queryRaw('SELECT * FROM students');
    for (const row of students) {
      const storedId = String(row.id);
      const plainId = open(storedId);
      if (storedId !== plainId) {
        await execParams('UPDATE typing_sessions SET student_id = ? WHERE student_id = ?', [plainId, storedId]);
        await execParams('UPDATE book_reports SET student_id = ? WHERE student_id = ?', [plainId, storedId]);
        await execParams('UPDATE typing_progress SET student_id = ? WHERE student_id = ?', [plainId, storedId]);
      }
      await updateRow('students', 'id', storedId, row, { ...openRowStrings(row), id: plainId });
    }

    for (const table of ['typing_sessions', 'book_reports', 'teachers', 'admins'] as const) {
      const rows = await queryRaw(`SELECT * FROM ${table}`);
      for (const row of rows) {
        const storedId = String(row.id);
        await updateRow(table, 'id', storedId, row, openRowStrings(row));
      }
    }

    const progressRows = await queryRaw('SELECT * FROM typing_progress');
    for (const row of progressRows) {
      const opened = openRowStrings(row);
      if (Object.keys(opened).every((column) => opened[column] === row[column])) continue;
      await execParams(
        `UPDATE typing_progress
         SET student_id = ?, excerpt_id = ?, user_input = ?, payload = ?
         WHERE student_id = ? AND excerpt_id = ?`,
        [opened.student_id, opened.excerpt_id, opened.user_input, opened.payload, row.student_id, row.excerpt_id]
      );
    }

    const adminSessions = await queryRaw('SELECT * FROM admin_sessions');
    for (const row of adminSessions) {
      const storedToken = String(row.token_hash);
      await updateRow('admin_sessions', 'token_hash', storedToken, row, openRowStrings(row));
    }
  } catch {
    // plaintext databases and missing optional tables are left as-is
  }
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes('UNIQUE') || message.includes('unique') || message.includes('23505');
}

const LOGIN_FAIL_LIMIT = 5;
const LOCK_STEP_MS = 5 * 60 * 1000;

function lockWaitMessage(until: number): string {
  const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
  return `로그인이 ${mins}분간 잠겨 있습니다. 5회씩 틀릴 때마다 대기 시간이 늘어납니다. 관리자가 암호(성명)를 바꾸면 잠금이 해제됩니다.`;
}

async function bumpLoginFailures(
  table: 'students' | 'teachers',
  id: string
): Promise<{ locked: boolean; left: number; until: number; minutes: number }> {
  const rows = await query(
    `SELECT failed_logins, lock_level, locked_until FROM ${table} WHERE id = ? LIMIT 1`,
    [id]
  );
  const now = Date.now();
  const untilNow = Number(rows[0]?.locked_until || 0);
  if (untilNow > now) {
    return { locked: true, left: 0, until: untilNow, minutes: Math.max(1, Math.ceil((untilNow - now) / 60000)) };
  }
  const next = Number(rows[0]?.failed_logins || 0) + 1;
  if (next >= LOGIN_FAIL_LIMIT) {
    const level = Number(rows[0]?.lock_level || 0) + 1;
    const until = now + level * LOCK_STEP_MS;
    await run(`UPDATE ${table} SET failed_logins = 0, lock_level = ?, locked_until = ? WHERE id = ?`, [
      level,
      until,
      id,
    ]);
    return { locked: true, left: 0, until, minutes: level * 5 };
  }
  await run(`UPDATE ${table} SET failed_logins = ? WHERE id = ?`, [next, id]);
  return { locked: false, left: LOGIN_FAIL_LIMIT - next, until: 0, minutes: 0 };
}

function failLoginMessage(result: { locked: boolean; left: number; minutes: number; until: number }, kind: string): string {
  if (result.locked) {
    return lockWaitMessage(result.until || Date.now() + result.minutes * 60000);
  }
  return `로그인 정보가 올바르지 않습니다. 5회 실패 시 ${kind} 로그인이 잠시 잠깁니다. (남은 횟수: ${result.left}회)`;
}

export async function registerStudent(data: {
  schoolYear: string;
  schoolName: string;
  grade: number;
  classNum: number;
  studentNum: number;
  name: string;
}): Promise<{ success: boolean; message: string; account?: StudentAccount }> {
  const schoolName = expandSchoolName(String(data.schoolName || ''));
  const schoolYear = String(data.schoolYear || '').trim();
  const name = String(data.name || '').trim();
  const grade = Number(data.grade);
  const classNum = Number(data.classNum);
  const studentNum = Number(data.studentNum);
  if (!schoolName) return { success: false, message: '학교명을 입력해주세요.' };
  if (!name) return { success: false, message: '학생 성명을 입력해주세요. (성명이 로그인 암호 역할을 합니다)' };
  if (!schoolYear || !Number.isInteger(grade) || grade < 1 || !Number.isInteger(classNum) || classNum < 1 || !Number.isInteger(studentNum) || studentNum < 1) {
    return { success: false, message: '학년, 반, 번호를 올바르게 입력해주세요.' };
  }

  const id = buildStudentAccountId(schoolYear, schoolName, grade, classNum, studentNum);
  const now = Date.now();
  try {
    await run(
      `INSERT INTO students (id, school_year, school_name, grade, class_num, student_num, name, created_at, last_login_at, approved)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [id, schoolYear, schoolName, grade, classNum, studentNum, name, now, now]
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return {
        success: false,
        message: `${schoolYear} ${schoolName} ${grade}학년 ${classNum}반 ${studentNum}번으로 이미 등록된 계정이 있습니다. 로그인 탭에서 본인 성명으로 로그인해 주세요.`,
      };
    }
    throw error;
  }

  const account = await getStudentById(id);
  return {
    success: true,
    message: `${name} 학생의 회원가입 신청이 완료되었습니다. 담임선생님 또는 관리자 승인 후 로그인할 수 있습니다.`,
    account: account || undefined,
  };
}

export async function createApprovedStudents(
  rows: Array<{
    schoolYear: string;
    schoolName: string;
    grade: number;
    classNum: number;
    studentNum: number;
    name: string;
  }>
): Promise<{
  success: boolean;
  message: string;
  created: number;
  failed: string[];
  accounts: StudentAccount[];
}> {
  const failed: string[] = [];
  const accounts: StudentAccount[] = [];
  for (const row of rows) {
    const schoolName = expandSchoolName(String(row.schoolName || ''));
    const schoolYear = String(row.schoolYear || '').trim();
    const name = String(row.name || '').trim();
    const grade = Number(row.grade);
    const classNum = Number(row.classNum);
    const studentNum = Number(row.studentNum);
    const label = `${grade || '?'}학년 ${classNum || '?'}반 ${studentNum || '?'}번 ${name || ''}`.trim();
    if (!schoolName || !schoolYear || !name || grade < 1 || classNum < 1 || studentNum < 1) {
      failed.push(`${label}: 학교, 학년도, 학년, 반, 번호, 성명을 확인해 주세요.`);
      continue;
    }
    const id = buildStudentAccountId(schoolYear, schoolName, grade, classNum, studentNum);
    const now = Date.now();
    try {
      await run(
        `INSERT INTO students (id, school_year, school_name, grade, class_num, student_num, name, created_at, last_login_at, approved)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [id, schoolYear, schoolName, grade, classNum, studentNum, name, now, now]
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        failed.push(`${label}: 이미 있는 번호입니다.`);
        continue;
      }
      throw error;
    }
    const account = await getStudentById(id);
    if (account) accounts.push(account);
  }
  return {
    success: accounts.length > 0,
    message: failed.length
      ? `${accounts.length}명 생성, ${failed.length}건 실패`
      : `${accounts.length}명의 학생 아이디를 만들었습니다.`,
    created: accounts.length,
    failed,
    accounts,
  };
}

export async function loginStudent(data: {
  schoolYear: string;
  schoolName: string;
  grade: number;
  classNum: number;
  studentNum: number;
  name: string;
}): Promise<{ success: boolean; message: string; account?: StudentAccount }> {
  const schoolName = expandSchoolName(String(data.schoolName || '')) || String(data.schoolName || '').trim();
  const schoolYear = String(data.schoolYear || '').trim();
  const name = String(data.name || '').trim();
  const grade = Number(data.grade);
  const classNum = Number(data.classNum);
  const studentNum = Number(data.studentNum);
  if (!schoolName) return { success: false, message: '학교명을 입력해주세요.' };
  if (!name) return { success: false, message: '등록된 학생 성명(암호)을 입력해주세요.' };
  if (!schoolYear || !Number.isInteger(grade) || grade < 1 || !Number.isInteger(classNum) || classNum < 1 || !Number.isInteger(studentNum) || studentNum < 1) {
    return { success: false, message: '학년, 반, 번호를 올바르게 입력해주세요.' };
  }

  const candidateNames = Array.from(new Set([schoolName, String(data.schoolName || '').trim()].filter(Boolean)));
  let matched: StudentAccount | null = null;
  let id = '';
  for (const candidate of candidateNames) {
    id = buildStudentAccountId(schoolYear, candidate, grade, classNum, studentNum);
    matched = await getStudentById(id);
    if (matched) break;
  }
  if (!matched) {
    return {
      success: false,
      message: `입력하신 정보(${schoolYear} ${schoolName} ${grade}학년 ${classNum}반 ${studentNum}번)로 등록된 계정이 없습니다. [회원가입] 탭에서 먼저 등록해주세요.`,
    };
  }
  const lockRows = await query('SELECT locked_until FROM students WHERE id = ? LIMIT 1', [matched.id]);
  const lockedUntil = Number(lockRows[0]?.locked_until || 0);
  if (lockedUntil > Date.now()) {
    return { success: false, message: lockWaitMessage(lockedUntil) };
  }
  if (matched.name.trim() !== name) {
    const fail = await bumpLoginFailures('students', matched.id);
    return {
      success: false,
      message: failLoginMessage(fail, '학생'),
    };
  }
  if (matched.approved === false) {
    return {
      success: false,
      message: '아직 가입이 승인되지 않았습니다. 담임선생님 또는 관리자 승인 후 로그인할 수 있습니다.',
    };
  }

  const now = Date.now();
  await run(
    'UPDATE students SET last_login_at = ?, failed_logins = 0, lock_level = 0, locked_until = 0 WHERE id = ?',
    [now, matched.id]
  );
  const account = { ...matched, lastLoginAt: now };
  return {
    success: true,
    message: `${matched.name} 학생으로 로그인되었습니다.`,
    account,
  };
}

export async function getStudentById(id: string): Promise<StudentAccount | null> {
  const rows = await query('SELECT * FROM students WHERE id = ? LIMIT 1', [id]);
  return rows[0] ? mapStudent(rows[0]) : null;
}

export async function approveStudent(id: string): Promise<{ success: boolean; message: string; account?: StudentAccount }> {
  const current = await getStudentById(id);
  if (!current) return { success: false, message: '학생 계정을 찾을 수 없습니다.' };
  await run('UPDATE students SET approved = 1 WHERE id = ?', [id]);
  return {
    success: true,
    message: `${current.name} 학생의 가입을 승인했습니다.`,
    account: { ...current, approved: true },
  };
}

export async function saveSession(
  studentId: string,
  result: TypingSessionResult
): Promise<TypingSessionResult[]> {
  const existing = await query(
    `SELECT id, repeat_count, score_weight, total_chars, total_strokes, duration_seconds,
            effort_points, peak_cpm, accuracy, mistyped_letters
     FROM typing_sessions WHERE student_id = ? AND excerpt_id = ? ORDER BY created_at DESC`,
    [studentId, result.excerptId]
  );
  const keepId = existing[0] ? String(existing[0].id) : result.id;
  const previous = existing[0]
    ? {
        repeatCount: Number(existing[0].repeat_count || 1),
        scoreWeight: Number(existing[0].score_weight || 1),
        totalChars: Number(existing[0].total_chars || 0),
        totalStrokes: Number(existing[0].total_strokes || 0),
        durationSeconds: Number(existing[0].duration_seconds || 0),
        earnedEffortPoints: Number(existing[0].effort_points || 0),
        peakCpm: Number(existing[0].peak_cpm || 0),
        accuracy: Number(existing[0].accuracy || 0),
      }
    : null;
  const mergedMistypes: Record<string, number> = {};
  if (existing[0]?.mistyped_letters) {
    try {
      const prevMap = JSON.parse(String(existing[0].mistyped_letters || '{}'));
      if (prevMap && typeof prevMap === 'object') {
        for (const [k, v] of Object.entries(prevMap)) mergedMistypes[k] = Number(v || 0);
      }
    } catch {
      // ignore invalid JSON
    }
  }
  for (const [k, v] of Object.entries(result.mistypedLetters || {})) {
    mergedMistypes[k] = (mergedMistypes[k] || 0) + Number(v || 0);
  }
  const totals = accumulateSessionStats(previous, result);
  const sessionAt = result.timestamp || Date.now();
  const values = [
    result.excerptId,
    result.bookTitle,
    result.author,
    result.excerptTitle,
    result.cpm,
    result.wpm,
    totals.peakCpm,
    totals.accuracy,
    result.errorCount,
    totals.totalChars,
    totals.totalStrokes,
    totals.durationSeconds,
    JSON.stringify(mergedMistypes),
    totals.earnedEffortPoints,
    sessionAt,
    totals.repeatCount,
    totals.scoreWeight,
  ];
  if (existing[0]) {
    await run(
      `UPDATE typing_sessions SET
        excerpt_id = ?, book_title = ?, author = ?, excerpt_title = ?,
        cpm = ?, wpm = ?, peak_cpm = ?, accuracy = ?, error_count = ?,
        total_chars = ?, total_strokes = ?, duration_seconds = ?,
        mistyped_letters = ?, effort_points = ?, created_at = ?,
        repeat_count = ?, score_weight = ?
       WHERE id = ? AND student_id = ?`,
      [...values, keepId, studentId]
    );
    for (const extra of existing.slice(1)) {
      await run('DELETE FROM typing_sessions WHERE id = ? AND student_id = ?', [String(extra.id), studentId]);
    }
  } else {
    await run(
      `INSERT INTO typing_sessions (
        id, student_id, excerpt_id, book_title, author, excerpt_title,
        cpm, wpm, peak_cpm, accuracy, error_count, total_chars, total_strokes,
        duration_seconds, mistyped_letters, effort_points, created_at,
        repeat_count, score_weight
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [keepId, studentId, ...values]
    );
  }
  const stuRows = await query('SELECT practice_days FROM students WHERE id = ? LIMIT 1', [studentId]);
  if (stuRows[0]) {
    let days: string[] = [];
    try {
      const parsed = JSON.parse(String(stuRows[0].practice_days || '[]'));
      if (Array.isArray(parsed)) days = parsed.map((d) => String(d));
    } catch {
      days = [];
    }
    const nextDays = Array.from(new Set([...days, toKstDateKey(sessionAt)])).sort().slice(-120);
    await run('UPDATE students SET practice_days = ? WHERE id = ?', [JSON.stringify(nextDays), studentId]);
  }
  return listSessions(studentId);
}

export async function listSessions(studentId: string): Promise<TypingSessionResult[]> {
  const rows = await query(
    'SELECT * FROM typing_sessions WHERE student_id = ? ORDER BY created_at DESC',
    [studentId]
  );
  const student = await getStudentById(studentId);
  return rows.map((row) => {
    const session = mapSession(row);
    if (student) {
      session.studentProfile = {
        schoolYear: student.schoolYear,
        schoolName: student.schoolName,
        grade: student.grade,
        classNum: student.classNum,
        studentNum: student.studentNum,
        name: student.name,
        accountId: student.id,
      };
    }
    return session;
  });
}

export async function deleteSession(id: string, studentId: string): Promise<TypingSessionResult[]> {
  await run('DELETE FROM typing_sessions WHERE id = ? AND student_id = ?', [id, studentId]);
  return listSessions(studentId);
}

export async function clearSessions(studentId: string): Promise<void> {
  await run('DELETE FROM typing_sessions WHERE student_id = ?', [studentId]);
}

export async function saveReport(studentId: string, report: BookReport): Promise<BookReport[]> {
  const existing = await query(
    'SELECT id FROM book_reports WHERE student_id = ? AND excerpt_id = ? ORDER BY created_at DESC',
    [studentId, report.excerptId]
  );
  const keepId = existing[0] ? String(existing[0].id) : report.id;
  if (existing[0]) {
    await run(
      `UPDATE book_reports SET
        excerpt_id = ?, book_title = ?, author = ?, excerpt_title = ?,
        cpm = ?, accuracy = ?, duration_seconds = ?, title = ?, rating = ?,
        memorable_quote = ?, quote_reason = ?, content = ?, personal_takeaway = ?, paragraph_notes = ?
       WHERE id = ? AND student_id = ?`,
      [
        report.excerptId,
        report.bookTitle,
        report.author,
        report.excerptTitle,
        report.cpm,
        report.accuracy,
        report.durationSeconds,
        report.title,
        report.rating,
        report.memorableQuote,
        report.quoteReason,
        report.content,
        report.personalTakeaway,
        JSON.stringify(report.paragraphNotes || []),
        keepId,
        studentId,
      ]
    );
    for (const extra of existing.slice(1)) {
      await run('DELETE FROM book_reports WHERE id = ? AND student_id = ?', [String(extra.id), studentId]);
    }
  } else {
    await run(
      `INSERT INTO book_reports (
        id, student_id, excerpt_id, book_title, author, excerpt_title,
        cpm, accuracy, duration_seconds, title, rating,
        memorable_quote, quote_reason, content, personal_takeaway, paragraph_notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        keepId,
        studentId,
        report.excerptId,
        report.bookTitle,
        report.author,
        report.excerptTitle,
        report.cpm,
        report.accuracy,
        report.durationSeconds,
        report.title,
        report.rating,
        report.memorableQuote,
        report.quoteReason,
        report.content,
        report.personalTakeaway,
        JSON.stringify(report.paragraphNotes || []),
        report.createdAt || Date.now(),
      ]
    );
  }
  return listReports(studentId);
}

export async function listReports(studentId: string): Promise<BookReport[]> {
  const rows = await query(
    'SELECT * FROM book_reports WHERE student_id = ? ORDER BY created_at DESC',
    [studentId]
  );
  const student = await getStudentById(studentId);
  return rows.map((row) => {
    const report = mapReport(row);
    if (student) {
      report.studentProfile = {
        schoolYear: student.schoolYear,
        schoolName: student.schoolName,
        grade: student.grade,
        classNum: student.classNum,
        studentNum: student.studentNum,
        name: student.name,
        accountId: student.id,
      };
    }
    return report;
  });
}

export async function deleteReport(id: string, studentId: string): Promise<BookReport[]> {
  await run('DELETE FROM book_reports WHERE id = ? AND student_id = ?', [id, studentId]);
  return listReports(studentId);
}

export async function saveReportFeedback(
  reportId: string,
  feedback: { teacherComment: string; teacherStamp: string; reviewedBy: string },
  scope?: StaffScope | string
): Promise<{ success: boolean; message: string; reports?: BookReport[] }> {
  const rows = await query(
    `SELECT br.id, s.school_name, s.grade, s.class_num
     FROM book_reports br
     JOIN students s ON s.id = br.student_id
     WHERE br.id = ? LIMIT 1`,
    [reportId]
  );
  if (!rows[0]) {
    return { success: false, message: '독후감을 찾을 수 없습니다.' };
  }
  const scopeObj = typeof scope === 'string' ? { schoolName: scope } : scope || {};
  if (scopeObj.schoolName && !sameSchool(String(rows[0].school_name), scopeObj.schoolName)) {
    return { success: false, message: '해당 학교 학생의 독후감만 피드백을 남길 수 있습니다.' };
  }
  const comment = String(feedback.teacherComment || '').trim().slice(0, 500);
  const stamp = String(feedback.teacherStamp || '').trim().slice(0, 30);
  const hasContent = Boolean(comment || stamp);
  await run(
    `UPDATE book_reports
     SET teacher_comment = ?, teacher_stamp = ?, reviewed_by = ?, reviewed_at = ?
     WHERE id = ?`,
    [comment, stamp, hasContent ? String(feedback.reviewedBy || '').trim() : '', hasContent ? Date.now() : 0, reportId]
  );
  return {
    success: true,
    message: hasContent ? '선생님 피드백과 확인 도장을 저장했습니다.' : '피드백을 지웠습니다.',
    reports: await listAllReports(200, scope),
  };
}

function formatLastActive(timestamp: number): string {
  if (!timestamp) return '등록 완료';
  const diffMs = Date.now() - timestamp;
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 5) return '방금 전';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  if (days === 1) return '어제';
  return `${days}일 전`;
}

export async function getLeaderboard(filter: {
  schoolYear: string;
  schoolName: string;
  grade: number;
  classNum?: number;
  currentStudentId?: string;
  period?: LeaderboardPeriod;
}): Promise<StudentRankRecord[]> {
  const schoolName = expandSchoolName(filter.schoolName) || String(filter.schoolName || '').trim();
  const period = filter.period || 'all';
  const joinParams: unknown[] = [];
  let periodJoinSql = '';
  if (period === 'week' || period === 'month') {
    const days = period === 'week' ? 7 : 30;
    periodJoinSql = ' AND ts.created_at >= ? ';
    joinParams.push(Date.now() - days * 86400_000);
  }
  const whereParams: unknown[] = [filter.schoolYear, schoolName, filter.grade];
  let classSql = '';
  if (filter.classNum && filter.classNum > 0) {
    classSql = ' AND s.class_num = ? ';
    whereParams.push(filter.classNum);
  }
  const rows = await query(
    `SELECT
      s.id,
      s.school_year,
      s.school_name,
      s.grade,
      s.class_num,
      s.student_num,
      s.name,
      s.practice_days,
      COUNT(ts.id) AS completed_sessions,
      COALESCE(SUM(ts.total_chars * COALESCE(ts.score_weight, 1)), 0) AS total_chars,
      COALESCE(SUM(ts.total_strokes * COALESCE(ts.score_weight, 1)), 0) AS total_strokes,
      COALESCE(SUM(ts.duration_seconds * COALESCE(ts.score_weight, 1)), 0) AS total_practice_time_sec,
      COALESCE(MAX(ts.peak_cpm), 0) AS peak_cpm,
      COALESCE(AVG(ts.cpm), 0) AS avg_cpm,
      COALESCE(AVG(ts.accuracy), 0) AS avg_accuracy,
      COALESCE(MAX(ts.created_at), 0) AS last_session_at
     FROM students s
     LEFT JOIN typing_sessions ts ON ts.student_id = s.id AND ts.accuracy >= ${RANKING_MIN_ACCURACY} ${periodJoinSql}
     WHERE s.school_year = ? AND s.school_name = ? AND s.grade = ? ${classSql}
     GROUP BY s.id, s.school_year, s.school_name, s.grade, s.class_num, s.student_num, s.name, s.practice_days
     ORDER BY s.class_num, s.student_num`,
    [...joinParams, ...whereParams]
  );

  const sessionDayRows = await query(
    `SELECT ts.student_id, ts.created_at
     FROM typing_sessions ts
     JOIN students s ON s.id = ts.student_id
     WHERE s.school_year = ? AND s.school_name = ? AND s.grade = ? ${classSql}`,
    whereParams
  );
  const dayMap = new Map<string, string[]>();
  for (const r of sessionDayRows) {
    const sid = String(r.student_id);
    const ts = Number(r.created_at || 0);
    if (!ts) continue;
    const list = dayMap.get(sid) || [];
    list.push(toKstDateKey(ts));
    dayMap.set(sid, list);
  }

  return rows.map((row) => {
    const totalChars = Number(row.total_chars);
    const completedSessions = Number(row.completed_sessions);
    const totalPracticeTimeSec = Number(row.total_practice_time_sec);
    const peakCpm = Math.round(Number(row.peak_cpm));
    const avgCpm = Math.round(Number(row.avg_cpm));
    const avgAccuracy = parseFloat(Number(row.avg_accuracy).toFixed(1));
    const effortScore = calculateCumulativeEffortScore({
      totalChars,
      completedSessions,
      totalPracticeTimeSec,
      avgAccuracy,
      avgCpm,
      peakCpm,
    });
    const studentId = String(row.id);
    let storedDays: string[] = [];
    try {
      const parsed = JSON.parse(String(row.practice_days || '[]'));
      if (Array.isArray(parsed)) storedDays = parsed.map((d) => String(d));
    } catch {
      storedDays = [];
    }
    const streakDays = computeStreakDays([...storedDays, ...(dayMap.get(studentId) || [])]);
    return {
      id: studentId,
      profile: {
        schoolYear: String(row.school_year),
        schoolName: String(row.school_name),
        grade: Number(row.grade),
        classNum: Number(row.class_num),
        studentNum: Number(row.student_num),
        name: String(row.name),
        accountId: studentId,
      },
      isCurrentUser: Boolean(filter.currentStudentId && filter.currentStudentId === studentId),
      totalChars,
      totalStrokes: Number(row.total_strokes),
      completedSessions,
      totalPracticeTimeSec,
      peakCpm,
      avgCpm,
      avgAccuracy,
      effortScore,
      titleBadge: getTitleBadge({
        effortScore,
        totalChars,
        completedSessions,
        peakCpm,
        avgAccuracy,
      }),
      lastActive: formatLastActive(Number(row.last_session_at)),
      streakDays,
    };
  });
}

export async function listClassNumbers(filter: {
  schoolYear: string;
  schoolName: string;
  grade: number;
}): Promise<number[]> {
  const rows = await query(
    `SELECT DISTINCT class_num FROM students
     WHERE school_year = ? AND school_name = ? AND grade = ?
     ORDER BY class_num`,
    [filter.schoolYear, expandSchoolName(filter.schoolName) || filter.schoolName, filter.grade]
  );
  return rows.map((row) => Number(row.class_num)).filter((value) => value > 0);
}

export async function listSchoolNames(): Promise<string[]> {
  const rows = await query(
    `SELECT school_name FROM (
       SELECT school_name FROM students
       UNION
       SELECT school_name FROM teachers
     ) AS school_names
     ORDER BY school_name`
  );
  return rows.map((row) => String(row.school_name)).filter(Boolean);
}

export interface AdminAccount {
  id: string;
  username: string;
  role: StaffRole;
  schoolName: string;
  grade: number;
  classNum: number;
  createdAt: number;
  lastLoginAt: number;
}

export interface TeacherAccount {
  id: string;
  schoolName: string;
  username: string;
  grade: number;
  classNum: number;
  role: 'teacher' | 'school_admin';
  approved: boolean;
  createdAt: number;
  lastLoginAt: number;
}

export interface AdminStudentRow extends StudentAccount {
  sessionCount: number;
  reportCount: number;
  totalChars: number;
}

export interface AdminOverview {
  studentCount: number;
  sessionCount: number;
  reportCount: number;
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const next = scryptSync(password, salt, 32);
  try {
    return timingSafeEqual(Buffer.from(hash, 'hex'), next);
  } catch {
    return false;
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function seedDefaultAdmin(): Promise<void> {
  const existing = await queryRaw('SELECT id FROM admins LIMIT 1');
  if (existing[0]) return;
  const now = Date.now();
  await execParams(
    `INSERT INTO admins (id, username, password_hash, created_at, last_login_at)
     VALUES (?, ?, ?, ?, ?)`,
    ['admin-default', DEFAULT_ADMIN_USERNAME, hashPassword(DEFAULT_ADMIN_PASSWORD), now, now]
  );
}

export async function loginAdmin(
  username: string,
  password: string
): Promise<{ success: boolean; message: string; token?: string; role?: StaffRole; admin?: AdminAccount }> {
  const name = username.trim();
  const pass = password.trim();
  if (!name || !pass) {
    return { success: false, message: '아이디와 비밀번호를 입력해주세요.' };
  }

  const envOk = secretsEqual(name, expectedAdminUser()) && secretsEqual(pass, expectedAdminPassword());
  if (envOk) {
    const now = Date.now();
    const admin: AdminAccount = {
      id: 'admin-default',
      username: expectedAdminUser(),
      role: 'admin',
      schoolName: '',
      grade: 0,
      classNum: 0,
      createdAt: now,
      lastLoginAt: now,
    };
    try {
      await run('UPDATE admins SET last_login_at = ?, failed_logins = 0 WHERE username = ?', [now, admin.username]);
    } catch {
      // Vercel ephemeral sqlite can miss the row; the signed token is enough to stay logged in.
    }
    return {
      success: true,
      message: '관리자로 로그인되었습니다.',
      token: signStaffToken({ u: admin.username, role: 'admin' }),
      role: 'admin',
      admin,
    };
  }

  const adminRows = await query('SELECT * FROM admins WHERE username = ? LIMIT 1', [name]);
  const adminRow = adminRows[0];
  if (adminRow) {
    if (verifyPassword(pass, String(adminRow.password_hash))) {
      const now = Date.now();
      const admin: AdminAccount = {
        id: String(adminRow.id),
        username: String(adminRow.username),
        role: 'admin',
        schoolName: '',
        grade: 0,
        classNum: 0,
        createdAt: Number(adminRow.created_at),
        lastLoginAt: now,
      };
      await run('UPDATE admins SET last_login_at = ?, failed_logins = 0 WHERE username = ?', [now, admin.username]);
      return {
        success: true,
        message: '관리자로 로그인되었습니다.',
        token: signStaffToken({ u: admin.username, role: 'admin' }),
        role: 'admin',
        admin,
      };
    }
    const next = Number(adminRow.failed_logins || 0) + 1;
    await run('UPDATE admins SET failed_logins = ? WHERE id = ?', [next, String(adminRow.id)]);
    return {
      success: false,
      message:
        next >= LOGIN_FAIL_LIMIT
          ? '로그인 실패가 반복되어 관리자 로그인이 잠겼습니다. 비밀번호를 확인한 뒤 다시 시도하세요.'
          : `아이디 또는 비밀번호가 올바르지 않습니다. (남은 횟수: ${LOGIN_FAIL_LIMIT - next}회)`,
    };
  }

  const teacherRows = await query('SELECT * FROM teachers WHERE username = ? LIMIT 1', [name]);
  const teacherRow = teacherRows[0];
  if (teacherRow) {
    const lockedUntil = Number(teacherRow.locked_until || 0);
    if (lockedUntil > Date.now()) {
      return { success: false, message: lockWaitMessage(lockedUntil) };
    }
    if (verifyPassword(pass, String(teacherRow.password_hash))) {
      if (!isApprovedValue(teacherRow.approved)) {
        return { success: false, message: '학교 최고관리자 승인 후 로그인할 수 있습니다.' };
      }
      const now = Date.now();
      const schoolName = String(teacherRow.school_name);
      const grade = Number(teacherRow.grade || 0);
      const classNum = Number(teacherRow.class_num || 0);
      const role: StaffRole = isSchoolAdminValue(teacherRow.is_school_admin) ? 'school_admin' : 'teacher';
      await run(
        'UPDATE teachers SET last_login_at = ?, failed_logins = 0, lock_level = 0, locked_until = 0 WHERE id = ?',
        [now, String(teacherRow.id)]
      );
      const admin: AdminAccount = {
        id: String(teacherRow.id),
        username: String(teacherRow.username),
        role,
        schoolName,
        grade,
        classNum,
        createdAt: Number(teacherRow.created_at),
        lastLoginAt: now,
      };
      return {
        success: true,
        message:
          role === 'school_admin'
            ? `${schoolName} 최고관리자로 로그인되었습니다.`
            : `${schoolName} ${grade}학년 ${classNum}반 담임교사로 로그인되었습니다.`,
        token: signStaffToken({ u: admin.username, role, schoolName, grade, classNum }),
        role,
        admin,
      };
    }
    const fail = await bumpLoginFailures('teachers', String(teacherRow.id));
    return { success: false, message: failLoginMessage(fail, '선생님') };
  }

  return { success: false, message: '아이디 또는 비밀번호가 올바르지 않습니다.' };
}

export async function loginTeacher(
  username: string,
  password: string
): Promise<{ success: boolean; message: string; token?: string; role?: StaffRole; admin?: AdminAccount }> {
  const result = await loginAdmin(username, password);
  if (!result.success) {
    return {
      success: false,
      message:
        result.message === '아이디 또는 비밀번호가 올바르지 않습니다.'
          ? '선생님 아이디 또는 비밀번호가 올바르지 않습니다.'
          : result.message,
    };
  }
  if (result.role === 'admin') return result;
  if ((result.role !== 'teacher' && result.role !== 'school_admin') || !result.admin?.schoolName) {
    return { success: false, message: '선생님 계정으로 로그인해 주세요. 관리자는 관리자 로그인을 이용하세요.' };
  }
  return result;
}

export async function getAdminByToken(token: string): Promise<AdminAccount | null> {
  if (!token) return null;
  const signed = readStaffToken(token);
  if (signed) {
    return {
      id:
        signed.role === 'teacher' || signed.role === 'school_admin'
          ? `teacher:${signed.username}`
          : 'admin-default',
      username: signed.username,
      role: (signed.role as StaffRole) || 'admin',
      schoolName: signed.schoolName,
      grade: Number(signed.grade || 0),
      classNum: Number(signed.classNum || 0),
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
    };
  }

  const rows = await query(
    `SELECT a.id, a.username, a.created_at, a.last_login_at
     FROM admin_sessions s
     JOIN admins a ON a.id = s.admin_id
     WHERE s.token_hash = ? AND s.expires_at > ?
     LIMIT 1`,
    [hashToken(token), Date.now()]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    username: String(row.username),
    role: 'admin',
    schoolName: '',
    grade: 0,
    classNum: 0,
    createdAt: Number(row.created_at),
    lastLoginAt: Number(row.last_login_at),
  };
}

export async function createTeacher(data: {
  schoolName: string;
  username: string;
  password: string;
  grade?: number;
  classNum?: number;
  schoolAdmin?: boolean;
  approved?: boolean;
}): Promise<{ success: boolean; message: string; teacher?: TeacherAccount }> {
  const schoolName = expandSchoolName(data.schoolName);
  const username = data.username.trim();
  const password = data.password.trim();
  const schoolAdmin = Boolean(data.schoolAdmin);
  const approved = data.approved !== false;
  const grade = schoolAdmin ? 0 : Number(data.grade || 0);
  const classNum = schoolAdmin ? 0 : Number(data.classNum || 0);
  if (!schoolName) return { success: false, message: '학교명을 입력해주세요.' };
  if (!isTeacherUsername(username)) {
    return { success: false, message: '아이디는 3~32자의 영문, 숫자, 점, 밑줄, 하이픈만 사용할 수 있습니다.' };
  }
  if (username === expectedAdminUser()) {
    return { success: false, message: '관리자 아이디와 같은 이름은 사용할 수 없습니다.' };
  }
  if (password.length < 8) return { success: false, message: '비밀번호는 8자 이상 입력해주세요.' };
  if (!schoolAdmin && (!Number.isInteger(grade) || grade < 1 || !Number.isInteger(classNum) || classNum < 1)) {
    return { success: false, message: '담임교사는 학년과 반을 입력해주세요.' };
  }

  const now = Date.now();
  const id = `teacher-${now}-${Math.random().toString(36).slice(2, 8)}`;
  const role: 'teacher' | 'school_admin' = schoolAdmin ? 'school_admin' : 'teacher';
  try {
    await run(
      `INSERT INTO teachers (id, school_name, username, password_hash, grade, class_num, is_school_admin, approved, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, schoolName, username, hashPassword(password), grade, classNum, schoolAdmin ? 1 : 0, approved ? 1 : 0, now, now]
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { success: false, message: '이미 사용 중인 교사 아이디입니다.' };
    }
    throw error;
  }

  return {
    success: true,
    message: schoolAdmin
      ? `${schoolName} 최고관리자 계정을 만들었습니다.`
      : approved
        ? `${schoolName} ${grade}학년 ${classNum}반 담임교사 계정을 만들었습니다.`
        : '회원가입 신청이 완료되었습니다. 학교 최고관리자 승인 후 로그인할 수 있습니다.',
    teacher: { id, schoolName, username, grade, classNum, role, approved, createdAt: now, lastLoginAt: now },
  };
}

export async function registerTeacher(data: {
  schoolName: string;
  username: string;
  password: string;
  grade?: number;
  classNum?: number;
}): Promise<{ success: boolean; message: string }> {
  const result = await createTeacher({
    ...data,
    schoolAdmin: false,
    approved: false,
  });
  return { success: result.success, message: result.message };
}

export async function approveTeacher(id: string): Promise<{ success: boolean; message: string; teachers: TeacherAccount[] }> {
  const result = await updateTeacher(id, { approved: true });
  if (result.success) result.message = '교사 가입을 승인했습니다.';
  return result;
}

function isTeacherUsername(username: string): boolean {
  return /^[a-zA-Z0-9._-]{3,32}$/.test(username);
}

export async function updateTeacher(
  id: string,
  patch: {
    schoolName?: string;
    username?: string;
    password?: string;
    grade?: number;
    classNum?: number;
    schoolAdmin?: boolean;
    approved?: boolean;
  },
  allowedSchool?: string
): Promise<{ success: boolean; message: string; teachers: TeacherAccount[] }> {
  const rows = await query('SELECT * FROM teachers WHERE id = ? LIMIT 1', [id]);
  if (!rows[0]) {
    return { success: false, message: '교사 계정을 찾을 수 없습니다.', teachers: await listTeachers(allowedSchool) };
  }
  const current = mapTeacher(rows[0]);
  if (allowedSchool && !sameSchool(current.schoolName, allowedSchool)) {
    return { success: false, message: '해당 학교 교사만 수정할 수 있습니다.', teachers: await listTeachers(allowedSchool) };
  }

  const schoolName =
    patch.schoolName === undefined ? current.schoolName : expandSchoolName(String(patch.schoolName));
  if (!schoolName) {
    return { success: false, message: '학교명을 입력해주세요.', teachers: await listTeachers(allowedSchool) };
  }
  if (allowedSchool && !sameSchool(schoolName, allowedSchool)) {
    return { success: false, message: '다른 학교로 옮길 수 없습니다.', teachers: await listTeachers(allowedSchool) };
  }

  const username = patch.username === undefined ? current.username : String(patch.username).trim();
  if (!isTeacherUsername(username)) {
    return {
      success: false,
      message: '아이디는 3~32자의 영문, 숫자, 점, 밑줄, 하이픈만 사용할 수 있습니다.',
      teachers: await listTeachers(allowedSchool),
    };
  }
  if (username === expectedAdminUser()) {
    return {
      success: false,
      message: '관리자 아이디와 같은 이름은 사용할 수 없습니다.',
      teachers: await listTeachers(allowedSchool),
    };
  }

  const schoolAdmin =
    allowedSchool
      ? current.role === 'school_admin'
      : patch.schoolAdmin === undefined
        ? current.role === 'school_admin'
        : Boolean(patch.schoolAdmin);
  const grade = schoolAdmin ? 0 : patch.grade === undefined ? current.grade : Number(patch.grade);
  const classNum = schoolAdmin ? 0 : patch.classNum === undefined ? current.classNum : Number(patch.classNum);
  if (!schoolAdmin && (!Number.isInteger(grade) || grade < 1 || !Number.isInteger(classNum) || classNum < 1)) {
    return { success: false, message: '담임교사는 학년과 반을 입력해주세요.', teachers: await listTeachers(allowedSchool) };
  }

  const approved = patch.approved === undefined ? current.approved : Boolean(patch.approved);
  const password = patch.password === undefined ? '' : String(patch.password);
  if (password && password.length < 8) {
    return { success: false, message: '비밀번호는 8자 이상 입력해주세요.', teachers: await listTeachers(allowedSchool) };
  }

  try {
    if (password) {
      await run(
        `UPDATE teachers
         SET school_name = ?, username = ?, password_hash = ?, grade = ?, class_num = ?, is_school_admin = ?, approved = ?,
             failed_logins = 0, lock_level = 0, locked_until = 0
         WHERE id = ?`,
        [schoolName, username, hashPassword(password), grade, classNum, schoolAdmin ? 1 : 0, approved ? 1 : 0, id]
      );
    } else {
      await run(
        `UPDATE teachers
         SET school_name = ?, username = ?, grade = ?, class_num = ?, is_school_admin = ?, approved = ?
         WHERE id = ?`,
        [schoolName, username, grade, classNum, schoolAdmin ? 1 : 0, approved ? 1 : 0, id]
      );
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { success: false, message: '이미 사용 중인 교사 아이디입니다.', teachers: await listTeachers(allowedSchool) };
    }
    throw error;
  }

  return { success: true, message: '교사 정보를 수정했습니다.', teachers: await listTeachers(allowedSchool) };
}

export async function createTeachers(
  rows: Array<{
    schoolName: string;
    username: string;
    password: string;
    grade?: number;
    classNum?: number;
    schoolAdmin?: boolean;
  }>
): Promise<{ success: boolean; message: string; created: number; failed: string[]; teachers: TeacherAccount[] }> {
  const failed: string[] = [];
  let created = 0;
  for (const row of rows) {
    const result = await createTeacher(row);
    if (result.success) created += 1;
    else failed.push(`${row.username || '(아이디 없음)'}: ${result.message}`);
  }
  return {
    success: created > 0,
    message: failed.length
      ? `${created}명 등록, ${failed.length}건 실패`
      : `${created}명의 교사 계정을 만들었습니다.`,
    created,
    failed,
    teachers: await listTeachers(),
  };
}

function mapTeacher(row: SqlRow): TeacherAccount {
  const schoolAdmin = isSchoolAdminValue(row.is_school_admin);
  return {
    id: String(row.id),
    schoolName: String(row.school_name),
    username: String(row.username),
    grade: Number(row.grade || 0),
    classNum: Number(row.class_num || 0),
    role: schoolAdmin ? 'school_admin' : 'teacher',
    approved: isApprovedValue(row.approved),
    createdAt: Number(row.created_at),
    lastLoginAt: Number(row.last_login_at),
  };
}

export async function listTeachers(
  schoolName?: string,
  filters?: { schoolName?: string; username?: string; grade?: number; classNum?: number }
): Promise<TeacherAccount[]> {
  const schoolFilter = filters?.schoolName ? expandSchoolName(filters.schoolName) : '';
  const username = String(filters?.username || '').trim();
  const grade = Number(filters?.grade || 0);
  const classNum = Number(filters?.classNum || 0);
  const scoped = schoolName ? expandSchoolName(schoolName) : '';
  const hasLookup = Boolean(schoolFilter || username || grade > 0 || classNum > 0);
  if (!scoped && !hasLookup && filters === undefined) return [];

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (scoped) {
    const names = schoolNameVariants(schoolName || '');
    clauses.push(`REPLACE(school_name, ' ', '') IN (${names.map(() => '?').join(', ')})`);
    params.push(...names);
  }
  if (schoolFilter) {
    const names = schoolNameVariants(filters?.schoolName || '');
    clauses.push(`REPLACE(school_name, ' ', '') IN (${names.map(() => '?').join(', ')})`);
    params.push(...names);
  }
  if (username) {
    clauses.push('username LIKE ?');
    params.push(`%${username}%`);
  }
  if (grade > 0) {
    clauses.push('grade = ?');
    params.push(grade);
  }
  if (classNum > 0) {
    clauses.push('class_num = ?');
    params.push(classNum);
  }
  const rows = await query(
    `SELECT * FROM teachers ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
     ORDER BY approved ASC, school_name, is_school_admin DESC, grade, class_num, username`,
    params
  );
  return rows.map(mapTeacher);
}

export async function deleteTeacher(id: string): Promise<TeacherAccount[]> {
  await run('DELETE FROM teachers WHERE id = ?', [id]);
  return listTeachers();
}

export async function logoutAdmin(token: string): Promise<void> {
  if (!token) return;
  await run('DELETE FROM admin_sessions WHERE token_hash = ?', [hashToken(token)]);
}

function staffFilter(alias: string, scope?: StaffScope | string): { sql: string; params: unknown[] } {
  const normalized: StaffScope = typeof scope === 'string' ? { schoolName: scope } : scope || {};
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (normalized.schoolName) {
    const names = schoolNameVariants(normalized.schoolName);
    clauses.push(`REPLACE(${alias}.school_name, ' ', '') IN (${names.map(() => '?').join(', ')})`);
    params.push(...names);
  }
  if (normalized.grade && normalized.grade > 0) {
    clauses.push(`${alias}.grade = ?`);
    params.push(normalized.grade);
  }
  if (normalized.classNum && normalized.classNum > 0) {
    clauses.push(`${alias}.class_num = ?`);
    params.push(normalized.classNum);
  }
  return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')} ` : '', params };
}

export async function getAdminOverview(scope?: StaffScope | string): Promise<AdminOverview> {
  const filter = staffFilter('s', scope);
  if (filter.params.length > 0) {
    const students = await query(`SELECT COUNT(*) AS count FROM students s ${filter.sql}`, filter.params);
    const sessions = await query(
      `SELECT COUNT(*) AS count FROM typing_sessions ts
       JOIN students s ON s.id = ts.student_id
       ${filter.sql}`,
      filter.params
    );
    const reports = await query(
      `SELECT COUNT(*) AS count FROM book_reports br
       JOIN students s ON s.id = br.student_id
       ${filter.sql}`,
      filter.params
    );
    return {
      studentCount: Number(students[0]?.count || 0),
      sessionCount: Number(sessions[0]?.count || 0),
      reportCount: Number(reports[0]?.count || 0),
    };
  }
  const students = await query('SELECT COUNT(*) AS count FROM students');
  const sessions = await query('SELECT COUNT(*) AS count FROM typing_sessions');
  const reports = await query('SELECT COUNT(*) AS count FROM book_reports');
  return {
    studentCount: Number(students[0]?.count || 0),
    sessionCount: Number(sessions[0]?.count || 0),
    reportCount: Number(reports[0]?.count || 0),
  };
}

export async function listAllStudents(scope?: StaffScope | string): Promise<AdminStudentRow[]> {
  const filter = staffFilter('s', scope);
  const rows = await query(
    `SELECT
      s.id, s.school_year, s.school_name, s.grade, s.class_num, s.student_num, s.name,
      s.created_at, s.last_login_at, s.approved,
      COALESCE(ts.session_count, 0) AS session_count,
      COALESCE(br.report_count, 0) AS report_count,
      COALESCE(ts.total_chars, 0) AS total_chars
     FROM students s
     LEFT JOIN (
       SELECT student_id, COUNT(*) AS session_count, SUM(total_chars) AS total_chars FROM typing_sessions GROUP BY student_id
     ) ts ON ts.student_id = s.id
     LEFT JOIN (SELECT student_id, COUNT(*) AS report_count FROM book_reports GROUP BY student_id) br ON br.student_id = s.id
     ${filter.sql}
     ORDER BY s.approved ASC, s.school_name, s.grade, s.class_num, s.student_num`,
    filter.params
  );
  return rows.map((row) => ({
    ...mapStudent(row),
    sessionCount: Number(row.session_count),
    reportCount: Number(row.report_count),
    totalChars: Number(row.total_chars),
  }));
}

/** 가입 승인을 기다리는 학생만 가볍게 불러옵니다. 화면에서 몇 초마다 확인할 때 씁니다. */
export async function listPendingStudents(scope?: StaffScope): Promise<AdminStudentRow[]> {
  const filter = staffFilter('s', scope);
  const rows = await query(
    `SELECT s.* FROM students s ${filter.sql || ' WHERE '} ${filter.sql ? 'AND' : ''} s.approved = 0
     ORDER BY s.school_name, s.grade, s.class_num, s.student_num`,
    filter.params
  );
  return rows.map((row) => ({ ...mapStudent(row), sessionCount: 0, reportCount: 0, totalChars: 0 }));
}

/** 권한 범위 안에서 승인을 기다리는 학생만 한꺼번에 승인합니다. */
export async function approveStudents(ids: string[], scope?: StaffScope): Promise<number> {
  const wanted = new Set(ids);
  const targets = (await listPendingStudents(scope)).filter((student) => wanted.has(student.id));
  if (targets.length === 0) return 0;
  await run(
    `UPDATE students SET approved = 1 WHERE id IN (${targets.map(() => '?').join(', ')})`,
    targets.map((student) => student.id)
  );
  return targets.length;
}

/** 과제 작품을 필사했거나 독후감을 낸 학생. 값은 "작품id<탭>학생id"입니다. */
export async function listAssignmentProgress(
  excerptIds: string[],
  scope?: StaffScope
): Promise<{ typed: string[]; reported: string[] }> {
  const ids = [...new Set(excerptIds)];
  if (ids.length === 0) return { typed: [], reported: [] };
  const filter = staffFilter('s', scope);
  const find = async (table: 'typing_sessions' | 'book_reports') =>
    (
      await query(
        `SELECT DISTINCT t.excerpt_id, t.student_id FROM ${table} t JOIN students s ON s.id = t.student_id
         ${filter.sql || ' WHERE '} ${filter.sql ? 'AND' : ''} t.excerpt_id IN (${ids.map(() => '?').join(', ')})`,
        [...filter.params, ...ids]
      )
    ).map((row) => `${row.excerpt_id}\t${row.student_id}`);
  const [typed, reported] = await Promise.all([find('typing_sessions'), find('book_reports')]);
  return { typed, reported };
}

export async function deleteStudentAccount(id: string): Promise<void> {
  await run('DELETE FROM students WHERE id = ?', [id]);
}

export async function updateStudentAccount(
  id: string,
  patch: { schoolYear?: string; schoolName?: string; grade?: number; classNum?: number; studentNum?: number; name?: string },
  allowedSchool?: string
): Promise<{ success: boolean; message: string; account?: StudentAccount }> {
  const current = await getStudentById(id);
  if (!current) return { success: false, message: '학생 계정을 찾을 수 없습니다.' };
  if (allowedSchool && !sameSchool(current.schoolName, allowedSchool)) {
    return { success: false, message: '해당 학교 학생만 수정할 수 있습니다.' };
  }

  const schoolYear = patch.schoolYear === undefined ? current.schoolYear : String(patch.schoolYear).trim();
  const schoolName = patch.schoolName === undefined ? current.schoolName : expandSchoolName(String(patch.schoolName));
  const grade = patch.grade === undefined ? current.grade : Number(patch.grade);
  const classNum = patch.classNum === undefined ? current.classNum : Number(patch.classNum);
  const studentNum = patch.studentNum === undefined ? current.studentNum : Number(patch.studentNum);
  const name = patch.name === undefined ? current.name : String(patch.name).trim();
  if (!schoolYear) return { success: false, message: '학년도를 선택해주세요.' };
  if (!schoolName) return { success: false, message: '학교명을 입력해주세요.' };
  if (!name) return { success: false, message: '학생 성명(로그인 암호)을 입력해주세요.' };
  if (!Number.isInteger(grade) || grade < 1 || !Number.isInteger(classNum) || classNum < 1 || !Number.isInteger(studentNum) || studentNum < 1) {
    return { success: false, message: '학년, 반, 번호를 올바르게 입력해주세요.' };
  }

  const nextId = buildStudentAccountId(schoolYear, schoolName, grade, classNum, studentNum);
  const now = Date.now();
  if (nextId === id) {
    await run(
      'UPDATE students SET name = ?, last_login_at = ?, failed_logins = 0, lock_level = 0, locked_until = 0 WHERE id = ?',
      [name, now, id]
    );
    return {
      success: true,
      message: '학생 정보를 수정했습니다.',
      account: { ...current, name, lastLoginAt: now },
    };
  }

  try {
    await run(
      `INSERT INTO students (id, school_year, school_name, grade, class_num, student_num, name, created_at, last_login_at, approved)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [nextId, schoolYear, schoolName, grade, classNum, studentNum, name, current.createdAt, now, current.approved === false ? 0 : 1]
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { success: false, message: '이미 사용 중인 학년도/학교/학년/반/번호입니다.' };
    }
    throw error;
  }
  await run('UPDATE typing_sessions SET student_id = ? WHERE student_id = ?', [nextId, id]);
  await run('UPDATE book_reports SET student_id = ? WHERE student_id = ?', [nextId, id]);
  await run('DELETE FROM students WHERE id = ?', [id]);
  const account = await getStudentById(nextId);
  return { success: true, message: '학생 정보를 수정했습니다.', account: account || undefined };
}

export async function listAllSessions(limit = 200, scope?: StaffScope | string): Promise<TypingSessionResult[]> {
  const filter = staffFilter('s', scope);
  const rows = await query(
    `SELECT ts.*, s.school_year, s.school_name, s.grade, s.class_num, s.student_num, s.name
     FROM typing_sessions ts
     JOIN students s ON s.id = ts.student_id
     ${filter.sql}
     ORDER BY ts.created_at DESC
     LIMIT ?`,
    [...filter.params, limit]
  );
  return rows.map((row) => {
    const session = mapSession(row);
    session.studentProfile = {
      schoolYear: String(row.school_year),
      schoolName: String(row.school_name),
      grade: Number(row.grade),
      classNum: Number(row.class_num),
      studentNum: Number(row.student_num),
      name: String(row.name),
      accountId: String(row.student_id),
    };
    return session;
  });
}

export async function listAllReports(limit = 200, scope?: StaffScope | string): Promise<BookReport[]> {
  const filter = staffFilter('s', scope);
  const rows = await query(
    `SELECT br.*, s.school_year, s.school_name, s.grade, s.class_num, s.student_num, s.name
     FROM book_reports br
     JOIN students s ON s.id = br.student_id
     ${filter.sql}
     ORDER BY br.created_at DESC
     LIMIT ?`,
    [...filter.params, limit]
  );
  return rows.map((row) => {
    const report = mapReport(row);
    report.studentProfile = {
      schoolYear: String(row.school_year),
      schoolName: String(row.school_name),
      grade: Number(row.grade),
      classNum: Number(row.class_num),
      studentNum: Number(row.student_num),
      name: String(row.name),
      accountId: String(row.student_id),
    };
    return report;
  });
}

function mapProgress(row: SqlRow): TypingProgress {
  let payload: Partial<TypingProgress> = {};
  try {
    payload = JSON.parse(String(row.payload || '{}'));
  } catch {
    payload = {};
  }
  let mistyped: Record<string, number> = {};
  try {
    mistyped = payload.sessionMistypedLetters && typeof payload.sessionMistypedLetters === 'object'
      ? payload.sessionMistypedLetters
      : {};
  } catch {
    mistyped = {};
  }
  return {
    excerptId: String(row.excerpt_id),
    sentenceIndex: Number(row.sentence_index || 0),
    userInput: String(row.user_input || ''),
    accumulatedCorrectStrokes: Number(payload.accumulatedCorrectStrokes || 0),
    accumulatedTotalStrokes: Number(payload.accumulatedTotalStrokes || 0),
    accumulatedChars: Number(payload.accumulatedChars || 0),
    totalSessionErrors: Number(payload.totalSessionErrors || 0),
    sessionMistypedLetters: mistyped,
    elapsedSeconds: Number(payload.elapsedSeconds || 0),
    peakCpm: Number(payload.peakCpm || 0),
  };
}

export async function getTypingProgress(studentId: string, excerptId: string): Promise<TypingProgress | null> {
  const rows = await query(
    'SELECT * FROM typing_progress WHERE student_id = ? AND excerpt_id = ? LIMIT 1',
    [studentId, excerptId]
  );
  return rows[0] ? mapProgress(rows[0]) : null;
}

export async function saveTypingProgress(studentId: string, progress: TypingProgress): Promise<void> {
  const now = Date.now();
  const payload = JSON.stringify({
    accumulatedCorrectStrokes: progress.accumulatedCorrectStrokes,
    accumulatedTotalStrokes: progress.accumulatedTotalStrokes,
    accumulatedChars: progress.accumulatedChars,
    totalSessionErrors: progress.totalSessionErrors,
    sessionMistypedLetters: progress.sessionMistypedLetters || {},
    elapsedSeconds: progress.elapsedSeconds,
    peakCpm: progress.peakCpm,
  });
  await run(
    `INSERT INTO typing_progress (student_id, excerpt_id, sentence_index, user_input, payload, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id, excerpt_id) DO UPDATE SET
       sentence_index = excluded.sentence_index,
       user_input = excluded.user_input,
       payload = excluded.payload,
       updated_at = excluded.updated_at`,
    [studentId, progress.excerptId, Math.max(0, Math.floor(progress.sentenceIndex || 0)), String(progress.userInput || '').slice(0, 4000), payload, now]
  );
}

export async function clearTypingProgress(studentId: string, excerptId: string): Promise<void> {
  await run('DELETE FROM typing_progress WHERE student_id = ? AND excerpt_id = ?', [studentId, excerptId]);
}

export type SchoolWorkSummary = {
  id: string;
  schoolName: string;
  teacherUsername: string;
  title: string;
  author: string;
  createdAt: number;
};

function splitWorkSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const para of String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n+/)) {
    let rest = normalizeTypingText(para);
    if (!rest) continue;
    while (rest.length > 120) {
      let cut = rest.lastIndexOf(' ', 120);
      if (cut < 40) cut = 120;
      sentences.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) sentences.push(rest);
  }
  return sentences.slice(0, 800);
}

function mapSchoolWorkSummary(row: SqlRow): SchoolWorkSummary {
  return {
    id: String(row.id),
    schoolName: String(row.school_name),
    teacherUsername: String(row.teacher_username),
    title: String(row.title),
    author: String(row.author || ''),
    createdAt: Number(row.created_at),
  };
}

export async function listAllSchoolWorks(): Promise<SchoolWorkSummary[]> {
  const rows = await query(
    'SELECT id, school_name, teacher_username, title, author, created_at FROM school_works ORDER BY school_name, created_at DESC'
  );
  return rows.map(mapSchoolWorkSummary);
}

export async function downloadSchoolWorkText(
  id: string,
  schoolName?: string
): Promise<{ success: boolean; message: string; filename?: string; text?: string }> {
  const name = schoolName ? expandSchoolName(schoolName) : '';
  const rows = name
    ? await query('SELECT * FROM school_works WHERE id = ? AND school_name = ? LIMIT 1', [id, name])
    : await query('SELECT * FROM school_works WHERE id = ? LIMIT 1', [id]);
  if (!rows[0]) return { success: false, message: '작품을 찾을 수 없습니다.' };
  let sentences: string[] = [];
  try {
    const parsed = JSON.parse(String(rows[0].sentences || '[]'));
    sentences = Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    sentences = [];
  }
  if (!sentences.length) return { success: false, message: '작품 본문이 없습니다.' };
  const title = String(rows[0].title || '학교작품').replace(/[\\/:*?"<>|]/g, '_');
  const school = String(rows[0].school_name || '').replace(/[\\/:*?"<>|]/g, '_');
  return {
    success: true,
    message: '내려받을 글을 준비했습니다.',
    filename: `${school ? `${school}_` : ''}${title}.txt`,
    text: sentences.join('\n'),
  };
}

export async function listSchoolWorks(schoolName: string): Promise<SchoolWorkSummary[]> {
  const name = expandSchoolName(schoolName) || String(schoolName || '').trim();
  if (!name) return [];
  const rows = await query(
    'SELECT id, school_name, teacher_username, title, author, created_at FROM school_works WHERE school_name = ? ORDER BY created_at DESC',
    [name]
  );
  return rows.map(mapSchoolWorkSummary);
}

export async function createSchoolWork(data: {
  schoolName: string;
  teacherUsername: string;
  title: string;
  author: string;
  password: string;
  text: string;
}): Promise<{ success: boolean; message: string; works?: SchoolWorkSummary[] }> {
  const schoolName = expandSchoolName(data.schoolName);
  const title = String(data.title || '').trim();
  const password = String(data.password || '').trim();
  const sentences = splitWorkSentences(data.text);
  if (!schoolName) return { success: false, message: '학교 정보가 없습니다.' };
  if (!title) return { success: false, message: '작품 제목을 입력해주세요.' };
  if (password.length < 2) return { success: false, message: '작품 암호를 2자 이상 입력해주세요.' };
  if (!sentences.length) return { success: false, message: '필사할 글이 없습니다. 텍스트를 붙여넣거나 파일을 올려 주세요.' };
  const id = `work-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  await run(
    `INSERT INTO school_works (id, school_name, teacher_username, title, author, password_hash, sentences, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      schoolName,
      String(data.teacherUsername || '').trim(),
      title,
      String(data.author || '선생님').trim() || '선생님',
      hashPassword(password),
      JSON.stringify(sentences),
      Date.now(),
    ]
  );
  return { success: true, message: '학교 작품을 올렸습니다.', works: await listSchoolWorks(schoolName) };
}

export async function updateSchoolWork(
  id: string,
  schoolName: string,
  patch: { title?: string; author?: string; password?: string; text?: string }
): Promise<{ success: boolean; message: string; works?: SchoolWorkSummary[] }> {
  const name = expandSchoolName(schoolName);
  const rows = await query('SELECT * FROM school_works WHERE id = ? AND school_name = ? LIMIT 1', [id, name]);
  if (!rows[0]) return { success: false, message: '작품을 찾을 수 없습니다.' };
  const title = patch.title === undefined ? String(rows[0].title) : String(patch.title).trim();
  const author = patch.author === undefined ? String(rows[0].author) : String(patch.author).trim() || '선생님';
  if (!title) return { success: false, message: '작품 제목을 입력해주세요.' };
  const password = String(patch.password || '').trim();
  let sentences = String(rows[0].sentences);
  if (patch.text !== undefined) {
    const next = splitWorkSentences(patch.text);
    if (!next.length) return { success: false, message: '필사할 글이 없습니다.' };
    sentences = JSON.stringify(next);
  }
  if (password) {
    if (password.length < 2) return { success: false, message: '작품 암호를 2자 이상 입력해주세요.' };
    await run(
      'UPDATE school_works SET title = ?, author = ?, password_hash = ?, sentences = ? WHERE id = ? AND school_name = ?',
      [title, author, hashPassword(password), sentences, id, name]
    );
  } else {
    await run(
      'UPDATE school_works SET title = ?, author = ?, sentences = ? WHERE id = ? AND school_name = ?',
      [title, author, sentences, id, name]
    );
  }
  return { success: true, message: '작품을 수정했습니다.', works: await listSchoolWorks(name) };
}

export async function deleteSchoolWork(
  id: string,
  schoolName: string
): Promise<{ success: boolean; message: string; works?: SchoolWorkSummary[] }> {
  const name = expandSchoolName(schoolName);
  await run('DELETE FROM school_works WHERE id = ? AND school_name = ?', [id, name]);
  return { success: true, message: '작품을 삭제했습니다.', works: await listSchoolWorks(name) };
}

export async function unlockSchoolWork(
  id: string,
  password: string,
  staffSchoolName = ''
): Promise<{ success: boolean; message: string; book?: import('../src/types').BookExcerpt }> {
  const rows = await query('SELECT * FROM school_works WHERE id = ? LIMIT 1', [id]);
  if (!rows[0]) return { success: false, message: '작품을 찾을 수 없습니다.' };
  const staffSchool = expandSchoolName(staffSchoolName);
  const sameSchool = Boolean(staffSchool) && staffSchool === expandSchoolName(String(rows[0].school_name));
  if (!sameSchool && !verifyPassword(String(password || ''), String(rows[0].password_hash))) {
    return { success: false, message: '작품 암호가 올바르지 않습니다.' };
  }
  let sentences: string[] = [];
  try {
    const parsed = JSON.parse(String(rows[0].sentences || '[]'));
    sentences = Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    sentences = [];
  }
  if (!sentences.length) return { success: false, message: '작품 본문이 없습니다.' };
  return {
    success: true,
    message: '암호가 확인되었습니다.',
    book: {
      id: `school-${rows[0].id}`,
      bookTitle: String(rows[0].title),
      author: String(rows[0].author || '선생님'),
      authorBio: `${rows[0].school_name} 선생님이 올린 필사 작품입니다.`,
      year: '학교 작품',
      category: '한국 고전·수필',
      difficulty: '중급',
      title: '전편',
      description: '우리 학교 선생님이 올린 작품입니다. 암호를 아는 학생만 필사할 수 있습니다.',
      sourceAttribution: '학교 제공 자료',
      publicDomainReason: '해당 학교에서만 필사하는 자료입니다.',
      badgeColor: 'bg-sky-50 text-sky-800 border-sky-200',
      coverGradient: 'from-sky-950 to-slate-950',
      sentences,
      fullSentences: sentences,
    },
  };
}

function mapAssignment(row: SqlRow): ClassAssignment {
  return {
    id: String(row.id),
    schoolName: String(row.school_name),
    grade: Number(row.grade || 0),
    classNum: Number(row.class_num || 0),
    excerptId: String(row.excerpt_id),
    bookTitle: String(row.book_title),
    author: String(row.author || ''),
    dueDate: String(row.due_date || ''),
    requireReport: Boolean(Number(row.require_report || 0)),
    note: String(row.note || ''),
    teacherUsername: String(row.teacher_username || ''),
    createdAt: Number(row.created_at || 0),
  };
}

export async function listAssignments(filter: {
  schoolName?: string;
  grade?: number;
  classNum?: number;
  forStudent?: boolean;
}): Promise<ClassAssignment[]> {
  const schoolRaw = String(filter.schoolName || '').trim();
  if (!schoolRaw && filter.forStudent) return [];
  const variants = schoolRaw ? schoolNameVariants(schoolRaw) : [];
  let sql = 'SELECT * FROM class_assignments';
  const params: unknown[] = [];
  if (variants.length > 0) {
    sql += ` WHERE school_name IN (${variants.map(() => '?').join(', ')})`;
    params.push(...variants);
  }
  sql += ' ORDER BY created_at DESC';
  const rows = await query(sql, params);
  const all = rows.map(mapAssignment);
  if (!filter.forStudent) return all;
  const g = Number(filter.grade || 0);
  const c = Number(filter.classNum || 0);
  return all.filter(
    (item) =>
      (item.grade === 0 || (g > 0 && item.grade === g)) &&
      (item.classNum === 0 || (c > 0 && item.classNum === c))
  );
}

export async function createAssignment(data: {
  schoolName: string;
  grade: number;
  classNum: number;
  excerptId: string;
  bookTitle: string;
  author: string;
  dueDate?: string;
  requireReport?: boolean;
  note?: string;
  teacherUsername: string;
}): Promise<{ success: boolean; message: string; assignments?: ClassAssignment[] }> {
  const schoolName = expandSchoolName(data.schoolName) || String(data.schoolName || '').trim();
  const excerptId = String(data.excerptId || '').trim();
  const bookTitle = String(data.bookTitle || '').trim();
  if (!schoolName) return { success: false, message: '학교명을 입력해주세요.' };
  if (!excerptId || !bookTitle) return { success: false, message: '과제로 지정할 작품을 선택해주세요.' };
  const grade = Math.max(0, Math.floor(Number(data.grade || 0)));
  const classNum = grade > 0 ? Math.max(0, Math.floor(Number(data.classNum || 0))) : 0;
  const dueDate = String(data.dueDate || '').trim().slice(0, 20);
  const note = String(data.note || '').trim().slice(0, 200);
  const id = `asg-${Date.now()}-${randomBytes(3).toString('hex')}`;
  await run(
    `INSERT INTO class_assignments (
      id, school_name, grade, class_num, excerpt_id, book_title, author,
      due_date, require_report, note, teacher_username, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      schoolName,
      grade,
      classNum,
      excerptId,
      bookTitle,
      String(data.author || '').trim(),
      dueDate,
      data.requireReport ? 1 : 0,
      note,
      String(data.teacherUsername || '').trim(),
      Date.now(),
    ]
  );
  return {
    success: true,
    message: '필사 과제를 등록했습니다.',
    assignments: await listAssignments({ schoolName }),
  };
}

export async function deleteAssignment(
  id: string,
  schoolFilter?: string
): Promise<{ success: boolean; message: string; assignments?: ClassAssignment[] }> {
  const rows = await query('SELECT school_name FROM class_assignments WHERE id = ? LIMIT 1', [id]);
  if (!rows[0]) return { success: false, message: '과제를 찾을 수 없습니다.' };
  if (schoolFilter && !sameSchool(String(rows[0].school_name), schoolFilter)) {
    return { success: false, message: '해당 학교의 과제만 삭제할 수 있습니다.' };
  }
  await run('DELETE FROM class_assignments WHERE id = ?', [id]);
  return {
    success: true,
    message: '필사 과제를 삭제했습니다.',
    assignments: await listAssignments({ schoolName: schoolFilter }),
  };
}

export function resetSchemaCache(): void {
  schemaReady = null;
  sqliteDb?.close();
  sqliteDb = null;
}
