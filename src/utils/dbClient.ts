import {
  BookReport,
  ClassAssignment,
  LeaderboardPeriod,
  StudentAccount,
  StudentRankRecord,
  TypingProgress,
  TypingSessionResult,
} from '../types';
import type { RaceRoomSummary, RaceState } from './race';

type ApiResult<T> = T & { success?: boolean; message?: string };

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers || {}) as Record<string, string>),
  };
  if (!headers.Authorization) {
    const studentToken = getStudentToken();
    if (studentToken) headers.Authorization = `Bearer ${studentToken}`;
  }
  const response = await fetch(path, {
    ...init,
    headers,
  });
  const data = (await response.json().catch(() => ({}))) as ApiResult<T>;
  if (!response.ok) {
    throw Object.assign(new Error(data.message || '요청에 실패했습니다.'), { status: response.status });
  }
  return data;
}

export async function apiListSchools(): Promise<string[]> {
  try {
    const data = await request<{ schools: string[] }>('/api/schools');
    return data.schools || [];
  } catch {
    return [];
  }
}

export async function apiRegisterStudent(payload: {
  schoolYear: string;
  schoolName: string;
  grade: number;
  classNum: number;
  studentNum: number;
  name: string;
}): Promise<{ success: boolean; message: string; account?: StudentAccount }> {
  try {
    const data = await request<{ account?: StudentAccount; token?: string }>('/api/students', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.token) setStudentToken(data.token);
    return { success: Boolean(data.success), message: data.message || '', account: data.account };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : '회원가입에 실패했습니다.' };
  }
}

export async function apiLoginStudent(payload: {
  schoolYear: string;
  schoolName: string;
  grade: number;
  classNum: number;
  studentNum: number;
  name: string;
}): Promise<{ success: boolean; message: string; account?: StudentAccount }> {
  try {
    const data = await request<{ account?: StudentAccount; token?: string }>('/api/student-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.token) setStudentToken(data.token);
    return { success: Boolean(data.success), message: data.message || '', account: data.account };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : '로그인에 실패했습니다.' };
  }
}

export async function apiListSessions(studentId: string): Promise<TypingSessionResult[]> {
  const data = await request<{ sessions: TypingSessionResult[] }>(
    `/api/sessions?studentId=${encodeURIComponent(studentId)}`
  );
  return data.sessions || [];
}

export async function apiSaveSession(
  studentId: string,
  result: TypingSessionResult
): Promise<TypingSessionResult[]> {
  const data = await request<{ sessions: TypingSessionResult[] }>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify({ studentId, result }),
  });
  return data.sessions || [];
}

export async function apiDeleteSession(studentId: string, sessionId: string): Promise<TypingSessionResult[]> {
  const data = await request<{ sessions: TypingSessionResult[] }>(
    `/api/session-item?id=${encodeURIComponent(sessionId)}&studentId=${encodeURIComponent(studentId)}`,
    { method: 'DELETE' }
  );
  return data.sessions || [];
}

export async function apiClearSessions(studentId: string): Promise<void> {
  await request(`/api/sessions?studentId=${encodeURIComponent(studentId)}`, { method: 'DELETE' });
}

export async function apiGetProgress(studentId: string, excerptId: string): Promise<TypingProgress | null> {
  const data = await request<{ progress?: TypingProgress | null }>(
    `/api/progress-item?studentId=${encodeURIComponent(studentId)}&excerptId=${encodeURIComponent(excerptId)}`
  );
  return data.progress || null;
}

export async function apiSaveProgress(studentId: string, progress: TypingProgress): Promise<void> {
  await request('/api/progress-item', {
    method: 'PUT',
    body: JSON.stringify({ studentId, progress }),
  });
}

export async function apiClearProgress(studentId: string, excerptId: string): Promise<void> {
  await request(
    `/api/progress-item?studentId=${encodeURIComponent(studentId)}&excerptId=${encodeURIComponent(excerptId)}`,
    { method: 'DELETE' }
  );
}

export async function apiListReports(studentId: string): Promise<BookReport[]> {
  const data = await request<{ reports: BookReport[] }>(
    `/api/reports?studentId=${encodeURIComponent(studentId)}`
  );
  return data.reports || [];
}

