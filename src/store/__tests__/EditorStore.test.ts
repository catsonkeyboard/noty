import { beforeEach, describe, expect, it, vi } from "vitest";

import { confirm } from "@tauri-apps/plugin-dialog";
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: vi.fn(async () => true) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";

const fm = { id: "x", created: "2026-01-01T00:00:00Z", updated: "2026-01-01T00:00:00Z", tags: [] };
const note = (path: string) => ({ version: "v1", frontmatter: fm, body: `# ${path}` });

// `invoke<T>` is generic; the mock returns one concrete payload shape, so a
// checked cast is impossible — unchecked cast at the library boundary.
const invokeMock = (async (cmd: string, args?: Record<string, unknown>) => {
  if (cmd === "read_note" && args && typeof args.path === "string") return note(args.path);
  return { frontmatter: fm, version: "v3" };
}) as unknown as typeof invoke;

describe("EditorStore tab operations", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(invokeMock);
    useSettingsStore.setState({ vaultPath: "/v" });
    useEditorStore.setState({
      tabs: [],
      activePath: null,
      closedTabs: [],
      recentPaths: [],
      conflict: false,
      dirty: false,
    });
  });

  it("openNote records recentPaths (front, deduped)", async () => {
    await useEditorStore.getState().openNote("/v/a.md");
    await useEditorStore.getState().openNote("/v/b.md");
    await useEditorStore.getState().openNote("/v/a.md");
    expect(useEditorStore.getState().recentPaths).toEqual(["/v/a.md", "/v/b.md"]);
  });

  it("closeTab pushes onto closedTabs and reopenTab restores it", async () => {
    await useEditorStore.getState().openNote("/v/a.md", { newTab: true });
    await useEditorStore.getState().openNote("/v/b.md", { newTab: true });
    await useEditorStore.getState().closeTab("/v/b.md");
    expect(useEditorStore.getState().tabs).toEqual(["/v/a.md"]);
    expect(useEditorStore.getState().closedTabs).toEqual(["/v/b.md"]);
    await useEditorStore.getState().reopenTab();
    expect(useEditorStore.getState().tabs).toEqual(["/v/a.md", "/v/b.md"]);
    expect(useEditorStore.getState().closedTabs).toEqual([]);
  });

  it("reopenTab is a no-op with an empty stack", async () => {
    await useEditorStore.getState().reopenTab();
    expect(useEditorStore.getState().tabs).toEqual([]);
  });

  it("closeOthers keeps only the target and activates it", async () => {
    await useEditorStore.getState().openNote("/v/a.md", { newTab: true });
    await useEditorStore.getState().openNote("/v/b.md", { newTab: true });
    await useEditorStore.getState().openNote("/v/c.md", { newTab: true });
    await useEditorStore.getState().closeOthers("/v/a.md");
    expect(useEditorStore.getState().tabs).toEqual(["/v/a.md"]);
    expect(useEditorStore.getState().activePath).toBe("/v/a.md");
  });

  it("closeToRight drops tabs after the target", async () => {
    const s = useEditorStore.getState();
    await s.openNote("/v/a.md", { newTab: true });
    await s.openNote("/v/b.md", { newTab: true });
    await s.openNote("/v/c.md", { newTab: true });
    await useEditorStore.getState().closeToRight("/v/a.md");
    expect(useEditorStore.getState().tabs).toEqual(["/v/a.md"]);
    expect(useEditorStore.getState().activePath).toBe("/v/a.md"); // active was right of target → loads anchor
  });

  it("reorderTab moves a tab", async () => {
    const s = useEditorStore.getState();
    await s.openNote("/v/a.md", { newTab: true });
    await s.openNote("/v/b.md", { newTab: true });
    useEditorStore.getState().reorderTab(1, 0);
    expect(useEditorStore.getState().tabs).toEqual(["/v/b.md", "/v/a.md"]);
  });

  it("closeAll flushes pending edits before clearing tabs", async () => {
    const editor = useEditorStore.getState();
    await editor.openNote("/v/a.md");
    editor.markDirty("draft");
    expect(await editor.closeAll()).toBe(true);
    expect(invoke).toHaveBeenCalledWith("write_note", expect.objectContaining({ body: "draft" }));
    expect(useEditorStore.getState().tabs).toEqual([]);
    expect(useEditorStore.getState().activePath).toBeNull();
  });

  it("retains the draft and tab after a failed save and retries on demand", async () => {
    const editor = useEditorStore.getState();
    await editor.openNote("/v/a.md");
    editor.markDirty("unsaved");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValueOnce("disk full");
    await editor.openNote("/v/b.md");
    log.mockRestore();
    expect(useEditorStore.getState()).toMatchObject({
      activePath: "/v/a.md",
      tabs: ["/v/a.md"],
      liveBody: "unsaved",
      dirty: true,
      saveStatus: "error",
    });
    expect(await editor.flush()).toBe(true);
    expect(useEditorStore.getState()).toMatchObject({ body: "unsaved", dirty: false });
  });

  it("serializes edits during an in-flight save and shares the writer", async () => {
    const editor = useEditorStore.getState();
    await editor.openNote("/v/a.md");
    let finish!: (value: { frontmatter: typeof fm; version: string }) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    editor.markDirty("first");
    const saving = editor.flush();
    editor.markDirty("latest");
    const alsoSaving = editor.flush();
    expect(invoke).toHaveBeenCalledTimes(2); // read + first write only
    finish({ frontmatter: fm, version: "v2" });
    expect(await Promise.all([saving, alsoSaving])).toEqual([true, true]);
    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenLastCalledWith(
      "write_note",
      expect.objectContaining({ body: "latest", expectedVersion: "v2" }),
    );
    expect(useEditorStore.getState()).toMatchObject({ body: "latest", dirty: false });
  });

  it("ignores stale reads if typing resumes during navigation", async () => {
    const editor = useEditorStore.getState();
    await editor.openNote("/v/a.md");
    let finish!: (value: ReturnType<typeof note>) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const loading = editor.openNote("/v/b.md");
    await Promise.resolve();
    editor.markDirty("keep me");
    finish(note("/v/b.md"));
    await loading;
    expect(useEditorStore.getState()).toMatchObject({ activePath: "/v/a.md", liveBody: "keep me" });
    await editor.flush();
  });

  it("debounces rapid typing into a single save", async () => {
    vi.useFakeTimers();
    try {
      const editor = useEditorStore.getState();
      await editor.openNote("/v/a.md");
      editor.markDirty("first");
      await vi.advanceTimersByTimeAsync(700);
      editor.markDirty("last");
      await vi.advanceTimersByTimeAsync(700);
      expect(invoke).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(useEditorStore.getState()).toMatchObject({ body: "last", dirty: false });
    } finally {
      vi.useRealTimers();
    }
  });
  it("blocks stale saves and preserves typing during conflict recovery", async () => {
    const editor = useEditorStore.getState();
    await editor.openNote("/v/a.md");
    editor.markDirty("draft");
    vi.mocked(invoke).mockRejectedValueOnce("note_conflict");
    expect(await editor.flush()).toBe(false);
    expect(await editor.closeAll()).toBe(false);
    vi.mocked(invoke).mockRejectedValueOnce("deleted");
    await editor.recover("reload");
    expect(useEditorStore.getState()).toMatchObject({ conflict: true, dirty: true, liveBody: "draft" });
    let done!: (v: unknown) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((resolve) => {
        done = resolve;
      }),
    );
    const copying = editor.recover("copy");
    editor.markDirty("later");
    done({ path: "/v/copy.md", note: note("copy") });
    await copying;
    expect(useEditorStore.getState()).toMatchObject({ dirty: true, liveBody: "later" });
    await editor.recover("reload");
    expect(useEditorStore.getState().dirty).toBe(false);
  });
  it("does not read or discard a draft on pending, denied or cancelled reload", async () => {
    const ed = useEditorStore.getState();
    await ed.openNote("/v/a.md");
    useEditorStore.setState({ dirty: true, liveBody: "mine", conflict: true });
    let decide!: (v: boolean) => void;
    vi.mocked(confirm)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          decide = resolve;
        }),
      )
      .mockRejectedValueOnce("denied")
      .mockResolvedValueOnce(false);
    const pending = ed.recover("reload");
    expect(invoke).toHaveBeenCalledTimes(1);
    ed.markDirty("latest");
    decide(true);
    await pending;
    await ed.recover("reload");
    await ed.recover("reload");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState()).toMatchObject({ dirty: true, liveBody: "latest", conflict: true });
  });
});

