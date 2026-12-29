import React, { useState, useEffect } from 'react';
import { X, Check, AlertCircle, LogIn, UserPlus, LogOut } from 'lucide-react';
import { StudentAccount } from '../types';
import { apiListSchools, apiLoginStudent, apiRegisterStudent } from '../utils/dbClient';
import { expandSchoolName } from '../utils/schoolName';
import { getStoredStudentProfile } from '../utils/storage';
import { SchoolNameField } from './SchoolNameField';

interface StudentAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentAccount: StudentAccount | null;
  onLoginSuccess: (account: StudentAccount) => void;
  onLogout: () => void;
  initialMode?: 'login' | 'register';
}

const SCHOOL_YEAR_OPTIONS = ['2026학년도', '2027학년도', '2028학년도', '2029학년도', '2030학년도'];
// 휴대폰에서 16px보다 작으면 입력할 때 화면이 확대됩니다.
const FIELD =
  'w-full px-3 py-2.5 rounded-xl bg-stone-950 border border-stone-600 text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-amber-400 text-base sm:text-sm';
const LABEL = 'block text-sm font-medium text-stone-200 mb-1';

export const StudentAuthModal: React.FC<StudentAuthModalProps> = ({
  isOpen,
  onClose,
  currentAccount,
  onLoginSuccess,
  onLogout,
  initialMode = 'login',
}) => {
  const [activeTab, setActiveTab] = useState<'login' | 'register'>(initialMode);
  const [schoolYear, setSchoolYear] = useState('2026학년도');
  const [schoolName, setSchoolName] = useState('');
  const [grade, setGrade] = useState('');
  const [classNum, setClassNum] = useState('');
  const [studentNum, setStudentNum] = useState('');
  const [name, setName] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [registeredSchools, setRegisteredSchools] = useState<string[]>([]);

  const switchTab = (tab: 'login' | 'register') => {
    setActiveTab(tab);
    setError(null);
    setSuccessMessage(null);
  };

  useEffect(() => {
    if (!isOpen) return;
    switchTab(initialMode);
    setSubmitting(false);
    void apiListSchools().then(setRegisteredSchools);
    // 같은 기기에서 다시 로그인할 때 학교와 반은 채워 두고, 번호와 이름(암호)은 비워 둡니다.
    const last = getStoredStudentProfile();
    setSchoolYear(last.schoolYear || '2026학년도');
    setSchoolName(last.schoolName);
    setGrade(last.schoolName ? String(last.grade || '') : '');
    setClassNum(last.schoolName ? String(last.classNum || '') : '');
    setStudentNum('');
    setName('');
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isLogin = activeTab === 'login';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSuccessMessage(null);

    const payload = {
      schoolYear,
      schoolName: expandSchoolName(schoolName),
      grade: Number(grade),
      classNum: Number(classNum),
      studentNum: Number(studentNum),
      name: name.trim(),
    };
    if (payload.schoolName !== schoolName) setSchoolName(payload.schoolName);

    if (!payload.schoolName) return setError('학교 이름을 입력해 주세요.');
    if (payload.grade < 1 || payload.grade > 6) return setError('학년은 1~6 사이로 입력해 주세요.');
    if (payload.classNum < 1 || payload.classNum > 30) return setError('반은 1~30 사이로 입력해 주세요.');
    if (payload.studentNum < 1 || payload.studentNum > 60) return setError('번호는 1~60 사이로 입력해 주세요.');
    if (!payload.name) return setError('이름을 입력해 주세요.');

    setSubmitting(true);
    try {
      if (isLogin) {
        const res = await apiLoginStudent(payload);
        if (!res.success || !res.account) return setError(res.message);
        onLoginSuccess(res.account);
        onClose();
      } else {
        const res = await apiRegisterStudent(payload);
        if (!res.success) return setError(res.message);
        setActiveTab('login');
        setSuccessMessage(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  const numberFields = [
    { label: '학년', value: grade, set: setGrade, placeholder: '2', max: 1 },
    { label: '반', value: classNum, set: setClassNum, placeholder: '3', max: 2 },
    { label: '번호', value: studentNum, set: setStudentNum, placeholder: '15', max: 2 },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-stone-950/80 backdrop-blur-sm overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="student-auth-title"
        className="bg-stone-900 border border-stone-700 rounded-3xl max-w-md w-full p-5 sm:p-7 shadow-2xl text-stone-100 my-auto"
      >
        <div className="flex items-center justify-between">
          <h2 id="student-auth-title" className="text-xl font-bold">
            {isLogin ? '학생 로그인' : '학생 회원가입'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="p-2 -mr-2 rounded-lg text-stone-300 hover:text-white hover:bg-stone-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {currentAccount && (
          <div className="mt-3 p-3 rounded-2xl bg-stone-800 flex items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">
              <strong>{currentAccount.name}</strong> 학생으로 로그인되어 있습니다.
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-stone-600 text-stone-200 hover:text-white"
            >
              <LogOut className="w-4 h-4" />
              로그아웃
            </button>
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 p-1 rounded-2xl bg-stone-950 text-sm font-semibold">
          {(['login', 'register'] as const).map((tab) => (
            <button
              key={tab}
              id={`tab-student-${tab}`}
              type="button"
              aria-pressed={activeTab === tab}
              onClick={() => switchTab(tab)}
              className={`py-2.5 rounded-xl ${
                activeTab === tab ? 'bg-amber-500 text-stone-950 font-bold' : 'text-stone-300 hover:text-white'
              }`}
            >
              {tab === 'login' ? '로그인' : '처음이에요 (가입)'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_9rem] gap-3">
            <label className="block">
              <span className={LABEL}>학교</span>
              <SchoolNameField
                value={schoolName}
                onChange={setSchoolName}
                schools={registeredSchools}
                placeholder="예: 가온중"
                inputClassName={FIELD}
              />
            </label>
            <label className="block">
              <span className={LABEL}>학년도</span>
              <select value={schoolYear} onChange={(e) => setSchoolYear(e.target.value)} className={FIELD}>
                {SCHOOL_YEAR_OPTIONS.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {numberFields.map((field) => (
              <label key={field.label} className="block">
                <span className={LABEL}>{field.label}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={field.max}
                  value={field.value}
                  onChange={(e) => field.set(e.target.value.replace(/\D/g, ''))}
                  placeholder={field.placeholder}
                  className={FIELD}
                />
              </label>
            ))}
          </div>

          <label className="block">
            <span className={LABEL}>이름</span>
            <input
              type="text"
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 김지민"
              className={FIELD}
            />
            <span className="mt-1.5 block text-sm text-stone-300">
              {isLogin
                ? '따로 만든 비밀번호는 없습니다. 가입할 때 쓴 이름을 그대로 입력하세요.'
                : '이름이 로그인 암호가 됩니다. 가입을 신청하면 선생님이 승인한 뒤 로그인할 수 있습니다.'}
            </span>
          </label>

          {error && (
            <p role="alert" className="p-3 rounded-xl bg-rose-500/15 text-rose-200 text-sm flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              {error}
            </p>
          )}
          {successMessage && (
            <p role="status" className="p-3 rounded-xl bg-emerald-500/15 text-emerald-200 text-sm flex items-start gap-2">
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
              {successMessage}
            </p>
          )}

          <button
            id={isLogin ? 'btn-student-submit-login' : 'btn-student-submit-register'}
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold text-base flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {isLogin ? <LogIn className="w-5 h-5" /> : <UserPlus className="w-5 h-5" />}
            {submitting ? '확인하는 중...' : isLogin ? '로그인' : '가입 신청하기'}
          </button>
        </form>
      </div>
    </div>
  );
};
