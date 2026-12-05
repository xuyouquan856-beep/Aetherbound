import {
  compareAnnotationVersions,
  type ReadingRecord,
} from "../../../../shared/reading-records.js";
import type { ReadingLocationV1 } from "../../../../shared/contracts.js";

export function recordAnchorKey(record: {
  text: string;
  location: ReadingLocationV1 | null;
  endLocation?: ReadingLocationV1 | null;
}) {
  if (!record.location) return null;
  return JSON.stringify([
    record.text,
    record.location.sourceRevision,
    record.location.primary,
    record.endLocation?.primary ?? null,
  ]);
}
export function groupAnnotations(records: ReadingRecord[]) {
  const groups = new Map<string, ReadingRecord[]>();
  for (const record of records) {
    if (record.kind !== "highlight" && record.kind !== "note") continue;
    const key = recordAnchorKey(record) ?? record.id;
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  return [...groups.values()].map((items) => {
    const sorted = [...items].sort(compareAnnotationVersions);
    return { record: sorted[0], previous: sorted.slice(1) };
  });
}

export function recordsForExport(
  groups: Array<{ record: ReadingRecord; previous: ReadingRecord[] }>,
) {
  return groups.flatMap((group) => [group.record, ...group.previous]);
}