export async function apiSaveReport(studentId: string, report: BookReport): Promise<BookReport[]> {
  const data = await request<{ reports: BookReport[] }>('/api/reports', {
    method: 'POST',
    body: JSON.stringify({ studentId, report }),
  });
  return data.reports || [];
}

export async function apiDeleteReport(studentId: string, reportId: string): Promise<BookReport[]> {
  const data = await request<{ reports: BookReport[] }>(
    `/api/report-item?id=${encodeURIComponent(reportId)}&studentId=${encodeURIComponent(studentId)}`,
    { method: 'DELETE' }
  );
  return data.reports || [];
}

export async function apiGetLeaderboard(params: {
  schoolYear: string;
  schoolName: string;
  grade: number;
  classNum: number;
  currentStudentId?: string;
  period?: LeaderboardPeriod;
}): Promise<{ records: StudentRankRecord[]; classNums: number[] }> {
  const query = new URLSearchParams({
    schoolYear: params.schoolYear,
    schoolName: params.schoolName,
    grade: String(params.grade),
    classNum: String(params.classNum),
  });
  if (params.currentStudentId) query.set('currentStudentId', params.currentStudentId);
  if (params.period && params.period !== 'all') query.set('period', params.period);
  const data = await request<{ records: StudentRankRecord[]; classNums?: number[] }>(
    `/api/leaderboard?${query.toString()}`
  );
  return { records: data.records || [], classNums: data.classNums || [] };
}

const ADMIN_TOKEN_KEY = 'literary_typing_admin_token';
const STUDENT_TOKEN_KEY = 'literary_typing_student_token';

export function getAdminToken(): string {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem(ADMIN_TOKEN_KEY) || '';
}

export function setAdminToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
  else localStorage.removeItem(ADMIN_TOKEN_KEY);
}

export function getStudentToken(): string {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem(STUDENT_TOKEN_KEY) || '';
}

export function setStudentToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) localStorage.setItem(STUDENT_TOKEN_KEY, token);
  else localStorage.removeItem(STUDENT_TOKEN_KEY);
}

