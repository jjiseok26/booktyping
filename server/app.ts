import express from 'express';
import {
  clearSessions,
  createTeacher,
  createTeachers,
  deleteReport,
  deleteSession,
  deleteStudentAccount,
  deleteTeacher,
  getAdminByToken,
  getAdminOverview,
  getLeaderboard,
  getStudentById,
  listClassNumbers,
  listSchoolNames,
  listAllReports,
  listAllSessions,
  listAllStudents,
  listReports,
  listSessions,
  listTeachers,
  loginAdmin,
  loginStudent,
  loginTeacher,
  logoutAdmin,
  registerStudent,
  registerTeacher,
  saveReport,
  saveSession,
  getTypingProgress,
  saveTypingProgress,
  clearTypingProgress,
  updateStudentAccount,
  updateTeacher,
  approveStudent,
  approveStudents,
  listAssignmentProgress,
  listPendingStudents,
  warmUp,
  createApprovedStudents,
  listSchoolWorks,
  listAllSchoolWorks,
  downloadSchoolWorkText,
  createSchoolWork,
  updateSchoolWork,
  deleteSchoolWork,
  unlockSchoolWork,
  saveReportFeedback,
  listAssignments,
  createAssignment,
  deleteAssignment,
  type AdminAccount,
} from './db';
import {
  createRaceRoom,
  deleteRaceRoom,
  getRaceState,
  listRaceRooms,
  startRaceRound,
  stopRaceRound,
  syncRace,
  type RaceHost,
} from './race';
import { expandSchoolName, sameSchool } from '../src/utils/schoolName';
import { readStudentToken, signStudentToken } from './adminAuth.js';

function isParsedObject(body: unknown): body is Record<string, unknown> {
  return Boolean(body && typeof body === 'object' && !Buffer.isBuffer(body) && Object.keys(body).length > 0);
}

function parseJsonBody(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  if (isParsedObject(req.body)) {
    next();
    return;
  }

  if (Buffer.isBuffer(req.body) || typeof req.body === 'string') {
    try {
      const raw = String(req.body || '').trim();
      req.body = raw ? JSON.parse(raw) : {};
      next();
    } catch {
      res.status(400).json({ success: false, message: '요청 본문을 읽지 못했습니다.' });
    }
    return;
  }

  express.json({ limit: '1mb' })(req, res, next);
}

const app = express();
const authAttempts = new Map<string, { count: number; resetAt: number }>();

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.use((req, _res, next) => {
  const url = req.url || '';
  const parsed = new URL(url, 'http://localhost');
  const aliases: Record<string, string> = {
    '/api/student-login': '/api/students/login',
    '/api/admin-overview': '/api/admin/overview',
    '/api/admin-students': '/api/admin/students',
    '/api/admin-sessions': '/api/admin/sessions',
    '/api/admin-reports': '/api/admin/reports',
    '/api/admin-teachers': '/api/admin/teachers',
    '/api/admin-logout': '/api/admin/logout',
    '/api/session-item': '/api/sessions',
    '/api/report-item': '/api/reports',
    '/api/progress-item': '/api/progress',
    '/api/teacher-register': '/api/teachers/register',
  };
  const mapped = aliases[parsed.pathname];
  if (mapped) {
    const id = parsed.searchParams.get('id');
    parsed.searchParams.delete('id');
    parsed.pathname = id ? `${mapped}/${encodeURIComponent(id)}` : mapped;
    req.url = `${parsed.pathname}${parsed.search}`;
  } else {
    const pathOnly = url.split('?')[0];
    if (pathOnly === '/admin' || pathOnly.startsWith('/admin/')) {
      req.url = `/api${url.startsWith('/') ? url : `/${url}`}`;
    }
  }
  next();
});

app.use(parseJsonBody);

function asyncRoute(
  handler: (req: express.Request, res: express.Response) => Promise<void>
) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    handler(req, res).catch(next);
  };
}

function readToken(req: express.Request): string {
  return String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
}

async function requireStaff(req: express.Request, res: express.Response) {
  const staff = await getAdminByToken(readToken(req));
  if (!staff) {
    res.status(401).json({ success: false, message: '관리자 로그인이 필요합니다.' });
    return null;
  }
  if ((staff.role === 'teacher' || staff.role === 'school_admin') && !staff.schoolName) {
    res.status(403).json({ success: false, message: '학교 정보가 없는 선생님 계정입니다.' });
    return null;
  }
  return staff;
}

