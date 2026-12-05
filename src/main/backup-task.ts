import Database from "better-sqlite3";
import { join } from "node:path";
import { exportLibraryBackup, stageLibraryRestoreInProfile } from "../backend/storage/library-backup.js";
import type { BackupTask } from "./run-backup-task.js";

process.parentPort.once("message", ({ data }: { data: BackupTask }) => {
  try {
    if (data.operation === "restore") {
      stageLibraryRestoreInProfile(data.dataRoot, data.schemaVersion, data.path, data.preferences);
    } else {
      const db = new Database(join(data.dataRoot, "reader.db"), { readonly: true, fileMustExist: true });
      try {
        exportLibraryBackup({ db }, data.path, data.preferences);
      } finally {
        db.close();
      }
    }
    process.exit(0);
  } catch {
    process.exit(1);
  }
});