async function adminRequest<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  return request<T>(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${getAdminToken()}`,
      ...(init?.headers || {}),
    },
  });
}

export async function apiAdminLogin(username: string, password: string) {
  const payload = { username, password };
  try {
    const data = await request<{
      token?: string;
      role?: 'admin' | 'teacher' | 'school_admin';
      admin?: { id: string; username: string; role?: 'admin' | 'teacher' | 'school_admin'; schoolName?: string; grade?: number; classNum?: number };
    }>('/api/admin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.token) setAdminToken(data.token);
    return data;
  } catch {
    try {
      const data = await request<{
        token?: string;
        role?: 'admin' | 'teacher' | 'school_admin';
        admin?: { id: string; username: string; role?: 'admin' | 'teacher' | 'school_admin'; schoolName?: string; grade?: number; classNum?: number };
      }>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (data.token) setAdminToken(data.token);
      return data;
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : '관리자 로그인에 실패했습니다.',
      };
    }
  }
}

export async function apiTeacherLogin(username: string, password: string) {
  try {
    const data = await request<{
      token?: string;
      role?: 'admin' | 'teacher' | 'school_admin';
      admin?: { id: string; username: string; role?: 'admin' | 'teacher' | 'school_admin'; schoolName?: string; grade?: number; classNum?: number };
    }>('/api/teacher-login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (data.token) setAdminToken(data.token);
    return data;
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : '선생님 로그인에 실패했습니다.',
    };
  }
}

export async function apiTeacherRegister(payload: {
  schoolName: string;
  username: string;
  password: string;
  grade: number;
  classNum: number;
}) {
  try {
    return await request('/api/teacher-register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return {
      success: false,
      message: error instanceof Error ? error.message : '선생님 회원가입에 실패했습니다.',
    };
  }
}

export async function apiAdminLogout(): Promise<void> {
  try {
    await adminRequest('/api/admin-logout', { method: 'POST' });
  } finally {
    setAdminToken(null);
  }
}

export async function apiAdminMe() {
  try {
    return await adminRequest<{
      admin: { id: string; username: string; role?: 'admin' | 'teacher' | 'school_admin'; schoolName?: string; grade?: number; classNum?: number };
    }>('/api/admin-me');
  } catch {
    return adminRequest<{
      admin: { id: string; username: string; role?: 'admin' | 'teacher' | 'school_admin'; schoolName?: string; grade?: number; classNum?: number };
    }>('/api/admin/me');
  }
}

export type AdminStudentRow = StudentAccount & { sessionCount: number; reportCount: number; totalChars: number };
export interface AdminTeacherRow {
  id: string;
  schoolName: string;
  username: string;
  grade: number;
  classNum: number;
  role: 'teacher' | 'school_admin';
  approved?: boolean;
  createdAt: number;
  lastLoginAt: number;
}
export interface AdminDashboard {
  students: AdminStudentRow[];
  sessions: TypingSessionResult[];
  reports: BookReport[];
  schools: string[];
  pendingTeachers: AdminTeacherRow[];
  assignments: ClassAssignment[];
  progress: { typed: string[]; reported: string[] };
}

export function apiAdminDashboard() {
  return adminRequest<AdminDashboard>('/api/admin-dashboard');
}

export function apiAdminPending() {
  return adminRequest<{ students: AdminStudentRow[]; teachers: AdminTeacherRow[] }>('/api/admin-pending');
}

export function apiAdminApproveStudents(ids: string[]) {
  return adminRequest<{ approved: number; students: AdminStudentRow[] }>('/api/admin-approve-students', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

/** 로그인 버튼을 누르기 전에 서버를 미리 깨웁니다. 실패해도 로그인에는 영향이 없습니다. */
export function apiWarmTeacherLogin() {
  void request('/api/teacher-login').catch(() => undefined);
}

export async function apiAdminStudents() {
  const data = await adminRequest<{
    students: Array<StudentAccount & { sessionCount: number; reportCount: number; totalChars: number }>;
  }>('/api/admin-students');
  return data.students || [];
}

export async function apiCreateStudentIds(payload: {
  schoolYear: string;
  schoolName?: string;
  students: Array<{ grade: number; classNum: number; studentNum: number; name: string }>;
}) {
  return adminRequest<{
    success: boolean;
    message: string;
    created: number;
    failed: string[];
    accounts: StudentAccount[];
  }>('/api/admin-students', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function apiAdminDeleteStudent(id: string) {
  const data = await adminRequest<{
    students: Array<StudentAccount & { sessionCount: number; reportCount: number; totalChars: number }>;
  }>(`/api/admin-students?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  return data.students || [];
}

export async function apiAdminSessions() {
  const data = await adminRequest<{ sessions: TypingSessionResult[] }>('/api/admin-sessions');
  return data.sessions || [];
}

export async function apiAdminDeleteSession(id: string, studentId: string) {
  const data = await adminRequest<{ sessions: TypingSessionResult[] }>(
    `/api/admin-sessions?id=${encodeURIComponent(id)}&studentId=${encodeURIComponent(studentId)}`,
    { method: 'DELETE' }
  );
  return data.sessions || [];
}