async function requireAdminOnly(req: express.Request, res: express.Response) {
  const staff = await requireStaff(req, res);
  if (!staff) return null;
  if (staff.role !== 'admin') {
    res.status(403).json({ success: false, message: '관리자만 할 수 있습니다.' });
    return null;
  }
  return staff;
}

async function requireStudentEditor(req: express.Request, res: express.Response) {
  const staff = await requireStaff(req, res);
  if (!staff) return null;
  if (staff.role !== 'admin' && staff.role !== 'school_admin') {
    res.status(403).json({ success: false, message: '학교 최고관리자만 학생 정보를 수정할 수 있습니다.' });
    return null;
  }
  return staff;
}

function staffScope(staff: AdminAccount): { schoolName?: string; grade?: number; classNum?: number } {
  if (staff.role === 'admin') return {};
  return { schoolName: staff.schoolName };
}

function studentInStaffScope(
  student: { schoolName: string; grade: number; classNum: number },
  staff: AdminAccount
): boolean {
  const scope = staffScope(staff);
  if (scope.schoolName && !sameSchool(student.schoolName, scope.schoolName)) return false;
  if (scope.grade && student.grade !== scope.grade) return false;
  if (scope.classNum && student.classNum !== scope.classNum) return false;
  return true;
}

function clientKey(req: express.Request): string {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket.remoteAddress || 'unknown';
}

