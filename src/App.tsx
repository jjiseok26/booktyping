import React, { lazy, Suspense, useState, useEffect } from 'react';
import { Header } from './components/Header';
import { TypingArea } from './components/TypingArea';
import { StudentProfileModal } from './components/StudentProfileModal';
import { StudentAuthModal } from './components/StudentAuthModal';
import { BookExcerpt, TypingSettings, TypingSessionResult, StudentProfile, BookReport, StudentAccount, ClassAssignment } from './types';
import { FIRST_BOOK, isWorkCompleted, loadBooks } from './data/firstBook';
import {
  getStoredHistory,
  saveTypingResult,
  clearHistoryStorage,
  getStoredSettings,
  saveStoredSettings,
  getStoredStudentProfile,
  saveStoredStudentProfile,
  getStoredBookReports,
  getCurrentStudentAccount,
  setCurrentStudentAccount,
  getStoredStaffBrowse,
  setStoredStaffBrowse,
  buildWeaknessExcerpt,
  collectMistypedLetters,
  type StaffBrowseState,
} from './utils/storage';
import {
  apiAdminReports,
  apiAdminSessions,
  apiClearSessions,
  apiDeleteSession,
  apiListReports,
  apiListSessions,
  apiListStudentAssignments,
  apiSaveSession,
  getAdminToken,
  setStudentToken,
} from './utils/dbClient';
import { BookOpen, ShieldCheck } from 'lucide-react';

// 첫 화면(타자 필사)에 필요 없는 화면은 열 때 받습니다.
const BookSelector = lazy(() => import('./components/BookSelector').then((m) => ({ default: m.BookSelector })));
const Dashboard = lazy(() => import('./components/Dashboard').then((m) => ({ default: m.Dashboard })));
const ClassLeaderboard = lazy(() => import('./components/ClassLeaderboard').then((m) => ({ default: m.ClassLeaderboard })));
const BookReportsView = lazy(() => import('./components/BookReportsView').then((m) => ({ default: m.BookReportsView })));
const BookReportModal = lazy(() => import('./components/BookReportModal').then((m) => ({ default: m.BookReportModal })));
const SchoolWorksView = lazy(() => import('./components/SchoolWorksView').then((m) => ({ default: m.SchoolWorksView })));
const RaceView = lazy(() => import('./components/RaceView').then((m) => ({ default: m.RaceView })));
const AdminView = lazy(() => import('./components/AdminView').then((m) => ({ default: m.AdminView })));

const viewLoading = <p className="py-24 text-center text-sm text-stone-500">화면을 불러오는 중...</p>;

