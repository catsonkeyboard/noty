// @vitest-environment happy-dom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { useVaultStore } from "@/store/VaultStore";
import { useUiStore } from "@/store/UiStore";
import { en, zhCN } from "@/lib/i18n";
import RightPanel from "@/components/RightPanel";
import FileTree from "@/components/FileTree";
import SourceEditor from "../SourceEditor";
import { sourceHeadings } from "../sourceHeadings";
import Breadcrumb from "../Breadcrumb";
import TabBar from "../TabBar";
import CommandMenu, { type CommandMenuHandle } from "../SlashCommand/CommandMenu";
import { filterItems } from "../SlashCommand/items";

let host: HTMLDivElement;
let root: Root;
const path = "/notes/design/board/log/Overview.md";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  useSettingsStore.setState({ vaultPath: "/notes", t: zhCN });
  useEditorStore.setState({ activePath: path, tabs: ["/notes/a.md", path] });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useEditorStore.setState(useEditorStore.getInitialState());
  useVaultStore.setState(useVaultStore.getInitialState());
  useSettingsStore.setState(useSettingsStore.getInitialState());
  useUiStore.setState(useUiStore.getInitialState());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const press = (element: Element, key: string) => act(() => {
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
});

it("keeps a deep title editable and exposes earlier ancestors by name", async () => {
  const revealPath = vi.fn();
  useVaultStore.setState({ revealPath });
  await act(async () => root.render(<Breadcrumb path={path} onRename={vi.fn()} />));
  const ancestor = host.querySelector("select")!;
  expect([...ancestor.options].map((o) => o.text)).toEqual(["…", "design", "board"]);
  ancestor.value = "/notes/design/board";
  act(() => { ancestor.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(revealPath).toHaveBeenCalledWith("/notes/design/board");
  expect(host.querySelector("input")?.value).toBe("Overview");
});

it("keeps the add button outside the scroll strip and focuses only named controls", async () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  await act(async () => root.render(<TabBar />));
  const list = host.querySelector('[role="tablist"]')!;
  const tabs = list.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
  expect(list.nextElementSibling?.querySelector("button")).toBeTruthy();
  expect([...tabs].map((tab) => tab.tabIndex)).toEqual([-1, 0]);
  expect(list.querySelector<HTMLButtonElement>('[aria-label="关闭「a」"]')?.tabIndex).toBe(-1);
  tabs[1].focus();
  press(tabs[1], "ArrowRight");
  expect(document.activeElement).toBe(tabs[0]);
  press(tabs[0], "End");
  expect(document.activeElement).toBe(tabs[1]);
});

it("navigates the file tree, opens the selected file and collapses its parent", async () => {
  const openNote = vi.fn();
  useEditorStore.setState({ openNote });
  useVaultStore.setState({
    tree: [{ is_dir: true, name: "design", path: "/notes/design", children: [
      { is_dir: false, name: "Overview.md", path, children: [] },
    ] }],
  });
  await act(async () => root.render(<FileTree />));
  const tree = host.querySelector<HTMLElement>('[role="tree"]')!;
  const folder = tree.querySelector<HTMLElement>('[role="treeitem"]')!;
  act(() => tree.focus());
  expect(document.activeElement).toBe(folder);
  press(folder, "ArrowRight");
  expect(folder.getAttribute("aria-expanded")).toBe("true");
  press(folder, "ArrowRight");
  const child = tree.querySelector<HTMLElement>('[aria-level="2"]')!;
  expect(document.activeElement).toBe(child);
  press(child, "Enter");
  expect(openNote).toHaveBeenCalledWith(path, { newTab: false });
  press(child, "ArrowLeft");
  expect(document.activeElement).toBe(folder);
  press(folder, "ArrowLeft");
  expect(tree.querySelector('[aria-level="2"]')).toBeNull();
});

it("cycles a translated slash menu and scrolls the new row into view", async () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  const items = filterItems("");
  const ref = createRef<CommandMenuHandle>();
  const command = vi.fn();
  await act(async () => root.render(<CommandMenu ref={ref} command={command} items={items} />));
  expect(host.textContent).toContain("一级标题");
  expect(filterItems("Heading")).toHaveLength(3);
  expect(filterItems("一级标题")).toHaveLength(1);
  const send = (key: string) => act(() => {
    ref.current!.onKeyDown({ event: new KeyboardEvent("keydown", { key }) });
  });
  send("ArrowUp");
  expect(scroll.mock.instances.at(-1)).toBe(host.querySelectorAll("button")[items.length - 1]);
  send("Enter");
  expect(command).toHaveBeenCalledWith(items.at(-1));
  act(() => useSettingsStore.setState({ t: en }));
  expect(host.textContent).toContain("Heading 1");
});

it("maps headings to textarea offsets, skipping fenced code and normalizing CRLF", () => {
  const body = "# 首页\r\n😀\r\n~~~js\r\n## hidden\r\n~~~\r\n````\n```\n# hidden\n````\n## 标题";
  expect(sourceHeadings(body)).toEqual([
    { text: "首页", level: 1, pos: 0 },
    { text: "标题", level: 2, pos: body.replaceAll("\r\n", "\n").indexOf("## 标题") },
  ]);
});

it("jumps to the clicked source heading without changing the draft", async () => {
  const ref = createRef<HTMLTextAreaElement>();
  const body = "# Intro\n\nHello\n\n## Next";
  useEditorStore.setState({ liveBody: body, outlineBody: body });
  useUiStore.setState({ viewMode: "source", rightPanel: "outline" });
  const edit = vi.fn();
  await act(async () => root.render(<>
    <SourceEditor ref={ref} wide={false} onChangeMarkdown={edit} />
    <RightPanel sourceRef={ref} />
  </>));
  act(() => host.querySelector<HTMLButtonElement>('[title="Next"]')!.click());
  expect(document.activeElement).toBe(ref.current);
  expect(ref.current?.selectionStart).toBe(body.indexOf("## Next"));
  expect(host.querySelectorAll("textarea")).toHaveLength(1);
  expect(ref.current?.value).toBe(body);
  expect(edit).not.toHaveBeenCalled();
});
