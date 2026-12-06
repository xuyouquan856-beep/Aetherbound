import { useState, useCallback, useMemo, useRef, useEffect, type ReactNode } from "react";
import type { ReaderExtrasApi, IndexOverview } from "../../../../shared/reader-extras.js";
import type { BookSummary, FulltextSearchResult } from "../../../../shared/contracts.js";
import { BookFormats, type BookFormat } from "../../../../shared/book-formats.js";

type Props = {
  active?: boolean;
  extras?: ReaderExtrasApi;
  books?: BookSummary[];
  onSearch(query: string, offset?: number, format?: BookFormat): Promise<FulltextSearchResult[]>;
  onOpenBook(bookId: string): void;
  onOpenResult?(result: FulltextSearchResult, query: string): void;
};

function renderHighlightedSnippet(snippet: string, keyword: string): ReactNode {
  const needle = keyword.trim();
  if (!needle) return snippet;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = snippet.split(new RegExp(`(${escaped})`, "gi"));
  if (parts.length <= 1) return snippet;
  const lowerNeedle = needle.toLocaleLowerCase();
  return parts.map((part, index) =>
    part.toLocaleLowerCase() === lowerNeedle ? (
      <mark key={index} className="search-result-highlight">{part}</mark>
    ) : (
      part
    ),
  );
}

export function FulltextSearchPage({ active = true, books = [], extras, onSearch, onOpenBook, onOpenResult }: Props) {
  const [overview, setOverview] = useState<IndexOverview | null>(null);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (!extras || !active) return;
    let current = true;
    let pending = false;
    const refresh = async () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try { const value = await extras.indexOverview(); if (current) setOverview(value); }
      catch { if (current) setOverview(null); }
      finally { pending = false; }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => { current = false; clearInterval(timer); };
  }, [extras, active]);
  const pageSize = 20;
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState<BookFormat | "">("");
  const [submittedFormat, setSubmittedFormat] = useState<BookFormat | "">("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [results, setResults] = useState<FulltextSearchResult[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const requestId = useRef(0);
  useEffect(() => () => { requestId.current++; }, []);
  const bookById = useMemo(() => new Map(books.map((book) => [book.id, book])), [books]);

  const handleSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const currentRequest = ++requestId.current;
    setSearching(true);
    setError(null);
    setResults([]);
    setHasMore(false);
    setSubmittedQuery(trimmed);
    setSubmittedFormat(format);
    try {
      const r = await (format ? onSearch(trimmed, 0, format) : onSearch(trimmed));
      if (requestId.current !== currentRequest) return;
      setResults(r);
      setHasMore(r.length === pageSize);
      setSearched(true);
    } catch (e) {
      if (requestId.current !== currentRequest) return;
      setError(e instanceof Error ? e.message : "搜索失败");
      setResults([]);
    } finally {
      if (requestId.current === currentRequest) setSearching(false);
    }
  }, [query, format, onSearch]);

  const loadMore = useCallback(async () => {
    if (searching || !hasMore || !submittedQuery) return;
    const currentRequest = ++requestId.current;
    setSearching(true);
    setError(null);
    try {
      const next = await (submittedFormat
        ? onSearch(submittedQuery, results.length, submittedFormat)
        : onSearch(submittedQuery, results.length));
      if (requestId.current !== currentRequest) return;
      setResults((current) => [...current, ...next]);
      setHasMore(next.length === pageSize);
    } catch (e) {
      if (requestId.current !== currentRequest) return;
      setError(e instanceof Error ? e.message : "搜索失败");
    } finally {
      if (requestId.current === currentRequest) setSearching(false);
    }
  }, [hasMore, onSearch, results.length, searching, submittedQuery, submittedFormat]);

  return (
    <section className="page fulltext-search-page" aria-labelledby="fulltext-title">
      <header className="page-header">
        <div className="library-page-title"><span className="library-page-index">06</span><h1 id="fulltext-title">全库搜索</h1><span className="library-page-rule" /></div>
      </header>
      <p>搜索所有已索引书籍的正文，点击结果回到原文。</p>
      {overview && <div className="search-index-status" role="status">
        <span>已索引 {overview.ready} / {overview.total} 本 · 待准备 {overview.pending} 本 · 失败 {overview.error} 本</span>
        {(overview.pending > 0 || overview.error > 0) && <button type="button" className="button" disabled={retrying} onClick={async () => {
          setRetrying(true);
          try { await extras?.retryIndex(); setOverview(await extras!.indexOverview()); }
          catch { setError("索引暂时无法重试，请稍后再试。"); }
          finally { setRetrying(false); }
        }}>重试未完成的索引</button>}
      </div>}

      <div className="search-bar-row">
        <input
          type="search"
          className="search-input"
          placeholder="搜索正文内容..."
          aria-label="全文搜索关键词"
          value={query}
          maxLength={200}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSearch()}
        />
        <select aria-label="全文搜索格式" value={format} onChange={event => setFormat(event.target.value as BookFormat | "")}>
          <option value="">全部格式</option>
          {BookFormats.map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}
        </select>
        <button className="button button--primary" onClick={handleSearch} disabled={searching || !query.trim()}>
          {searching ? "搜索中..." : "搜索"}
        </button>
      </div>

      {error && <div className="notice notice--error">{error}</div>}

      {searched && results.length === 0 && !error && !searching && (
        <div className="empty-state">
          <p>未找到匹配结果</p>
        </div>
      )}

      {results.length > 0 && (
        <ul className="search-results">
          {results.map((r, i) => {
            const book = bookById.get(r.bookId);
            return (
              <li key={`${r.bookId}-${r.unitIndex}-${i}`} className="search-result-item">
                <button
                  type="button"
                  className="search-result-link"
                  onClick={() => onOpenResult ? onOpenResult(r, submittedQuery || query.trim()) : onOpenBook(r.bookId)}
                >
                  <span className="search-result-head">
                    <span className="search-result-title">{r.title}</span>
                    {book && (
                      <span className="search-result-meta">
                        {book.author ? <span>{book.author}</span> : null}
                        <span className="book-tile__format-badge">{book.format.toUpperCase()}</span>
                      </span>
                    )}
                  </span>
                  <span className="search-result-snippet">
                    {renderHighlightedSnippet(r.matchSnippet, submittedQuery)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && <button className="button" type="button" onClick={loadMore} disabled={searching}>
        {searching ? "加载中..." : "加载更多结果"}
      </button>}
    </section>
  );
}

