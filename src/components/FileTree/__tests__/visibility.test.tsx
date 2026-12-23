// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import FileTree from "../index";
import { useUiStore } from "@/store/UiStore";
import { useSettingsStore } from "@/store/SettingsStore";
vi.mock("@/lib/commands", () => ({ buildCommands: () => [], titleWithShortcut: () => "" }));
vi.mock("@/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

it("hides collapsed controls from keyboard navigation without losing the filter", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    useSettingsStore.setState({ vaultPath: "/v" });
    useUiStore.setState({ focusMode: true });
    await act(async () => root.render(<FileTree />));
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "project");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => useUiStore.setState({ focusMode: false }));
    const section = host.querySelector("section");
    expect(section?.hasAttribute("inert")).toBe(true);
    expect(section?.getAttribute("aria-hidden")).toBe("true");
    await act(async () => useUiStore.setState({ focusMode: true }));
    expect(host.querySelector("section")?.hasAttribute("inert")).toBe(false);
    expect(host.querySelector("input")?.value).toBe("project");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
