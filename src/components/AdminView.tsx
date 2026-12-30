import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  LogOut,
  Users,
  Keyboard,
  FileText,
  ArrowLeft,
  Trash2,
  Lock,
  ChevronRight,
  ClipboardList,
  Home,
  UserPlus,
  Pencil,
  Upload,
  Check,
  BookOpen,
  KeyRound,
  Eye,
  Printer,
  Download,
  Search,
  Swords,
} from 'lucide-react';
import { BookExcerpt, BookReport, ClassAssignment, TypingSessionResult } from '../types';
import { loadBooks } from '../data/firstBook';
import {
  apiAdminCreateTeacher,
  apiAdminCreateTeachers,
  apiAdminApproveTeacher,
  apiAdminDeleteReport,
  apiAdminSaveReportFeedback,
  apiAdminCreateAssignment,
  apiAdminDeleteAssignment,
  apiAdminDeleteSessions,
  apiAdminDeleteStudent,
  apiAdminDeleteTeacher,
  apiAdminLogin,
  apiAdminLogout,
  apiAdminMe,
  apiAdminDashboard,
  apiAdminPending,
  apiAdminApproveStudents,
  apiWarmTeacherLogin,
  apiAdminStudents,
  apiCreateStudentIds,
  apiAdminTeachers,
  apiAdminApproveStudent,
  apiAdminUpdateStudent,
  apiAdminUpdateTeacher,
  apiListSchools,
  apiTeacherLogin,
  apiTeacherRegister,
  apiListSchoolWorks,
  apiListAllSchoolWorks,
  apiDownloadSchoolWork,
  apiCreateSchoolWork,
  apiUpdateSchoolWork,
  apiDeleteSchoolWork,
  type AdminDashboard,
  type AdminStudentRow as AdminStudent,
  type AdminTeacherRow as TeacherRow,
  type SchoolWorkSummary,
  getAdminToken,
  setAdminToken,
} from '../utils/dbClient';
import { expandSchoolName, sameSchool } from '../utils/schoolName';
import { parseTeacherSpreadsheet, TEACHER_CSV_TEMPLATE } from '../utils/teacherWorkbook';
import { downloadStudentWorkbook, parseStudentSpreadsheet } from '../utils/studentWorkbook';
import { SchoolNameField } from './SchoolNameField';
import { BookReportPrintSheet } from './BookReportPrintSheet';

type AdminTab = 'overview' | 'approvals' | 'students' | 'sessions' | 'reports' | 'assignments' | 'teachers' | 'works';
type StaffRole = 'admin' | 'teacher' | 'school_admin';
type LoginMode = 'admin' | 'teacher';
type StaffAccount = { username: string; role?: string; schoolName?: string; grade?: number; classNum?: number };
type NavItem = { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }>; count?: number };

const ROW_BUTTON =
  'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-medium text-stone-700 hover:border-stone-400 disabled:opacity-50';
const ROW_APPROVE = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50';
const ROW_DELETE = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-xs font-medium text-rose-700 hover:bg-rose-50';
const GRADES = [1, 2, 3, 4, 5, 6];
const CLASS_NUMS = Array.from({ length: 20 }, (_, index) => index + 1);
const isReviewed = (report: BookReport) => Boolean(report.teacherStamp || report.reviewedAt);
const clip = (text: string) => (
  <span className="block max-w-44 truncate" title={text}>
    {text}
  </span>
);

const SCHOOL_YEAR_OPTIONS = ['2026학년도', '2027학년도', '2028학년도', '2029학년도', '2030학년도'];

interface AdminViewProps {
  onBack: () => void;
  loginMode?: LoginMode;
  onBrowseStudentView?: (
    staff: {
      username: string;
      role: StaffRole;
      schoolName: string;
      grade: number;
      classNum: number;
    },
    destination?: 'leaderboard' | 'school-books' | 'race'
  ) => void;
  onStaffLogout?: () => void;
}

function asStaffRole(role?: string): StaffRole {
  if (role === 'teacher' || role === 'school_admin') return role;
  return 'admin';
}

function sessionRecordKey(session: TypingSessionResult): string {
  return `${session.id}\t${session.studentProfile?.accountId || ''}`;
}

