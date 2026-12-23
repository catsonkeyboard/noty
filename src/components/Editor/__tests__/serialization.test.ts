// @vitest-environment happy-dom
import { Editor } from "@tiptap/core";
import { expect, it } from "vitest";
import { useEditorStore } from "@/store/EditorStore";
import { markdownExtensions } from "../markdownExtensions";

it("captures the final immutable Tiptap document and serializes it once per burst", () => {
  const measure = process.env.NOTY_BENCH === "1";
  const markdown = Array.from(
    { length: measure ? 500 : 5 },
    (_, i) => `## Section ${i}\n\nA **long** paragraph with some 中文笔记. ${"text ".repeat(20)}`,
  ).join("\n\n");
  const editor = new Editor({
    extensions: markdownExtensions(),
    content: markdown,
    contentType: "markdown",
  });
  const store = useEditorStore.getState();
  useEditorStore.setState({ activePath: "/synthetic.md", conflict: true });
  try {
    const manager = editor.storage.markdown.manager;
    const docs = Array.from({ length: 100 }, (_, i) => editor.state.tr.insertText(String(i), 1).doc);
    let expected = "";
    const before = performance.now();
    for (const doc of docs) expected = manager.serialize(doc.toJSON());
    const middle = performance.now();
    let calls = 0;
    for (const doc of docs)
      store.markRichDirty(() => {
        calls++;
        return manager.serialize(doc.toJSON());
      });
    const actual = store.latestBody();
    const end = performance.now();
    expect(calls).toBe(1);
    expect(actual).toEqual(expected);
    expect(actual).toContain("99Section");
    if (measure)
      console.log(
        `input ${new TextEncoder().encode(markdown).length} bytes; 100 eager ${(middle - before).toFixed(1)}ms, burst with final read ${(end - middle).toFixed(1)}ms`,
      );
  } finally {
    editor.destroy();
    useEditorStore.setState(useEditorStore.getInitialState());
  }
});
