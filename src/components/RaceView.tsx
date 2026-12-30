import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, DoorOpen, LogIn, Play, Plus, Square, Swords, Timer, Trash2, Users } from 'lucide-react';
import { BookExcerpt } from '../types';
import { getTypingSentences, loadBooks } from '../data/firstBook';
import { compareCharAccuracy, normalizeTypingText } from '../utils/hangul';
import {
  RACE_MAX_SECONDS,
  RACE_MAX_SENTENCE,
  RACE_MIN_SECONDS,
  racePhase,
  scoreRace,
  type RaceEntry,
  type RacePhase,
  type RaceRoomSummary,
  type RaceState,
} from '../utils/race';
import { playEffect, playKeySound, type SoundSettings } from '../utils/sound';
import {
  apiControlRace,
  apiCreateRaceRoom,
  apiDeleteRaceRoom,
  apiGetRaceState,
  apiListRaceRooms,
  apiListSchoolWorks,
  apiSyncRace,
  apiUnlockSchoolWork,
  type SchoolWorkSummary,
} from '../utils/dbClient';

interface RaceViewProps {
  role: 'staff' | 'student' | 'guest';
  studentId?: string;
  schoolName: string;
  sound: SoundSettings;
  onOpenLogin: () => void;
}

const TIME_PRESETS = [15, 30, 60, 90, 120];
const CARD = 'bg-white border border-stone-200 rounded-3xl p-5 sm:p-6';
const errorText = (error: unknown) => (error instanceof Error ? error.message : '요청에 실패했습니다.');

