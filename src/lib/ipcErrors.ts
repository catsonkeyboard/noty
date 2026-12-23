import type { Translations } from "./i18n";

// During migration both old strings and structured rejections can reach callers.
// Do not render a server body, URL, path or platform exception as a fallback.
const messages = {
  config_invalid: "configError",
  config_unavailable: "configError",
  config_save_failed: "configError",
  credential_unavailable: "credentialError",
  credential_required: "needCredential",
  credential_mismatch: "needCredential",
  legacy_conflict: "legacyConflict",
  legacy_file_error: "legacyFileError",
  cleanup_pending: "cleanupPending",
  invalid_endpoint: "badEndpoint",
  sync_busy: "syncBusy",
  missing_root: "missingRoot",
  incomplete_listing: "incompleteListing",
  invalid_snapshot: "snapshotError",
  snapshot_unavailable: "snapshotError",
  weak_etag: "syncSkipped",
  remote_changed: "planChanged",
  plan_changed: "planChanged",
  vault_changed: "planChanged",
  sync_failed: "syncFailedLabel",
  note_conflict: "noteConflict",
  note_missing: "noteMissing",
  entry_exists: "entryExists",
  invalid_frontmatter: "metadataError",
  invalid_vault: "fileError",
  invalid_path: "fileError",
  vault_unavailable: "fileError",
  vault_error: "fileError",
  storage_busy: "fileError",
  search_failed: "indexFailed",
  scan_failed: "indexFailed",
  session_closed: "indexFailed",
  watch_failed: "watchFallback",
  model_required: "modelRequired",
  header_timeout: "requestTimeout",
  stream_idle_timeout: "requestTimeout",
  invalid_stream: "streamFailed",
  stream_event_too_large: "streamFailed",
  stream_error: "streamFailed",
  api_error: "serviceFailed",
  network_error: "networkError",
  ai_failed: "serviceFailed",
  save_failed: "statusError",
} as const satisfies Record<string, keyof Translations>;
export type ErrorCode = keyof typeof messages;
export function errorCode(error: unknown): ErrorCode | undefined {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : error;
  return typeof code === "string" && Object.hasOwn(messages, code) ? (code as ErrorCode) : undefined;
}
export function errorMessage(
  error: unknown,
  t: Translations,
  fallback: keyof Translations = "serviceFailed",
): string {
  const code = errorCode(error);
  return t[code ? messages[code] : fallback];
}
