import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useEditorStore } from "../EditorStore";
import { useSettingsStore } from "../SettingsStore";
import { useVaultStore } from "../VaultStore";
import { switchVault } from "../switchVault";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const path = "/vault/dir/a.md";

describe("vault operations", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    vi.mocked(open).mockResolvedValue("/other");
    useSettingsStore.setState({ vaultPath: "/vault" });
    useVaultStore.setState(useVaultStore.getInitialState());
    useEditorStore.setState({
      ...useEditorStore.getInitialState(),
      activePath: path,
      tabs: [path],
      recentPaths: [path],
      closedTabs: ["/vault/dir/b.md"],
    });
  });

  it("does not drop tabs when deletion fails", async () => {
    vi.mocked(invoke).mockRejectedValueOnce("permission denied");
    await useVaultStore.getState().remove(path);
    expect(useEditorStore.getState().activePath).toBe(path);
    expect(useVaultStore.getState().error).toBe(useSettingsStore.getState().t.fileError);
  });

  it("remaps active, recent and closed paths on folder rename", async () => {
    vi.mocked(invoke).mockResolvedValueOnce("/vault/new").mockResolvedValueOnce([]);
    await useVaultStore.getState().rename("/vault/dir", "new");
    expect(useEditorStore.getState()).toMatchObject({
      activePath: "/vault/new/a.md",
      tabs: ["/vault/new/a.md"],
      recentPaths: ["/vault/new/a.md"],
      closedTabs: ["/vault/new/b.md"],
    });
  });

  it("keeps the old vault and draft if flushing fails", async () => {
    useEditorStore.setState({
      dirty: true,
      liveBody: "draft",
      frontmatter: { id: "x", created: "", updated: "", tags: [] },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValueOnce("disk full");
    await switchVault();
    log.mockRestore();
    expect(useSettingsStore.getState().vaultPath).toBe("/vault");
    expect(useEditorStore.getState()).toMatchObject({ activePath: path, liveBody: "draft" });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("write_note", expect.objectContaining({ body: "draft" }));
  });

  it("clears history and ignores late tree results after a vault switch", async () => {
    let finish!: (tree: unknown) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const loading = useVaultStore.getState().loadTree();
    await switchVault();
    finish([{ path }]);
    await loading;
    expect(useSettingsStore.getState().vaultPath).toBe("/other");
    expect(useEditorStore.getState()).toMatchObject({ tabs: [], closedTabs: [], recentPaths: [] });
    expect(useVaultStore.getState()).toMatchObject({ tree: [], loading: false });
  });
});
