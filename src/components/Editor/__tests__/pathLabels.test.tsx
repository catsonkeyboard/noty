// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import FileTree from "@/components/FileTree";
import StatusBar from "@/components/StatusBar";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { useVaultStore } from "@/store/VaultStore";
import Breadcrumb from "../Breadcrumb";
import TabBar from "../TabBar";

const vault = "C:\\Users\\ming\\Documents\\Noty";
const rootPath = "\\\\?\\" + vault;

afterEach(() => {
  useEditorStore.setState(useEditorStore.getInitialState());
  useSettingsStore.setState(useSettingsStore.getInitialState());
  useVaultStore.setState(useVaultStore.getInitialState());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shows names in the sidebar, tabs and editable title but opens the original Windows path", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const path = rootPath + "\\Untitled 1.md";
  const first = rootPath + "\\Untitled.md";
  const openNote = vi.fn();
  const onRename = vi.fn();
  useSettingsStore.setState({ vaultPath: vault });
  useEditorStore.setState({ tabs: [first, path], activePath: path, openNote });
  try {
    await act(async () => {
      root.render(
        <>
          <FileTree />
          <TabBar />
          <Breadcrumb path={path} onRename={onRename} />
          <StatusBar />
        </>,
      );
    });
    expect(host.querySelector("section span")?.textContent).toBe("Noty");
    expect(host.querySelector("footer button")?.textContent).toBe("Noty");
    const tabs = host.querySelectorAll<HTMLElement>(".noty-tabbar [draggable]");
    expect(Array.from(tabs, (tab) => tab.textContent)).toEqual(["Untitled", "Untitled 1"]);
    const title = host.querySelector<HTMLInputElement>("input[spellcheck]")!;
    expect(title.value).toBe("Untitled 1");
    expect(host.innerHTML).not.toContain("C:\\");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Meeting");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => title.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(onRename).toHaveBeenCalledWith("Meeting");
    await act(async () => tabs[0].click());
    expect(openNote).toHaveBeenCalledWith(first);
  } finally {
    act(() => root.unmount());
  }
});

it("reveals nested folders with the exact canonical paths returned by the Windows tree", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const host = document.createElement("div");
  const root = createRoot(host);
  const parent = rootPath + "\\项目";
  const folder = parent + "\\记录";
  useSettingsStore.setState({ vaultPath: vault });
  try {
    await act(async () => root.render(<Breadcrumb path={folder + "\\笔记.md"} onRename={vi.fn()} />));
    const buttons = host.querySelectorAll("button");
    expect(Array.from(buttons, (b) => b.textContent)).toEqual(["项目", "记录"]);
    expect(host.querySelector("input")?.value).toBe("笔记");
    act(() => buttons[1].click());
    expect(useVaultStore.getState().revealedPath).toBe(folder);
    expect(useVaultStore.getState().expandedDirs).toEqual(new Set([parent, folder]));
    act(() => vi.runAllTimers());
  } finally {
    act(() => root.unmount());
  }
});