export default function App() {
  const [currentView, setCurrentView] = useState<
    'typing' | 'books' | 'school-books' | 'race' | 'dashboard' | 'leaderboard' | 'reports' | 'admin'
  >(
    window.location.hash === '#admin' || window.location.hash === '#teacher' ? 'admin' : 'typing'
  );
  const [staffLoginMode, setStaffLoginMode] = useState<'admin' | 'teacher'>(
    window.location.hash === '#teacher' ? 'teacher' : 'admin'
  );
  const [staffBrowse, setStaffBrowse] = useState<StaffBrowseState | null>(null);

  useEffect(() => {
    const applyHash = () => {
      const hash = window.location.hash;
      if (hash === '#teacher') {
        setStaffLoginMode('teacher');
        setCurrentView('admin');
      } else if (hash === '#admin') {
        setStaffLoginMode('admin');
        setCurrentView('admin');
      }
    };
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, []);

  useEffect(() => {
    const block = (event: Event) => event.preventDefault();
    const events: Array<keyof DocumentEventMap> = ['copy', 'cut', 'paste', 'drop', 'dragstart', 'contextmenu'];
    for (const name of events) {
      document.addEventListener(name, block);
    }
    return () => {
      for (const name of events) {
        document.removeEventListener(name, block);
      }
    };
  }, []);
  const [selectedBook, setSelectedBook] = useState<BookExcerpt>(FIRST_BOOK);
  const [books, setBooks] = useState<BookExcerpt[]>([FIRST_BOOK]);
  useEffect(() => {
    // 교사 화면에서는 큰 작품 파일을 받지 않아 로그인과 자료 조회가 먼저 끝납니다.
    if (currentView === 'admin' || books.length > 1) return;
    void loadBooks().then(setBooks).catch(() => undefined);
  }, [currentView, books.length]);
  const [history, setHistory] = useState<TypingSessionResult[]>([]);
  const [settings, setSettings] = useState<TypingSettings>(getStoredSettings());
  const [studentProfile, setStudentProfile] = useState<StudentProfile>(getStoredStudentProfile());
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  // Student Account Authentication State (학교명/학년도/학년/반/번호/성명)
  const [currentAccount, setCurrentAccount] = useState<StudentAccount | null>(getCurrentStudentAccount());
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register'>('login');

  // Book Reports State
  const [reports, setReports] = useState<BookReport[]>([]);
  const [assignments, setAssignments] = useState<ClassAssignment[]>([]);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [reportModalData, setReportModalData] = useState<{
    book?: BookExcerpt;
    typingResult?: TypingSessionResult;
    initialReport?: BookReport;
  }>({});

  // Load history, profile, account & reports on initial render
  useEffect(() => {
    const acc = getCurrentStudentAccount();
    setSettings(getStoredSettings());
    setCurrentAccount(acc);
    const hash = window.location.hash;
    const savedStaff = getAdminToken() ? getStoredStaffBrowse() : null;
    if (savedStaff) {
      const profile: StudentProfile = {
        schoolYear: savedStaff.schoolYear || '2026학년도',
        schoolName: savedStaff.schoolName,
        grade: savedStaff.grade > 0 ? savedStaff.grade : 1,
        classNum: savedStaff.classNum > 0 ? savedStaff.classNum : 0,
        studentNum: 0,
        name: `${savedStaff.username} 선생님`,
      };
      setStaffBrowse(savedStaff);
      setStudentProfile(profile);
      if (hash !== '#admin' && hash !== '#teacher') {
        setCurrentView(savedStaff.view || 'leaderboard');
      }
      void Promise.all([apiAdminSessions(), apiAdminReports()])
        .then(([sessions, classReports]) => {
          setHistory(sessions);
          setReports(classReports);
        })
        .catch(() => {
          setHistory([]);
          setReports([]);
        });
      return;
    }
    if (acc) {
      const synchedProfile: StudentProfile = {
        schoolYear: acc.schoolYear,
        schoolName: acc.schoolName,
        grade: acc.grade,
        classNum: acc.classNum,
        studentNum: acc.studentNum,
        name: acc.name,
        accountId: acc.id,
      };
      setStudentProfile(synchedProfile);
      saveStoredStudentProfile(synchedProfile);
      void Promise.all([apiListSessions(acc.id), apiListReports(acc.id)])
        .then(([sessions, dbReports]) => {
          setHistory(sessions);
          setReports(dbReports);
        })
        .catch(() => {
          setHistory(getStoredHistory());
          setReports(getStoredBookReports());
        });
    } else {
      setStudentProfile(getStoredStudentProfile());
      setHistory(getStoredHistory());
      setReports(getStoredBookReports());
    }
  }, []);

  useEffect(() => {
    if (!staffBrowse || currentView === 'admin') return;
    setStoredStaffBrowse({
      ...staffBrowse,
      schoolYear: studentProfile.schoolYear,
      view: currentView,
    });
  }, [staffBrowse, currentView, studentProfile.schoolYear]);

  const handleSelectBook = (book: BookExcerpt) => {
    setSelectedBook(book);
    setCurrentView('typing');
  };

  useEffect(() => {
    if (!studentProfile.schoolName || staffBrowse) {
      setAssignments([]);
      return;
    }
    let cancelled = false;
    void apiListStudentAssignments({
      schoolName: studentProfile.schoolName,
      grade: studentProfile.grade,
      classNum: studentProfile.classNum,
    })
      .then((list) => {
        if (!cancelled) setAssignments(list);
      })
      .catch(() => {
        if (!cancelled) setAssignments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [studentProfile.schoolName, studentProfile.grade, studentProfile.classNum, staffBrowse]);

  const handleStartWeaknessPractice = async (mistypes?: Record<string, number>) => {
    const source = mistypes && Object.keys(mistypes).length > 0 ? mistypes : collectMistypedLetters(history);
    const drill = buildWeaknessExcerpt(source, await loadBooks());
    if (!drill) {
      window.alert('복습할 오타 기록이 아직 없습니다. 작품을 필사한 뒤 이용해 주세요.');
      return;
    }
    handleSelectBook(drill);
  };

  const handleSaveSession = (result: TypingSessionResult) => {
    if (staffBrowse) return Promise.resolve();
    const sessionWithProfile: TypingSessionResult = {
      ...result,
      studentProfile,
    };
    if (currentAccount) {
      return apiSaveSession(currentAccount.id, sessionWithProfile)
        .then(setHistory)
        .catch(() => setHistory(saveTypingResult(sessionWithProfile)));
    }
    setHistory(saveTypingResult(sessionWithProfile));
    return Promise.resolve();
  };

  const handleSaveProfile = (newProfile: StudentProfile) => {
    setStudentProfile(newProfile);
    saveStoredStudentProfile(newProfile);
  };

  // Student Auth Handlers
  const handleLoginSuccess = (account: StudentAccount) => {
    setStoredStaffBrowse(null);
    setStaffBrowse(null);
    setCurrentStudentAccount(account);
    setCurrentAccount(account);
    const updatedProfile: StudentProfile = {
      schoolYear: account.schoolYear,
      schoolName: account.schoolName,
      grade: account.grade,
      classNum: account.classNum,
      studentNum: account.studentNum,
      name: account.name,
      accountId: account.id,
    };
    setStudentProfile(updatedProfile);
    saveStoredStudentProfile(updatedProfile);
    void Promise.all([apiListSessions(account.id), apiListReports(account.id)])
      .then(([sessions, dbReports]) => {
        setHistory(sessions);
        setReports(dbReports);
      })
      .catch(() => {
        setHistory(getStoredHistory());
        setReports(getStoredBookReports());
      });
  };

  const handleLogoutAccount = () => {
    setCurrentStudentAccount(null);
    setCurrentAccount(null);
    setStudentToken(null);
    setHistory(getStoredHistory());
    setReports(getStoredBookReports());
    setCurrentView((view) => (view === 'school-books' ? 'typing' : view));
  };

  const handleOpenAuthModal = (mode: 'login' | 'register' = 'login') => {
    setAuthModalMode(mode);
    setIsAuthModalOpen(true);
  };

  // Open Book Report Modal
  const handleOpenReportModal = (
    initialReport?: BookReport,
    bookToReport?: BookExcerpt,
    resultToReport?: TypingSessionResult
  ) => {
    const targetBook = bookToReport || (initialReport ? books.find(b => b.id === initialReport.excerptId) || selectedBook : selectedBook);
    const excerptId = initialReport?.excerptId || targetBook?.id || resultToReport?.excerptId;
    const existing = initialReport || (excerptId ? reports.find((item) => item.excerptId === excerptId) : undefined);
    const canWrite =
      Boolean(existing) ||
      Boolean(resultToReport) ||
      (targetBook ? isWorkCompleted(history, targetBook.id) : false);
    if (!canWrite) {
      window.alert('독후감은 작품 전편을 끝까지 필사한 뒤에 작성할 수 있습니다.');
      setCurrentView('typing');
      return;
    }
    setReportModalData({
      initialReport: existing,
      book: targetBook,
      typingResult: resultToReport,
    });
    setIsReportModalOpen(true);
  };

  const handleSaveReportSuccess = (savedReport: BookReport) => {
    if (currentAccount) {
      setReports((prev) => {
        const without = prev.filter(
          (item) => item.id !== savedReport.id && item.excerptId !== savedReport.excerptId
        );
        return [savedReport, ...without];
      });
      return;
    }
    setReports(getStoredBookReports());
  };

  const handleClearHistory = () => {
    if (staffBrowse) return;
    if (window.confirm('정말 모든 필사 통계 기록을 삭제하시겠습니까?')) {
      if (currentAccount) {
        void apiClearSessions(currentAccount.id).then(() => setHistory([])).catch(() => setHistory([]));
        return;
      }
      clearHistoryStorage();
      setHistory([]);
    }
  };

  const handleDeleteRecord = (id: string) => {
    if (staffBrowse) return;
    if (currentAccount) {
      void apiDeleteSession(currentAccount.id, id).then(setHistory).catch(() => {
        setHistory(history.filter((h) => h.id !== id));
      });
      return;
    }
    const updated = history.filter((h) => h.id !== id);
    localStorage.setItem('literary_typing_history_v2', JSON.stringify(updated));
    setHistory(updated);
  };

  const handleUpdateSettings = (newSettings: Partial<TypingSettings>) => {
    const merged = { ...settings, ...newSettings };
    setSettings(merged);
    saveStoredSettings(merged);
  };

  return (
    <div className={`min-h-screen flex flex-col bg-[#fbfaf8] text-stone-900 font-sans-kr selection:bg-amber-100 selection:text-amber-950 ${currentView === 'admin' ? '' : 'pb-14 md:pb-0 md:pl-56'}`}>
      {currentView === 'admin' ? (
        <div className="fixed inset-0 z-[60] overflow-y-auto overflow-x-hidden">
        <Suspense fallback={viewLoading}>
        <AdminView
          loginMode={staffLoginMode}
          onBrowseStudentView={(staff, destination = 'leaderboard') => {
            const profile: StudentProfile = {
              schoolYear: studentProfile.schoolYear || '2026학년도',
              schoolName: staff.schoolName,
              grade: staff.grade > 0 ? staff.grade : 1,
              classNum: staff.classNum > 0 ? staff.classNum : 0,
              studentNum: 0,
              name: `${staff.username} 선생님`,
            };
            const browse: StaffBrowseState = {
              ...staff,
              schoolYear: profile.schoolYear,
              view: destination,
            };
            setStoredStaffBrowse(browse);
            setStudentProfile(profile);
            setStaffBrowse(browse);
            window.location.hash = '';
            setCurrentView(destination);
            void Promise.all([apiAdminSessions(), apiAdminReports()])
              .then(([sessions, classReports]) => {
                setHistory(sessions);
                setReports(classReports);
              })
              .catch(() => {
                setHistory([]);
                setReports([]);
              });
          }}
          onStaffLogout={() => {
            setStoredStaffBrowse(null);
            setStaffBrowse(null);
            const acc = getCurrentStudentAccount();
            if (acc) {
              setStudentProfile({
                schoolYear: acc.schoolYear,
                schoolName: acc.schoolName,
                grade: acc.grade,
                classNum: acc.classNum,
                studentNum: acc.studentNum,
                name: acc.name,
                accountId: acc.id,
              });
            } else {
              setStudentProfile(getStoredStudentProfile());
            }
          }}
          onBack={() => {
            window.location.hash = '';
            setStaffLoginMode('admin');
            setCurrentView('typing');
          }}
        />
        </Suspense>
        </div>
      ) : (
        <>
      {/* Top Navigation & Controls Bar */}
      <Header
        currentView={currentView}
        setCurrentView={setCurrentView}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        activeBookTitle={selectedBook.bookTitle}
        activeExcerptTitle={selectedBook.title}
        studentProfile={studentProfile}
        currentAccount={staffBrowse ? null : currentAccount}
        onOpenAuthModal={handleOpenAuthModal}
        onLogoutAccount={handleLogoutAccount}
        teacherConsole={Boolean(staffBrowse)}
        onOpenTeacherLogin={() => {
          window.location.hash = 'teacher';
          setStaffLoginMode('teacher');
          setCurrentView('admin');
        }}
      />

      {/* Main Content Area */}
      <main className="flex-1 pb-16">
        <Suspense fallback={viewLoading}>
        {currentView === 'typing' && (
          <TypingArea
            book={selectedBook}
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onSelectAnotherBook={() => setCurrentView('books')}
            onSaveSession={handleSaveSession}
            onGoToDashboard={() => setCurrentView('dashboard')}
            studentProfile={studentProfile}
            onGoToLeaderboard={() => setCurrentView('leaderboard')}
            onWriteBookReport={(book, result) => handleOpenReportModal(undefined, book, result)}
            onStartWeaknessPractice={handleStartWeaknessPractice}
            assignments={assignments}
            completedExcerptIds={history.map((h) => h.excerptId)}
            reportedExcerptIds={reports.map((r) => r.excerptId)}
            onStartAssignment={async (excerptId) => {
              const found = (await loadBooks()).find((b) => b.id === excerptId);
              if (found) handleSelectBook(found);
              else setCurrentView('school-books');
            }}
            studentId={staffBrowse ? undefined : currentAccount?.id}
            onOpenLogin={staffBrowse || currentAccount ? undefined : () => handleOpenAuthModal('login')}
          />
        )}

        {currentView === 'books' && (
          <BookSelector
            activeExcerptId={selectedBook.id}
            onSelectExcerpt={handleSelectBook}
            completedExcerptIds={history.map((h) => h.excerptId)}
          />
        )}

        {currentView === 'school-books' && (
          <SchoolWorksView
            schoolName={studentProfile.schoolName}
            loggedIn={Boolean(currentAccount) || Boolean(staffBrowse)}
            asStaff={staffBrowse?.role === 'teacher' || staffBrowse?.role === 'school_admin'}
            onOpenLogin={() => handleOpenAuthModal('login')}
            onSelectBook={handleSelectBook}
          />
        )}

        {currentView === 'race' && (
          <RaceView
            role={staffBrowse ? 'staff' : currentAccount ? 'student' : 'guest'}
            studentId={currentAccount?.id}
            schoolName={studentProfile.schoolName}
            sound={settings}
            onOpenLogin={() => handleOpenAuthModal('login')}
          />
        )}

        {currentView === 'leaderboard' && !studentProfile.schoolName && (
          <div className="max-w-xl mx-auto px-4 py-10 text-center">
            <h1 className="font-batang text-2xl sm:text-3xl font-bold text-stone-900">반별 순위표</h1>
            <p className="mt-3 text-stone-600">로그인하면 우리 반 순위와 내 점수를 볼 수 있습니다.</p>
            <div className="mt-6 flex flex-col sm:flex-row justify-center gap-2">
              <button
                type="button"
                onClick={() => handleOpenAuthModal('login')}
                className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-stone-950 font-bold"
              >
                학생 로그인
              </button>
              <button
                type="button"
                onClick={() => handleOpenAuthModal('register')}
                className="px-6 py-3 rounded-xl bg-white border border-stone-300 hover:border-stone-500 text-stone-800 font-semibold"
              >
                처음이에요 (가입)
              </button>
            </div>
          </div>
        )}

        {currentView === 'leaderboard' && studentProfile.schoolName && (
          <ClassLeaderboard
            currentProfile={studentProfile}
            userHistory={history}
            onOpenProfileModal={() => setIsProfileModalOpen(true)}
            onStartTyping={() => setCurrentView('typing')}
            currentAccount={staffBrowse ? null : currentAccount}
            onOpenAuthModal={handleOpenAuthModal}
            teacherConsole={Boolean(staffBrowse)}
            onChangeGrade={
              staffBrowse
                ? (grade) => setStudentProfile((prev) => ({ ...prev, grade }))
                : undefined
            }
          />
        )}

        {currentView === 'reports' && (
          <BookReportsView
            reports={reports}
            studentProfile={studentProfile}
            books={books}
            history={history}
            onOpenReportModal={(report, book) => handleOpenReportModal(report, book)}
            onRefreshReports={() => {
              if (staffBrowse) {
                void apiAdminReports().then(setReports).catch(() => setReports([]));
                return;
              }
              if (currentAccount) {
                void apiListReports(currentAccount.id).then(setReports).catch(() => setReports(getStoredBookReports()));
                return;
              }
              setReports(getStoredBookReports());
            }}
            onStartTyping={() => setCurrentView('typing')}
          />
        )}

        {currentView === 'dashboard' && (
          <Dashboard
            history={history}
            onClearHistory={handleClearHistory}
            onDeleteRecord={handleDeleteRecord}
            onStartTyping={() => setCurrentView('typing')}
            onStartWeaknessPractice={() => handleStartWeaknessPractice()}
            reports={reports}
            onWriteReport={(record) => {
              const matchedBook = books.find((b) => b.id === record.excerptId);
              handleOpenReportModal(
                reports.find((item) => item.excerptId === record.excerptId),
                matchedBook,
                record
              );
            }}
          />
        )}
        </Suspense>
      </main>

      {/* Student Authentication Modal (학교명/학년도/학년/반/번호/성명 로그인 및 회원가입) */}
      <StudentAuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        currentAccount={currentAccount}
        onLoginSuccess={handleLoginSuccess}
        onLogout={handleLogoutAccount}
        initialMode={authModalMode}
      />

      {/* Student Profile Setup/Edit Modal */}
      <StudentProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        currentProfile={studentProfile}
        onSaveProfile={handleSaveProfile}
      />

      {/* Book Report Writing & PDF Print Modal */}
      {isReportModalOpen && (
        <Suspense fallback={null}>
          <BookReportModal
            isOpen
            onClose={() => setIsReportModalOpen(false)}
            book={reportModalData.book || selectedBook}
            typingResult={reportModalData.typingResult}
            studentProfile={studentProfile}
            initialReport={reportModalData.initialReport}
            onSaveSuccess={handleSaveReportSuccess}
          />
        </Suspense>
      )}

      {/* Literary & Copyright Footer */}
      <footer className="bg-stone-900 text-stone-400 text-xs py-8 border-t border-stone-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <BookOpen className="w-3.5 h-3.5" />
            </div>
            <span className="font-batang font-bold text-stone-200 text-sm">문학 타자연습</span>
            <span className="text-stone-500">|</span>
            <span>공개 고전 문학 필사 및 학급 노력 순위 프로젝트</span>
          </div>

          <div className="flex items-center gap-2 text-center sm:text-right flex-wrap justify-center sm:justify-end">
            <span className="text-stone-200 font-medium">© jiseok</span>
            <span className="text-stone-600">|</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-stone-400">수록작은 저작권 만료 퍼블릭 도메인입니다.</span>
            <span className="text-stone-600">|</span>
            <button
              onClick={() => {
                window.location.hash = 'teacher';
                setStaffLoginMode('teacher');
                setCurrentView('admin');
              }}
              className="text-stone-500 hover:text-amber-300"
            >
              {staffBrowse ? '선생님 콘솔' : '선생님 로그인'}
            </button>
            <span className="text-stone-600">|</span>
            <button
              onClick={() => {
                window.location.hash = 'admin';
                setStaffLoginMode('admin');
                setCurrentView('admin');
              }}
              className="text-stone-500 hover:text-amber-300"
            >
              관리자
            </button>
          </div>
        </div>
      </footer>
        </>
      )}
    </div>
  );
}