function parseFilterNum(value: string): number {
  const n = Number(value.trim());
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function classLabel(person?: { grade?: number; classNum?: number; studentNum?: number } | null): string {
  if (!person?.grade) return '-';
  return `${person.grade}학년 ${person.classNum}반 ${person.studentNum}번`;
}

function formatSessionWhen(timestamp: number): string {
  if (!timestamp) return '-';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '-';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${d} ${h}:${min}`;
}

function matchesRoster(
  person: { schoolName?: string; name?: string; grade?: number; classNum?: number; studentNum?: number } | undefined,
  filters: { school: string; grade: string; classNum: string; studentNum: string; text: string },
  extraText = ''
): boolean {
  const school = filters.school.replace(/\s+/g, '');
  const personSchool = (person?.schoolName || '').replace(/\s+/g, '');
  if (school && !personSchool.includes(school) && !sameSchool(personSchool, school)) return false;
  const grade = parseFilterNum(filters.grade);
  const classNum = parseFilterNum(filters.classNum);
  const studentNum = parseFilterNum(filters.studentNum);
  if (grade && person?.grade !== grade) return false;
  if (classNum && person?.classNum !== classNum) return false;
  if (studentNum && person?.studentNum !== studentNum) return false;
  const q = filters.text.trim();
  if (!q) return true;
  return `${person?.name || ''} ${classLabel(person)} ${extraText}`.includes(q);
}

export const AdminView: React.FC<AdminViewProps> = ({ onBack, loginMode = 'admin', onBrowseStudentView, onStaffLogout }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  /** 자료를 받는 동안 0명·기록 없음으로 잘못 보이지 않게 구분합니다. */
  const [dataState, setDataState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [progress, setProgress] = useState<AdminDashboard['progress']>({ typed: [], reported: [] });
  const [books, setBooks] = useState<BookExcerpt[]>([]);
  const [bookQuery, setBookQuery] = useState('');
  const [unreviewedOnly, setUnreviewedOnly] = useState(false);
  const [approving, setApproving] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const mainRef = useRef<HTMLElement>(null);
  const [adminName, setAdminName] = useState<string | null>(null);
  const [staffRole, setStaffRole] = useState<StaffRole>('admin');
  const [staffSchool, setStaffSchool] = useState('');
  const [staffGrade, setStaffGrade] = useState(0);
  const [staffClassNum, setStaffClassNum] = useState(0);
  const [teacherFormMode, setTeacherFormMode] = useState<'login' | 'register'>('login');
  const [signupSchool, setSignupSchool] = useState('');
  const [signupUsername, setSignupUsername] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupGrade, setSignupGrade] = useState('1');
  const [signupClassNum, setSignupClassNum] = useState('1');
  const [loading, setLoading] = useState(Boolean(getAdminToken()));
  const [submitting, setSubmitting] = useState(false);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [query, setQuery] = useState('');
  const [filterSchool, setFilterSchool] = useState('');
  const [filterGrade, setFilterGrade] = useState('');
  const [filterClassNum, setFilterClassNum] = useState('');
  const [filterStudentNum, setFilterStudentNum] = useState('');
  const [students, setStudents] = useState<AdminStudent[]>([]);
  const [sessions, setSessions] = useState<TypingSessionResult[]>([]);
  const [selectedSessionKeys, setSelectedSessionKeys] = useState<string[]>([]);
  const [reports, setReports] = useState<BookReport[]>([]);
  const [viewingReport, setViewingReport] = useState<BookReport | null>(null);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackStamp, setFeedbackStamp] = useState('참 잘했어요');
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [assignments, setAssignments] = useState<ClassAssignment[]>([]);
  const [asgExcerptId, setAsgExcerptId] = useState('');
  const [asgGrade, setAsgGrade] = useState('0');
  const [asgClassNum, setAsgClassNum] = useState('0');
  const [asgDueDate, setAsgDueDate] = useState('');
  const [asgRequireReport, setAsgRequireReport] = useState(false);
  const [asgNote, setAsgNote] = useState('');
  const [asgSchool, setAsgSchool] = useState('');
  const [asgMessage, setAsgMessage] = useState('');
  const [asgFailed, setAsgFailed] = useState(false);
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  const [pendingTeachers, setPendingTeachers] = useState<TeacherRow[]>([]);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [teacherLookupSchool, setTeacherLookupSchool] = useState('');
  const [teacherLookupUsername, setTeacherLookupUsername] = useState('');
  const [teacherLookupGrade, setTeacherLookupGrade] = useState('');
  const [teacherLookupClassNum, setTeacherLookupClassNum] = useState('');
  const [teacherSearched, setTeacherSearched] = useState(false);
  const [lookingUpTeachers, setLookingUpTeachers] = useState(false);
  const [schoolWorks, setSchoolWorks] = useState<SchoolWorkSummary[]>([]);
  const [workTitle, setWorkTitle] = useState('');
  const [workAuthor, setWorkAuthor] = useState('');
  const [workPassword, setWorkPassword] = useState('');
  const [workText, setWorkText] = useState('');
  const [workFileName, setWorkFileName] = useState('');
  const [workMessage, setWorkMessage] = useState<string | null>(null);
  const [savingWork, setSavingWork] = useState(false);
  const [editingWorkId, setEditingWorkId] = useState<string | null>(null);
  const [studentSearched, setStudentSearched] = useState(false);
  const [schools, setSchools] = useState<string[]>([]);
  const [teacherSchool, setTeacherSchool] = useState('');
  const [teacherUsername, setTeacherUsername] = useState('');
  const [teacherPassword, setTeacherPassword] = useState('');
  const [teacherGrade, setTeacherGrade] = useState('1');
  const [teacherClassNum, setTeacherClassNum] = useState('1');
  const [teacherIsSchoolAdmin, setTeacherIsSchoolAdmin] = useState(false);
  const [teacherMessage, setTeacherMessage] = useState<string | null>(null);
  const [uploadingTeachers, setUploadingTeachers] = useState(false);
  const [uploadingStudents, setUploadingStudents] = useState(false);
  const [studentExcelYear, setStudentExcelYear] = useState('2026학년도');
  const [studentExcelSchool, setStudentExcelSchool] = useState('');
  const [studentExcelMessage, setStudentExcelMessage] = useState<string | null>(null);
  const [editingStudent, setEditingStudent] = useState<AdminStudent | null>(null);
  const [editGrade, setEditGrade] = useState('1');
  const [editClassNum, setEditClassNum] = useState('1');
  const [editStudentNum, setEditStudentNum] = useState('1');
  const [editName, setEditName] = useState('');
  const [editSchoolYear, setEditSchoolYear] = useState('2026학년도');
  const [editSchoolName, setEditSchoolName] = useState('');
  const [editMessage, setEditMessage] = useState<string | null>(null);
  const [savingStudent, setSavingStudent] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<TeacherRow | null>(null);
  const [editTeacherSchool, setEditTeacherSchool] = useState('');
  const [editTeacherUsername, setEditTeacherUsername] = useState('');
  const [editTeacherPassword, setEditTeacherPassword] = useState('');
  const [editTeacherGrade, setEditTeacherGrade] = useState('1');
  const [editTeacherClassNum, setEditTeacherClassNum] = useState('1');
  const [editTeacherSchoolAdmin, setEditTeacherSchoolAdmin] = useState(false);
  const [editTeacherMessage, setEditTeacherMessage] = useState<string | null>(null);
  const [savingTeacher, setSavingTeacher] = useState(false);

  const isAdmin = staffRole === 'admin';
  const canManageTeachers = staffRole === 'admin' || staffRole === 'school_admin';
  const canManageWorks = staffRole === 'teacher' || staffRole === 'school_admin';
  const canEditStudents = staffRole === 'admin' || staffRole === 'school_admin';
  const canApproveStudents = staffRole === 'admin' || staffRole === 'school_admin' || staffRole === 'teacher';
  const consoleTitle = staffRole === 'admin' ? '관리자' : staffRole === 'school_admin' ? '학교 최고관리자' : '담임교사';
  const loadingData = dataState === 'loading';
  const hasMyClass = staffRole === 'teacher' && staffGrade > 0 && staffClassNum > 0;

  const loadDashboard = async () => {
    try {
      const data = await apiAdminDashboard();
      setStudents(data.students);
      setSessions(data.sessions);
      setReports(data.reports);
      setSchools(data.schools);
      setAssignments(data.assignments);
      setProgress(data.progress);
      setPendingTeachers(data.pendingTeachers);
      setDataState('ready');
    } catch {
      // 이미 보이던 자료가 있으면 그대로 두고, 처음이면 다시 시도할 수 있게 알립니다.
      setDataState((current) => (current === 'ready' ? current : 'failed'));
    }
  };

  const goTab = (next: AdminTab) => {
    setTab(next);
    mainRef.current?.closest('.overflow-y-auto')?.scrollTo(0, 0);
  };

  const showMyClass = () => {
    setFilterGrade(String(staffGrade));
    setFilterClassNum(String(staffClassNum));
  };

  /** 로그인하거나 새로고침한 뒤 화면을 먼저 띄우고, 자료는 이어서 채웁니다. */
  const enterConsole = (staff: StaffAccount) => {
    const role = asStaffRole(staff.role);
    const grade = Number(staff.grade || 0);
    const classNum = Number(staff.classNum || 0);
    setAdminName(staff.username);
    setStaffRole(role);
    setStaffSchool(staff.schoolName || '');
    setStaffGrade(grade);
    setStaffClassNum(classNum);
    setTab(role === 'school_admin' ? 'approvals' : 'overview');
    if (role === 'teacher' && grade > 0) {
      setFilterGrade(String(grade));
      setAsgGrade(String(grade));
      if (classNum > 0) {
        setFilterClassNum(String(classNum));
        setAsgClassNum(String(classNum));
      }
    }
  };

  const searchTeachers = async () => {
    setLookingUpTeachers(true);
    try {
      setTeachers(
        await apiAdminTeachers({
          schoolName: isAdmin ? expandSchoolName(teacherLookupSchool) : '',
          username: teacherLookupUsername.trim(),
          grade: teacherLookupGrade.trim(),
          classNum: teacherLookupClassNum.trim(),
        })
      );
      setTeacherSearched(true);
    } catch {
      setTeachers([]);
      setTeacherSearched(true);
    } finally {
      setLookingUpTeachers(false);
    }
  };

  useEffect(() => {
    if (!adminName || tab !== 'works') return;
    void (isAdmin ? apiListAllSchoolWorks() : apiListSchoolWorks(staffSchool)).then(setSchoolWorks).catch(() => setSchoolWorks([]));
  }, [adminName, isAdmin, staffSchool, tab]);

  // 작품 목록은 용량이 커서 과제를 낼 때만 받습니다.
  useEffect(() => {
    if (tab !== 'assignments' || books.length > 0) return;
    void loadBooks()
      .then((list) => {
        setBooks(list);
        setAsgExcerptId((current) => current || list[0]?.id || '');
      })
      .catch(() => {
        setAsgFailed(true);
        setAsgMessage('작품 목록을 불러오지 못했습니다. 다른 메뉴를 눌렀다가 다시 들어와 주세요.');
      });
  }, [tab, books.length]);

  // 가입 요청은 바로 보여야 하므로 대기 중인 사람만 가볍게 자주 확인합니다.
  useEffect(() => {
    if (!adminName || dataState !== 'ready') return undefined;
    let cancelled = false;
    let busy = false;
    const refreshPending = () => {
      if (document.hidden || busy) return;
      busy = true;
      void apiAdminPending()
        .then((next) => {
          if (cancelled) return;
          setPendingTeachers(next.teachers);
          setStudents((current) => {
            const waiting = new Set(next.students.map((student) => student.id));
            const known = current.filter((student) => student.approved === false);
            if (known.length === waiting.size && known.every((student) => waiting.has(student.id))) return current;
            // 다른 선생님이 승인한 학생이 있으면 승인된 상태로 다시 받아 옵니다.
            if (known.some((student) => !waiting.has(student.id))) void loadDashboard();
            return [...next.students, ...current.filter((student) => student.approved !== false && !waiting.has(student.id))];
          });
          setApprovalError(null);
        })
        .catch((error) => {
          if (!cancelled) setApprovalError(error instanceof Error ? error.message : '가입 요청을 불러오지 못했습니다.');
        })
        .finally(() => {
          busy = false;
        });
    };
    const timer = window.setInterval(refreshPending, 5000);
    document.addEventListener('visibilitychange', refreshPending);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshPending);
    };
  }, [adminName, dataState]);

  useEffect(() => {
    if (!getAdminToken()) {
      setLoading(false);
      if (loginMode === 'teacher') apiWarmTeacherLogin();
      void apiListSchools().then(setSchools);
      return;
    }
    void loadDashboard();
    void apiAdminMe()
      .then((data) => enterConsole(data.admin))
      .catch(() => {
        setAdminToken(null);
        setAdminName(null);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!viewingReport) return undefined;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewingReport(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [viewingReport]);

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setNotice('');
    setSubmitting(true);
    const form = new FormData(e.currentTarget);
    const nextUsername = (username || String(form.get('username') || '')).trim();
    const nextPassword = password || String(form.get('password') || '');
    try {
      const result = loginMode === 'teacher' ? await apiTeacherLogin(nextUsername, nextPassword) : await apiAdminLogin(nextUsername, nextPassword);
      if (!result.success || !result.admin) {
        setError(result.message || '로그인에 실패했습니다.');
        return;
      }
      setPassword('');
      setDataState('loading');
      void loadDashboard();
      enterConsole({ ...result.admin, role: result.admin.role || result.role });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await apiAdminLogout();
    setAdminName(null);
    setStaffRole('admin');
    setStaffSchool('');
    setStaffGrade(0);
    setStaffClassNum(0);
    setStudents([]);
    setSessions([]);
    setReports([]);
    setTeachers([]);
    setPendingTeachers([]);
    setTeacherSearched(false);
    setAssignments([]);
    setSchoolWorks([]);
    clearRosterFilters();
    setUnreviewedOnly(false);
    onStaffLogout?.();
  };

  const handleTeacherRegister = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await apiTeacherRegister({
        schoolName: expandSchoolName(signupSchool),
        username: signupUsername.trim(),
        password: signupPassword,
        grade: Number(signupGrade),
        classNum: Number(signupClassNum),
      });
      if (!result.success) {
        setError(result.message || '회원가입에 실패했습니다.');
        return;
      }
      setTeacherFormMode('login');
      setUsername(signupUsername.trim());
      setPassword('');
      setSignupPassword('');
      setNotice(result.message || '관리자 승인 후 로그인할 수 있습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const openTeacherEditor = (teacher: TeacherRow) => {
    setEditingTeacher(teacher);
    setEditTeacherSchool(teacher.schoolName);
    setEditTeacherUsername(teacher.username);
    setEditTeacherPassword('');
    setEditTeacherGrade(String(teacher.grade || 1));
    setEditTeacherClassNum(String(teacher.classNum || 1));
    setEditTeacherSchoolAdmin(teacher.role === 'school_admin');
    setEditTeacherMessage(null);
  };

  const saveTeacherEditor = async () => {
    if (!editingTeacher) return;
    setSavingTeacher(true);
    setEditTeacherMessage(null);
    try {
      await apiAdminUpdateTeacher(editingTeacher.id, {
        schoolName: expandSchoolName(editTeacherSchool) || staffSchool,
        username: editTeacherUsername.trim(),
        password: editTeacherPassword || undefined,
        grade: Number(editTeacherGrade),
        classNum: Number(editTeacherClassNum),
        schoolAdmin: isAdmin ? editTeacherSchoolAdmin : undefined,
      });
      await searchTeachers();
      setEditingTeacher(null);
    } catch (err) {
      setEditTeacherMessage(err instanceof Error ? err.message : '교사 정보를 수정하지 못했습니다.');
    } finally {
      setSavingTeacher(false);
    }
  };

  const openStudentEditor = (student: AdminStudent) => {
    setEditingStudent(student);
    setEditGrade(String(student.grade));
    setEditClassNum(String(student.classNum));
    setEditStudentNum(String(student.studentNum));
    setEditName(student.name);
    setEditSchoolYear(student.schoolYear);
    setEditSchoolName(student.schoolName);
    setEditMessage(null);
  };

  const saveStudentEditor = async () => {
    if (!editingStudent) return;
    setSavingStudent(true);
    setEditMessage(null);
    try {
      const next = await apiAdminUpdateStudent(editingStudent.id, {
        schoolYear: editSchoolYear,
        schoolName: expandSchoolName(editSchoolName),
        grade: Number(editGrade),
        classNum: Number(editClassNum),
        studentNum: Number(editStudentNum),
        name: editName.trim(),
      });
      setStudents(next);
      setEditingStudent(null);
      await loadDashboard();
    } catch (err) {
      setEditMessage(err instanceof Error ? err.message : '학생 정보를 수정하지 못했습니다.');
    } finally {
      setSavingStudent(false);
    }
  };

  const uploadTeacherFile = async (file: File) => {
    setTeacherMessage(null);
    setUploadingTeachers(true);
    try {
      const drafts = await parseTeacherSpreadsheet(file);
      if (drafts.length === 0) {
        setTeacherMessage('엑셀에서 교사 행을 찾지 못했습니다. 양식의 열 이름을 확인해 주세요.');
        return;
      }
      const result = await apiAdminCreateTeachers(drafts);
      const failed = result.failed?.length ? `\n${result.failed.join('\n')}` : '';
      setTeacherMessage(`${result.message || '교사 계정을 등록했습니다.'}${failed}`);
      setSchools(await apiListSchools());
      if (teacherSearched) await searchTeachers();
    } catch (err) {
      setTeacherMessage(err instanceof Error ? err.message : '엑셀 파일을 읽지 못했습니다.');
    } finally {
      setUploadingTeachers(false);
    }
  };

  const downloadTeacherTemplate = () => {
    const blob = new Blob([TEACHER_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '담임교사_등록양식.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadStudentTemplate = () => {
    const grade = staffRole === 'teacher' && staffGrade ? String(staffGrade) : '1';
    const classNum = staffRole === 'teacher' && staffClassNum ? String(staffClassNum) : '1';
    void downloadStudentWorkbook('학생아이디_양식.xlsx', [
      ['학년', '반', '번호', '성명'],
      [grade, classNum, '1', '홍길동'],
    ]);
  };

  const uploadStudentFile = async (file: File) => {
    setUploadingStudents(true);
    setStudentExcelMessage(null);
    try {
      const drafts = await parseStudentSpreadsheet(file);
      if (!drafts.length) {
        setStudentExcelMessage('엑셀에서 학생 행을 찾지 못했습니다. 학년, 반, 번호, 성명 열을 확인해 주세요.');
        return;
      }
      const result = await apiCreateStudentIds({
        schoolYear: studentExcelYear,
        schoolName: isAdmin ? studentExcelSchool : staffSchool,
        students: drafts,
      });
      const failed = result.failed?.length ? `\n${result.failed.join('\n')}` : '';
      setStudentExcelMessage(`${result.message || '학생 아이디를 만들었습니다.'}${failed}`);
      if (result.accounts?.length) {
        await downloadStudentWorkbook(`${studentExcelYear}_학생아이디.xlsx`, [
          ['학교', '학년도', '학년', '반', '번호', '성명', '학생아이디'],
          ...result.accounts.map((account) => [
            account.schoolName,
            account.schoolYear,
            String(account.grade),
            String(account.classNum),
            String(account.studentNum),
            account.name,
            account.id,
          ]),
        ]);
        setStudents(await apiAdminStudents());
      }
    } catch (err) {
      setStudentExcelMessage(err instanceof Error ? err.message : '엑셀 파일을 읽지 못했습니다.');
    } finally {
      setUploadingStudents(false);
    }
  };

  const downloadSchoolWorkFile = async (id: string) => {
    const data = await apiDownloadSchoolWork(id);
    if (!data.text) {
      window.alert('작품 본문을 내려받지 못했습니다.');
      return;
    }
    const blob = new Blob([data.text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = data.filename || '학교작품.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  const toggleSessionSelected = (key: string) => {
    setSelectedSessionKeys((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
    );
  };

  const deleteSelectedSessions = async () => {
    const items = selectedSessionKeys
      .map((key) => {
        const [id, studentId] = key.split('\t');
        return id && studentId ? { id, studentId } : null;
      })
      .filter((item): item is { id: string; studentId: string } => Boolean(item));
    if (items.length === 0) return;
    if (!window.confirm(`선택한 필사 기록 ${items.length}건을 삭제할까요?`)) return;
    try {
      const next = await apiAdminDeleteSessions(items);
      setSessions(next);
      setSelectedSessionKeys([]);
      await loadDashboard();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : '필사 기록을 삭제하지 못했습니다.');
    }
  };

  const scopedStudents = useMemo(
    () => (isAdmin || !staffSchool ? students : students.filter((student) => sameSchool(student.schoolName, staffSchool))),
    [isAdmin, staffSchool, students]
  );
  const scopedSessions = useMemo(
    () =>
      isAdmin || !staffSchool
        ? sessions
        : sessions.filter((session) => sameSchool(session.studentProfile?.schoolName || '', staffSchool)),
    [isAdmin, staffSchool, sessions]
  );
  const scopedReports = useMemo(
    () =>
      isAdmin || !staffSchool
        ? reports
        : reports.filter((report) => sameSchool(report.studentProfile?.schoolName || '', staffSchool)),
    [isAdmin, staffSchool, reports]
  );

  const rosterFilters = { school: filterSchool, grade: filterGrade, classNum: filterClassNum, studentNum: filterStudentNum, text: query };
  const hasRosterFilter = Boolean(
    filterSchool.trim() || filterGrade.trim() || filterClassNum.trim() || filterStudentNum.trim() || query.trim()
  );
  const hideStudentRosterUntilSearch = isAdmin || staffRole === 'school_admin';
  const pendingStudents = useMemo(
    () => scopedStudents.filter((student) => student.approved === false),
    [scopedStudents]
  );
  const approvableStudents = useMemo(
    () =>
      pendingStudents.filter(
        (student) =>
          staffRole !== 'teacher' ||
          ((!staffGrade || student.grade === staffGrade) && (!staffClassNum || student.classNum === staffClassNum))
      ),
    [pendingStudents, staffRole, staffGrade, staffClassNum]
  );
  const approvalCount = approvableStudents.length + (canManageTeachers ? pendingTeachers.length : 0);

  // 홈에는 담임교사면 우리 반, 그 밖에는 맡은 범위 전체를 요약합니다.
  const inHomeScope = (person?: { grade?: number; classNum?: number } | null) =>
    !hasMyClass || (person?.grade === staffGrade && person?.classNum === staffClassNum);
  const homeStudents = scopedStudents.filter((student) => student.approved !== false && inHomeScope(student));
  const homeSessions = scopedSessions.filter((session) => inHomeScope(session.studentProfile));
  const unreviewedReports = scopedReports.filter((report) => !isReviewed(report) && inHomeScope(report.studentProfile));
  const sumOf = (key: 'sessionCount' | 'reportCount') => homeStudents.reduce((total, student) => total + student[key], 0);
  const studentsById = useMemo(() => new Map(scopedStudents.map((student) => [student.id, student])), [scopedStudents]);
  const assignmentStatus = useMemo(() => {
    const typed = new Set(progress.typed);
    const reported = new Set(progress.reported);
    return new Map(
      assignments.map((asg) => {
        const targets = [...studentsById.values()].filter(
          (student) =>
            student.approved !== false &&
            sameSchool(student.schoolName, asg.schoolName) &&
            (asg.grade === 0 || student.grade === asg.grade) &&
            (asg.classNum === 0 || student.classNum === asg.classNum)
        );
        const missing = targets.filter((student) => {
          const key = `${asg.excerptId}\t${student.id}`;
          return !typed.has(key) || (asg.requireReport && !reported.has(key));
        });
        return [asg.id, { total: targets.length, missing }] as const;
      })
    );
  }, [assignments, progress, studentsById]);

  const approveAllStudents = async () => {
    if (!window.confirm(`가입을 요청한 학생 ${approvableStudents.length}명을 모두 승인할까요?`)) return;
    setApproving(true);
    try {
      setStudents((await apiAdminApproveStudents(approvableStudents.map((student) => student.id))).students);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : '학생을 승인하지 못했습니다.');
    } finally {
      setApproving(false);
    }
  };
  const approveStudentAccount = (id: string) => {
    void apiAdminApproveStudent(id)
      .then(setStudents)
      .catch((error) => {
        window.alert(error instanceof Error ? error.message : '학생을 승인하지 못했습니다.');
      });
  };
  const approveTeacherAccount = (id: string) => {
    void apiAdminApproveTeacher(id)
      .then(() => {
        setPendingTeachers((prev) => prev.filter((row) => row.id !== id));
        setTeachers((prev) => prev.map((row) => (row.id === id ? { ...row, approved: true } : row)));
      })
      .catch((error) => {
        window.alert(error instanceof Error ? error.message : '교사를 승인하지 못했습니다.');
      });
  };
  const rejectStudentAccount = (student: { id: string; name: string }) => {
    if (!window.confirm(`${student.name} 학생의 가입 요청을 거부할까요? 계정이 삭제되고 다시 가입해야 합니다.`)) return;
    void apiAdminDeleteStudent(student.id)
      .then(setStudents)
      .catch((error) => {
        window.alert(error instanceof Error ? error.message : '학생 가입을 거부하지 못했습니다.');
      });
  };
  const rejectTeacherAccount = (teacher: { id: string; username: string }) => {
    if (!window.confirm(`${teacher.username} 선생님의 가입 요청을 거부할까요? 계정이 삭제되고 다시 가입해야 합니다.`)) return;
    void apiAdminDeleteTeacher(teacher.id)
      .then(() => {
        setPendingTeachers((prev) => prev.filter((row) => row.id !== teacher.id));
        setTeachers((prev) => prev.filter((row) => row.id !== teacher.id));
      })
      .catch((error) => {
        window.alert(error instanceof Error ? error.message : '교사 가입을 거부하지 못했습니다.');
      });
  };

  const filteredStudents = useMemo(
    () => scopedStudents.filter((student) => matchesRoster(student, rosterFilters, student.schoolName)),
    [scopedStudents, filterSchool, filterGrade, filterClassNum, filterStudentNum, query]
  );
  const visibleStudents =
    hideStudentRosterUntilSearch && !studentSearched ? [] : filteredStudents;

  const filteredSessions = useMemo(
    () =>
      scopedSessions.filter((session) =>
        matchesRoster(session.studentProfile, rosterFilters, `${session.bookTitle} ${session.excerptTitle}`)
      ),
    [scopedSessions, filterSchool, filterGrade, filterClassNum, filterStudentNum, query]
  );

  const filteredReports = useMemo(
    () =>
      scopedReports.filter(
        (report) =>
          (!unreviewedOnly || !isReviewed(report)) &&
          matchesRoster(report.studentProfile, rosterFilters, `${report.bookTitle} ${report.title}`)
      ),
    [scopedReports, unreviewedOnly, filterSchool, filterGrade, filterClassNum, filterStudentNum, query]
  );

  const findBooks = (text: string) => {
    const q = text.replace(/\s+/g, '');
    return q ? books.filter((book) => `${book.bookTitle}${book.title}${book.author}`.replace(/\s+/g, '').includes(q)) : books;
  };

  const clearRosterFilters = () => {
    setQuery('');
    setFilterSchool('');
    setFilterGrade('');
    setFilterClassNum('');
    setFilterStudentNum('');
    setStudentSearched(false);
  };

  if (loading) {
    return (
      <StaffShell title={loginMode === 'teacher' ? '선생님' : '관리자'} onBack={onBack} dark>
        <div className="min-h-screen flex items-center justify-center text-stone-400">화면을 불러오는 중...</div>
      </StaffShell>
    );
  }

  if (!adminName) {
    return (
      <StaffShell
        title={loginMode === 'teacher' ? '선생님' : '관리자'}
        subtitle={loginMode === 'teacher' ? '담임교사·학교 최고관리자 로그인' : '관리자 로그인'}
        onBack={onBack}
        dark
      >
      <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden">
        <div className="absolute top-16 right-0 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="w-full max-w-md bg-stone-900 border border-stone-800 rounded-3xl p-7 shadow-2xl relative z-10">
          <button onClick={onBack} className="text-xs text-stone-400 hover:text-stone-200 flex items-center gap-1 mb-5">
            <ArrowLeft className="w-3.5 h-3.5" /> 학생 화면으로
          </button>
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/20 border border-amber-500/30 text-amber-400 flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold">
                {loginMode === 'teacher'
                  ? teacherFormMode === 'register'
                    ? '선생님 회원가입'
                    : '선생님 로그인'
                  : '관리자 로그인'}
              </h1>
              <p className="text-xs text-stone-400">
                {loginMode === 'teacher'
                  ? teacherFormMode === 'register'
                    ? '담임교사로 가입하면 관리자 승인 후 로그인할 수 있습니다.'
                    : '담임교사·학교 최고관리자 또는 관리자 아이디로 로그인할 수 있습니다.'
                  : '관리자는 학교별 담임·최고관리자 아이디를 만들고 전체 활동을 확인합니다.'}
              </p>
            </div>
          </div>
          {loginMode === 'teacher' && (
            <div className="grid grid-cols-2 gap-1 p-1 mb-4 rounded-xl bg-stone-800">
              <button
                type="button"
                onClick={() => {
                  setTeacherFormMode('login');
                  setError(null);
                }}
                className={`py-1.5 rounded-lg text-xs font-semibold ${
                  teacherFormMode === 'login' ? 'bg-amber-500 text-stone-950' : 'text-stone-400'
                }`}
              >
                로그인
              </button>
              <button
                type="button"
                onClick={() => {
                  setTeacherFormMode('register');
                  setError(null);
                }}
                className={`py-1.5 rounded-lg text-xs font-semibold ${
                  teacherFormMode === 'register' ? 'bg-amber-500 text-stone-950' : 'text-stone-400'
                }`}
              >
                회원가입
              </button>
            </div>
          )}
          {loginMode === 'teacher' && teacherFormMode === 'register' ? (
            <form onSubmit={handleTeacherRegister} className="space-y-3">
              <label className="block text-xs text-stone-400">
                학교명
                <SchoolNameField
                  value={signupSchool}
                  onChange={setSignupSchool}
                  schools={schools}
                  placeholder="예: 금구중"
                  inputClassName="mt-1 w-full rounded-xl bg-stone-800 border border-stone-700 px-3 py-2.5 text-sm text-stone-100"
                />
              </label>
              <label className="block text-xs text-stone-400">
                아이디
                <input
                  value={signupUsername}
                  onChange={(e) => setSignupUsername(e.target.value)}
                  className="mt-1 w-full rounded-xl bg-stone-800 border border-stone-700 px-3 py-2.5 text-sm text-stone-100"
                  autoComplete="username"
                />
              </label>
              <label className="block text-xs text-stone-400">
                비밀번호
                <input
                  type="password"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  className="mt-1 w-full rounded-xl bg-stone-800 border border-stone-700 px-3 py-2.5 text-sm text-stone-100"
                  autoComplete="new-password"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs text-stone-400">
                  학년
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={signupGrade}
                    onChange={(e) => setSignupGrade(e.target.value)}
                    className="mt-1 w-full rounded-xl bg-stone-800 border border-stone-700 px-3 py-2.5 text-sm text-stone-100"
                  />
                </label>
                <label className="block text-xs text-stone-400">
                  반
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={signupClassNum}
                    onChange={(e) => setSignupClassNum(e.target.value)}
                    className="mt-1 w-full rounded-xl bg-stone-800 border border-stone-700 px-3 py-2.5 text-sm text-stone-100"
                  />
                </label>
              </div>
              {error && <p className="text-sm text-rose-400">{error}</p>}
              <button
                type="submit"
                disabled={submitting}
                className="w-full mt-2 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-stone-950 font-semibold text-sm"
              >
                {submitting ? '신청 중...' : '가입 신청'}
              </button>
            </form>
          ) : (
          <form onSubmit={handleLogin} className="space-y-3">
            <label className="block text-xs text-stone-400">
              아이디
              <input
                name="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1 w-full rounded-xl bg-stone-800 border border-stone-700 px-3 py-2.5 text-sm text-stone-100"
                autoComplete="username"
              />
            </label>
            <label className="block text-xs text-stone-400">
              비밀번호
              <input
                name="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-xl bg-stone-800 border border-stone-700 px-3 py-2.5 text-sm text-stone-100"
                autoComplete="current-password"
              />
            </label>
            {notice && <p role="status" className="text-sm text-emerald-400">{notice}</p>}
            {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full mt-2 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-stone-950 font-semibold text-sm"
            >
              {submitting ? '로그인 중...' : loginMode === 'teacher' ? '선생님 로그인' : '로그인'}
            </button>
          </form>
          )}
        </div>
      </div>
      </StaffShell>
    );
  }

  const openStudentScreen = (destination?: 'school-books' | 'race') => {
    if (isAdmin || !onBrowseStudentView) {
      onBack();
      return;
    }
    onBrowseStudentView(
      {
        username: adminName,
        role: staffRole,
        schoolName: staffSchool,
        grade: staffGrade,
        classNum: staffClassNum,
      },
      destination
    );
  };

  const navItems: NavItem[] = [
    { id: 'overview', label: '홈', icon: Home },
    { id: 'approvals', label: '가입 승인', icon: Check, count: approvalCount },
    { id: 'students', label: '학생', icon: Users },
    { id: 'sessions', label: '필사 기록', icon: Keyboard },
    { id: 'reports', label: '독후감', icon: FileText },
    { id: 'assignments', label: '필사 과제', icon: ClipboardList },
    { id: 'works', label: isAdmin ? '학교 작품 내려받기' : '학교 작품 관리', icon: BookOpen },
    ...(canManageTeachers ? [{ id: 'teachers' as const, label: '담임교사', icon: UserPlus }] : []),
  ];
  const homeLabel = hasMyClass ? `${staffGrade}학년 ${staffClassNum}반` : isAdmin ? '전체 학교' : staffSchool;

  return (
    <StaffShell
      title={navItems.find((item) => item.id === tab)?.label || consoleTitle}
      subtitle={`${consoleTitle} · ${adminName}${staffSchool ? ` · ${staffSchool}` : ''}${hasMyClass ? ` ${staffGrade}학년 ${staffClassNum}반` : ''}`}
      nav={{ items: navItems, current: tab, onSelect: goTab }}
      onOpenSchoolWorks={canManageWorks ? () => openStudentScreen('school-books') : undefined}
      onOpenRace={canManageWorks ? () => openStudentScreen('race') : undefined}
      onBack={() => openStudentScreen()}
      bar={
        <>
          <button
            type="button"
            onClick={() => openStudentScreen()}
            className="md:hidden px-3 py-2 rounded-lg text-xs bg-stone-800 border border-stone-700"
          >
            학생 화면
          </button>
          {canManageWorks && (
            <button
              type="button"
              onClick={() => openStudentScreen('race')}
              className="md:hidden px-3 py-2 rounded-lg text-xs bg-stone-800 border border-stone-700"
            >
              대결
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="px-3 py-2 rounded-lg text-xs bg-stone-800 border border-stone-700 flex items-center gap-1"
          >
            <LogOut className="w-3.5 h-3.5" /> 로그아웃
          </button>
        </>
      }
    >
    <div className="min-h-screen bg-[#fbfaf8] text-stone-900">

      <main ref={mainRef} className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {dataState === 'failed' && (
          <div role="alert" className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-rose-800">학생 자료를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.</p>
            <button
              type="button"
              onClick={() => {
                setDataState('loading');
                void loadDashboard();
              }}
              className="px-3 py-2 rounded-lg bg-rose-600 text-white text-sm font-semibold"
            >
              다시 불러오기
            </button>
          </div>
        )}

        {tab === 'approvals' && (
          <section className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-amber-950">
                학생 가입 요청 {loadingData ? '' : `${approvableStudents.length}건`}
              </p>
              {approvableStudents.length > 1 && (
                <button type="button" disabled={approving} onClick={() => void approveAllStudents()} className={ROW_APPROVE}>
                  <Check className="w-3.5 h-3.5" />
                  {approving ? '승인하는 중...' : `${approvableStudents.length}명 모두 승인`}
                </button>
              )}
            </div>
            {approvalError && <p className="text-sm text-rose-700">{approvalError}</p>}
            {approvableStudents.length === 0 ? (
              <p className="text-sm text-stone-600">{loadingData ? '불러오는 중입니다...' : '대기 중인 학생 가입 요청이 없습니다. 새 요청은 자동으로 나타납니다.'}</p>
            ) : (
            <div className="space-y-2">
              {approvableStudents.map((student) => (
                <div key={student.id} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-amber-100 rounded-xl px-3 py-2">
                  <p className="text-sm text-stone-800">
                    {student.schoolName} · {student.grade}학년 {student.classNum}반 {student.studentNum}번 · {student.name}
                  </p>
                  <span className="flex items-center gap-2">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                      onClick={() => approveStudentAccount(student.id)}
                    >
                      <Check className="w-3.5 h-3.5" />
                      승인
                    </button>
                    {canEditStudents && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 text-xs font-semibold"
                        onClick={() => rejectStudentAccount(student)}
                      >
                        거부
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
            )}
          </section>
        )}

        {tab === 'approvals' && canManageTeachers && (
          <section className="bg-sky-50 border border-sky-200 rounded-2xl p-4 space-y-3">
            <p className="text-sm font-semibold text-sky-950">
              교사 가입 요청 {loadingData ? '' : `${pendingTeachers.length}건`}
            </p>
            {pendingTeachers.length === 0 ? (
              <p className="text-sm text-stone-600">{loadingData ? '불러오는 중입니다...' : '대기 중인 교사 가입 요청이 없습니다.'}</p>
            ) : (
            <div className="space-y-2">
              {pendingTeachers.map((teacher) => (
                <div key={teacher.id} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-sky-100 rounded-xl px-3 py-2">
                  <p className="text-sm text-stone-800">
                    {teacher.schoolName} · {teacher.username}
                    {teacher.role === 'school_admin' ? ' · 학교 최고관리자' : ` · ${teacher.grade}학년 ${teacher.classNum}반`}
                  </p>
                  <span className="flex items-center gap-2">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                      onClick={() => approveTeacherAccount(teacher.id)}
                    >
                      <Check className="w-3.5 h-3.5" />
                      승인
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 text-xs font-semibold"
                      onClick={() => rejectTeacherAccount(teacher)}
                    >
                      거부
                    </button>
                  </span>
                </div>
              ))}
            </div>
            )}
          </section>
        )}

        {(tab === 'students' || tab === 'sessions' || tab === 'reports') && (
          <form
            className="bg-white border border-stone-200 rounded-2xl p-4 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (hasRosterFilter) setStudentSearched(true);
            }}
          >
            {(hasMyClass || tab === 'reports') && (
              <div className="flex flex-wrap items-center gap-2">
                {hasMyClass &&
                  (
                    [
                      [`우리 반 (${staffGrade}-${staffClassNum})`, filterGrade === String(staffGrade) && filterClassNum === String(staffClassNum), showMyClass],
                      ['학교 전체', !filterGrade && !filterClassNum, () => { setFilterGrade(''); setFilterClassNum(''); }],
                    ] as const
                  ).map(([label, active, apply]) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={active}
                      onClick={apply}
                      className={`px-3 py-2 rounded-lg text-sm border ${
                        active ? 'bg-stone-900 border-stone-900 text-white font-semibold' : 'bg-white border-stone-200 text-stone-600'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                {tab === 'reports' && (
                  <label className="inline-flex items-center gap-2 px-2 py-2 text-sm text-stone-700 cursor-pointer">
                    <input type="checkbox" checked={unreviewedOnly} onChange={(e) => setUnreviewedOnly(e.target.checked)} className="w-4 h-4 accent-amber-500" />
                    확인 안 한 독후감만
                  </label>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-stone-800">
                {tab === 'sessions' ? '필사 기록 조회' : tab === 'reports' ? '독후감 조회' : '학생 조회'}
              </p>
              <p className="text-xs text-stone-500">
                {loadingData
                  ? '불러오는 중'
                  : tab === 'students'
                  ? hideStudentRosterUntilSearch && !studentSearched
                    ? '조회 전'
                    : `${filteredStudents.length}명`
                  : tab === 'sessions'
                    ? `${filteredSessions.length}건`
                    : `${filteredReports.length}건`}
                {!loadingData && tab !== 'students' && (tab === 'sessions' ? sessions : reports).length >= 200 ? ' · 최근 200건 안에서 찾습니다' : ''}
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 items-end">
              {isAdmin && (
              <label className="block text-xs text-stone-500 col-span-2">
                학교명
                <SchoolNameField
                  value={filterSchool}
                  onChange={setFilterSchool}
                  schools={schools}
                  placeholder="예: 가온중"
                  variant="light"
                  inputClassName="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              )}
              <label className="block text-xs text-stone-500">
                학년
                <input
                  value={filterGrade}
                  onChange={(e) => setFilterGrade(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 2"
                  inputMode="numeric"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              <label className="block text-xs text-stone-500">
                반
                <input
                  value={filterClassNum}
                  onChange={(e) => setFilterClassNum(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 3"
                  inputMode="numeric"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              <label className="block text-xs text-stone-500">
                번호
                <input
                  value={filterStudentNum}
                  onChange={(e) => setFilterStudentNum(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 15"
                  inputMode="numeric"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              <label className="block text-xs text-stone-500 col-span-2">
                {tab === 'sessions' ? '학생 이름 또는 작품' : tab === 'reports' ? '학생 이름 또는 제목' : '학생 이름'}
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tab === 'sessions' ? '이름이나 작품명' : '이름'}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              <div className="flex flex-wrap gap-2 col-span-2">
                {tab === 'students' && hideStudentRosterUntilSearch && (
                  <button
                    type="submit"
                    disabled={!hasRosterFilter}
                    className="px-4 py-2 rounded-lg text-sm font-semibold bg-sky-700 text-white disabled:opacity-40"
                  >
                    조회
                  </button>
                )}
                <button
                  type="button"
                  disabled={!hasRosterFilter}
                  onClick={clearRosterFilters}
                  className="px-3 py-2 rounded-lg text-sm border border-stone-200 bg-stone-50 text-stone-600 disabled:opacity-40"
                >
                  조건 지우기
                </button>
              </div>
            </div>
          </form>
        )}

        {tab === 'overview' && (
          <>
            <section aria-label={`${homeLabel} 요약`}>
              <h2 className="text-sm font-semibold text-stone-700 mb-2">{homeLabel} 요약</h2>
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                <StatCard icon={<Users className="w-4 h-4" />} label="학생" value={loadingData ? null : homeStudents.length} onClick={() => goTab('students')} />
                <StatCard icon={<Keyboard className="w-4 h-4" />} label="필사 기록" value={loadingData ? null : sumOf('sessionCount')} onClick={() => goTab('sessions')} />
                <StatCard icon={<FileText className="w-4 h-4" />} label="독후감" value={loadingData ? null : sumOf('reportCount')} onClick={() => goTab('reports')} />
              </div>
            </section>
            <div className="grid lg:grid-cols-2 gap-5 items-start">
              <section className="min-w-0 bg-white border border-stone-200 rounded-2xl p-5">
                <h2 className="font-bold mb-3">확인할 일</h2>
                {loadingData ? (
                  <p className="text-sm text-stone-500">불러오는 중입니다...</p>
                ) : (
                  <ul className="divide-y divide-stone-100">
                    <TodoRow
                      label="가입 승인 대기"
                      value={approvalCount ? `${approvalCount}명` : '없음'}
                      active={approvalCount > 0}
                      onClick={() => goTab('approvals')}
                    />
                    <TodoRow
                      label="확인 안 한 독후감"
                      value={unreviewedReports.length ? `${unreviewedReports.length}건` : '없음'}
                      active={unreviewedReports.length > 0}
                      onClick={() => {
                        if (hasMyClass) showMyClass();
                        setUnreviewedOnly(true);
                        goTab('reports');
                      }}
                    />
                    {assignments
                      .filter((asg) => !hasMyClass || ((asg.grade === 0 || asg.grade === staffGrade) && (asg.classNum === 0 || asg.classNum === staffClassNum)))
                      .slice(0, 3)
                      .map((asg) => {
                        const status = assignmentStatus.get(asg.id);
                        const left = status?.missing.length || 0;
                        return (
                          <TodoRow
                            key={asg.id}
                            label={`과제: ${asg.bookTitle}${asg.dueDate ? ` (마감 ${asg.dueDate})` : ''}`}
                            value={!status?.total ? '대상 학생 없음' : left ? `미제출 ${left}명` : '모두 제출'}
                            active={left > 0}
                            onClick={() => goTab('assignments')}
                          />
                        );
                      })}
                    {assignments.length === 0 && (
                      <TodoRow label="필사 과제" value="새로 내기" onClick={() => goTab('assignments')} />
                    )}
                  </ul>
                )}
              </section>
              <section className="min-w-0 bg-white border border-stone-200 rounded-2xl p-5">
                <h2 className="font-bold mb-3">최근 필사</h2>
                {homeSessions.length === 0 ? (
                  <p className="text-sm text-stone-500">{loadingData ? '불러오는 중입니다...' : '아직 필사 기록이 없습니다.'}</p>
                ) : (
                  <ul className="divide-y divide-stone-100">
                    {homeSessions.slice(0, 5).map((session) => (
                      <li key={sessionRecordKey(session)} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0">
                          <span className="block truncate font-medium">
                            {session.studentProfile?.name} · {session.excerptTitle}
                          </span>
                          <span className="block text-xs text-stone-500">
                            {classLabel(session.studentProfile)} · {formatSessionWhen(session.timestamp)}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-stone-600">
                          {session.cpm}타 · {session.accuracy}%
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}

        {tab === 'students' && (
          <details className="bg-white border border-stone-200 rounded-2xl">
            <summary className="p-4 text-sm font-semibold text-stone-800 cursor-pointer">엑셀로 학생 아이디 한꺼번에 만들기</summary>
            <div className="px-4 pb-4 flex flex-wrap items-end gap-3">
            <div>
              <p className="text-xs text-stone-500">양식에 학년·반·번호·성명을 채운 뒤 올리면 아이디가 만들어지고 엑셀로 받아집니다. 성명이 로그인 암호입니다.</p>
            </div>
            <label className="text-xs text-stone-500">
              학년도
              <select
                value={studentExcelYear}
                onChange={(e) => setStudentExcelYear(e.target.value)}
                className="mt-1 block rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
              >
                {SCHOOL_YEAR_OPTIONS.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </label>
            {isAdmin && (
              <label className="text-xs text-stone-500">
                학교명
                <input
                  value={studentExcelSchool}
                  onChange={(e) => setStudentExcelSchool(e.target.value)}
                  placeholder="학교명"
                  className="mt-1 block rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>
            )}
            <button
              type="button"
              onClick={downloadStudentTemplate}
              className="px-3 py-2 rounded-lg text-xs border border-stone-200 bg-stone-50 hover:bg-stone-100"
            >
              양식 받기
            </button>
            <label className="px-3 py-2 rounded-lg text-xs border border-amber-300 bg-amber-50 text-amber-800 cursor-pointer flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5" />
              {uploadingStudents ? '만드는 중...' : '엑셀로 아이디 만들기'}
              <input
                type="file"
                accept=".xlsx,.xls,.csv,text/csv"
                className="hidden"
                disabled={uploadingStudents}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void uploadStudentFile(file);
                }}
              />
            </label>
            {studentExcelMessage && <p role="status" className="w-full text-sm text-stone-700 whitespace-pre-wrap">{studentExcelMessage}</p>}
            </div>
          </details>
        )}

        {tab === 'students' && (
          <AdminTable
            empty={
              loadingData
                ? '불러오는 중입니다...'
                : hideStudentRosterUntilSearch && !studentSearched
                ? `${isAdmin ? '학교명·' : ''}학년·반·번호·이름 중 하나 이상을 넣고 조회하세요.`
                : hasRosterFilter
                  ? isAdmin
                    ? '조건에 맞는 학생이 없습니다. 학교명·학년·반·번호를 확인해 주세요.'
                    : `조건에 맞는 학생이 없습니다. 선생님 계정은 ${staffSchool} 학생만 조회할 수 있습니다.`
                  : '등록된 학생이 없습니다.'
            }
            headers={[...(isAdmin ? ['학교'] : []), '학급', '이름', '상태', '필사', '독후감', '글자 수', '']}
            rows={visibleStudents.map((student) => [
              ...(isAdmin ? [student.schoolName] : []),
              `${student.grade}학년 ${student.classNum}반 ${student.studentNum}번`,
              student.name,
              student.approved === false ? '승인 대기' : '승인됨',
              String(student.sessionCount),
              String(student.reportCount),
              student.totalChars.toLocaleString(),
              <span key={student.id} className="flex items-center justify-end gap-2">
                  {canApproveStudents &&
                  student.approved === false &&
                  (staffRole !== 'teacher' ||
                    ((!staffGrade || student.grade === staffGrade) && (!staffClassNum || student.classNum === staffClassNum))) ? (
                    <button type="button" className={ROW_APPROVE} onClick={() => approveStudentAccount(student.id)}>
                      <Check className="w-3.5 h-3.5" />
                      승인
                    </button>
                  ) : null}
                  {canEditStudents ? (
                    <>
                  <button
                    type="button"
                    className={ROW_BUTTON}
                    onClick={() => openStudentEditor(student)}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    수정
                  </button>
                  <button
                    type="button"
                    className={ROW_DELETE}
                    onClick={() => {
                      if (!window.confirm(`${student.name} 학생 계정과 기록을 삭제할까요?`)) return;
                      void apiAdminDeleteStudent(student.id)
                        .then(setStudents)
                        .then(() => loadDashboard())
                        .catch((err) => window.alert(err instanceof Error ? err.message : '학생을 삭제하지 못했습니다.'));
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    삭제
                  </button>
                    </>
                  ) : null}
                </span>,
            ])}
          />
        )}

        {tab === 'sessions' && (
          <section className="space-y-3">
            {filteredSessions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="px-3 py-1.5 rounded-lg text-xs border border-stone-200 bg-white"
                  onClick={() => {
                    const keys = filteredSessions.map(sessionRecordKey).filter((key) => !key.endsWith('\t'));
                    const allOn = keys.length > 0 && keys.every((key) => selectedSessionKeys.includes(key));
                    setSelectedSessionKeys(allOn ? [] : keys);
                  }}
                >
                  {filteredSessions
                    .map(sessionRecordKey)
                    .filter((key) => !key.endsWith('\t'))
                    .every((key) => selectedSessionKeys.includes(key)) && selectedSessionKeys.length > 0
                    ? '선택 해제'
                    : '전체 선택'}
                </button>
                <button
                  type="button"
                  disabled={selectedSessionKeys.length === 0}
                  className="px-3 py-1.5 rounded-lg text-xs bg-rose-600 text-white disabled:opacity-40"
                  onClick={() => void deleteSelectedSessions()}
                >
                  선택 삭제{selectedSessionKeys.length ? ` (${selectedSessionKeys.length})` : ''}
                </button>
              </div>
            )}
            <AdminTable
              empty={loadingData ? '불러오는 중입니다...' : hasRosterFilter ? '조건에 맞는 필사 기록이 없습니다. 학생 이름이나 학년·반·번호를 바꿔 보세요.' : '필사 기록이 없습니다.'}
              headers={['선택', '일시', '학급', '학생', '작품', '평균 타수', '최고 타수', '정확도', '글자 수']}
              rows={filteredSessions.map((session) => {
                const studentId = session.studentProfile?.accountId || '';
                const key = sessionRecordKey(session);
                return [
                  <input
                    key={key}
                    type="checkbox"
                    checked={selectedSessionKeys.includes(key)}
                    disabled={!studentId}
                    onChange={() => toggleSessionSelected(key)}
                    className="w-4 h-4 accent-amber-500"
                    aria-label={`${session.studentProfile?.name || '학생'} 필사 기록 선택`}
                  />,
                  formatSessionWhen(session.timestamp),
                  classLabel(session.studentProfile),
                  session.studentProfile?.name || '-',
                  clip(session.bookTitle === session.excerptTitle ? session.bookTitle : `${session.bookTitle} · ${session.excerptTitle}`),
                  `${session.cpm}`,
                  `${session.peakCpm || session.cpm}`,
                  `${session.accuracy}%`,
                  String(session.totalChars),
                ];
              })}
            />
          </section>
        )}

        {tab === 'reports' && (
          <AdminTable
            empty={loadingData ? '불러오는 중입니다...' : hasRosterFilter || unreviewedOnly ? '조건에 맞는 독후감이 없습니다.' : '독후감이 없습니다.'}
            headers={['학급', '학생', '작품', '제목', '별점', '작성일', '확인', '']}
            rows={filteredReports.map((report) => [
              classLabel(report.studentProfile),
              report.studentProfile?.name || '-',
              clip(report.bookTitle),
              clip(report.title),
              `${report.rating}점`,
              formatSessionWhen(report.createdAt),
              report.teacherStamp ? (
                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold">
                  {report.teacherStamp}
                </span>
              ) : isReviewed(report) ? (
                '확인함'
              ) : (
                <span className="text-stone-500">확인 전</span>
              ),
              <span key={report.id} className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  className={ROW_BUTTON}
                  onClick={() => {
                    setViewingReport(report);
                    setFeedbackComment(report.teacherComment || '');
                    setFeedbackStamp(report.teacherStamp || '참 잘했어요');
                    setFeedbackMessage('');
                  }}
                >
                  <Eye className="w-3.5 h-3.5" />
                  읽고 도장
                </button>
                <button
                  type="button"
                  className={ROW_BUTTON}
                  onClick={() => {
                    setViewingReport(report);
                    window.setTimeout(() => window.print(), 250);
                  }}
                >
                  <Printer className="w-3.5 h-3.5" />
                  인쇄
                </button>
                {isAdmin ? (
                  <button
                    type="button"
                    className={ROW_DELETE}
                    onClick={() => {
                      const studentId = report.studentProfile?.accountId;
                      if (!studentId || !window.confirm('이 독후감을 삭제할까요?')) return;
                      void apiAdminDeleteReport(report.id, studentId)
                        .then(setReports)
                        .then(() => loadDashboard())
                        .catch((err) => window.alert(err instanceof Error ? err.message : '독후감을 삭제하지 못했습니다.'));
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    삭제
                  </button>
                ) : null}
              </span>,
            ])}
          />
        )}
        {tab === 'assignments' && (
          <section className="space-y-4">
            <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-stone-900">학급 필사 과제 출제</h2>
                <p className="text-xs text-stone-500 mt-0.5">
                  작품과 대상 학년·반, 마감일을 지정하면 학생 필사 화면 상단에 과제가 표시되고 제출 현황이 자동 집계됩니다.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                {isAdmin && (
                  <label className="block sm:col-span-2 lg:col-span-4">
                    <span className="text-stone-500 block mb-1">대상 학교</span>
                    <SchoolNameField
                      value={asgSchool}
                      onChange={setAsgSchool}
                      schools={schools}
                      variant="light"
                      placeholder="예: 금구중"
                      inputClassName="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-sm"
                    />
                  </label>
                )}
                <label className="block">
                  <span className="text-stone-500 block mb-1">작품 찾기</span>
                  <input
                    type="search"
                    value={bookQuery}
                    onChange={(e) => {
                      const next = e.target.value;
                      setBookQuery(next);
                      setAsgExcerptId(findBooks(next)[0]?.id || '');
                    }}
                    placeholder="제목이나 글쓴이"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 text-sm"
                  />
                </label>
                <label className="block sm:col-span-1 lg:col-span-3">
                  <span className="text-stone-500 block mb-1">과제 작품{books.length > 0 ? ` (${findBooks(bookQuery).length}편)` : ''}</span>
                  <select
                    value={asgExcerptId}
                    onChange={(e) => setAsgExcerptId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-sm"
                  >
                    {findBooks(bookQuery).map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bookTitle === b.title ? b.title : `${b.bookTitle} · ${b.title}`} · {b.author}
                      </option>
                    ))}
                    {findBooks(bookQuery).length === 0 && <option value="">{books.length ? '찾는 작품이 없습니다' : '작품을 불러오는 중...'}</option>}
                  </select>
                </label>
                <label className="block">
                  <span className="text-stone-500 block mb-1">대상 학년</span>
                  <select
                    value={asgGrade}
                    onChange={(e) => setAsgGrade(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-sm"
                  >
                    <option value="0">전 학년</option>
                    {GRADES.map((n) => <option key={n} value={n}>{n}학년</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="text-stone-500 block mb-1">대상 반</span>
                  <select
                    value={asgClassNum}
                    onChange={(e) => setAsgClassNum(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-white text-sm"
                  >
                    <option value="0">전체 반</option>
                    {CLASS_NUMS.map((n) => <option key={n} value={n}>{n}반</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="text-stone-500 block mb-1">마감일 (선택)</span>
                  <input
                    type="date"
                    value={asgDueDate}
                    onChange={(e) => setAsgDueDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-stone-200"
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="text-stone-500 block mb-1">안내 메모 (선택)</span>
                  <input
                    type="text"
                    value={asgNote}
                    onChange={(e) => setAsgNote(e.target.value)}
                    placeholder="예: 정확도 95% 이상으로 필사 후 독후감 제출"
                    className="w-full px-3 py-2 rounded-xl border border-stone-200"
                  />
                </label>
                <label className="flex items-center gap-2 pt-5">
                  <input
                    type="checkbox"
                    checked={asgRequireReport}
                    onChange={(e) => setAsgRequireReport(e.target.checked)}
                    className="rounded border-stone-300"
                  />
                  <span className="text-stone-700 font-medium">독후감 제출 포함</span>
                </label>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span role="status" className={`text-sm ${asgFailed ? 'text-rose-700' : 'text-emerald-700'}`}>{asgMessage}</span>
                <button
                  type="button"
                  onClick={() => {
                    const selected = books.find((b) => b.id === asgExcerptId);
                    const schoolName = isAdmin ? expandSchoolName(asgSchool) : staffSchool;
                    setAsgFailed(true);
                    if (!selected || !schoolName) {
                      setAsgMessage(selected ? '대상 학교를 입력해 주세요.' : '과제로 낼 작품을 골라 주세요.');
                      return;
                    }
                    setAsgMessage('');
                    void apiAdminCreateAssignment({
                      schoolName,
                      grade: Number(asgGrade || 0),
                      classNum: Number(asgClassNum || 0),
                      excerptId: selected.id,
                      bookTitle: selected.bookTitle,
                      author: selected.author,
                      dueDate: asgDueDate,
                      requireReport: asgRequireReport,
                      note: asgNote,
                    })
                      .then((next) => {
                        setAssignments(next);
                        void loadDashboard();
                        setAsgNote('');
                        setAsgFailed(false);
                        setAsgMessage('필사 과제를 등록했습니다.');
                      })
                      .catch((err) => setAsgMessage(err instanceof Error ? err.message : '과제 등록에 실패했습니다.'));
                  }}
                  className="shrink-0 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-sm font-bold"
                >
                  과제 등록
                </button>
              </div>
            </div>

            {assignments.length === 0 ? (
              <div className="bg-white border border-stone-200 rounded-2xl p-8 text-center text-sm text-stone-500">
                {loadingData ? '불러오는 중입니다...' : '등록된 필사 과제가 없습니다.'}
              </div>
            ) : (
              <div className="space-y-3">
                {assignments.map((asg) => {
                  const { total, missing } = assignmentStatus.get(asg.id) || { total: 0, missing: [] };
                  const doneCount = total - missing.length;
                  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;
                  return (
                    <div key={asg.id} className="bg-white border border-stone-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-stone-900">{asg.bookTitle}</span>
                          <span className="text-xs text-stone-500">{asg.author}</span>
                          <span className="text-xs px-2 py-0.5 rounded-full bg-stone-100 text-stone-700">
                            {asg.schoolName} {asg.grade > 0 ? `${asg.grade}학년` : '전학년'}{' '}
                            {asg.classNum > 0 ? `${asg.classNum}반` : '전체'}
                          </span>
                          {asg.dueDate && (
                            <span className="text-xs font-mono text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                              마감 {asg.dueDate}
                            </span>
                          )}
                          {asg.requireReport && (
                            <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                              독후감 필수
                            </span>
                          )}
                        </div>
                        {asg.note && <p className="text-xs text-stone-500">{asg.note}</p>}
                        <div className="flex items-center gap-2 text-xs text-stone-600 pt-1">
                          <span>제출 현황: <strong>{doneCount} / {total}명</strong> ({pct}%)</span>
                          <div className="w-28 h-1.5 bg-stone-200 rounded-full overflow-hidden">
                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                        {missing.length > 0 && (
                          <details className="text-sm pt-1">
                            <summary className="cursor-pointer text-amber-800 font-medium">미제출 {missing.length}명 보기</summary>
                            <p className="mt-1.5 text-stone-700 leading-relaxed">
                              {missing.map((student) => `${student.grade}-${student.classNum} ${student.studentNum}번 ${student.name}`).join(', ')}
                            </p>
                          </details>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm(`'${asg.bookTitle}' 과제를 삭제할까요?`)) return;
                          void apiAdminDeleteAssignment(asg.id)
                            .then(setAssignments)
                            .catch((err) => window.alert(err instanceof Error ? err.message : '과제를 삭제하지 못했습니다.'));
                        }}
                        className="self-start sm:self-center px-3 py-1.5 rounded-xl text-xs text-rose-600 border border-rose-200 hover:bg-rose-50"
                      >
                        삭제
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === 'works' && isAdmin && (
          <section className="bg-white border border-stone-200 rounded-2xl divide-y">
            <p className="p-4 text-sm text-stone-600">학교에서 선생님이 올린 작품을 텍스트 파일로 내려받을 수 있습니다.</p>
            {schoolWorks.length === 0 ? (
              <p className="p-4 text-sm text-stone-500">등록된 학교 작품이 없습니다.</p>
            ) : (
              schoolWorks.map((work) => (
                <div key={work.id} className="p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-sm">{work.title}</p>
                    <p className="text-xs text-stone-500">{work.schoolName} · {work.author} · {work.teacherUsername}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void downloadSchoolWorkFile(work.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    텍스트 저장
                  </button>
                </div>
              ))
            )}
          </section>
        )}
        {tab === 'works' && canManageWorks && (
          <section className="space-y-4">
            <form
              className="bg-white border border-stone-200 rounded-2xl p-4 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setSavingWork(true);
                setWorkMessage(null);
                const save = editingWorkId
                  ? apiUpdateSchoolWork(editingWorkId, {
                      title: workTitle,
                      author: workAuthor,
                      password: workPassword.trim() || undefined,
                      text: workText,
                    })
                  : apiCreateSchoolWork({
                      title: workTitle,
                      author: workAuthor,
                      password: workPassword,
                      text: workText,
                    });
                void save
                  .then((next) => {
                    setSchoolWorks(next);
                    setEditingWorkId(null);
                    setWorkTitle('');
                    setWorkAuthor('');
                    setWorkPassword('');
                    setWorkText('');
                    setWorkFileName('');
                    setWorkMessage(
                      editingWorkId
                        ? '학교 작품을 수정했습니다.'
                        : '학교 작품을 올렸습니다. 학생은 학교 작품 메뉴에서 암호를 입력해 필사합니다.'
                    );
                  })
                  .catch((err) => setWorkMessage(err instanceof Error ? err.message : '작품을 저장하지 못했습니다.'))
                  .finally(() => setSavingWork(false));
              }}
            >
              <p className="text-sm font-semibold text-stone-800">{editingWorkId ? '학교 작품 수정' : '학교 작품 올리기'}</p>
              <p className="text-xs text-stone-500">
                {editingWorkId
                  ? '제목·글쓴이·본문을 고친 뒤 저장하세요. 암호를 비우면 기존 암호가 유지됩니다.'
                  : '텍스트 파일을 올리거나 글을 붙여넣으세요. 학생이 열 때 쓸 암호를 반드시 정하세요.'}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input value={workTitle} onChange={(e) => setWorkTitle(e.target.value)} placeholder="작품 제목" className="rounded-lg border border-stone-200 px-3 py-2 text-sm" />
                <input value={workAuthor} onChange={(e) => setWorkAuthor(e.target.value)} placeholder="글쓴이(선택)" className="rounded-lg border border-stone-200 px-3 py-2 text-sm" />
                <input value={workPassword} onChange={(e) => setWorkPassword(e.target.value)} placeholder={editingWorkId ? '새 암호(선택)' : '작품 암호'} className="rounded-lg border border-stone-200 px-3 py-2 text-sm" />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-700 hover:bg-sky-600 text-white text-sm font-semibold cursor-pointer">
                  <Upload className="w-4 h-4" />
                  파일 선택
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setWorkFileName(file.name);
                      const reader = new FileReader();
                      reader.onload = () => setWorkText(String(reader.result || ''));
                      reader.readAsText(file, 'utf-8');
                      if (!workTitle) setWorkTitle(file.name.replace(/\.txt$/i, ''));
                    }}
                  />
                </label>
                <span className="text-xs text-stone-500">{workFileName || '텍스트(.txt) 파일을 고르거나 아래에 글을 붙여넣으세요.'}</span>
              </div>
              <textarea
                value={workText}
                onChange={(e) => setWorkText(e.target.value)}
                rows={8}
                placeholder="여기에 글을 붙여넣으세요."
                className="w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              />
              {workMessage && <p className="text-xs text-stone-600">{workMessage}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={savingWork} className="px-4 py-2 rounded-xl bg-sky-700 text-white text-sm font-semibold disabled:opacity-60">
                  {savingWork ? '저장 중...' : editingWorkId ? '수정 저장' : '작품 등록'}
                </button>
                {editingWorkId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingWorkId(null);
                      setWorkTitle('');
                      setWorkAuthor('');
                      setWorkPassword('');
                      setWorkText('');
                      setWorkFileName('');
                      setWorkMessage(null);
                    }}
                    className="px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-600"
                  >
                    수정 취소
                  </button>
                )}
              </div>
            </form>
            <div className="bg-white border border-stone-200 rounded-2xl divide-y">
              {schoolWorks.length === 0 ? (
                <p className="p-4 text-sm text-stone-500">등록된 학교 작품이 없습니다.</p>
              ) : (
                schoolWorks.map((work) => (
                  <div key={work.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-sm">{work.title}</p>
                      <p className="text-xs text-stone-500">{work.author} · {work.teacherUsername}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      {staffRole === 'school_admin' && (
                        <button
                          type="button"
                          onClick={() => void downloadSchoolWorkFile(work.id)}
                          className="inline-flex items-center gap-1 text-sky-700 text-xs font-semibold"
                        >
                          <Download className="w-3 h-3" />
                          텍스트 저장
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setWorkMessage(null);
                          void apiDownloadSchoolWork(work.id)
                            .then((data) => {
                              setEditingWorkId(work.id);
                              setWorkTitle(work.title);
                              setWorkAuthor(work.author);
                              setWorkPassword('');
                              setWorkText(data.text || '');
                              setWorkFileName('');
                              setWorkMessage('아래에서 내용을 고친 뒤 저장하세요. 암호를 비우면 기존 암호가 유지됩니다.');
                            })
                            .catch((err) => setWorkMessage(err instanceof Error ? err.message : '작품을 불러오지 못했습니다.'));
                        }}
                        className="inline-flex items-center gap-1 text-sky-700 text-xs"
                      >
                        <Pencil className="w-3 h-3" />
                        수정
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = window.prompt('새 작품 암호');
                          if (!next) return;
                          void apiUpdateSchoolWork(work.id, { password: next }).then(setSchoolWorks);
                        }}
                        className="text-sky-700 text-xs"
                      >
                        암호 변경
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm(`${work.title}을(를) 삭제할까요?`)) return;
                          void apiDeleteSchoolWork(work.id).then(setSchoolWorks);
                        }}
                        className="text-rose-600 text-xs"
                      >
                        삭제
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
        {tab === 'teachers' && canManageTeachers && (
          <section className="space-y-4">
            <form
              className="bg-white border border-stone-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
              onSubmit={(e) => {
                e.preventDefault();
                void searchTeachers();
              }}
            >
              <h2 className="sm:col-span-2 lg:col-span-6 text-sm font-bold">교사 찾기</h2>
              {isAdmin ? (
                <label className="text-xs text-stone-500 lg:col-span-2">
                  학교명
                  <SchoolNameField
                    value={teacherLookupSchool}
                    onChange={setTeacherLookupSchool}
                    schools={schools}
                    variant="light"
                    placeholder="비워도 조회됩니다"
                    inputClassName="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                  />
                </label>
              ) : (
                <p className="text-xs text-stone-500 lg:col-span-2">{staffSchool}</p>
              )}
              <label className="text-xs text-stone-500">
                아이디
                <input
                  value={teacherLookupUsername}
                  onChange={(e) => setTeacherLookupUsername(e.target.value)}
                  placeholder="아이디"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              <label className="text-xs text-stone-500">
                학년
                <input
                  value={teacherLookupGrade}
                  onChange={(e) => setTeacherLookupGrade(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 2"
                  inputMode="numeric"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              <label className="text-xs text-stone-500">
                반
                <input
                  value={teacherLookupClassNum}
                  onChange={(e) => setTeacherLookupClassNum(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="예: 3"
                  inputMode="numeric"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              </label>
              <button
                type="submit"
                disabled={lookingUpTeachers}
                className="px-3 py-2 rounded-lg bg-sky-700 text-white text-sm font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
              >
                <Search className="w-4 h-4" />
                {lookingUpTeachers ? '조회 중...' : '조회'}
              </button>
            </form>
            <form
              className="bg-white border border-stone-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
              onSubmit={(e) => {
                e.preventDefault();
                setTeacherMessage(null);
                void apiAdminCreateTeacher({
                  schoolName: isAdmin ? expandSchoolName(teacherSchool) : staffSchool,
                  username: teacherUsername.trim(),
                  password: teacherPassword,
                  grade: Number(teacherGrade),
                  classNum: Number(teacherClassNum),
                  schoolAdmin: isAdmin && teacherIsSchoolAdmin,
                })
                  .then(async (result) => {
                    setTeacherMessage(result.message || '교사 계정을 만들었습니다.');
                    if (result.success) {
                      setTeacherSchool('');
                      setTeacherUsername('');
                      setTeacherPassword('');
                      setTeacherGrade('1');
                      setTeacherClassNum('1');
                      setTeacherIsSchoolAdmin(false);
                      setSchools(await apiListSchools());
                      if (teacherSearched) await searchTeachers();
                    }
                  })
                  .catch((err) => {
                    setTeacherMessage(err instanceof Error ? err.message : '교사 계정을 만들지 못했습니다.');
                  });
              }}
            >
              <h2 className="sm:col-span-2 lg:col-span-6 text-sm font-bold">새 교사 계정 만들기</h2>
              <label className="text-xs text-stone-500 lg:col-span-2">
                학교명
                {isAdmin ? (
                <SchoolNameField
                  value={teacherSchool}
                  onChange={setTeacherSchool}
                  schools={schools}
                  variant="light"
                  placeholder="예: 금구중"
                  inputClassName="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
                ) : (
                  <input
                    value={staffSchool}
                    readOnly
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-stone-50"
                  />
                )}
              </label>
              <label className="text-xs text-stone-500">
                교사 아이디
                <input
                  value={teacherUsername}
                  onChange={(e) => setTeacherUsername(e.target.value)}
                  placeholder="예: geumgu1"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs text-stone-500">
                비밀번호
                <input
                  type="password"
                  value={teacherPassword}
                  onChange={(e) => setTeacherPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs text-stone-500">
                학년
                <input
                  type="number"
                  min={1}
                  max={6}
                  disabled={teacherIsSchoolAdmin}
                  value={teacherIsSchoolAdmin ? '' : teacherGrade}
                  onChange={(e) => setTeacherGrade(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm disabled:bg-stone-50"
                />
              </label>
              <label className="text-xs text-stone-500">
                반
                <input
                  type="number"
                  min={1}
                  max={20}
                  disabled={teacherIsSchoolAdmin}
                  value={teacherIsSchoolAdmin ? '' : teacherClassNum}
                  onChange={(e) => setTeacherClassNum(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm disabled:bg-stone-50"
                />
              </label>
              {isAdmin && (
              <label className="text-xs text-stone-500 flex items-center gap-2 lg:col-span-2 py-2">
                <input
                  type="checkbox"
                  checked={teacherIsSchoolAdmin}
                  onChange={(e) => setTeacherIsSchoolAdmin(e.target.checked)}
                />
                학교 최고관리자 (학년·반 없이 학교 전체 학생 수정)
              </label>
              )}
              <button type="submit" className="rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 font-semibold text-sm py-2">
                계정 만들기
              </button>
              {teacherMessage && <p className="sm:col-span-2 lg:col-span-6 text-sm text-stone-600 whitespace-pre-wrap">{teacherMessage}</p>}
            </form>

            {isAdmin && (
            <div className="bg-white border border-stone-200 rounded-2xl p-4 flex flex-wrap items-center gap-3">
              <p className="text-sm text-stone-600">엑셀/CSV로 여러 교사 계정을 한 번에 만들 수 있습니다.</p>
              <button
                type="button"
                onClick={downloadTeacherTemplate}
                className="px-3 py-1.5 rounded-lg text-xs border border-stone-200 bg-stone-50 hover:bg-stone-100"
              >
                양식 받기
              </button>
              <label className="px-3 py-1.5 rounded-lg text-xs border border-amber-300 bg-amber-50 text-amber-800 cursor-pointer flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                {uploadingTeachers ? '등록 중...' : '엑셀 업로드'}
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,text/csv"
                  className="hidden"
                  disabled={uploadingTeachers}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void uploadTeacherFile(file);
                  }}
                />
              </label>
              <p className="text-xs text-stone-400">열: 학교명, 아이디, 비밀번호, 학년, 반, 구분(담임교사/학교최고관리자)</p>
            </div>
            )}

            <AdminTable
              empty={teacherSearched ? '조건에 맞는 담임교사가 없습니다.' : '조회하면 가입 신청을 포함한 담임교사 목록이 나옵니다. 학교명은 비워도 됩니다.'}
              headers={['학교', '아이디', '역할', '학급', '상태', '최근 로그인', '']}
              rows={teachers.map((teacher) => [
                teacher.schoolName,
                teacher.username,
                teacher.role === 'school_admin' ? '학교 최고관리자' : '담임교사',
                teacher.role === 'school_admin' ? '학교 전체' : `${teacher.grade}학년 ${teacher.classNum}반`,
                teacher.approved === false ? '승인 대기' : '승인됨',
                new Date(teacher.lastLoginAt).toLocaleString('ko-KR'),
                <div key={teacher.id} className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    className={ROW_BUTTON}
                    onClick={() => openTeacherEditor(teacher)}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    수정
                  </button>
                  {canManageTeachers &&
                  teacher.approved === false &&
                  (isAdmin || sameSchool(teacher.schoolName, staffSchool)) && (
                    <button
                      type="button"
                      className={ROW_APPROVE}
                      onClick={() => approveTeacherAccount(teacher.id)}
                    >
                      <Check className="w-3.5 h-3.5" />
                      승인
                    </button>
                  )}
                  {isAdmin && (
                  <button
                    type="button"
                    className={ROW_DELETE}
                    onClick={() => {
                      if (!window.confirm(`${teacher.username} 계정을 삭제할까요?`)) return;
                      void apiAdminDeleteTeacher(teacher.id)
                        .then(() => searchTeachers())
                        .catch((err) => window.alert(err instanceof Error ? err.message : '교사 계정을 삭제하지 못했습니다.'));
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    삭제
                  </button>
                  )}
                </div>,
              ])}
            />
          </section>
        )}
      </main>

      {viewingReport && (
        <div
          id="modal-backdrop-overlay"
          className="fixed inset-0 z-[70] bg-stone-950/70 flex items-start justify-center p-3 sm:p-6 overflow-y-auto print-clip-reset"
        >
          <div className="w-full max-w-4xl my-4">
            <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-white">
                  {viewingReport.studentProfile?.name || '학생'} · {viewingReport.bookTitle}
                </p>
                <p className="text-xs text-stone-300">
                  {classLabel(viewingReport.studentProfile)} · {formatSessionWhen(viewingReport.createdAt)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="px-3 py-2 rounded-xl text-xs font-semibold bg-white text-stone-950 flex items-center gap-1.5"
                  onClick={() => window.print()}
                >
                  <Printer className="w-4 h-4" />
                  인쇄 / PDF 저장
                </button>
                <button
                  type="button"
                  className="px-3 py-2 rounded-xl text-xs bg-stone-800 text-stone-100 border border-stone-600"
                  onClick={() => setViewingReport(null)}
                >
                  닫기
                </button>
              </div>
            </div>
            <div className="no-print mb-3 bg-stone-900/95 border border-stone-700 rounded-2xl p-3.5 text-stone-100 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-300">지도교사 확인 도장 & 한 줄 피드백</span>
                <div className="flex flex-wrap gap-1.5">
                  {['참 잘했어요', '깊이 있는 감상', '성실한 필사', '최우수'].map((stamp) => (
                    <button
                      key={stamp}
                      type="button"
                      onClick={() => setFeedbackStamp(stamp)}
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                        feedbackStamp === stamp
                          ? 'bg-rose-600 border-rose-400 text-white'
                          : 'bg-stone-800 border-stone-700 text-stone-300 hover:border-stone-500'
                      }`}
                    >
                      {stamp}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={feedbackComment}
                  onChange={(e) => setFeedbackComment(e.target.value)}
                  placeholder="학생에게 남길 격려 한 줄을 입력하세요 (A4 인쇄 용지에도 함께 출력됩니다)"
                  className="flex-1 px-3 py-2 rounded-xl bg-stone-800 border border-stone-700 text-xs text-stone-100 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={savingFeedback}
                  onClick={() => {
                    setSavingFeedback(true);
                    void apiAdminSaveReportFeedback(viewingReport.id, {
                      teacherComment: feedbackComment,
                      teacherStamp: feedbackStamp,
                    })
                      .then((nextReports) => {
                        setReports(nextReports);
                        const updated = nextReports.find((r) => r.id === viewingReport.id);
                        if (updated) setViewingReport(updated);
                        setFeedbackMessage('저장했습니다. 학생 화면에도 표시됩니다.');
                      })
                      .catch((err) => setFeedbackMessage(err instanceof Error ? err.message : '저장하지 못했습니다. 다시 눌러 주세요.'))
                      .finally(() => setSavingFeedback(false));
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-bold disabled:opacity-50 shrink-0"
                >
                  {savingFeedback ? '저장 중...' : '도장·피드백 저장'}
                </button>
              </div>
              {feedbackMessage && <p role="status" className="text-sm text-amber-200">{feedbackMessage}</p>}
            </div>

            <div className="print-preview-stage bg-[#c4bfb6] p-4 sm:p-8 rounded-2xl flex justify-center">
              <div className="w-full max-w-[210mm] min-h-[297mm] bg-white shadow-[0_12px_40px_rgba(0,0,0,0.28)]">
                <BookReportPrintSheet report={viewingReport} />
              </div>
            </div>
          </div>
          {createPortal(
            <div className="print-paper-stage print-only-sheet">
              <div className="print-paper-page">
                <BookReportPrintSheet report={viewingReport} />
              </div>
            </div>,
            document.body
          )}
        </div>
      )}

      {editingStudent && (
        <div className="fixed inset-0 z-40 bg-stone-950/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
            <h2 className="font-semibold">학생 정보 수정</h2>
            <p className="text-xs text-stone-500">성명은 로그인 암호와 같습니다.</p>
            <label className="block text-xs text-stone-500">
              학년도
              <select
                value={editSchoolYear}
                onChange={(e) => setEditSchoolYear(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
              >
                {SCHOOL_YEAR_OPTIONS.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-stone-500">
              학교명
              <SchoolNameField
                value={editSchoolName}
                onChange={setEditSchoolName}
                schools={schools}
                variant="light"
                placeholder="예: 금구중"
                inputClassName="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
              />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs text-stone-500">
                학년
                <input
                  type="number"
                  min={1}
                  value={editGrade}
                  onChange={(e) => setEditGrade(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs text-stone-500">
                반
                <input
                  type="number"
                  min={1}
                  value={editClassNum}
                  onChange={(e) => setEditClassNum(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="text-xs text-stone-500">
                번호
                <input
                  type="number"
                  min={1}
                  value={editStudentNum}
                  onChange={(e) => setEditStudentNum(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>
            </div>
            <label className="block text-xs text-stone-500">
              성명 (로그인 암호)
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              />
            </label>
            {editMessage && <p className="text-sm text-rose-600">{editMessage}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg text-sm border border-stone-200"
                onClick={() => setEditingStudent(null)}
              >
                취소
              </button>
              <button
                type="button"
                disabled={savingStudent}
                className="px-3 py-1.5 rounded-lg text-sm bg-amber-500 hover:bg-amber-400 text-stone-950 font-semibold disabled:opacity-60"
                onClick={() => void saveStudentEditor()}
              >
                {savingStudent ? '저장 중...' : '저장'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingTeacher && (
        <div className="fixed inset-0 z-40 bg-stone-950/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
            <h2 className="font-semibold">교사 정보 수정</h2>
            <p className="text-xs text-stone-500">비밀번호를 비워두면 기존 비밀번호를 유지합니다.</p>
            <label className="block text-xs text-stone-500">
              학교명
              {isAdmin ? (
                <SchoolNameField
                  value={editTeacherSchool}
                  onChange={setEditTeacherSchool}
                  schools={schools}
                  variant="light"
                  inputClassName="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-white"
                />
              ) : (
                <input
                  value={editTeacherSchool}
                  readOnly
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm bg-stone-50"
                />
              )}
            </label>
            <label className="block text-xs text-stone-500">
              아이디
              <input
                value={editTeacherUsername}
                onChange={(e) => setEditTeacherUsername(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs text-stone-500">
              새 비밀번호
              <input
                type="password"
                value={editTeacherPassword}
                onChange={(e) => setEditTeacherPassword(e.target.value)}
                placeholder="8자 이상, 변경 시에만 입력"
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              />
            </label>
            {!(isAdmin && editTeacherSchoolAdmin) && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-stone-500">
                  학년
                  <input
                    type="number"
                    min={1}
                    value={editTeacherGrade}
                    onChange={(e) => setEditTeacherGrade(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="text-xs text-stone-500">
                  반
                  <input
                    type="number"
                    min={1}
                    value={editTeacherClassNum}
                    onChange={(e) => setEditTeacherClassNum(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>
            )}
            {isAdmin && (
              <label className="text-xs text-stone-500 flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  checked={editTeacherSchoolAdmin}
                  onChange={(e) => setEditTeacherSchoolAdmin(e.target.checked)}
                />
                학교 최고관리자
              </label>
            )}
            {editTeacherMessage && <p className="text-sm text-rose-600">{editTeacherMessage}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                className="px-3 py-1.5 rounded-lg text-sm border border-stone-200"
                onClick={() => setEditingTeacher(null)}
              >
                취소
              </button>
              <button
                type="button"
                disabled={savingTeacher}
                className="px-3 py-1.5 rounded-lg text-sm bg-amber-500 hover:bg-amber-400 text-stone-950 font-semibold disabled:opacity-60"
                onClick={() => void saveTeacherEditor()}
              >
                {savingTeacher ? '저장 중...' : '저장'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </StaffShell>
  );
};

function StaffShell({
  title,
  subtitle,
  onBack,
  onOpenSchoolWorks,
  onOpenRace,
  nav,
  dark,
  bar,
  children,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  onOpenSchoolWorks?: () => void;
  onOpenRace?: () => void;
  nav?: { items: NavItem[]; current: AdminTab; onSelect: (tab: AdminTab) => void };
  dark?: boolean;
  bar?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={`min-h-full ${dark ? 'bg-stone-950 text-stone-100' : 'bg-[#fbfaf8] text-stone-900'}`}>
      {bar ? (
        <header className="fixed top-0 left-0 right-0 z-[60] h-16 bg-stone-900 text-stone-100 border-b border-stone-800">
          <div className="h-full md:pl-56 px-4 sm:px-6 flex items-center justify-end gap-2">
            <h1 className="mr-auto md:pl-6 min-w-0 truncate font-bold">{title}</h1>
            {bar}
          </div>
        </header>
      ) : null}
      <aside
        className={`hidden md:flex fixed left-0 inset-y-0 z-50 w-56 bg-stone-900 text-stone-100 border-r border-stone-800 flex-col shadow-xl ${
          bar ? 'pt-16' : ''
        }`}
      >
        <div className="px-4 pt-5 pb-4 border-b border-stone-800">
          <button type="button" onClick={onBack} className="text-left group w-full">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-300 group-hover:scale-105 transition-transform">
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <p className="font-batang text-base font-bold tracking-tight">문학 타자연습</p>
                <p className="text-xs text-amber-300">공개명작</p>
              </div>
            </div>
          </button>
          {subtitle && <p className="mt-3 text-xs text-stone-400 leading-relaxed">{subtitle}</p>}
        </div>
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {nav ? (
            nav.items.map(({ id, label, icon: Icon, count }) => (
              <button
                key={id}
                type="button"
                aria-current={nav.current === id ? 'page' : undefined}
                onClick={() => nav.onSelect(id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm text-left ${
                  nav.current === id ? 'bg-amber-500 text-stone-950 font-semibold' : 'font-medium text-stone-300 hover:text-stone-100 hover:bg-stone-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="flex-1">{label}</span>
                {Boolean(count) && <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-xs font-bold">{count}</span>}
              </button>
            ))
          ) : (
            <div className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold bg-amber-500 text-stone-950">
              <Lock className="w-4 h-4" />
              {title}
            </div>
          )}
          <p className="pt-4 pb-1 px-3 text-xs text-stone-500">학생 화면으로 이동</p>
          {(
            [
              ['학생 화면', ArrowLeft, onBack],
              ['학교 작품 필사', KeyRound, onOpenSchoolWorks],
              ['실시간 대결', Swords, onOpenRace],
            ] as const
          ).map(
            ([label, Icon, open]) =>
              open && (
                <button
                  key={label}
                  type="button"
                  onClick={open}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium text-stone-300 hover:text-stone-100 hover:bg-stone-800"
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              )
          )}
        </nav>
      </aside>
      <div className={`${bar ? 'pt-16' : ''} md:pl-56 min-h-full`}>
        {nav && (
          <nav aria-label="교사 메뉴" className="md:hidden sticky top-16 z-40 bg-[#fbfaf8] border-b border-stone-200 flex gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none]">
            {nav.items.map(({ id, label, count }) => (
              <button
                key={id}
                type="button"
                aria-current={nav.current === id ? 'page' : undefined}
                onClick={(event) => {
                  event.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest' });
                  nav.onSelect(id);
                }}
                className={`shrink-0 px-3 py-2 rounded-xl text-sm border ${
                  nav.current === id ? 'bg-amber-500 text-stone-950 border-amber-500 font-semibold' : 'bg-white text-stone-600 border-stone-200'
                }`}
              >
                {label}
                {Boolean(count) && <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-xs font-bold">{count}</span>}
              </button>
            ))}
          </nav>
        )}
        {children}
        <p className={`text-center text-xs py-6 ${dark ? 'text-stone-500' : 'text-stone-400'}`}>© jiseok</p>
      </div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="bg-white border border-stone-200 rounded-2xl p-3 sm:p-4 flex items-center gap-3 text-left hover:border-amber-300 hover:shadow-sm transition-all"
    >
      <div className="hidden sm:flex w-10 h-10 rounded-xl bg-amber-50 text-amber-700 items-center justify-center">{icon}</div>
      <div>
        <p className="text-xs text-stone-500">{label}</p>
        {value === null ? (
          <p className="my-1 h-6 w-12 rounded bg-stone-200 animate-pulse" aria-label="불러오는 중" />
        ) : (
          <p className="text-2xl font-bold tabular-nums">{value.toLocaleString()}</p>
        )}
      </div>
    </button>
  );
}

function TodoRow({ label, value, active, onClick }: { key?: React.Key; label: string; value: string; active?: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="w-full py-3 flex items-center gap-3 text-left text-sm hover:text-amber-800">
        <span className="flex-1 min-w-0 truncate">{label}</span>
        <span className={`shrink-0 ${active ? 'px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold' : 'text-stone-500'}`}>{value}</span>
        <ChevronRight className="w-4 h-4 shrink-0 text-stone-400" />
      </button>
    </li>
  );
}

function AdminTable({
  headers,
  rows,
  empty,
}: {
  headers: string[];
  rows: Array<Array<React.ReactNode>>;
  empty: string;
}) {
  if (rows.length === 0) {
    return <div className="bg-white border border-stone-200 rounded-2xl p-8 text-center text-stone-500">{empty}</div>;
  }
  return (
    <div className="bg-white border border-stone-200 rounded-2xl overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-stone-50 text-stone-500 text-left">
          <tr>
            {headers.map((header) => (
              <th key={header || 'action'} className="px-4 py-3 font-medium whitespace-nowrap">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-stone-100">
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className={`px-4 py-3 whitespace-nowrap ${headers[cellIndex] === '' ? 'md:sticky md:right-0 bg-white' : ''}`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
