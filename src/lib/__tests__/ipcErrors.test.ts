import { expect, it } from "vitest";
import { en } from "../i18n";
import { errorCode, errorMessage } from "../ipcErrors";

it("retains old strings and structured business codes without copying any detail", () => {
  for (const code of [
    "note_conflict",
    "note_missing",
    "cleanup_pending",
    "legacy_conflict",
    "credential_mismatch",
  ]) {
    expect(errorCode({ code, detail: "secret" })).toEqual(code);
    expect(errorCode(code)).toBe(code);
  }
  expect(errorMessage({ code: "credential_unavailable" }, en)).toBe(en.credentialError);
  expect(errorMessage({ code: "credential_required" }, en)).toBe(en.needCredential);
  for (const failure of [null, {}, { code: "secret" }, new Error("secret"), "https://secret.invalid"]) {
    expect(errorMessage(failure, en)).toBe(en.serviceFailed);
  }
});
