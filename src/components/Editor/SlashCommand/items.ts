import type { Editor, Range } from "@tiptap/core";
import {
  CheckSquareIcon,
  CodeIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ListIcon,
  ListOrderedIcon,
  MinusIcon,
  SparklesIcon,
  TableIcon,
  TextQuoteIcon,
  type LucideIcon,
} from "lucide-react";
import { useSettingsStore } from "@/store/SettingsStore";
import { en, type Translations } from "@/lib/i18n";
import { useUiStore } from "@/store/UiStore";

export type CommandItem = {
  title: keyof Translations;
  description: keyof Translations;
  icon: LucideIcon;
  keywords: string[];
  command: (props: { editor: Editor; range: Range }) => void;
};

export const COMMAND_ITEMS: CommandItem[] = [
  {
    title: "askAi",
    description: "askAiHint",
    icon: SparklesIcon,
    keywords: ["ai", "generate", "gpt", "生成"],
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      useUiStore.getState().setAiPanel("ask");
    },
  },
  {
    title: "summarizeNote",
    description: "summarizeNoteHint",
    icon: SparklesIcon,
    keywords: ["ai", "summary", "总结"],
    command: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).run();
      useUiStore.getState().setAiPanel("summarize");
    },
  },
  {
    title: "heading1",
    description: "heading1Hint",
    icon: Heading1Icon,
    keywords: ["h1", "title", "标题"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode("heading", { level: 1 }).run(),
  },
  {
    title: "heading2",
    description: "heading2Hint",
    icon: Heading2Icon,
    keywords: ["h2", "标题"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode("heading", { level: 2 }).run(),
  },
  {
    title: "heading3",
    description: "heading3Hint",
    icon: Heading3Icon,
    keywords: ["h3", "标题"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode("heading", { level: 3 }).run(),
  },
  {
    title: "bulletList",
    description: "bulletListHint",
    icon: ListIcon,
    keywords: ["ul", "unordered", "列表"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    title: "numberedList",
    description: "numberedListHint",
    icon: ListOrderedIcon,
    keywords: ["ol", "ordered", "有序"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    title: "taskList",
    description: "taskListHint",
    icon: CheckSquareIcon,
    keywords: ["todo", "checkbox", "任务"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    title: "quote",
    description: "quoteHint",
    icon: TextQuoteIcon,
    keywords: ["blockquote", "引用"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    title: "codeBlock",
    description: "codeBlockHint",
    icon: CodeIcon,
    keywords: ["code", "pre", "代码"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    title: "table",
    description: "tableHint",
    icon: TableIcon,
    keywords: ["table", "表格"],
    command: ({ editor, range }) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    title: "divider",
    description: "dividerHint",
    icon: MinusIcon,
    keywords: ["hr", "rule", "分割线"],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
];

export function filterItems(query: string): CommandItem[] {
  const q = query.toLowerCase();
  const { t } = useSettingsStore.getState();
  return COMMAND_ITEMS.filter(
    (item) =>
      t[item.title].toLowerCase().includes(q) ||
      en[item.title].toLowerCase().includes(q) ||
      item.keywords.some((k) => k.includes(q))
  );
}
