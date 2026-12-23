// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { useUiStore } from "@/store/UiStore";
import { useHotkeys } from "@/hooks/useHotkeys";
import SettingsDialog from "@/components/Settings/SettingsDialog";
import AiPanel from "@/components/AiPanel";
import SearchBar from "@/components/SearchBar";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { secretsApi, vaultApi } from "@/lib/tauri";

function Dialogs() {
  useHotkeys();
  return <><textarea /><SettingsDialog /><AiPanel /></>;
}

it.each(["settings", "ai"])("modal focus, shortcuts and return focus: %s", async (kind) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const missing = vi.spyOn(secretsApi, "hasApiKey").mockResolvedValue(false);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const press = (key: string, opts: KeyboardEventInit = {}) => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts });
    act(() => { document.activeElement!.dispatchEvent(ev); });
  };
  try {
    await act(async () => root.render(<Dialogs />));
    const previous = host.querySelector("textarea")!;
    previous.focus();
    await act(async () => {
      if (kind === "settings") useUiStore.getState().setSettingsOpen(true);
      else useUiStore.getState().setAiPanel("ask");
    });
    const dialog = host.querySelector("dialog")!;
    expect(dialog?.open).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    const buttons = dialog.querySelectorAll("button:not(:disabled)");
    expect(buttons[0].getAttribute("aria-label")).toBe(useSettingsStore.getState().t.closeEsc);
    press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    press("Tab");
    expect(document.activeElement).toBe(buttons[0]);
    for (const key of ["k", "p"]) press(key, { ctrlKey: true });
    expect(useUiStore.getState()).toMatchObject({ searchOpen: false, paletteOpen: false });
    press("Escape", { isComposing: true });
    expect(dialog.open).toBe(true);
    press("Escape");
    expect(host.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(previous);
  } finally {
    act(() => root.unmount());
    host.remove();
    missing.mockRestore();
    useUiStore.setState(useUiStore.getInitialState());
    vi.unstubAllGlobals();
  }
});

it("scrolls to the selected search hit and opens that exact result", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const openNote = vi.fn();
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  const hits = Array.from({ length: 45 }, (_, i) => ({
    path: "/vault/item-" + i + ".md", snippet: "test", line_number: i + 1,
  }));
  vi.spyOn(vaultApi, "searchVault").mockResolvedValue(hits);
  useSettingsStore.setState({ vaultPath: "/vault" });
  useEditorStore.setState({ openNote });
  useUiStore.getState().setSearchOpen(true);
  try {
    await act(async () => root.render(<SearchBar />));
    const input = host.querySelector("input")!;
    const press = (key: string) => act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    press("ArrowDown");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "test");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    for (let i = 0; i < 8; i++) press("ArrowDown");
    const row = host.querySelectorAll('[role="option"]')[8];
    expect(input.getAttribute("aria-activedescendant")).toBe(row.id);
    expect(scroll.mock.instances.at(-1)).toBe(row);
    expect(row.querySelector("span")?.classList.contains("text-muted-foreground")).toBe(false);
    press("Enter");
    expect(openNote).toHaveBeenCalledWith(hits[8].path);
    expect(host.querySelector("dialog")).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    useUiStore.setState(useUiStore.getInitialState());
    useEditorStore.setState(useEditorStore.getInitialState());
    useSettingsStore.setState(useSettingsStore.getInitialState());
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
