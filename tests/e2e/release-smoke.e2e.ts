import { expect, test, _electron as electron, type ElectronApplication } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { createEpubFixture } from "./fixtures/epub-fixture.js";
import { migrate, migrations, LATEST_SCHEMA_VERSION } from "../../src/backend/storage/database.js";
import { repairCompletedScanPhaseStatements } from "../../src/backend/storage/migrations/007-repair-completed-scan-phase.js";
import { fullContentHash, quickFingerprint } from "../../src/backend/library/fingerprint.js";

test("packaged release imports into an isolated profile and survives a restart", async () => {
  test.setTimeout(120_000);
  const executablePath = resolve(process.env.READER_E2E_EXECUTABLE ?? "release/distribution/win-unpacked/Aetherbound.exe");
  test.skip(!existsSync(executablePath), "Build the current packaged app first.");

  const root = await mkdtemp(join(tmpdir(), "aetherbound-release-smoke-"));
  const dataRoot = join(root, "profile");
  const booksRoot = join(root, "books");
  await mkdir(booksRoot);
  const txtPath = join(booksRoot, "发行版测试书.txt");
  await writeFile(txtPath, "发行版测试书\n\n第一章\n这是一次隔离书库的安装包验证。", "utf8");
  const epubPath = await createEpubFixture(booksRoot);
  const originalTxt = await stat(txtPath);
  const originalEpub = await stat(epubPath);
  let application: ElectronApplication | undefined;

  const launch = () => electron.launch({
    executablePath,
    env: { ...process.env, READER_DATA_ROOT: dataRoot },
  });

  try {
    application = await launch();
    await application.evaluate(({ dialog }, paths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths, bookmarks: [] });
    }, [txtPath, epubPath]);
    const page = await application.firstWindow();
    await page.waitForURL((url) => url.protocol === "reader-app:");
    await page.getByRole("button", { name: "导入", exact: true }).click();
    await page.getByRole("menuitem", { name: "导入书籍文件" }).click();
    await expect(page.getByRole("status", { name: "书籍文件导入结果" })).toContainText("新加入 2", { timeout: 60_000 });

    await application.close();
    application = undefined;
    const db = new Database(join(dataRoot, "reader.db"), { readonly: true, fileMustExist: true });
    try {
      expect((db.prepare("SELECT COUNT(*) AS count FROM books").get() as { count: number }).count).toBe(2);
    } finally {
      db.close();
    }

    application = await launch();
    const restarted = await application.firstWindow();
    await restarted.waitForURL((url) => url.protocol === "reader-app:");
    await restarted.getByRole("button", { name: "全部书籍" }).first().click();
    await expect(restarted.getByText("发行版测试书").first()).toBeVisible();
    await expect(restarted.getByText("EPUB 验收书").first()).toBeVisible();

    expect((await stat(txtPath)).size).toBe(originalTxt.size);
    expect((await stat(epubPath)).size).toBe(originalEpub.size);
  } finally {
    if (application) await application.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("packaged release upgrades an interrupted v6 library and retains its pre-upgrade snapshot", async () => {
  const executablePath = resolve(process.env.READER_E2E_EXECUTABLE ?? "release/distribution/win-unpacked/Aetherbound.exe");
  test.skip(!existsSync(executablePath), "Build the current packaged app first.");
  const root = await mkdtemp(join(tmpdir(), "aetherbound-release-upgrade-"));
  const profile = join(root, "profile");
  const source = join(root, "旧书库验收书.txt");
  let app: ElectronApplication | undefined;
  try {
    await mkdir(profile);
    await writeFile(source, "旧书库验收书\n\n升级前保存的书籍正文。");
    const facts = await quickFingerprint(source);
    const hash = await fullContentHash(source);
    const legacy = new Database(join(profile, "reader.db"));
    try {
      migrate(legacy, migrations.filter(migration => migration.version <= 6));
      legacy.exec(`
        INSERT INTO books(id,format,title,created_at,updated_at) VALUES ('legacy','txt','旧书库验收书','now','now');
        INSERT INTO library_roots(id,root_path,display_name,created_at,updated_at) VALUES ('root','C:/fixture','验收目录','now','now');
        INSERT INTO scan_jobs(id,root_id,state,phase,cursor_json,counters_json,started_at,last_heartbeat_at)
          VALUES ('job','root','running','local_resolution','{}','{}','now','now');
      `);
      legacy.prepare(`
        INSERT INTO book_sources(id,book_id,source_path,quick_fingerprint_version,quick_fingerprint,full_content_hash_algorithm,
          full_content_hash,file_size,modified_at,source_revision,availability_status,verified_at)
        VALUES ('source','legacy',?,?,?,'sha256',?,?,?,'revision','available','now')
      `).run(source, facts.version, facts.fingerprint, hash, facts.fileSize, facts.modifiedAt);
      for (const sql of repairCompletedScanPhaseStatements.slice(0, 4)) legacy.exec(sql);
    } finally { legacy.close(); }
    app = await electron.launch({ executablePath, env: { ...process.env, READER_DATA_ROOT: profile } });
    const page = await app.firstWindow();
    await page.getByRole("region", { name: "最近加入" }).getByRole("button", { name: "打开《旧书库验收书》" }).click();
    await expect(page.getByTestId("reading-scroller")).toContainText("升级前保存的书籍正文。");
    await app.close();
    app = undefined;
    const backups = await readdir(join(profile, "backups"));
    expect(backups).toEqual([expect.stringMatching(/^reader-v6-/)]);
    const snapshot = new Database(join(profile, "backups", backups[0]!), { readonly: true });
    const upgraded = new Database(join(profile, "reader.db"), { readonly: true });
    try {
      expect(snapshot.prepare("SELECT max(version) FROM schema_migrations").pluck().get()).toBe(6);
      expect(upgraded.prepare("SELECT max(version) FROM schema_migrations").pluck().get()).toBe(LATEST_SCHEMA_VERSION);
      expect(upgraded.prepare("SELECT root_id FROM scan_jobs WHERE id='job'").pluck().get()).toBe("root");
      expect(upgraded.pragma("foreign_key_check")).toEqual([]);
    } finally {
      upgraded.close();
      snapshot.close();
    }
  } finally {
    await app?.close().catch(() => undefined);
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