export async function apiAdminDeleteSessions(items: Array<{ id: string; studentId: string }>) {
  const data = await adminRequest<{ sessions: TypingSessionResult[] }>('/api/admin-sessions', {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
  return data.sessions || [];
}

export async function apiAdminReports() {
  const data = await adminRequest<{ reports: BookReport[] }>('/api/admin-reports');
  return data.reports || [];
}

export async function apiAdminDeleteReport(id: string, studentId: string) {
  const data = await adminRequest<{ reports: BookReport[] }>(
    `/api/admin-reports?id=${encodeURIComponent(id)}&studentId=${encodeURIComponent(studentId)}`,
    { method: 'DELETE' }
  );
  return data.reports || [];
}

export async function apiAdminTeachers(filters?: {
  schoolName?: string;
  username?: string;
  grade?: string;
  classNum?: string;
}) {
  const params = new URLSearchParams();
  if (filters?.schoolName) params.set('schoolName', filters.schoolName);
  if (filters?.username) params.set('username', filters.username);
  if (filters?.grade) params.set('grade', filters.grade);
  if (filters?.classNum) params.set('classNum', filters.classNum);
  const query = params.toString();
  const data = await adminRequest<{
    teachers: Array<{
      id: string;
      schoolName: string;
      username: string;
      grade: number;
      classNum: number;
      role: 'teacher' | 'school_admin';
      approved?: boolean;
      createdAt: number;
      lastLoginAt: number;
    }>;
  }>(`/api/admin-teachers${query ? `?${query}` : ''}`);
  return data.teachers || [];
}

export async function apiAdminCreateTeacher(payload: {
  schoolName: string;
  username: string;
  password: string;
  grade?: number;
  classNum?: number;
  schoolAdmin?: boolean;
}) {
  return adminRequest<{
    teachers?: Array<{
      id: string;
      schoolName: string;
      username: string;
      grade: number;
      classNum: number;
      role: 'teacher' | 'school_admin';
      approved?: boolean;
      createdAt: number;
      lastLoginAt: number;
    }>;
  }>('/api/admin-teachers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function apiAdminCreateTeachers(
  teachers: Array<{
    schoolName: string;
    username: string;
    password: string;
    grade?: number;
    classNum?: number;
    schoolAdmin?: boolean;
  }>
) {
  return adminRequest<{
    created?: number;
    failed?: string[];
    teachers?: Array<{
      id: string;
      schoolName: string;
      username: string;
      grade: number;
      classNum: number;
      role: 'teacher' | 'school_admin';
      approved?: boolean;
      createdAt: number;
      lastLoginAt: number;
    }>;
  }>('/api/admin-teachers', {
    method: 'POST',
    body: JSON.stringify({ teachers }),
  });
}

export async function apiAdminUpdateStudent(
  id: string,
  payload: {
    schoolYear?: string;
    schoolName?: string;
    grade?: number;
    classNum?: number;
    studentNum?: number;
    name?: string;
    approved?: boolean;
  }
) {
  const data = await adminRequest<{
    students: Array<StudentAccount & { sessionCount: number; reportCount: number; totalChars: number }>;
  }>(`/api/admin-students?id=${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.students || [];
}

export async function apiAdminApproveStudent(id: string) {
  return apiAdminUpdateStudent(id, { approved: true });
}

export async function apiAdminUpdateTeacher(
  id: string,
  payload: {
    schoolName?: string;
    username?: string;
    password?: string;
    grade?: number;
    classNum?: number;
    schoolAdmin?: boolean;
    approved?: boolean;
  }
) {
  const data = await adminRequest<{
    teachers?: Array<{
      id: string;
      schoolName: string;
      username: string;
      grade: number;
      classNum: number;
      role: 'teacher' | 'school_admin';
      approved?: boolean;
      createdAt: number;
      lastLoginAt: number;
    }>;
  }>(`/api/admin-teachers?id=${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.teachers || [];
}

export async function apiAdminApproveTeacher(id: string) {
  return apiAdminUpdateTeacher(id, { approved: true });
}

export async function apiAdminDeleteTeacher(id: string) {
  const data = await adminRequest<{
    teachers: Array<{
      id: string;
      schoolName: string;
      username: string;
      grade: number;
      classNum: number;
      role: 'teacher' | 'school_admin';
      approved?: boolean;
      createdAt: number;
      lastLoginAt: number;
    }>;
  }>(`/api/admin-teachers?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  return data.teachers || [];
}

export type SchoolWorkSummary = {
  id: string;
  schoolName: string;
  teacherUsername: string;
  title: string;
  author: string;
  createdAt: number;
};

export async function apiListSchoolWorks(schoolName: string): Promise<SchoolWorkSummary[]> {
  const data = await request<{ works?: SchoolWorkSummary[] }>(
    `/api/school-works?schoolName=${encodeURIComponent(schoolName)}`
  );
  return data.works || [];
}

export async function apiListAllSchoolWorks(): Promise<SchoolWorkSummary[]> {
  const data = await adminRequest<{ works?: SchoolWorkSummary[] }>('/api/school-works?all=1');
  return data.works || [];
}

export async function apiDownloadSchoolWork(id: string): Promise<{ filename?: string; text?: string }> {
  return adminRequest<{ filename?: string; text?: string }>(
    `/api/school-works?download=${encodeURIComponent(id)}`
  );
}

export async function apiUnlockSchoolWork(id: string, password: string, asStaff = false) {
  const send = asStaff ? adminRequest : request;
  return send<{ book?: import('../types').BookExcerpt }>('/api/school-works', {
    method: 'POST',
    body: JSON.stringify({ action: 'unlock', id, password }),
  });
}

export async function apiCreateSchoolWork(payload: {
  title: string;
  author: string;
  password: string;
  text: string;
}): Promise<SchoolWorkSummary[]> {
  const data = await adminRequest<{ works?: SchoolWorkSummary[] }>('/api/school-works', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.works || [];
}

export async function apiUpdateSchoolWork(
  id: string,
  payload: { title?: string; author?: string; password?: string; text?: string }
): Promise<SchoolWorkSummary[]> {
  const data = await adminRequest<{ works?: SchoolWorkSummary[] }>(
    `/api/school-works?id=${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(payload) }
  );
  return data.works || [];
}

export async function apiDeleteSchoolWork(id: string): Promise<SchoolWorkSummary[]> {
  const data = await adminRequest<{ works?: SchoolWorkSummary[] }>(
    `/api/school-works?id=${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );
  return data.works || [];
}

export async function apiAdminSaveReportFeedback(
  reportId: string,
  payload: { teacherComment: string; teacherStamp: string }
): Promise<BookReport[]> {
  const data = await adminRequest<{ reports?: BookReport[] }>(
    `/api/admin-reports?id=${encodeURIComponent(reportId)}`,
    { method: 'PATCH', body: JSON.stringify(payload) }
  );
  return data.reports || [];
}

export async function apiListStudentAssignments(params: {
  schoolName: string;
  grade: number;
  classNum: number;
}): Promise<ClassAssignment[]> {
  if (!params.schoolName) return [];
  const query = new URLSearchParams({
    forStudent: '1',
    schoolName: params.schoolName,
    grade: String(params.grade || 0),
    classNum: String(params.classNum || 0),
  });
  const data = await request<{ assignments?: ClassAssignment[] }>(`/api/assignments?${query.toString()}`);
  return data.assignments || [];
}

export async function apiAdminListAssignments(schoolName = ''): Promise<ClassAssignment[]> {
  const suffix = schoolName ? `?schoolName=${encodeURIComponent(schoolName)}` : '';
  const data = await adminRequest<{ assignments?: ClassAssignment[] }>(`/api/assignments${suffix}`);
  return data.assignments || [];
}

export async function apiAdminCreateAssignment(payload: {
  schoolName?: string;
  grade: number;
  classNum: number;
  excerptId: string;
  bookTitle: string;
  author: string;
  dueDate?: string;
  requireReport?: boolean;
  note?: string;
}): Promise<ClassAssignment[]> {
  const data = await adminRequest<{ assignments?: ClassAssignment[] }>('/api/assignments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.assignments || [];
}

export async function apiAdminDeleteAssignment(id: string): Promise<ClassAssignment[]> {
  const data = await adminRequest<{ assignments?: ClassAssignment[] }>(
    `/api/assignments?id=${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );
  return data.assignments || [];
}

export async function apiListRaceRooms(asStaff: boolean): Promise<RaceRoomSummary[]> {
  const data = await (asStaff ? adminRequest : request)<{ rooms?: RaceRoomSummary[] }>('/api/race-rooms');
  return data.rooms || [];
}

export async function apiCreateRaceRoom(title: string, asStaff: boolean): Promise<RaceRoomSummary> {
  const data = await (asStaff ? adminRequest : request)<{ room: RaceRoomSummary }>('/api/race-rooms', {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
  return data.room;
}

export async function apiGetRaceState(id: string): Promise<RaceState> {
  return adminRequest<RaceState>(`/api/race-rooms?id=${encodeURIComponent(id)}`);
}

export async function apiControlRace(
  id: string,
  payload: { action: 'start'; sentence: string; timeLimit: number } | { action: 'stop' },
  asStaff: boolean
): Promise<RaceState> {
  return (asStaff ? adminRequest : request)<RaceState>(`/api/race-rooms?id=${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function apiDeleteRaceRoom(id: string, asStaff: boolean): Promise<void> {
  await (asStaff ? adminRequest : request)(`/api/race-rooms?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function apiSyncRace(payload: {
  roomId: string;
  round?: number;
  typed?: string;
  done?: boolean;
}): Promise<RaceState> {
  return request<RaceState>('/api/race-sync', { method: 'POST', body: JSON.stringify(payload) });
}
