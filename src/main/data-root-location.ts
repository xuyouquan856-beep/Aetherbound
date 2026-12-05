import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const activeProfileFile = "active-recovery-profile";
const recoveryProfilePattern = /^recovery-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Keep the default profile on Electron's per-user path; callers may opt in to another root. */
export function resolveReaderDataRoot(userDataPath: string, override?: string): string {
  return resolve(override?.trim() ? override : userDataPath);
}

export function resolveActiveReaderProfile(root: string): string {
  let name: string;
  try {
    name = readFileSync(join(root, activeProfileFile), "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return root;
    throw error;
  }
  const profile = join(root, name);
  if (!recoveryProfilePattern.test(name) || !existsSync(join(profile, "reader.db"))) {
    throw new Error("The selected recovery profile is unavailable.");
  }
  return profile;
}

export function activateRecoveredReaderProfile(root: string, restore: (directory: string) => void) {
  const name = `recovery-${randomUUID()}`;
  const profile = join(root, name);
  restore(profile);
  const temporary = join(root, `.${name}.partial`);
  try {
    writeFileSync(temporary, name, { flag: "wx", flush: true });
    renameSync(temporary, join(root, activeProfileFile));
  } finally {
    rmSync(temporary, { force: true });
  }
  return profile;
}
