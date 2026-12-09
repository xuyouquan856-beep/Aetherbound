import { PortableAppearanceFields } from "../../shared/sync.js";

type Version = { updatedAt: string; deviceId: string; operationId?: string };
type Progress = Version & { location: { progression: { total?: number } } };
type RecordVersion = Version & { id: string; deletedAt: string | null };

export function compareSyncVersions(a: Version, b: Version): number {
  const order = (left: string, right: string) => left === right ? 0 : left > right ? 1 : -1;
  return order(a.updatedAt, b.updatedAt) || order(a.deviceId, b.deviceId)
    || order(a.operationId ?? "", b.operationId ?? "");
}

export function mergeProgress<T extends Progress>(local: T | undefined, remote: T, active: boolean) {
  const value = !local || compareSyncVersions(remote, local) > 0 ? remote : local;
  const previous = local?.location.progression.total;
  const next = remote.location.progression.total;
  return { value, notify: active && value === remote && next !== undefined && next > (previous ?? 0) };
}

export function mergeRecord<T extends RecordVersion>(local: T | undefined, remote: T): T {
  if (!local) return remote;
  const date = (remote.deletedAt ?? remote.updatedAt).localeCompare(local.deletedAt ?? local.updatedAt);
  const order = date || Number(Boolean(remote.deletedAt)) - Number(Boolean(local.deletedAt)) || compareSyncVersions(remote, local);
  return order > 0 ? remote : local;
}

export function mergeSessions<T extends { id: string }>(local: readonly T[], remote: readonly T[]): T[] {
  const merged = new Map(local.map(session => [session.id, session]));
  for (const session of remote) if (!merged.has(session.id)) merged.set(session.id, session);
  return [...merged.values()];
}

export function portableAppearance<T extends object>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => Object.hasOwn(PortableAppearanceFields, key)));
}
