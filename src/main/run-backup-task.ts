import { join } from "node:path";
import { utilityProcess } from "electron";
import type { OpenedDatabase } from "../backend/storage/database.js";

export type BackupTask = {
  operation: "export" | "restore";
  path: string;
  dataRoot: string;
  schemaVersion: number;
  preferences: Record<string, string>;
};

export function runBackupTask(operation: BackupTask["operation"], opened: OpenedDatabase, path: string, preferences: Record<string, string>) {
  const { dataRoot, schemaVersion } = opened;
  return new Promise<void>((resolve, reject) => {
    const child = utilityProcess.fork(join(__dirname, "backup-task.js"), [], { serviceName: "Aetherbound 书库备份" });
    child.once("spawn", () => child.postMessage({ operation, path, dataRoot, schemaVersion, preferences } satisfies BackupTask));
    child.once("exit", code => {
      if (code === 0) resolve();
      else reject(new Error("书库备份操作失败"));
    });
  });
}
