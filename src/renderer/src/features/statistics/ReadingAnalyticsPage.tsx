import { useEffect, useState } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
import type { CollectionSummary, ReaderApi, ReadingAnalytics } from "../../../../shared/contracts.js";
import type { ReadingRecord } from "../../../../shared/reading-records.js";
import { readingTimeLabel, renderReadingCard } from "./reading-card.js";

type Rank = "books" | "formats" | "tags";
const ranks: Record<Rank, string> = { books: "书籍", formats: "格式", tags: "标签" };

export function ReadingAnalyticsPage({ api, collections }: { api: ReaderApi; collections: CollectionSummary[] }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(0);
  const [collectionId, setCollectionId] = useState("");
  const [rank, setRank] = useState<Rank>("books");
  const [stats, setStats] = useState<ReadingAnalytics | null>(null);
  const [quotes, setQuotes] = useState<ReadingRecord[]>([]);
  const [quoteId, setQuoteId] = useState("");
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useState("");
  const period = `${year} 年${month ? ` ${month} 月` : ""}`;

  useEffect(() => {
    let current = true;
    setStats(null);
    setStatus("");
    void api.settings.getReadingAnalytics?.({ year, ...(month && { month }), ...(collectionId && { collectionId }) })
      .then(value => { if (current) setStats(value); })
      .catch(() => { if (current) setStatus("无法加载阅读统计。"); });
    return () => { current = false; };
  }, [api, year, month, collectionId]);

  useEffect(() => {
    let current = true;
    setQuotes([]);
    setQuoteId("");
    if (api.records) void Promise.all([
      api.records.list({ kind: "quote" }),
      collectionId ? api.collections.get(collectionId) : null,
    ]).then(([records, collection]) => {
      const members = collection && new Set(collection.books.map(book => book.id));
      if (current) setQuotes(records.filter(record => !members || (record.bookId !== null && members.has(record.bookId))));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [api, collectionId]);

  async function saveCard() {
    if (!stats || !api.settings.exportReadingCard || exporting) return;
    setExporting(true);
    setStatus("");
    try {
      const bytes = await renderReadingCard(period, collections.find(collection => collection.id === collectionId)?.name ?? "", stats, quotes.find(quote => quote.id === quoteId));
      if (await api.settings.exportReadingCard(bytes)) setStatus("已导出星海阅读卡片。");
    } catch { setStatus("无法导出星海阅读卡片。"); }
    finally { setExporting(false); }
  }

  const max = Math.max(1, ...(stats?.[rank].map(entry => entry.seconds) ?? []));
  const weekday = (new Date(year, (month || 1) - 1, 1).getDay() + 6) % 7;
  return <section className="reading-analytics" aria-labelledby="reading-analytics-title">
    <header>
      <h1 id="reading-analytics-title">阅读统计</h1>
      <div className="reading-analytics__filters">
        <label>年份 <input type="number" min="1970" max={now.getFullYear()} defaultValue={year} onBlur={event => {
          const value = event.target.valueAsNumber;
          if (Number.isInteger(value) && value >= 1970 && value <= now.getFullYear()) setYear(value);
          else event.target.value = String(year);
        }} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /></label>
        <label>周期 <select value={month} onChange={event => setMonth(Number(event.target.value))}>
          <option value="0">全年</option>
          {Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>{index + 1} 月</option>)}
        </select></label>
        <label>珍藏 <select value={collectionId} onChange={event => setCollectionId(event.target.value)}>
          <option value="">全书库</option>
          {collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
        </select></label>
      </div>
    </header>
    {stats ? <>
      <dl className="reading-analytics__metrics">
        {[["总时长", readingTimeLabel(stats.total)], ["本周", readingTimeLabel(stats.week)], ["本月", readingTimeLabel(stats.month)], ["今年", readingTimeLabel(stats.year)],
          ["连续阅读", `${stats.streak} 天`], ["已读", `${stats.finished} 本`], ["在读", `${stats.reading} 本`], ["摘录", `${stats.quotes} 条`]].map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <section aria-labelledby="reading-heatmap">
        <h2 id="reading-heatmap">每日阅读 · {period}</h2>
        <div className="reading-analytics__heatmap">
          <svg viewBox={`0 0 ${Math.ceil((stats.days.length + weekday) / 7) * 15} 105`} role="img" aria-label={`${period}每日阅读热力图`}>
            {stats.days.map(({ date, seconds }, index) => <rect key={date} x={Math.floor((index + weekday) / 7) * 15} y={(index + weekday) % 7 * 15}
              width="12" height="12" rx="2" data-intensity={seconds === 0 ? 0 : seconds < 900 ? 1 : seconds < 1800 ? 2 : seconds < 3600 ? 3 : 4}>
              <title>{date} · {readingTimeLabel(seconds)}</title>
            </rect>)}
          </svg>
        </div>
        <p className="reading-analytics__muted">{stats.days.filter(day => day.seconds > 0).length} 个阅读日 · {readingTimeLabel(stats.days.reduce((sum, day) => sum + day.seconds, 0))}</p>
      </section>
      <section aria-label="阅读排行">
        <h2>阅读时长排行</h2>
        <div className="reading-analytics__ranks" role="group" aria-label="排行方式">{(Object.keys(ranks) as Rank[]).map(value =>
          <button key={value} type="button" className="button" aria-pressed={rank === value} onClick={() => setRank(value)}>{ranks[value]}</button>)}</div>
        {stats[rank].length ? <ol>{stats[rank].map(item => <li key={item.id ?? item.label}>
          <span>{item.label}</span><span>{readingTimeLabel(item.seconds)}</span>
          <svg viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width={item.seconds / max * 100} height="4" rx="1" /></svg>
        </li>)}</ol> : <p className="reading-analytics__muted">本周期暂无排行。</p>}
      </section>
      <section aria-label="星海阅读卡片" className="reading-analytics__export">
        <h2>星海阅读卡片</h2>
        <label>精选摘录 <select value={quoteId} onChange={event => setQuoteId(event.target.value)}>
          <option value="">不添加摘录</option>
          {quotes.map(quote => <option key={quote.id} value={quote.id}>{quote.bookTitle} · {(quote.excerpt || quote.text).slice(0, 48)}</option>)}
        </select></label>
        <button type="button" className="button button--primary" disabled={exporting} onClick={() => void saveCard()}><DownloadSimple size={17} />导出 PNG</button>
      </section>
    </> : !status && <p role="status">正在加载阅读统计…</p>}
    {status && <p role="status">{status}</p>}
  </section>;
}
