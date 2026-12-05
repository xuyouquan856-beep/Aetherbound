import { EpubPolicyError } from "./errors.js";

function inspectPercentEscapes(value: string) {
  // ZIP names are literal filenames. Inspect encoded bytes for path delimiters
  // without rejecting ordinary percent signs or altering the actual name.
  return value.replace(/%([0-9a-f]{2})/gi, (_, byte: string) => String.fromCharCode(parseInt(byte, 16)));
}

function assertSafe(value: string) {
  if (!value || value.includes("\0") || value.includes("\\") || value.startsWith("/") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) {
    throw new EpubPolicyError("RESOURCE_BLOCKED", "Unsafe publication path");
  }
  if (value.split("/").some((segment) => segment === "." || segment === "..")) {
    throw new EpubPolicyError("RESOURCE_BLOCKED", "Publication path traversal");
  }
}

export function normalizePublicationPath(value: string): string {
  assertSafe(value);
  const once = inspectPercentEscapes(value);
  const twice = inspectPercentEscapes(once);
  assertSafe(once);
  assertSafe(twice);
  return value;
}

/** Point a local URI reference at its literal ZIP name. */
export function resolvePublicationReference(baseFile: string, reference: string) {
  if (!reference || reference.startsWith("/") || reference.includes("\\")) {
    throw new EpubPolicyError("RESOURCE_BLOCKED", "Invalid publication resource reference");
  }
  try {
    const root = "https://publication.invalid";
    const safeBase = baseFile.split("/").map(part => encodeURIComponent(part)).join("/");
    const resolved = new URL(reference, `${root}/${safeBase}`);
    if (resolved.origin !== root || resolved.search) throw new Error("Reference is not local");
    const segments = resolved.pathname.slice(1).split("/").map(part => decodeURIComponent(part));
    if (segments.some(part => part.includes("/"))) throw new Error("Encoded path separator");
    return { path: normalizePublicationPath(segments.join("/")), fragment: resolved.hash };
  } catch {
    throw new EpubPolicyError("RESOURCE_BLOCKED", "Invalid publication resource reference");
  }
}

/** Escape URI delimiters while retaining readable Unicode and spaces in the contract. */
export function publicationHref(path: string, fragment = "") {
  return path.replace(/[%#?]/g, character => encodeURIComponent(character)) + fragment;
}