export const RaceView: React.FC<RaceViewProps> = ({ role, studentId, schoolName, sound, onOpenLogin }) => {
  const isStaff = role === 'staff';
  const [rooms, setRooms] = useState<RaceRoomSummary[] | null>(null);
  const [room, setRoom] = useState<RaceRoomSummary | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setRooms(await apiListRaceRooms(isStaff));
    } catch (error) {
      setRooms((prev) => prev || []);
      setMessage(errorText(error));
    }
  }, [isStaff]);

  useEffect(() => {
    if (role === 'guest' || room) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [role, room, refresh]);

  const leave = useCallback((reason = '') => {
    setRoom(null);
    setMessage(reason);
  }, []);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      setRoom(await apiCreateRaceRoom(title, isStaff));
      setTitle('');
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  if (room && role !== 'guest') {
    return (
      <RaceRoomScreen
        key={room.id}
        room={room}
        isStaff={isStaff}
        studentId={studentId}
        schoolName={schoolName}
        sound={sound}
        onLeave={leave}
      />
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8">
      <h1 className="font-batang text-3xl font-bold text-stone-900 flex items-center gap-2">
        <Swords className="w-7 h-7 text-amber-600" />
        실시간 타자 대결
      </h1>
      <p className="mt-2 mb-6 text-sm text-stone-600">
        선생님이나 친구가 만든 방에 들어가거나 직접 방을 만들어 보세요. 방을 만든 사람이 문장을 내면 모두 동시에 입력하고, 순위가 바로 바뀝니다. 정확히 친 타수가 많을수록, 같으면 먼저 칠수록 순위가 높습니다.
      </p>

      {role === 'guest' ? (
        <div className={`${CARD} text-center`}>
          <p className="text-stone-600 text-sm mb-4">로그인하면 우리 학교 대결방에 들어가거나 직접 방을 만들 수 있습니다.</p>
          <button
            type="button"
            onClick={onOpenLogin}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 text-stone-950 font-semibold text-sm"
          >
            <LogIn className="w-4 h-4" />
            학생 로그인
          </button>
        </div>
      ) : (
        <>
          <form onSubmit={create} className={`${CARD} mb-4 flex flex-col sm:flex-row gap-2`}>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={40}
              aria-label="새 대결방 이름"
              placeholder={`새 대결방 이름 (예: ${isStaff ? '2학년 3반 국어 시간' : '점심시간 한판'})`}
              className="flex-1 min-w-0 rounded-xl border border-stone-300 px-3 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={busy || !title.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-stone-900 text-white text-sm font-semibold disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />방 만들기
            </button>
          </form>
          {message && (
            <p role="status" className="mb-3 text-sm text-rose-700">
              {message}
            </p>
          )}
          {rooms === null ? (
            <p className="text-sm text-stone-500">대결방을 불러오는 중입니다...</p>
          ) : rooms.length === 0 ? (
            <div className={`${CARD} text-center text-sm text-stone-500`}>
              열린 대결방이 없습니다. 방을 만들어 주세요.
            </div>
          ) : (
            <div className="grid gap-3">
              {rooms.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setMessage('');
                    setRoom(item);
                  }}
                  className="text-left bg-white border border-stone-200 hover:border-amber-400 rounded-2xl p-4 flex items-center justify-between gap-3"
                >
                  <span className="min-w-0">
                    <span className="block font-bold text-stone-900 truncate">{item.title}</span>
                    <span className="block text-xs text-stone-500 mt-1">
                      {!item.hostStudentId
                        ? `${item.teacherUsername} 선생님`
                        : item.hostStudentId === studentId && !isStaff
                          ? '내가 만든 방'
                          : `${item.hostName} 학생`}
                    </span>
                  </span>
                  <span className="shrink-0 inline-flex items-center gap-1 text-sm font-semibold text-amber-800">
                    <DoorOpen className="w-4 h-4" />
                    입장
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

function RaceRoomScreen({
  room: summary,
  isStaff,
  studentId,
  schoolName,
  sound,
  onLeave,
}: {
  room: RaceRoomSummary;
  isStaff: boolean;
  studentId?: string;
  schoolName: string;
  sound: SoundSettings;
  onLeave: (reason?: string) => void;
}) {
  /** 문장을 내고 방을 닫을 수 있는 사람. 학생 방장은 진행하면서 함께 입력합니다. */
  const canManage = isStaff || (Boolean(studentId) && summary.hostStudentId === studentId);
  const [state, setState] = useState<RaceState | null>(null);
  const [typed, setTyped] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [, tick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const live = useRef({ mounted: true, busy: false, pending: false, round: -1, typed: '', done: false, offset: 0 });

  const apply = useCallback((next: RaceState, sentAt: number) => {
    const ref = live.current;
    ref.offset = next.serverNow - (sentAt + Date.now()) / 2;
    if (next.room.round !== ref.round) {
      ref.round = next.room.round;
      ref.typed = next.me?.typed || '';
      ref.done = Boolean(next.me?.done);
      setTyped(ref.typed);
      setSubmitted(ref.done);
    }
    setState(next);
    setError('');
  }, []);

  /** 요청이 서로 앞지르지 않도록 한 번에 하나만 보냅니다. */
  const sync = useCallback(async () => {
    const ref = live.current;
    if (ref.busy) {
      ref.pending = true;
      return;
    }
    ref.busy = true;
    try {
      do {
        ref.pending = false;
        const sentAt = Date.now();
        const next = await (isStaff
          ? apiGetRaceState(summary.id)
          : apiSyncRace({
              roomId: summary.id,
              ...(ref.round > 0 ? { round: ref.round, typed: ref.typed, done: ref.done } : {}),
            }));
        if (!ref.mounted) return;
        apply(next, sentAt);
      } while (ref.pending);
    } catch (err) {
      if (!ref.mounted) return;
      const status = (err as { status?: number }).status;
      if (status === 404 || status === 403 || status === 401) onLeave(errorText(err));
      else setError('연결이 잠시 끊겼습니다. 다시 연결하는 중입니다.');
    } finally {
      ref.busy = false;
    }
  }, [apply, isStaff, onLeave, summary.id]);

  const now = Date.now() + live.current.offset;
  const room = state?.room;
  const phase: RacePhase = room ? racePhase(room, now) : 'waiting';
  const active = phase === 'countdown' || phase === 'running';

  useEffect(() => {
    live.current.mounted = true;
    return () => {
      live.current.mounted = false;
    };
  }, []);

  // 단계가 바뀔 때마다 바로 한 번 보내므로, 마감 순간까지 친 글자도 함께 전송됩니다.
  useEffect(() => {
    void sync();
    const poll = window.setInterval(() => {
      if (active || !document.hidden) void sync();
    }, active ? 1000 : 2000);
    return () => window.clearInterval(poll);
  }, [sync, phase, active]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => tick((value) => value + 1), 200);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (phase === 'running') inputRef.current?.focus();
  }, [phase]);

  const secondsLeft = room ? Math.max(0, Math.ceil((room.endsAt - now) / 1000)) : 0;
  // 소리를 낼 순간이 바뀔 때마다 값이 달라집니다. 예: count-3, start, hurry-5, end
  const cue =
    phase === 'countdown' && room
      ? `count-${Math.ceil((room.startedAt - now) / 1000)}`
      : phase === 'running'
        ? secondsLeft <= 5
          ? `hurry-${secondsLeft}`
          : 'start'
        : phase === 'finished'
          ? 'end'
          : '';
  const lastCue = useRef('');
  useEffect(() => {
    const previous = lastCue.current;
    lastCue.current = cue;
    // 이미 진행 중이거나 끝난 방에 막 들어왔을 때는 울리지 않습니다.
    if (!cue || (!previous && !cue.startsWith('count'))) return;
    playEffect(cue.split('-')[0] as 'count' | 'start' | 'hurry' | 'end', sound);
    // 소리 설정만 바뀌었을 때 다시 울리지 않도록 cue만 봅니다.
  }, [cue]);

  const finish = () => {
    playEffect('sentence', sound);
    live.current.done = true;
    setSubmitted(true);
    void sync();
  };

  const handleType = (value: string) => {
    if (!room || phase !== 'running' || live.current.done) return;
    playKeySound(sound.soundType, sound.soundVolume);
    live.current.typed = value;
    setTyped(value);
    if (normalizeTypingText(value, false).slice(0, room.sentence.length) === room.sentence) finish();
  };

  const submit = () => {
    // 한글 조합이 끝난 뒤의 값을 읽기 위해 한 박자 늦춥니다.
    window.setTimeout(() => {
      if (!room || live.current.done) return;
      if (normalizeTypingText(live.current.typed, false).length < room.sentence.length) return;
      finish();
    }, 0);
  };

  const control = async (payload: Parameters<typeof apiControlRace>[1]): Promise<boolean> => {
    const sentAt = Date.now();
    try {
      apply(await apiControlRace(summary.id, payload, isStaff), sentAt);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  };

  const close = async () => {
    if (!window.confirm('대결방을 닫을까요? 순위 기록도 함께 지워집니다.')) return;
    try {
      await apiDeleteRaceRoom(summary.id, isStaff);
      onLeave();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const entries = state?.entries || [];
  const enoughTyped = Boolean(room) && normalizeTypingText(typed, false).length >= (room?.sentence.length || 0);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
      <div className="flex items-center justify-between gap-3 mb-4">
        <button
          type="button"
          onClick={() => onLeave()}
          className="inline-flex items-center gap-1.5 py-2 text-sm text-stone-600 hover:text-stone-900"
        >
          <ArrowLeft className="w-4 h-4" />방 목록
        </button>
        <h1 className="min-w-0 truncate font-bold text-stone-900">{summary.title}</h1>
        {canManage ? (
          <button type="button" onClick={close} className="inline-flex items-center gap-1.5 py-2 text-sm text-rose-700">
            <Trash2 className="w-4 h-4" />방 닫기
          </button>
        ) : (
          <span className="text-sm text-stone-500">{room?.round ? `${room.round}회전` : '대기 중'}</span>
        )}
      </div>
      {error && (
        <p role="status" className="mb-3 text-sm text-rose-700">
          {error}
        </p>
      )}

      <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem] gap-4 items-start">
        <div className="space-y-4 min-w-0">
          <section className={CARD}>
            <div className="flex items-center justify-between gap-3 mb-4">
              <span className="text-sm font-semibold text-stone-700">
                {!state
                  ? '연결하는 중'
                  : phase === 'waiting'
                    ? '문장을 기다리는 중'
                    : phase === 'countdown'
                      ? '곧 시작합니다'
                      : phase === 'running'
                        ? '입력 중'
                        : '마감'}
              </span>
              {room && phase !== 'waiting' && (
                <span
                  className={`inline-flex items-center gap-1.5 text-2xl font-bold tabular-nums ${
                    phase === 'running' && secondsLeft <= 5 ? 'text-rose-600' : 'text-stone-900'
                  }`}
                >
                  <Timer className="w-5 h-5" />
                  {phase === 'countdown' ? room.timeLimit : secondsLeft}초
                </span>
              )}
            </div>

            {!room || phase === 'waiting' ? (
              <p className="py-8 text-center text-stone-500">
                {canManage ? '아래에서 문장과 입력 시간을 정하고 시작해 주세요.' : '방을 만든 사람이 문장을 내면 5초 뒤에 시작합니다.'}
              </p>
            ) : phase === 'countdown' ? (
              <p aria-live="assertive" className="py-6 text-center text-7xl font-bold text-amber-600 tabular-nums">
                {Math.max(1, Math.ceil((room.startedAt - now) / 1000))}
              </p>
            ) : (
              <RaceSentence sentence={room.sentence} typed={isStaff ? null : typed} />
            )}

            {!isStaff && room && phase !== 'waiting' && (
              <div className="mt-5">
                <form
                  className="flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    submit();
                  }}
                >
                  <input
                    ref={inputRef}
                    value={typed}
                    onChange={(event) => handleType(event.target.value)}
                    onPaste={(event) => event.preventDefault()}
                    onDrop={(event) => event.preventDefault()}
                    disabled={phase !== 'running' || submitted}
                    aria-label="제시된 문장 입력"
                    placeholder={phase === 'countdown' ? '숫자가 끝나면 입력하세요' : '문장을 그대로 입력하세요'}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    className="flex-1 min-w-0 rounded-xl border-2 border-stone-300 focus:border-amber-500 outline-none px-3 py-3 text-lg disabled:bg-stone-100"
                  />
                  <button
                    type="submit"
                    disabled={phase !== 'running' || submitted || !enoughTyped}
                    className="px-4 rounded-xl bg-amber-500 text-stone-950 font-semibold text-sm disabled:opacity-40"
                  >
                    제출
                  </button>
                </form>
                {phase !== 'countdown' && (
                  <p className="mt-2 text-sm text-stone-600">
                    {submitted && phase === 'running' && '제출했습니다. 다른 친구들을 기다려 주세요. '}
                    정확도 {scoreRace(room.sentence, normalizeTypingText(typed, false)).accuracy}%
                  </p>
                )}
              </div>
            )}

            {canManage && active && (
              <button
                type="button"
                onClick={() => void control({ action: 'stop' })}
                className="mt-5 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-sm font-semibold"
              >
                <Square className="w-4 h-4" />
                지금 마감
              </button>
            )}
          </section>
          {canManage && state && (
            <div className={active ? 'hidden' : ''}>
              <RaceSetup
                schoolName={isStaff ? schoolName : ''}
                onStart={(sentence, timeLimit) => control({ action: 'start', sentence, timeLimit })}
              />
            </div>
          )}
        </div>
        <RaceRanking entries={entries} studentId={studentId} />
      </div>
    </div>
  );
}

function RaceSentence({ sentence, typed }: { sentence: string; typed: string | null }) {
  const input = typed === null ? '' : normalizeTypingText(typed, false);
  return (
    <p className="font-batang text-xl sm:text-2xl leading-relaxed break-keep text-stone-800 select-none">
      {[...sentence].map((char, index) => {
        let tone = '';
        if (index < input.length) {
          if (compareCharAccuracy(char, input[index]).isExact) tone = 'text-emerald-700';
          else if (index < input.length - 1) tone = 'text-rose-600 bg-rose-100 rounded';
          else tone = 'bg-amber-100 rounded';
        } else if (typed !== null && index === input.length) {
          tone = 'bg-amber-200 rounded';
        }
        return (
          <span key={index} className={tone}>
            {char}
          </span>
        );
      })}
    </p>
  );
}

function RaceRanking({ entries, studentId }: { entries: RaceEntry[]; studentId?: string }) {
  return (
    <section className={CARD} aria-label="실시간 순위">
      <h2 className="flex items-center justify-between font-bold text-stone-900 mb-3">
        실시간 순위
        <span className="inline-flex items-center gap-1 text-sm font-medium text-stone-500">
          <Users className="w-4 h-4" />
          {entries.length}명
        </span>
      </h2>
      {entries.length === 0 ? (
        <p className="py-6 text-center text-sm text-stone-500">아직 들어온 학생이 없습니다.</p>
      ) : (
        <ol className="space-y-1.5 max-h-[60vh] overflow-y-auto">
          {entries.map((entry, index) => (
            <li
              key={entry.studentId}
              className={`rounded-xl px-3 py-2 ${
                entry.studentId === studentId ? 'bg-amber-100' : 'bg-stone-50'
              } ${entry.online ? '' : 'opacity-50'}`}
            >
              <div className="flex items-center gap-2 text-sm">
                <span className="w-7 shrink-0 font-bold tabular-nums text-stone-900">{entry.strokes ? index + 1 : '-'}</span>
                <span className="min-w-0 truncate font-semibold text-stone-900">{entry.name}</span>
                <span className="shrink-0 text-xs text-stone-500">
                  {entry.grade}-{entry.classNum}
                </span>
                <span className="ml-auto shrink-0 tabular-nums text-stone-700">
                  {entry.done ? `${(entry.elapsedMs / 1000).toFixed(1)}초` : `${entry.progress}%`}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 rounded-full bg-stone-200 overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-500 ${entry.done ? 'bg-emerald-600' : 'bg-amber-500'}`}
                  style={{ width: `${entry.progress}%` }}
                />
              </div>
              {entry.strokes > 0 && (
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {entry.cpm}타/분 · 정확도 {entry.accuracy}%
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function RaceSetup({
  schoolName,
  onStart,
}: {
  schoolName: string; // 비어 있으면 암호가 걸린 학교 작품은 보여 주지 않음
  onStart: (sentence: string, timeLimit: number) => Promise<boolean>;
}) {
  const [books, setBooks] = useState<BookExcerpt[]>([]);
  const [works, setWorks] = useState<SchoolWorkSummary[]>([]);
  const [source, setSource] = useState('');
  const [sentences, setSentences] = useState<string[]>([]);
  const [picked, setPicked] = useState(-1);
  const [sentence, setSentence] = useState('');
  const [timeLimit, setTimeLimit] = useState('60');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const sourceRef = useRef('');

  useEffect(() => {
    void loadBooks().then(setBooks).catch(() => setError('작품 목록을 불러오지 못했습니다.'));
    if (schoolName) void apiListSchoolWorks(schoolName).then(setWorks).catch(() => setWorks([]));
  }, [schoolName]);

  const pick = (list: string[], index: number) => {
    setPicked(index);
    setSentence(list[index] || '');
  };

  const chooseSource = async (value: string) => {
    sourceRef.current = value;
    setSource(value);
    setSentences([]);
    setPicked(-1);
    setError('');
    if (!value) return;
    try {
      const book = value.startsWith('work:')
        ? (await apiUnlockSchoolWork(value.slice(5), '', true)).book
        : books.find((item) => item.id === value);
      if (sourceRef.current !== value) return;
      const list = book ? getTypingSentences(book).filter((item) => item.length <= RACE_MAX_SENTENCE) : [];
      setSentences(list);
      pick(list, list.length ? 0 : -1);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const seconds = Number(timeLimit);
  const validTime = Number.isInteger(seconds) && seconds >= RACE_MIN_SECONDS && seconds <= RACE_MAX_SECONDS;

  const start = async (event: React.FormEvent) => {
    event.preventDefault();
    setStarting(true);
    const started = await onStart(sentence, seconds);
    setStarting(false);
    if (started && picked >= 0 && picked + 1 < sentences.length) pick(sentences, picked + 1);
  };

  return (
    <form onSubmit={start} className={`${CARD} space-y-4`}>
      <h2 className="font-bold text-stone-900">다음 문장 내기</h2>
      <label className="block text-sm font-medium text-stone-700">
        작품
        <select
          value={source}
          onChange={(event) => void chooseSource(event.target.value)}
          className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm"
        >
          <option value="">직접 입력</option>
          {works.length > 0 && (
            <optgroup label="우리 학교 작품">
              {works.map((work) => (
                <option key={work.id} value={`work:${work.id}`}>
                  {work.title}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="공개 서재">
            {books.map((book) => (
              <option key={book.id} value={book.id}>
                {book.bookTitle === book.title ? book.title : `${book.bookTitle} · ${book.title}`} · {book.author}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {error && <p className="text-sm text-rose-700">{error}</p>}
      {sentences.length > 0 && (
        <ul className="max-h-56 overflow-y-auto rounded-xl border border-stone-200 divide-y divide-stone-100">
          {sentences.map((item, index) => (
            <li key={index}>
              <button
                type="button"
                aria-pressed={picked === index}
                onClick={() => pick(sentences, index)}
                className={`w-full text-left px-3 py-2.5 text-sm ${
                  picked === index ? 'bg-amber-100 text-stone-900 font-medium' : 'text-stone-700 hover:bg-stone-50'
                }`}
              >
                {item}
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="block text-sm font-medium text-stone-700">
        제시할 문장
        <textarea
          value={sentence}
          onChange={(event) => setSentence(event.target.value)}
          maxLength={RACE_MAX_SENTENCE}
          rows={3}
          className="mt-1 w-full rounded-xl border border-stone-300 px-3 py-2.5 text-base"
          placeholder="작품에서 고르거나 직접 입력하세요."
        />
      </label>
      <fieldset>
        <legend className="text-sm font-medium text-stone-700 mb-1">입력 시간</legend>
        <div className="flex flex-wrap items-center gap-2">
          {TIME_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={seconds === preset}
              onClick={() => setTimeLimit(String(preset))}
              className={`px-3 py-2 rounded-xl border text-sm ${
                seconds === preset ? 'bg-stone-900 border-stone-900 text-white' : 'bg-white border-stone-300 text-stone-700'
              }`}
            >
              {preset}초
            </button>
          ))}
          <label className="inline-flex items-center gap-1.5 text-sm text-stone-700">
            <input
              type="number"
              min={RACE_MIN_SECONDS}
              max={RACE_MAX_SECONDS}
              value={timeLimit}
              onChange={(event) => setTimeLimit(event.target.value)}
              aria-label="입력 시간(초)"
              className="w-20 rounded-xl border border-stone-300 px-2 py-2 text-sm"
            />
            초
          </label>
        </div>
        {!validTime && (
          <p className="mt-1 text-sm text-rose-700">
            {RACE_MIN_SECONDS}초에서 {RACE_MAX_SECONDS}초 사이로 정해 주세요.
          </p>
        )}
      </fieldset>
      <button
        type="submit"
        disabled={starting || !validTime || !sentence.trim()}
        className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-amber-500 text-stone-950 font-bold text-sm disabled:opacity-50"
      >
        <Play className="w-4 h-4" />
        {starting ? '시작하는 중...' : '대결 시작'}
      </button>
    </form>
  );
}