function rateLimit(req: express.Request, res: express.Response, max = 20, windowMs = 15 * 60 * 1000): boolean {
  const key = `${req.path}:${clientKey(req)}`;
  const now = Date.now();
  const current = authAttempts.get(key);
  if (!current || current.resetAt < now) {
    authAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  current.count += 1;
  if (current.count > max) {
    res.status(429).json({ success: false, message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
    return false;
  }
  return true;
}

async function requireTeacherManager(req: express.Request, res: express.Response) {
  const staff = await requireStaff(req, res);
  if (!staff) return null;
  if (staff.role !== 'admin' && staff.role !== 'school_admin') {
    res.status(403).json({ success: false, message: '교사 계정은 관리자만 만들고 수정할 수 있습니다.' });
    return null;
  }
  return staff;
}

function teacherListScope(staff: AdminAccount): string | undefined {
  return staff.role === 'school_admin' ? staff.schoolName : undefined;
}

function requireStudent(req: express.Request, res: express.Response, studentId: string): boolean {
  const parsed = readStudentToken(readToken(req));
  if (!parsed || parsed.studentId !== studentId) {
    res.status(401).json({ success: false, message: '학생 로그인이 필요합니다.' });
    return false;
  }
  return true;
}

function withStudentToken<T extends { success?: boolean; account?: { id: string; approved?: boolean } }>(result: T) {
  if (!result.success || !result.account || result.account.approved === false) return result;
  return { ...result, token: signStudentToken(result.account.id) };
}

app.get(
  '/api/health',
  asyncRoute(async (_req, res) => {
    res.json({ ok: true });
  })
);

app.get(
  '/api/schools',
  asyncRoute(async (_req, res) => {
    res.json({ success: true, schools: await listSchoolNames() });
  })
);

app.post(
  '/api/students',
  asyncRoute(async (req, res) => {
    if (!rateLimit(req, res)) return;
    const result = withStudentToken(await registerStudent(req.body || {}));
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.post(
  '/api/students/login',
  asyncRoute(async (req, res) => {
    if (!rateLimit(req, res)) return;
    const result = withStudentToken(await loginStudent(req.body || {}));
    res.status(result.success ? 200 : 401).json(result);
  })
);

app.get(
  '/api/sessions',
  asyncRoute(async (req, res) => {
    const studentId = String(req.query.studentId || '');
    if (!studentId) {
      res.status(400).json({ success: false, message: 'studentId가 필요합니다.' });
      return;
    }
    if (!(await getStudentById(studentId))) {
      res.status(404).json({ success: false, message: '학생 계정을 찾을 수 없습니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    res.json({ success: true, sessions: await listSessions(studentId) });
  })
);

app.post(
  '/api/sessions',
  asyncRoute(async (req, res) => {
    const studentId = String(req.body?.studentId || '');
    const result = req.body?.result;
    if (!studentId || !result?.id) {
      res.status(400).json({ success: false, message: 'studentId와 세션 결과가 필요합니다.' });
      return;
    }
    if (!(await getStudentById(studentId))) {
      res.status(404).json({ success: false, message: '학생 계정을 찾을 수 없습니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    const sessions = await saveSession(studentId, result);
    res.json({ success: true, sessions });
  })
);

app.delete(
  '/api/sessions/:id',
  asyncRoute(async (req, res) => {
    const studentId = String(req.query.studentId || '');
    if (!studentId) {
      res.status(400).json({ success: false, message: 'studentId가 필요합니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    const sessions = await deleteSession(req.params.id, studentId);
    res.json({ success: true, sessions });
  })
);

app.delete(
  '/api/sessions',
  asyncRoute(async (req, res) => {
    const studentId = String(req.query.studentId || '');
    if (!studentId) {
      res.status(400).json({ success: false, message: 'studentId가 필요합니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    await clearSessions(studentId);
    res.json({ success: true, sessions: [] });
  })
);

app.get(
  '/api/progress',
  asyncRoute(async (req, res) => {
    const studentId = String(req.query.studentId || '');
    const excerptId = String(req.query.excerptId || '');
    if (!studentId || !excerptId) {
      res.status(400).json({ success: false, message: 'studentId와 excerptId가 필요합니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    res.json({ success: true, progress: await getTypingProgress(studentId, excerptId) });
  })
);

app.put(
  '/api/progress',
  asyncRoute(async (req, res) => {
    const studentId = String(req.body?.studentId || '');
    const progress = req.body?.progress;
    if (!studentId || !progress?.excerptId) {
      res.status(400).json({ success: false, message: 'studentId와 필사 진행 정보가 필요합니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    await saveTypingProgress(studentId, {
      excerptId: String(progress.excerptId),
      sentenceIndex: Number(progress.sentenceIndex || 0),
      userInput: String(progress.userInput || ''),
      accumulatedCorrectStrokes: Number(progress.accumulatedCorrectStrokes || 0),
      accumulatedTotalStrokes: Number(progress.accumulatedTotalStrokes || 0),
      accumulatedChars: Number(progress.accumulatedChars || 0),
      totalSessionErrors: Number(progress.totalSessionErrors || 0),
      sessionMistypedLetters: progress.sessionMistypedLetters || {},
      elapsedSeconds: Number(progress.elapsedSeconds || 0),
      peakCpm: Number(progress.peakCpm || 0),
    });
    res.json({ success: true, progress: await getTypingProgress(studentId, String(progress.excerptId)) });
  })
);

app.delete(
  '/api/progress',
  asyncRoute(async (req, res) => {
    const studentId = String(req.query.studentId || '');
    const excerptId = String(req.query.excerptId || '');
    if (!studentId || !excerptId) {
      res.status(400).json({ success: false, message: 'studentId와 excerptId가 필요합니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    await clearTypingProgress(studentId, excerptId);
    res.json({ success: true });
  })
);

app.get(
  '/api/reports',
  asyncRoute(async (req, res) => {
    const studentId = String(req.query.studentId || '');
    if (!studentId) {
      res.status(400).json({ success: false, message: 'studentId가 필요합니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    res.json({ success: true, reports: await listReports(studentId) });
  })
);

app.post(
  '/api/reports',
  asyncRoute(async (req, res) => {
    const studentId = String(req.body?.studentId || '');
    const report = req.body?.report;
    if (!studentId || !report?.id) {
      res.status(400).json({ success: false, message: 'studentId와 독후감이 필요합니다.' });
      return;
    }
    if (!(await getStudentById(studentId))) {
      res.status(404).json({ success: false, message: '학생 계정을 찾을 수 없습니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    const reports = await saveReport(studentId, report);
    res.json({ success: true, reports });
  })
);

app.delete(
  '/api/reports/:id',
  asyncRoute(async (req, res) => {
    const studentId = String(req.query.studentId || '');
    if (!studentId) {
      res.status(400).json({ success: false, message: 'studentId가 필요합니다.' });
      return;
    }
    if (!requireStudent(req, res, studentId)) return;
    const reports = await deleteReport(req.params.id, studentId);
    res.json({ success: true, reports });
  })
);

app.get(
  '/api/leaderboard',
  asyncRoute(async (req, res) => {
    const schoolYear = String(req.query.schoolYear || '').trim();
    const schoolName = String(req.query.schoolName || '').trim();
    const grade = Number(req.query.grade);
    const classNum = Number(req.query.classNum);
    const currentStudentId = String(req.query.currentStudentId || '');
    const rawPeriod = String(req.query.period || 'all');
    const period = rawPeriod === 'week' || rawPeriod === 'month' ? rawPeriod : 'all';
    if (!schoolYear || !schoolName || !grade) {
      res.status(400).json({ success: false, message: '학년도, 학교명, 학년이 필요합니다.' });
      return;
    }
    const records = await getLeaderboard({
      schoolYear,
      schoolName,
      grade,
      classNum: Number.isFinite(classNum) ? classNum : 0,
      currentStudentId,
      period,
    });
    const classNums = await listClassNumbers({ schoolYear, schoolName, grade });
    res.json({ success: true, records, classNums });
  })
);

app.post(
  '/api/admin/login',
  asyncRoute(async (req, res) => {
    if (!rateLimit(req, res, 12)) return;
    const result = await loginAdmin(String(req.body?.username || ''), String(req.body?.password || ''));
    res.status(result.success ? 200 : 401).json(result);
  })
);

app.get(
  '/api/teacher-login',
  asyncRoute(async (_req, res) => {
    await warmUp();
    res.json({ success: true });
  })
);

app.post(
  '/api/teacher-login',
  asyncRoute(async (req, res) => {
    if (!rateLimit(req, res, 12)) return;
    const result = await loginTeacher(String(req.body?.username || ''), String(req.body?.password || ''));
    res.status(result.success ? 200 : 401).json(result);
  })
);

app.post(
  '/api/teacher-register',
  asyncRoute(async (req, res) => {
    if (!rateLimit(req, res, 8)) return;
    const result = await registerTeacher({
      schoolName: String(req.body?.schoolName || ''),
      username: String(req.body?.username || ''),
      password: String(req.body?.password || ''),
      grade: Number(req.body?.grade || 0),
      classNum: Number(req.body?.classNum || 0),
    });
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.post(
  '/api/teachers/register',
  asyncRoute(async (req, res) => {
    if (!rateLimit(req, res, 8)) return;
    const result = await registerTeacher({
      schoolName: String(req.body?.schoolName || ''),
      username: String(req.body?.username || ''),
      password: String(req.body?.password || ''),
      grade: Number(req.body?.grade || 0),
      classNum: Number(req.body?.classNum || 0),
    });
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.post(
  '/api/admin-login',
  asyncRoute(async (req, res) => {
    if (!rateLimit(req, res, 12)) return;
    const result = await loginAdmin(String(req.body?.username || ''), String(req.body?.password || ''));
    res.status(result.success ? 200 : 401).json(result);
  })
);

app.post(
  '/api/admin/logout',
  asyncRoute(async (req, res) => {
    await logoutAdmin(readToken(req));
    res.json({ success: true });
  })
);

app.get(
  '/api/admin/me',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    res.json({ success: true, admin: staff });
  })
);

app.get(
  '/api/admin-me',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    res.json({ success: true, admin: staff });
  })
);

async function pendingTeachers(staff: AdminAccount) {
  if (staff.role === 'teacher') return [];
  return (await listTeachers(teacherListScope(staff), {})).filter((teacher) => teacher.approved === false);
}

/** 교사 화면에 처음 필요한 자료를 한 번에 보냅니다. */
app.get(
  '/api/admin-dashboard',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const scope = staffScope(staff);
    const loadAssignments = async () => {
      const assignments = await listAssignments({ schoolName: staff.role === 'admin' ? '' : staff.schoolName });
      return { assignments, progress: await listAssignmentProgress(assignments.map((item) => item.excerptId), scope) };
    };
    const [students, sessions, reports, schools, teachers, work] = await Promise.all([
      listAllStudents(scope),
      listAllSessions(200, scope),
      listAllReports(200, scope),
      listSchoolNames(),
      pendingTeachers(staff),
      loadAssignments(),
    ]);
    res.json({ success: true, students, sessions, reports, schools, pendingTeachers: teachers, ...work });
  })
);

app.get(
  '/api/admin-pending',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const [students, teachers] = await Promise.all([listPendingStudents(staffScope(staff)), pendingTeachers(staff)]);
    res.json({ success: true, students, teachers });
  })
);

app.post(
  '/api/admin-approve-students',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 500) : [];
    // 담임교사는 담당 학년·반 학생만 승인할 수 있습니다.
    const scope =
      staff.role === 'teacher'
        ? { schoolName: staff.schoolName, grade: staff.grade, classNum: staff.classNum }
        : staffScope(staff);
    const approved = await approveStudents(ids, scope);
    res.json({ success: true, approved, students: await listAllStudents(staffScope(staff)) });
  })
);

app.get(
  '/api/admin/overview',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    res.json({ success: true, overview: await getAdminOverview(staffScope(staff)) });
  })
);

app.get(
  '/api/admin/students',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    res.json({ success: true, students: await listAllStudents(staffScope(staff)) });
  })
);

app.post(
  '/api/admin/students',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const rows = Array.isArray(req.body?.students) ? req.body.students : [];
    if (!rows.length) {
      res.status(400).json({ success: false, message: '엑셀에서 학생 행을 찾지 못했습니다.' });
      return;
    }
    const schoolYear = String(req.body?.schoolYear || '2026학년도').trim();
    const schoolName =
      staff.role === 'admin' ? expandSchoolName(String(req.body?.schoolName || '')) : staff.schoolName;
    if (!schoolName) {
      res.status(400).json({ success: false, message: '학교명을 입력해 주세요.' });
      return;
    }
    const prepared = rows.map((row: Record<string, unknown>) => {
      const grade = staff.role === 'teacher' && staff.grade ? staff.grade : Number(row.grade || 0);
      const classNum = staff.role === 'teacher' && staff.classNum ? staff.classNum : Number(row.classNum || 0);
      return {
        schoolYear,
        schoolName,
        grade,
        classNum,
        studentNum: Number(row.studentNum || 0),
        name: String(row.name || ''),
      };
    });
    const result = await createApprovedStudents(prepared);
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.delete(
  '/api/admin/students/:id',
  asyncRoute(async (req, res) => {
    const staff = await requireStudentEditor(req, res);
    if (!staff) return;
    const student = await getStudentById(req.params.id);
    if (!student) {
      res.status(404).json({ success: false, message: '학생 계정을 찾을 수 없습니다.' });
      return;
    }
    if (staff.role === 'school_admin' && !sameSchool(student.schoolName, staff.schoolName)) {
      res.status(403).json({ success: false, message: '해당 학교 학생만 삭제할 수 있습니다.' });
      return;
    }
    await deleteStudentAccount(req.params.id);
    res.json({ success: true, students: await listAllStudents(staffScope(staff)) });
  })
);

app.patch(
  '/api/admin/students/:id',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const student = await getStudentById(req.params.id);
    if (!student) {
      res.status(404).json({ success: false, message: '학생 계정을 찾을 수 없습니다.' });
      return;
    }
    if (!studentInStaffScope(student, staff)) {
      res.status(403).json({ success: false, message: '해당 학생을 처리할 권한이 없습니다.' });
      return;
    }
    if (req.body?.approved === true || req.body?.approved === 1) {
      if (staff.role === 'teacher') {
        if (staff.grade && student.grade !== staff.grade) {
          res.status(403).json({ success: false, message: '담당 학년 학생만 승인할 수 있습니다.' });
          return;
        }
        if (staff.classNum && student.classNum !== staff.classNum) {
          res.status(403).json({ success: false, message: '담당 반 학생만 승인할 수 있습니다.' });
          return;
        }
      }
      const result = await approveStudent(req.params.id);
      res.status(result.success ? 200 : 400).json({
        ...result,
        students: result.success ? await listAllStudents(staffScope(staff)) : undefined,
      });
      return;
    }
    if (staff.role !== 'admin' && staff.role !== 'school_admin') {
      res.status(403).json({ success: false, message: '학교 최고관리자만 학생 정보를 수정할 수 있습니다.' });
      return;
    }
    const result = await updateStudentAccount(
      req.params.id,
      {
        schoolYear: req.body?.schoolYear,
        schoolName: req.body?.schoolName,
        grade: req.body?.grade,
        classNum: req.body?.classNum,
        studentNum: req.body?.studentNum,
        name: req.body?.name,
      },
      staff.role === 'school_admin' ? staff.schoolName : undefined
    );
    res.status(result.success ? 200 : 400).json({
      ...result,
      students: result.success ? await listAllStudents(staffScope(staff)) : undefined,
    });
  })
);

app.get(
  '/api/admin/sessions',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    res.json({ success: true, sessions: await listAllSessions(200, staffScope(staff)) });
  })
);

app.post(
  '/api/admin/sessions',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (items.length === 0) {
      res.status(400).json({ success: false, message: '삭제할 필사 기록을 선택해 주세요.' });
      return;
    }
    for (const item of items.slice(0, 200)) {
      const sessionId = String(item?.id || '');
      const studentId = String(item?.studentId || '');
      if (!sessionId || !studentId) continue;
      const student = await getStudentById(studentId);
      if (!student || !studentInStaffScope(student, staff)) continue;
      await deleteSession(sessionId, studentId);
    }
    res.json({ success: true, sessions: await listAllSessions(200, staffScope(staff)) });
  })
);

app.delete(
  '/api/admin/sessions/:id',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const studentId = String(req.query.studentId || '');
    if (!studentId) {
      res.status(400).json({ success: false, message: 'studentId가 필요합니다.' });
      return;
    }
    const student = await getStudentById(studentId);
    if (!student || !studentInStaffScope(student, staff)) {
      res.status(403).json({ success: false, message: '해당 학급 학생의 기록만 삭제할 수 있습니다.' });
      return;
    }
    await deleteSession(req.params.id, studentId);
    res.json({ success: true, sessions: await listAllSessions(200, staffScope(staff)) });
  })
);

app.get(
  '/api/admin/reports',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    res.json({ success: true, reports: await listAllReports(200, staffScope(staff)) });
  })
);

app.patch(
  '/api/admin/reports/:id',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const result = await saveReportFeedback(
      req.params.id,
      {
        teacherComment: String(req.body?.teacherComment || ''),
        teacherStamp: String(req.body?.teacherStamp || ''),
        reviewedBy: staff.username,
      },
      staffScope(staff)
    );
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.delete(
  '/api/admin/reports/:id',
  asyncRoute(async (req, res) => {
    const staff = await requireAdminOnly(req, res);
    if (!staff) return;
    const studentId = String(req.query.studentId || '');
    if (!studentId) {
      res.status(400).json({ success: false, message: 'studentId가 필요합니다.' });
      return;
    }
    await deleteReport(req.params.id, studentId);
    res.json({ success: true, reports: await listAllReports() });
  })
);

app.get(
  '/api/admin/teachers',
  asyncRoute(async (req, res) => {
    const staff = await requireTeacherManager(req, res);
    if (!staff) return;
    res.json({
      success: true,
      teachers: await listTeachers(teacherListScope(staff), {
        schoolName: String(req.query.schoolName || ''),
        username: String(req.query.username || ''),
        grade: Number(req.query.grade || 0),
        classNum: Number(req.query.classNum || 0),
      }),
    });
  })
);

app.post(
  '/api/admin/teachers',
  asyncRoute(async (req, res) => {
    const staff = await requireTeacherManager(req, res);
    if (!staff) return;
    const rows = Array.isArray(req.body?.teachers) ? req.body.teachers : null;
    if (rows) {
      if (staff.role !== 'admin') {
        res.status(403).json({ success: false, message: '엑셀 일괄 등록은 관리자만 할 수 있습니다.' });
        return;
      }
      const result = await createTeachers(
        rows.map((row: Record<string, unknown>) => ({
          schoolName: String(row.schoolName || ''),
          username: String(row.username || ''),
          password: String(row.password || ''),
          grade: Number(row.grade || 0),
          classNum: Number(row.classNum || 0),
          schoolAdmin: Boolean(row.schoolAdmin),
        }))
      );
      res.status(result.success ? 200 : 400).json(result);
      return;
    }
    const schoolName = staff.role === 'school_admin' ? staff.schoolName : String(req.body?.schoolName || '');
    const result = await createTeacher({
      schoolName,
      username: String(req.body?.username || ''),
      password: String(req.body?.password || ''),
      grade: Number(req.body?.grade || 0),
      classNum: Number(req.body?.classNum || 0),
      schoolAdmin: staff.role === 'admin' && Boolean(req.body?.schoolAdmin),
    });
    res.status(result.success ? 200 : 400).json({
      ...result,
      teachers: await listTeachers(teacherListScope(staff)),
    });
  })
);

app.patch(
  '/api/admin/teachers/:id',
  asyncRoute(async (req, res) => {
    const staff = await requireTeacherManager(req, res);
    if (!staff) return;
    const body = req.body || {};
    const onlyApprove =
      (body.approved === true || body.approved === 1) &&
      body.schoolName === undefined &&
      body.username === undefined &&
      body.password === undefined &&
      body.grade === undefined &&
      body.classNum === undefined &&
      body.schoolAdmin === undefined;
    const result = onlyApprove
      ? await updateTeacher(req.params.id, { approved: true }, teacherListScope(staff))
      : await updateTeacher(
          req.params.id,
          {
            schoolName: body.schoolName,
            username: body.username,
            password: body.password,
            grade: body.grade,
            classNum: body.classNum,
            schoolAdmin: body.schoolAdmin,
            approved: body.approved,
          },
          teacherListScope(staff)
        );
    if (onlyApprove && result.success) result.message = '교사 가입을 승인했습니다.';
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.delete(
  '/api/admin/teachers/:id',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    if (staff.role === 'admin') {
      res.json({ success: true, teachers: await deleteTeacher(req.params.id) });
      return;
    }
    if (staff.role !== 'school_admin') {
      res.status(403).json({ success: false, message: '교사 가입 거부는 학교 최고관리자만 할 수 있습니다.' });
      return;
    }
    const teacher = (await listTeachers(staff.schoolName)).find((row) => row.id === req.params.id);
    if (!teacher || !sameSchool(teacher.schoolName, staff.schoolName)) {
      res.status(403).json({ success: false, message: '해당 학교 교사만 거부할 수 있습니다.' });
      return;
    }
    if (teacher.approved !== false) {
      res.status(403).json({ success: false, message: '대기 중인 교사 가입 요청만 거부할 수 있습니다.' });
      return;
    }
    await deleteTeacher(req.params.id);
    res.json({
      success: true,
      message: '교사 가입 요청을 거부했습니다.',
      teachers: await listTeachers(staff.schoolName),
    });
  })
);

app.get(
  '/api/school-works',
  asyncRoute(async (req, res) => {
    const downloadId = String(req.query.download || '');
    if (downloadId) {
      const staff = await requireStaff(req, res);
      if (!staff) return;
      const schoolFilter = staff.role === 'admin' ? undefined : staff.schoolName;
      const result = await downloadSchoolWorkText(downloadId, schoolFilter);
      res.status(result.success ? 200 : 400).json(result);
      return;
    }
    if (String(req.query.all || '') === '1') {
      const staff = await requireAdminOnly(req, res);
      if (!staff) return;
      res.json({ success: true, works: await listAllSchoolWorks() });
      return;
    }
    res.json({ success: true, works: await listSchoolWorks(String(req.query.schoolName || '')) });
  })
);

app.post(
  '/api/school-works',
  asyncRoute(async (req, res) => {
    if (req.body?.action === 'unlock') {
      const tokenStaff = await getAdminByToken(readToken(req));
      const staffSchool =
        tokenStaff && (tokenStaff.role === 'teacher' || tokenStaff.role === 'school_admin')
          ? tokenStaff.schoolName
          : '';
      const result = await unlockSchoolWork(
        String(req.body.id || ''),
        String(req.body.password || ''),
        staffSchool
      );
      res.status(result.success ? 200 : 400).json(result);
      return;
    }
    const staff = await requireStaff(req, res);
    if (!staff) return;
    if (staff.role !== 'teacher' && staff.role !== 'school_admin') {
      res.status(403).json({ success: false, message: '선생님만 작품을 올릴 수 있습니다.' });
      return;
    }
    const result = await createSchoolWork({
      schoolName: staff.schoolName,
      teacherUsername: staff.username,
      title: String(req.body?.title || ''),
      author: String(req.body?.author || ''),
      password: String(req.body?.password || ''),
      text: String(req.body?.text || ''),
    });
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.patch(
  '/api/school-works',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    if (staff.role !== 'teacher' && staff.role !== 'school_admin') {
      res.status(403).json({ success: false, message: '선생님만 작품을 수정할 수 있습니다.' });
      return;
    }
    const result = await updateSchoolWork(String(req.query.id || req.body?.id || ''), staff.schoolName, {
      title: req.body?.title,
      author: req.body?.author,
      password: req.body?.password,
      text: req.body?.text,
    });
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.delete(
  '/api/school-works',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    if (staff.role !== 'teacher' && staff.role !== 'school_admin') {
      res.status(403).json({ success: false, message: '선생님만 작품을 삭제할 수 있습니다.' });
      return;
    }
    const result = await deleteSchoolWork(String(req.query.id || ''), staff.schoolName);
    res.json(result);
  })
);

app.get(
  '/api/assignments',
  asyncRoute(async (req, res) => {
    const schoolName = String(req.query.schoolName || '').trim();
    const grade = Number(req.query.grade || 0);
    const classNum = Number(req.query.classNum || 0);
    const forStudent = String(req.query.forStudent || '') === '1';
    if (!forStudent) {
      const staff = await requireStaff(req, res);
      if (!staff) return;
      const scopeSchool = staff.role === 'admin' ? schoolName : staff.schoolName;
      res.json({ success: true, assignments: await listAssignments({ schoolName: scopeSchool }) });
      return;
    }
    res.json({
      success: true,
      assignments: await listAssignments({ schoolName, grade, classNum, forStudent: true }),
    });
  })
);

app.post(
  '/api/assignments',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const schoolName = staff.role === 'admin' ? String(req.body?.schoolName || '') : staff.schoolName;
    const result = await createAssignment({
      schoolName,
      grade: Number(req.body?.grade || 0),
      classNum: Number(req.body?.classNum || 0),
      excerptId: String(req.body?.excerptId || ''),
      bookTitle: String(req.body?.bookTitle || ''),
      author: String(req.body?.author || ''),
      dueDate: String(req.body?.dueDate || ''),
      requireReport: Boolean(req.body?.requireReport),
      note: String(req.body?.note || ''),
      teacherUsername: staff.username,
    });
    res.status(result.success ? 200 : 400).json(result);
  })
);

app.delete(
  '/api/assignments',
  asyncRoute(async (req, res) => {
    const staff = await requireStaff(req, res);
    if (!staff) return;
    const id = String(req.query.id || '');
    const schoolFilter = staff.role === 'admin' ? undefined : staff.schoolName;
    const result = await deleteAssignment(id, schoolFilter);
    res.status(result.success ? 200 : 400).json(result);
  })
);

async function requireRaceTeacher(req: express.Request, res: express.Response) {
  const staff = await requireStaff(req, res);
  if (!staff) return null;
  if (staff.role === 'admin') {
    res.status(403).json({ success: false, message: '대결방은 선생님 계정으로 열 수 있습니다.' });
    return null;
  }
  return staff;
}

/** 대결방을 만들고 진행할 사람: 로그인한 학생 또는 선생님 */
async function requireRaceHost(req: express.Request, res: express.Response): Promise<RaceHost | null> {
  const student = readStudentToken(readToken(req));
  if (!student) return requireRaceTeacher(req, res);
  const account = await getStudentById(student.studentId);
  if (account) return { schoolName: account.schoolName, studentId: account.id };
  res.status(401).json({ success: false, message: '학생 로그인이 필요합니다.' });
  return null;
}

function sendRace(res: express.Response, result: { success: boolean; status?: number }): void {
  res.status(result.success ? 200 : result.status || 400).json(result);
}

app.get(
  '/api/race-rooms',
  asyncRoute(async (req, res) => {
    const student = readStudentToken(readToken(req));
    if (student) {
      const account = await getStudentById(student.studentId);
      res.json({ success: true, rooms: account ? await listRaceRooms(account.schoolName) : [] });
      return;
    }
    const staff = await requireRaceTeacher(req, res);
    if (!staff) return;
    const id = String(req.query.id || '');
    if (id) {
      sendRace(res, await getRaceState(id, staff));
      return;
    }
    const owner = staff.role === 'school_admin' ? undefined : staff.username;
    res.json({ success: true, rooms: await listRaceRooms(staff.schoolName, owner) });
  })
);

app.post(
  '/api/race-rooms',
  asyncRoute(async (req, res) => {
    const host = await requireRaceHost(req, res);
    if (!host) return;
    sendRace(res, await createRaceRoom(host, String(req.body?.title || '')));
  })
);

app.patch(
  '/api/race-rooms',
  asyncRoute(async (req, res) => {
    const host = await requireRaceHost(req, res);
    if (!host) return;
    const id = String(req.query.id || '');
    sendRace(
      res,
      req.body?.action === 'stop'
        ? await stopRaceRound(id, host)
        : await startRaceRound(id, host, String(req.body?.sentence || ''), Number(req.body?.timeLimit))
    );
  })
);

app.delete(
  '/api/race-rooms',
  asyncRoute(async (req, res) => {
    const host = await requireRaceHost(req, res);
    if (!host) return;
    sendRace(res, await deleteRaceRoom(String(req.query.id || ''), host));
  })
);

app.post(
  '/api/race-sync',
  asyncRoute(async (req, res) => {
    const student = readStudentToken(readToken(req));
    if (!student) {
      res.status(401).json({ success: false, message: '학생 로그인이 필요합니다.' });
      return;
    }
    sendRace(
      res,
      await syncRace(student.studentId, String(req.body?.roomId || ''), {
        round: Number(req.body?.round || 0),
        typed: typeof req.body?.typed === 'string' ? req.body.typed : undefined,
        done: req.body?.done === true,
      })
    );
  })
);

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error);
  res.status(500).json({
    success: false,
    message: error instanceof Error ? error.message : '서버 오류가 발생했습니다.',
  });
});

export default app;
