import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate } from "../../src/backend/storage/database.js";
import { ReadingSessionService } from "../../src/backend/sessions/reading-session-service.js";
import { LibraryService } from "../../src/backend/library/library-service.js";
import { ProgressRepository } from "../../src/backend/storage/progress-repository.js";
import type { TxtReadingLocationV1 } from "../../src/shared/contracts.js";

const location: TxtReadingLocationV1 = {
  locatorVersion: 1, sourceRevision: "r1", format: "txt",
  primary: { kind: "txt", chapterId: "c1", characterOffset: 2 },
  progression: { resource: 0.2, total: 0.1 },
  text: { exact: "文本", prefix: "", suffix: "" },
};

function fixture(now: { value: number }) {
  const db = new Database(":memory:");
  migrate(db);
  db.prepare("INSERT INTO books VALUES ('b1','txt','Book',NULL,?,?)").run(new Date(now.value).toISOString(), new Date(now.value).toISOString());
  db.prepare(`INSERT INTO book_sources(id,book_id,source_path,quick_fingerprint_version,quick_fingerprint,file_size,modified_at,source_revision,availability_status,verified_at)
    VALUES ('s1','b1','book.txt',1,'hash',10,?,'r1','available',?)`)
    .run(new Date(now.value).toISOString(), new Date(now.value).toISOString());
  return { db, service: new ReadingSessionService(db, () => new Date(now.value)) };
}

describe("reading sessions", () => {
  it("preserves new progress and completion against an obsolete source session", () => {
    const { db, service } = fixture({ value: Date.parse("2026-11-23") });
    try {
      const old = service.openSession("b1", "r1", null);
      db.prepare("UPDATE book_sources SET source_revision = 'r2' WHERE book_id = 'b1'").run();
      const next = { ...location, sourceRevision: "r2" };
      service.heartbeat(service.openSession("b1", "r2", null), "b1", next);
      const stale = { ...location, endReached: true as const };
      service.heartbeat(old, "b1", stale);
      service.closeSession(old, "b1", stale);
      expect(new ProgressRepository(db).get("b1")).toEqual(next);
      expect(new LibraryService(db).getBook("b1").finished).toBe(false);
    } finally { db.close(); }
  });
  it("only completes the book on an explicit terminal page event", () => {
    const { db, service } = fixture({ value: Date.parse("2026-07-21T00:00:00Z") });
    try {
      const library = new LibraryService(db);
      const session = service.openSession("b1", "r1", null);
      const endPosition = { ...location, progression: { resource: 1, total: 1 } };
      service.heartbeat(session, "b1", endPosition);
      expect(library.getBook("b1").finished).toBe(false);
      service.heartbeat(session, "b1", { ...endPosition, endReached: true });
      service.closeSession(session, "b1", location);
      expect(library.getBook("b1").finished).toBe(true);
      expect(new ProgressRepository(db).get("b1")).toEqual(location);
    } finally { db.close(); }
  });
  it("persists heartbeat progress and closes transactionally", () => {
    const now = { value: Date.parse("2026-07-21T00:00:00Z") };
    const { db, service } = fixture(now);
    const id = service.openSession("b1", "r1", null);
    now.value += 5_000;
    service.heartbeat(id, "b1", location);
    service.closeSession(id, "b1", location);
    expect(db.prepare("SELECT state FROM reading_sessions WHERE id=?").get(id)).toEqual({ state: "closed" });
    expect(db.prepare("SELECT locator_version FROM reading_progress WHERE book_id='b1'").get()).toEqual({ locator_version: 1 });
    db.close();
  });

  it("marks stale open sessions recovered without losing their locator", () => {
    const now = { value: Date.parse("2026-07-21T00:00:00Z") };
    const { db, service } = fixture(now);
    const id = service.openSession("b1", "r1", location);
    now.value += 120_000;
    expect(service.recoverStaleSessions(60_000)).toEqual([expect.objectContaining({ id, lastLocation: location })]);
    expect(db.prepare("SELECT state FROM reading_sessions WHERE id=?").get(id)).toEqual({ state: "recovered" });
    db.close();
  });

  it.each(["unread", "finished"] as const)("preserves an explicit %s mark through stale session writes", (state) => {
    const now = { value: Date.parse("2026-07-21T00:00:00Z") };
    const { db, service } = fixture(now);
    try {
      const library = new LibraryService(db);
      const progress = new ProgressRepository(db);
      const stale = service.openSession("b1", "r1", null);
      service.heartbeat(stale, "b1", location);
      library.setReadingState("b1", state);
      const marked = progress.get("b1");
      const fresh = service.openSession("b1", "r1", marked);

      service.heartbeat(stale, "b1", location);
      service.closeSession(stale, "b1", location);
      expect(progress.get("b1")).toEqual(marked);
      expect(marked).toEqual(state === "finished" ? location : null);
      expect(library.getBook("b1").finished).toBe(state === "finished");

      const replacement = { ...location, progression: { resource: 0.3, total: 0.3 } };
      service.heartbeat(fresh, "b1", replacement);
      service.closeSession(fresh, "b1", replacement);
      service.closeSession(stale, "b1", location);
      expect(progress.get("b1")).toEqual(replacement);
      expect(library.getBook("b1").finished).toBe(state === "finished");
    } finally { db.close(); }
  });
});