describe("rich document snapshots", () => {
  const E = useEditorStore;
  const ipc = vi.mocked(invoke);
  beforeEach(async () => {
    ipc.mockReset().mockImplementation(invokeMock);
    useSettingsStore.setState({ vaultPath: "/v" });
    E.setState(E.getInitialState());
    await E.getState().openNote("/v/a.md");
  });
  it("serializes 100 rapid updates once and keeps a shared word count", async () => {
    vi.useFakeTimers();
    try {
      const serialize = vi.fn((i: number) => `draft ${i}`);
      for (let i = 0; i < 100; i++) E.getState().markRichDirty(() => serialize(i));
      expect(E.getState().dirty).toBe(true);
      expect(serialize).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(150);
      expect(serialize).toHaveBeenCalledTimes(1);
      expect(E.getState().latestBody()).toBe("draft 99");
      expect(E.getState().words).toBe(2);
      await vi.advanceTimersByTimeAsync(650);
      expect(serialize).toHaveBeenCalledTimes(1);
      expect(ipc).toHaveBeenLastCalledWith("write_note", expect.objectContaining({ body: "draft 99" }));
    } finally {
      vi.useRealTimers();
    }
  });
  it("drains before navigation and captures new rich input during IPC", async () => {
    let finish!: (result: unknown) => void;
    ipc.mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    E.getState().markRichDirty(() => "one");
    const saving = E.getState().flush();
    E.getState().markRichDirty(() => "two");
    finish({ frontmatter: fm, version: "v2" });
    await saving;
    expect(ipc).toHaveBeenLastCalledWith(
      "write_note",
      expect.objectContaining({ body: "two", expectedVersion: "v2" }),
    );
    E.getState().markRichDirty(() => "three");
    await E.getState().openNote("/v/b.md");
    expect(ipc).toHaveBeenCalledWith("write_note", expect.objectContaining({ body: "three" }));
    expect(E.getState().latestBody()).toBe("# /v/b.md");
  });
  it("does not navigate or commit stale body on failed serialization", async () => {
    E.getState().markRichDirty(() => {
      throw Error("bad markdown");
    });
    await E.getState().openNote("/v/b.md");
    expect(ipc).toHaveBeenCalledTimes(1);
    expect(E.getState()).toMatchObject({ activePath: "/v/a.md", dirty: true, saveStatus: "error" });
    E.getState().markRichDirty(() => "retry");
    expect(await E.getState().flush()).toBe(true);
  });
  it("saves the latest conflict copy before the timer fires", async () => {
    E.setState({ conflict: true });
    E.getState().markRichDirty(() => "new draft");
    ipc.mockResolvedValueOnce({ path: "/v/safe.md", note: { ...note("safe"), body: "new draft" } });
    await E.getState().recover("copy");
    expect(ipc).toHaveBeenCalledWith("save_draft_copy", expect.objectContaining({ body: "new draft" }));
    expect(E.getState().dirty).toBe(false);
  });
});

it("keeps the draft when a structured conflict blocks navigation", async () => {
  const E = useEditorStore;
  vi.mocked(invoke).mockReset().mockImplementation(invokeMock);
  useSettingsStore.setState({ vaultPath: "/v" });
  E.setState(E.getInitialState());
  await E.getState().openNote("/v/note.md");
  E.getState().markDirty("draft");
  vi.mocked(invoke).mockRejectedValueOnce({ code: "note_conflict" });
  expect(await E.getState().flush()).toBe(false);
  expect(E.getState()).toMatchObject({ conflict: true, dirty: true, liveBody: "draft" });
  expect(await E.getState().closeAll()).toBe(false);
});
