import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useSettingsStore as settings } from "../SettingsStore";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
it("does not publish failed config changes", async () => {
  vi.mocked(invoke).mockRejectedValueOnce("disk full");
  settings.setState({ theme: "light" });
  await settings.getState().setTheme("dark");
  expect(settings.getState().theme).toBe("light");
  expect(settings.getState().configError).toBe(true);
});
it("appearance patches cannot replace service settings", async () => {
  vi.mocked(invoke).mockReset();
  await settings.getState().setTheme("dark");
  expect(invoke).toHaveBeenCalledWith("save_config", { patch: { theme: "dark" } });
});
it("queues appearance behind rotation without putting the secret into settings", async () => {
  const ipc = vi.mocked(invoke).mockReset();
  let finish!: (v: unknown) => void;
  ipc.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const rotation = settings
    .getState()
    .saveService({
      kind: "ai",
      llm: { baseUrl: "https://example.org", model: "m" },
      secret: "test-secret",
      bind: false,
    });
  const appearance = settings.getState().setTheme("light");
  await Promise.resolve();
  expect(ipc).toHaveBeenCalledTimes(1);
  finish({ llm: { baseUrl: "https://example.org", model: "m" } });
  await Promise.all([rotation, appearance]);
  expect(ipc).toHaveBeenLastCalledWith("save_config", { patch: { theme: "light" } });
  expect(JSON.stringify(settings.getState())).not.toContain("test-secret");
  expect(settings.getState().llmModel).toBe("m");
});
