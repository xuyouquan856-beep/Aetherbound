import { Worker } from "node:worker_threads";
import { TxtChapterRuleSchema, type TxtChapterRule } from "../../shared/txt-chapter-rule.js";
import { parseTxtDocument, type TxtHeading } from "./chapters.js";

// The worker source is constant. User input is passed only through workerData.
const workerSource = String.raw`
  const { parentPort, workerData } = require("node:worker_threads");
  const { text, expression } = workerData;
  const pattern = new RegExp(expression, "u");
  const headings = [];
  const lines = /[^\r\n]+/g;
  for (const line of text.matchAll(lines)) {
    if (line[0].length > 1024) continue;
    const match = pattern.exec(line[0]);
    if (!match?.[0] || !line[0].trim()) continue;
    headings.push({ title: line[0].trim().slice(0, 256), startOffset: line.index });
    if (headings.length > 10000) break;
  }
  parentPort.postMessage(headings.length <= 10000 ? headings : []);
`;

function customHeadings(text: string, expression: string, timeoutMs: number) {
  return new Promise<TxtHeading[]>((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(workerSource, {
        eval: true,
        workerData: { text, expression },
        resourceLimits: { maxOldGenerationSizeMb: 64 },
      });
    } catch {
      resolve([]);
      return;
    }
    const timer = setTimeout(() => void worker.terminate(), timeoutMs);
    function finish(headings: TxtHeading[]) {
      clearTimeout(timer);
      resolve(headings);
    }
    worker.once("message", (headings: TxtHeading[]) => finish(headings));
    worker.once("error", () => finish([]));
    worker.once("exit", () => finish([]));
  });
}

export async function parseTxtWithChapterRule(
  text: string,
  revision: string,
  title?: string,
  rule?: TxtChapterRule,
  timeoutMs = 750,
) {
  const valid = TxtChapterRuleSchema.safeParse(rule);
  const expression = valid.success ? valid.data.expression : undefined;
  const headings = expression ? await customHeadings(text, expression, timeoutMs) : undefined;
  return parseTxtDocument(text, revision, title, {
    preset: rule?.preset ?? "default",
    headings,
  });
}
