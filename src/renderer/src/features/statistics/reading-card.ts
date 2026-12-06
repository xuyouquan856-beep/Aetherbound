import type { ReadingAnalytics } from "../../../../shared/contracts.js";
import type { ReadingRecord } from "../../../../shared/reading-records.js";

export function readingTimeLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (seconds > 0 && minutes === 0) return "不到 1 分钟";
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
}

export async function renderReadingCard(period: string, collection: string, stats: ReadingAnalytics, quote?: ReadingRecord) {
  const canvas = document.createElement("canvas");
  canvas.width = 1000;
  canvas.height = 720;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.fillStyle = "#10213a";
  context.fillRect(0, 0, 1000, 720);
  context.strokeStyle = "#365470";
  context.strokeRect(34, 34, 932, 652);
  const write = (value: string, x: number, y: number, font: string, color = "#dceeff", maxWidth = 850) => {
    context.font = `${font} "Segoe UI", "Microsoft YaHei UI", sans-serif`;
    context.fillStyle = color;
    const words = Array.from(value.replace(/\s+/g, " ").trim());
    let line = "";
    while (words.length && context.measureText(`${line}${words[0]}…`).width <= maxWidth) line += words.shift();
    context.fillText(words.length ? `${line}…` : line, x, y);
  };
  write("星海阅读卡片", 76, 113, "600 42px");
  write(collection ? `${period} · ${collection}` : period, 78, 158, "23px", "#aec7df");
  write(readingTimeLabel(stats.days.reduce((sum, day) => sum + day.seconds, 0)), 76, 255, "600 62px", "#a8eaff");
  stats.books.slice(0, 3).forEach((book, index) => write(`《${book.label}》  ${readingTimeLabel(book.seconds)}`, 78, 331 + 42 * index, "22px"));
  if (quote) {
    write(`“${quote.excerpt || quote.text}”`, 78, 535, "27px", "#dceeff");
    write(`《${quote.bookTitle}》${quote.author ? ` · ${quote.author}` : ""}`, 78, 578, "20px", "#aec7df");
  }
  write("Aetherbound", 78, 645, "20px", "#aec7df");
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(value => value ? resolve(value) : reject(new Error("PNG unavailable")), "image/png");
  });
  return new Uint8Array(await blob.arrayBuffer());
}
