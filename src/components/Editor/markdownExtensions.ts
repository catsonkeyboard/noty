import { useSettingsStore } from "@/store/SettingsStore";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";

const lowlight = createLowlight(common);

/** The Markdown schema is shared by the editor and round-trip tests. */
export const markdownExtensions = () => [
  StarterKit.configure({ codeBlock: false }),
  CodeBlockLowlight.configure({ lowlight }),
  TaskList,
  TaskItem.configure({
    nested: true,
    a11y: {
      checkboxLabel: (node) => useSettingsStore.getState().t.taskLabel.replace("{name}", node.textContent),
    },
  }),
  TableKit.configure({ table: { resizable: false } }),
  Image,
  Markdown,
];
