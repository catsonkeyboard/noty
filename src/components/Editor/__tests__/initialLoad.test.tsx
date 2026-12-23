// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useEditorStore } from "@/store/EditorStore";
import NoteEditor from "../NoteEditor";

it.each([
  "Plain text",
  "# Heading",
  "# Heading\n\nBody",
  "- [ ] First\n- [x] Second",
  "```js\nconst value = 42;\n```",
  "| A | B |\n| --- | --- |\n| one | two |",
])("does not treat initial focus as editing %s", async (body) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const change = vi.fn();
  const render = (value: string, counter: number) =>
    root.render(<NoteEditor body={value} loadCounter={counter} wide={false} onChangeMarkdown={change} />);
  try {
    await act(async () => render(body, 1));
    const editor = useEditorStore.getState().editor!;
    act(() => editor.view.dispatch(editor.state.tr.setMeta("focus", { event: new Event("focus") })));
    expect(change).not.toHaveBeenCalled();
    expect(editor.can().undo()).toBe(false);
    expect(editor.state.doc.lastChild?.type.name).toBe("paragraph");

    act(() => editor.commands.insertContentAt(editor.state.doc.content.size - 1, "X"));
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0][0]()).toContain("X");
    act(() => editor.commands.undo());
    expect(editor.getText()).not.toContain("X");
    change.mockClear();
    await act(async () => render("## Another note", 2));
    expect(change).not.toHaveBeenCalled();
    expect(editor.can().undo()).toBe(false);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
