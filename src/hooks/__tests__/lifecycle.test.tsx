// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { useSyncStore } from "@/store/SyncStore";
import { useAppLifecycle } from "../useAppLifecycle";
import { useSyncSchedule } from "../useSyncSchedule";

const fake = vi.hoisted(() => ({ onClose: vi.fn(), destroy: vi.fn(), progress: vi.fn() }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ onCloseRequested: fake.onClose, destroy: fake.destroy }),
}));
vi.mock("@/lib/tauri", () => ({ syncApi: { onProgress: fake.progress } }));
vi.mock("@/store/vaultChanges", () => ({ observeVault: () => () => {} }));
vi.mock("@/store/VaultStore", () => ({
  useVaultStore: (fn: (v: object) => unknown) => fn({ loadTree: vi.fn() }),
}));
function Shell() {
  useAppLifecycle();
  useSyncSchedule();
  return null;
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("handles strict mode replay, dirty ticks and late listener disposal", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const syncNow = vi.fn(async () => {});
  const hydrate = vi.fn(async () => {});
  const detach = vi.fn();
  let ready!: (f: () => void) => void;
  const registration = new Promise<() => void>((r) => {
    ready = r;
  });
  fake.progress.mockReturnValue(registration);
  fake.onClose.mockReturnValue(registration);
  useSettingsStore.setState({
    hydrate,
    hydrated: true,
    vaultPath: "/v",
    webdavUrl: "https://example.test",
    webdavSyncOnStart: true,
    webdavAutoSyncIntervalMins: 1,
  });
  useSyncStore.setState({ syncNow });
  useEditorStore.setState({ dirty: false });
  await act(async () =>
    root.render(
      <StrictMode>
        <Shell />
      </StrictMode>,
    ),
  );
  expect(hydrate).toHaveBeenCalledTimes(1);
  expect(syncNow).toHaveBeenCalledTimes(1);
  useEditorStore.setState({ dirty: true });
  await vi.advanceTimersByTimeAsync(60000);
  expect(syncNow).toHaveBeenCalledTimes(1);
  useEditorStore.setState({ dirty: false });
  await vi.advanceTimersByTimeAsync(60000);
  expect(syncNow).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
  ready(detach);
  await vi.advanceTimersByTimeAsync(60000);
  expect(detach).toHaveBeenCalledTimes(fake.onClose.mock.calls.length + fake.progress.mock.calls.length);
  expect(syncNow).toHaveBeenCalledTimes(2);
});

it("blocks a double close during a failed flush and closes only on successful retry", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const dispose = vi.fn();
  fake.onClose.mockResolvedValue(dispose);
  fake.progress.mockResolvedValue(dispose);
  const flush = vi.fn<() => Promise<boolean>>();
  let complete!: (ok: boolean) => void;
  flush
    .mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    )
    .mockImplementationOnce(async () => {
      useEditorStore.setState({ dirty: false });
      return true;
    });
  useSettingsStore.setState({ hydrate: vi.fn(async () => {}), hydrated: false, vaultPath: null });
  useEditorStore.setState({ dirty: true, flush });
  try {
    await act(async () => root.render(<Shell />));
    const close = fake.onClose.mock.calls[0][0];
    const preventDefault = vi.fn();
    const first = close({ preventDefault });
    await close({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(flush).toHaveBeenCalledTimes(1);
    complete(false);
    await first;
    expect(fake.destroy).not.toHaveBeenCalled();
    await close({ preventDefault });
    expect(fake.destroy).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    useEditorStore.setState(useEditorStore.getInitialState());
  }
});

it("a stale StrictMode close handler cannot let Tauri destroy a window with a blocked draft", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let detach!: (off: () => void) => void;
  fake.onClose.mockReturnValue(
    new Promise((resolve) => {
      detach = resolve;
    }),
  );
  fake.progress.mockResolvedValue(vi.fn());
  useSettingsStore.setState({ hydrate: vi.fn(async () => {}), hydrated: false, vaultPath: null });
  const flush = vi.fn(async () => false);
  useEditorStore.setState({ dirty: true, flush });
  try {
    await act(async () =>
      root.render(
        <StrictMode>
          <Shell />
        </StrictMode>,
      ),
    );
    expect(fake.onClose.mock.calls.length).toBeGreaterThan(1);
    for (const [handler] of fake.onClose.mock.calls) {
      let prevented = false;
      await handler({
        preventDefault: () => {
          prevented = true;
        },
      });
      if (!prevented) fake.destroy(); // each onCloseRequested wrapper decides independently
    }
    expect(fake.destroy).not.toHaveBeenCalled();
    expect(flush).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    detach(vi.fn());
    useEditorStore.setState(useEditorStore.getInitialState());
  }
});
