// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { confirm } from "@tauri-apps/plugin-dialog";
import { en } from "@/lib/i18n";
import { useSettingsStore } from "@/store/SettingsStore";
import CredentialField, { useCredential } from "../CredentialField";
import SettingsDialog from "../SettingsDialog";
import { useUiStore } from "@/store/UiStore";
import CredentialMigrationNotice from "../CredentialMigrationNotice";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), confirm: vi.fn() }));

function PasswordField() {
  const field = useCredential("sync", true);
  return <CredentialField field={field} />;
}

describe("credential handling", () => {
  let root: Root;
  let container: HTMLDivElement;
  const ipc = vi.mocked(invoke);

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    useSettingsStore.setState({ t: en });
    ipc.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("only starts migration on user action and keeps conflicts visible", async () => {
    ipc.mockResolvedValueOnce(true).mockRejectedValueOnce("legacy_conflict");
    await act(async () => root.render(<CredentialMigrationNotice />));
    expect(ipc.mock.calls).toEqual([["has_legacy_credentials"]]);
    expect(container.textContent).toContain(en.legacyNotice);
    await act(async () => container.querySelector("button")!.click());
    expect(ipc).toHaveBeenLastCalledWith("migrate_legacy_credentials");
    expect(container.textContent).toContain(en.legacyConflict);
    ipc.mockResolvedValueOnce(undefined);
    await act(async () => container.querySelector("button")!.click());
    expect(container.textContent).toContain(en.legacyDone);
  });

  it("does not mistake locked storage for a missing password or echo errors", async () => {
    ipc
      .mockRejectedValueOnce("sensitive platform error")
      .mockResolvedValueOnce({ state: "bound", cleanup: false });
    await act(async () => root.render(<PasswordField />));
    expect(container.textContent).toContain(en.credentialError);
    expect(container.textContent).not.toContain("sensitive platform error");
    expect(container.querySelector("input")).toBeNull();
    await act(async () => container.querySelector("button")!.click());
    expect(container.textContent).toContain(en.davKeySetNotice);
  });

  it("does not claim success on a failed deletion", async () => {
    ipc.mockResolvedValueOnce({ state: "bound", cleanup: false }).mockRejectedValueOnce("denied");
    await act(async () => root.render(<PasswordField />));
    const remove = [...container.querySelectorAll("button")].find((b) => b.textContent === en.remove)!;
    await act(async () => remove.click());
    expect(ipc).toHaveBeenLastCalledWith("manage_credential", { kind: "sync", cleanup: false });
    expect(container.textContent).toContain(en.credentialError);
    expect(container.textContent).toContain(en.davKeySetNotice);
  });
  it.each([
    [en.tabAi, [en.baseUrl, en.model]],
    [en.tabSync, [en.serverUrl, en.username, en.remoteFolder]],
  ] as const)("labels the %s fields and keeps Save outside the scroll area", async (tab, labels) => {
    ipc.mockResolvedValue({ state: "missing", cleanup: false });
    useUiStore.getState().setSettingsOpen(true);
    await act(async () => root.render(<SettingsDialog />));
    const button = (name: string) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === name)!;
    await act(async () => button(tab).click());
    const fields = [...container.querySelectorAll<HTMLInputElement>("fieldset input:not([type])")];
    expect(fields.map((input) => input.labels?.[0]?.textContent)).toEqual(labels);
    const scroller = container.querySelector("fieldset")!.parentElement!;
    expect(scroller.contains(button(en.saveSettings))).toBe(false);
    act(() => useUiStore.getState().setSettingsOpen(false));
  });

  it("does not publish an edited destination or password when closing the dialog", async () => {
    ipc.mockResolvedValue({ state: "missing", cleanup: false });
    useSettingsStore.setState({ webdavUrl: "https://original.test" });
    useUiStore.getState().setSettingsOpen(true);
    await act(async () => root.render(<SettingsDialog />));
    const select = () =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === en.tabSync)!.click();
    await act(async () => select());
    const url = () => container.querySelector<HTMLInputElement>('input[placeholder^="https://dav"]')!;
    const password = () => container.querySelector<HTMLInputElement>('input[type="password"]')!;
    const type = (input: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => {
      type(url(), "https://other.test");
      type(password(), "not-saved");
    });
    expect(url().value).toBe("https://other.test");
    expect(useSettingsStore.getState().webdavUrl).toBe("https://original.test");
    await act(async () => useUiStore.getState().setSettingsOpen(false));
    await act(async () => useUiStore.getState().setSettingsOpen(true));
    await act(async () => select());
    expect(url().value).toBe("https://original.test");
    expect(password().value).toBe("");
    expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["credential_status", "credential_status"]);
  });
  it.each(["cancel", "reject"])(
    "awaits confirmation before binding and fails closed on %s",
    async (outcome) => {
      ipc
        .mockResolvedValueOnce({ state: "unbound", cleanup: false })
        .mockResolvedValueOnce("https://example.test");
      let settle!: () => void;
      const pending = new Promise<boolean>((resolve, reject) => {
        settle = () => (outcome === "cancel" ? resolve(false) : reject(new Error("denied")));
      });
      vi.mocked(confirm).mockReturnValueOnce(pending);
      vi.stubGlobal("confirm", () => pending);
      useUiStore.getState().setSettingsOpen(true);
      await act(async () => root.render(<SettingsDialog />));
      const click = (name: string) =>
        [...container.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
      await act(async () => click(en.tabAi));
      await act(async () => click(en.saveSettings));
      expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["credential_status", "binding_target"]);
      await act(async () => settle());
      expect(ipc).not.toHaveBeenCalledWith("save_service", expect.anything());
      vi.restoreAllMocks();
    },
  );
  it("does not show success for the old server after editing the URL", async () => {
    let done!: (value: unknown) => void;
    ipc
      .mockResolvedValueOnce({ state: "bound", cleanup: false })
      .mockReturnValueOnce(
        new Promise((r) => {
          done = r;
        }),
      )
      .mockResolvedValueOnce({ state: "bound", cleanup: false });
    useSettingsStore.setState({ webdavUrl: "https://original.test" });
    useUiStore.getState().setSettingsOpen(true);
    await act(async () => root.render(<SettingsDialog />));
    const click = (name: string) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
    await act(async () => click(en.tabSync));
    await act(async () => click(en.testConnection));
    const url = container.querySelector<HTMLInputElement>('input[placeholder^="https://dav"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        url,
        "https://changed.test",
      );
      url.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => done(undefined));
    expect(container.textContent).not.toContain(en.connected);
    await act(async () => click(en.tabGeneral));
    await act(async () => click(en.tabSync));
    expect(container.querySelector<HTMLInputElement>('input[placeholder^="https://dav"]')!.value).toBe(
      "https://changed.test",
    );
  });
});
