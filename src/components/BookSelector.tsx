import React, { useState, useMemo } from 'react';
import { Search, BookMarked, Check, Clock, ArrowRight } from 'lucide-react';
import { BookExcerpt } from '../types';
import { PUBLIC_DOMAIN_BOOKS, CATEGORIES } from '../data/books';
import { getTypingSentences } from '../data/firstBook';
import { countTotalStrokes } from '../utils/hangul';

interface BookSelectorProps {
  activeExcerptId: string;
  onSelectExcerpt: (excerpt: BookExcerpt) => void;
  completedExcerptIds?: string[];
}

const PAGE_SIZE = 24;
const REFERENCE_CPM = 200;
const FIELD = 'bg-white border border-stone-300 text-stone-800 rounded-xl focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20';

function formatMinutes(minutes: number): string {
  if (minutes < 60) return `약 ${minutes}분`;
  const rest = minutes % 60;
  return `약 ${Math.floor(minutes / 60)}시간${rest ? ` ${rest}분` : ''}`;
}

export const BookSelector: React.FC<BookSelectorProps> = ({
  activeExcerptId,
  onSelectExcerpt,
  completedExcerptIds = [],
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('전체');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | '초급' | '중급' | '고급'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'short' | 'long'>('default');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const catalog = useMemo(
    () =>
      PUBLIC_DOMAIN_BOOKS.map((book) => {
        const sentences = getTypingSentences(book);
        const text = sentences.join('\n');
        return {
          book,
          firstSentence: sentences[0],
          sentenceCount: sentences.length,
          minutes: Math.max(1, Math.round(countTotalStrokes(text) / REFERENCE_CPM)),
          searchText: [book.bookTitle, book.author, book.title, book.description, ...book.sentences, text]
            .join('\n')
            .toLowerCase(),
        };
      }),
    []
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { 전체: PUBLIC_DOMAIN_BOOKS.length };
    PUBLIC_DOMAIN_BOOKS.forEach((book) => {
      counts[book.category] = (counts[book.category] || 0) + 1;
    });
    return counts;
  }, []);

  const filtered = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = catalog.filter(
      ({ book, searchText }) =>
        (selectedCategory === '전체' || book.category === selectedCategory) &&
        (difficultyFilter === 'all' || book.difficulty === difficultyFilter) &&
        (!query || searchText.includes(query))
    );
    if (sortBy === 'short') list.sort((a, b) => a.minutes - b.minutes);
    if (sortBy === 'long') list.sort((a, b) => b.minutes - a.minutes);
    return list;
  }, [catalog, selectedCategory, difficultyFilter, searchQuery, sortBy]);

  const completed = useMemo(() => new Set(completedExcerptIds), [completedExcerptIds]);
  const remaining = filtered.length - visibleCount;

  /** 조건이 바뀌면 다시 앞에서부터 보여 줍니다. */
  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setVisibleCount(PAGE_SIZE);
  };

  const resetFilters = () => {
    setSelectedCategory('전체');
    setSearchQuery('');
    setDifficultyFilter('all');
    setVisibleCount(PAGE_SIZE);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <h1 className="font-batang text-2xl sm:text-3xl font-bold text-stone-900">작품 서재</h1>
      <p className="mt-1 text-sm text-stone-600">
        필사할 작품을 고르세요. 끝까지 필사하면 독후감을 쓸 수 있습니다.
      </p>

      <div className="mt-5 flex flex-col md:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-5 h-5 text-stone-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => change(setSearchQuery)(e.target.value)}
            aria-label="작품 검색"
            placeholder="작품 이름, 작가, 본문으로 찾기"
            className={`w-full pl-11 pr-3 py-3 text-base placeholder:text-stone-500 ${FIELD}`}
          />
        </div>
        <div className="grid grid-cols-2 md:flex gap-2">
          <select
            value={difficultyFilter}
            onChange={(e) => change(setDifficultyFilter)(e.target.value as typeof difficultyFilter)}
            aria-label="난이도"
            className={`px-3 py-3 text-sm ${FIELD}`}
          >
            <option value="all">모든 난이도</option>
            <option value="초급">초급</option>
            <option value="중급">중급</option>
            <option value="고급">고급 (고등 과정)</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => change(setSortBy)(e.target.value as typeof sortBy)}
            aria-label="정렬"
            className={`px-3 py-3 text-sm ${FIELD}`}
          >
            <option value="default">기본 순서</option>
            <option value="short">짧은 작품부터</option>
            <option value="long">긴 작품부터</option>
          </select>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-2">
        {CATEGORIES.map((cat) => {
          const isSelected = selectedCategory === cat;
          return (
            <button
              key={cat}
              type="button"
              aria-pressed={isSelected}
              onClick={() => change(setSelectedCategory)(cat)}
              className={`px-3.5 py-2 rounded-xl text-sm font-medium whitespace-nowrap border ${
                isSelected
                  ? 'bg-stone-900 border-stone-900 text-white'
                  : 'bg-white border-stone-300 text-stone-700 hover:border-stone-500'
              }`}
            >
              {cat} <span className={isSelected ? 'text-amber-300' : 'text-stone-500'}>{categoryCounts[cat] || 0}</span>
            </button>
          );
        })}
      </div>

      <p role="status" className="mt-2 mb-3 text-sm text-stone-600">
        <strong className="text-stone-900">{filtered.length}편</strong> · 예상 시간은 분당 {REFERENCE_CPM}타 기준입니다.
      </p>

      {filtered.length === 0 ? (
        <div className="text-center py-14 bg-white rounded-2xl border border-stone-200 px-6">
          <BookMarked className="w-10 h-10 text-stone-400 mx-auto mb-3" />
          <p className="text-stone-700 font-medium">조건에 맞는 작품이 없습니다.</p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 px-4 py-2.5 rounded-xl bg-stone-900 text-white text-sm font-semibold"
          >
            조건 지우고 전체 보기
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
          {filtered.slice(0, visibleCount).map(({ book, firstSentence, sentenceCount, minutes }) => {
            const isCurrent = book.id === activeExcerptId;
            return (
              <button
                key={book.id}
                id={`book-card-${book.id}`}
                type="button"
                onClick={() => onSelectExcerpt(book)}
                className={`group flex flex-col text-left bg-white rounded-2xl border p-4 sm:p-5 transition-shadow hover:shadow-md ${
                  isCurrent ? 'border-amber-500 ring-2 ring-amber-500/20' : 'border-stone-200 hover:border-stone-400'
                }`}
              >
                <span className="flex items-center gap-1.5 flex-wrap text-xs">
                  <span className={`font-semibold px-2 py-0.5 rounded-md border ${book.badgeColor}`}>{book.category}</span>
                  <span className="px-2 py-0.5 rounded-md bg-stone-100 text-stone-700">{book.difficulty}</span>
                  {completed.has(book.id) && (
                    <span className="inline-flex items-center gap-0.5 font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700">
                      <Check className="w-3 h-3" />
                      완주
                    </span>
                  )}
                </span>
                <span className="mt-2.5 font-batang text-lg sm:text-xl font-bold text-stone-900">{book.title}</span>
                <span className="mt-0.5 text-sm text-stone-600">
                  {book.author} · 《{book.bookTitle}》
                </span>
                <span className="mt-2 mb-3 font-batang text-sm text-stone-600 leading-relaxed line-clamp-2">{firstSentence}</span>
                <span className="mt-auto pt-3 border-t border-stone-100 flex items-center justify-between gap-2 text-sm">
                  <span className="inline-flex items-center gap-1 text-stone-600">
                    <Clock className="w-4 h-4" />
                    {formatMinutes(minutes)} · {sentenceCount.toLocaleString()}문장
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-800 whitespace-nowrap">
                    {isCurrent ? '이어하기' : '필사하기'}
                    <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {remaining > 0 && (
        <button
          type="button"
          onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
          className="mt-5 mx-auto block w-full sm:w-auto px-8 py-3 rounded-xl bg-white border border-stone-300 hover:border-stone-500 text-stone-800 text-sm font-semibold"
        >
          작품 더 보기 ({remaining}편 남음)
        </button>
      )}
    </div>
  );
};
