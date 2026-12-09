import { expect, it } from "vitest";
import { mergeProgress, mergeRecord, mergeSessions, portableAppearance } from "../../src/backend/sync/merge.js";

const before = "2026-12-06T00:00:00.000Z";
const after = "2026-12-06T01:00:00.000Z";
const local = { deviceId: "a", updatedAt: before, location: { progression: { total: .25 } } };
const remote = { deviceId: "b", updatedAt: after, location: { progression: { total: .75 } } };

it("signals forward progress for the active reader without replacing its live locator", () => {
  expect(mergeProgress(local, remote, true)).toEqual({ value: remote, notify: true });
  expect(mergeProgress(local, remote, false).notify).toBe(false);
  expect(mergeProgress(remote, local, true)).toEqual({ value: remote, notify: false });
});

it("keeps deletions and resolves equal timestamps independently of replay order", () => {
  const edit = { id: "record", deviceId: "a", updatedAt: after, deletedAt: null as string | null };
  const deletion = { ...edit, deviceId: "b", deletedAt: after };
  expect(mergeRecord(edit, deletion)).toBe(deletion);
  expect(mergeRecord(deletion, edit)).toBe(deletion);
  expect(mergeRecord(deletion, { ...edit, updatedAt: before })).toBe(deletion);
});

it("deduplicates sessions and exports only selected appearance preferences", () => {
  expect(mergeSessions([{ id: "a" }], [{ id: "a" }, { id: "b" }])).toEqual([{ id: "a" }, { id: "b" }]);
  expect(portableAppearance({ theme: "night", fontSize: 22, customFontId: "local", path: "C:/local" })).toEqual({ theme: "night", fontSize: 22 });
});
