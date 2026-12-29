import { BookExcerpt } from '../types';
import { normalizeTypingText } from '../utils/hangul';

/** 첫 화면에 바로 띄우는 작품. 전체 서재(books.ts)는 용량이 커서 loadBooks로 나중에 받습니다. */
export const FIRST_BOOK: BookExcerpt = {
  id: 'yoon-seosi',
  bookTitle: '하늘과 바람과 별과 시',
  author: '윤동주',
  authorBio: '1917~1945. 일제강점기 암흑 속에서 순결한 영혼과 저항 의지를 서정적으로 노래한 민족시인.',
  year: '1948년 유고시집',
  category: '한국 근대시',
  difficulty: '초급',
  title: '서시 (序詩)',
  description: '윤동주 시인의 대표작으로, 한 점 부끄럼 없이 살고자 하는 결의와 순결한 양심을 노래한 명시입니다.',
  sourceAttribution: '국립중앙도서관 공유마당 / 자유이용 만료저작물',
  publicDomainReason: '저작권 보호기간 만료 (작가 사후 70년 경과, 1945년 작고)',
  badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  coverGradient: 'from-slate-800 to-indigo-950',
  sentences: [
    '죽는 날까지 하늘을 우러러 한 점 부끄럼이 없기를,',
    '잎새에 이는 바람에도 나는 괴로워했다.',
    '별을 노래하는 마음으로 모든 죽어가는 것을 사랑해야지.',
    '그리고 나한테 주어진 길을 걸어가야겠다.',
    '오늘 밤에도 별이 바람에 스치운다.',
  ],
  excerptSentences: [
    '죽는 날까지 하늘을 우러러 한 점 부끄럼이 없기를,',
    '잎새에 이는 바람에도 나는 괴로워했다.',
    '별을 노래하는 마음으로 모든 죽어가는 것을 사랑해야지.',
    '그리고 나한테 주어진 길을 걸어가야겠다.',
    '오늘 밤에도 별이 바람에 스치운다.',
  ],
  fullSentences: [
    '죽는 날까지 하늘을 우러러 한 점 부끄럼이 없기를,',
    '잎새에 이는 바람에도 나는 괴로워했다.',
    '별을 노래하는 마음으로 모든 죽어가는 것을 사랑해야지.',
    '그리고 나한테 주어진 길을 걸어가야겠다.',
    '오늘 밤에도 별이 바람에 스치운다.',
  ],
};

export function loadBooks(): Promise<BookExcerpt[]> {
  return import('./books').then((module) => module.PUBLIC_DOMAIN_BOOKS);
}

export function getTypingSentences(book: BookExcerpt): string[] {
  const raw = book.fullSentences && book.fullSentences.length > 0 ? book.fullSentences : book.sentences;
  return raw.map((sentence) => normalizeTypingText(sentence)).filter((sentence) => sentence.length > 0);
}

export function isWorkCompleted(history: { excerptId: string }[], excerptId: string): boolean {
  return history.some((item) => item.excerptId === excerptId);
}
