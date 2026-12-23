import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useEditorStore as E } from "../EditorStore";
import { useSettingsStore as S } from "../SettingsStore";
import { applyUpdate, type VaultUpdate } from "../vaultChanges";
import { useVaultStore } from "../VaultStore";
import { listen } from "@tauri-apps/api/event";
import { observeVault } from "../vaultChanges";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
const note = {
  body: "old",
  version: "v1",
  frontmatter: { id: "a", created: "", updated: "", tags: [] },
};
const changed = { ...note, body: "updated", version: "v2" };
const ipc = vi.mocked(invoke);
beforeEach(() => {
  ipc.mockReset();
  S.setState({ vaultPath: "/v" });
  E.setState({
    ...E.getInitialState(),
    ...note,
    activePath: "/v/a.md",
    tabs: ["/v/a.md"],
    liveBody: "old",
  });
});
it("does not reset undo after our own atomic replacement", async () => {
  ipc.mockResolvedValue(note);
  const before = E.getState().loadCounter;
  await E.getState().checkExternal(() => true);
  expect(E.getState().loadCounter).toBe(before);
});
it("refreshes clean documents, but preserves an uncommitted draft", async () => {
  ipc.mockResolvedValueOnce(changed);
  await E.getState().checkExternal(() => true);
  expect(E.getState().liveBody).toBe("updated");
  ipc.mockResolvedValueOnce(note);
  E.setState({ dirty: true, liveBody: "draft" });
  await E.getState().checkExternal(() => true);
  expect(E.getState()).toMatchObject({ liveBody: "draft", conflict: true, dirty: true });
});
it("never treats a read error as deletion", async () => {
  ipc.mockRejectedValueOnce("denied");
  await E.getState().checkExternal(() => true);
  expect(E.getState().activePath).toBe("/v/a.md");
  ipc.mockRejectedValueOnce("note_missing");
  await E.getState().checkExternal(() => true);
  expect(E.getState().activePath).toBeNull();
});
it("ignores stale replies after a rapid A B A switch", async () => {
  let current = true;
  ipc.mockResolvedValueOnce(changed);
  const checking = E.getState().checkExternal(() => current);
  current = false;
  await checking;
  expect(E.getState().body).toBe("old");
});
it("waits for an in-flight save and compares the returned revision", async () => {
  let finish!: (v: unknown) => void;
  ipc
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(changed);
  E.getState().markDirty("updated");
  const saving = E.getState().flush();
  const checking = E.getState().checkExternal(() => true);
  expect(ipc).toHaveBeenCalledTimes(1);
  finish(changed);
  await Promise.all([saving, checking]);
  expect(E.getState()).toMatchObject({ loadCounter: 0, dirty: false, conflict: false, version: "v2" });
});
it("drops a slow external read after typing starts", async () => {
  ipc.mockResolvedValueOnce(changed).mockResolvedValueOnce({ ...note, version: "written" });
  const check = E.getState().checkExternal(() => true);
  E.getState().markDirty("typing");
  await check;
  expect(E.getState().liveBody).toBe("typing");
  await E.getState().flush();
});

const update: VaultUpdate = {
  session: "one",
  touched: [],
  paths: ["/v/a.md"],
  removed: [],
  renames: [],
  structure: false,
  degraded: false,
  rescan: false,
};
it("does not traverse the tree for a content-only update or process a stale batch", async () => {
  const before = useVaultStore.getState().indexRevision;
  ipc.mockResolvedValueOnce(changed);
  await applyUpdate(update, () => false);
  expect(ipc).not.toHaveBeenCalled();
  await applyUpdate(update, () => true);
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["read_note"]);
  expect(useVaultStore.getState().indexRevision).toBe(before + 1);
  expect(E.getState().liveBody).toBe("updated");
});
it("remaps an active note on paired renames and refreshes the tree once", async () => {
  ipc.mockResolvedValueOnce([]).mockResolvedValueOnce(note);
  await applyUpdate(
    {
      ...update,
      structure: true,
      paths: ["/v/b.md"],
      removed: ["/v/a.md"],
      renames: [["/v/a.md", "/v/b.md"]],
    },
    () => true,
  );
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["list_vault", "read_note"]);
  expect(E.getState()).toMatchObject({
    activePath: "/v/b.md",
    tabs: ["/v/b.md"],
    dirty: false,
    loadCounter: 0,
  });
});

it("unsubscribes and fences callbacks across A B A even when the path matches again", async () => {
  vi.stubGlobal("window", new EventTarget());
  try {
    const listeners: ((e: { payload: VaultUpdate }) => void)[] = [];
    const detach = vi.fn();
    vi.mocked(listen).mockImplementation(async (_name, handler) => {
      listeners.push(handler as (typeof listeners)[number]);
      return detach;
    });
    ipc.mockResolvedValue(undefined);
    const mount = async (vaultPath: string) => {
      S.setState({ vaultPath });
      const count = listeners.length;
      const stop = observeVault(vaultPath);
      await vi.waitFor(() => expect(listeners).toHaveLength(count + 1));
      return stop;
    };
    const first = await mount("/v");
    const id = (ipc.mock.calls[0][1] as { session: string }).session;
    first();
    const other = await mount("/b");
    other();
    const last = await mount("/v");
    expect(detach).toHaveBeenCalledTimes(2);
    const stale = { payload: { ...update, session: id } };
    listeners[0](stale);
    listeners[2](stale);
    expect(ipc).not.toHaveBeenCalledWith("read_note", expect.anything());
    last();
    await vi.waitFor(() => expect(detach).toHaveBeenCalledTimes(3));
  } finally {
    vi.unstubAllGlobals();
  }
});

it("rechecks the active document even when the indexed content was restored within a batch", async () => {
  E.setState({ ...changed, liveBody: changed.body });
  ipc.mockResolvedValue(note);
  await applyUpdate({ ...update, paths: [], touched: ["/v/a.md"] }, () => true);
  expect(E.getState()).toMatchObject({ version: "v1", liveBody: "old", dirty: false });
});
