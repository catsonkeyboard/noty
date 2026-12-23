import { useEffect, useState, type RefObject } from "react";
import dayjs from "dayjs";
import { useUiStore } from "@/store/UiStore";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { vaultRelativePath } from "@/lib/vaultPaths";
import { sourceHeadings, revealSourceHeading, type Heading } from "@/components/Editor/sourceHeadings";

type Props = { sourceRef: RefObject<HTMLTextAreaElement | null> };

const Outline = ({ sourceRef }: Props) => {
  const editor = useEditorStore((s) => s.editor);
  const t = useSettingsStore((s) => s.t);
  const source = useUiStore((s) => s.viewMode === "source");
  const text = useEditorStore((s) => s.outlineBody);
  const loadCounter = useEditorStore((s) => s.loadCounter);
  const [headings, setHeadings] = useState<Heading[]>([]);

  // NoteEditor swaps documents in an effect. Read its new document after that swap.
  useEffect(() => {
    if (source) {
      setHeadings(sourceHeadings(text));
      return;
    }
    const result: Heading[] = [];
    editor?.state.doc.descendants((node, pos) => {
      if (node.type.name === "heading") {
        result.push({ level: node.attrs.level, text: node.textContent, pos });
      }
    });
    setHeadings(result);
  }, [editor, text, source, loadCounter]);

  if (headings.length === 0) {
    return <p className="p-4 text-xs text-muted-foreground">{t.noHeadings}</p>;
  }

  return (
    <div className="flex flex-col p-2">
      {headings.map((h, i) => (
        <button
          key={i}
          className="truncate rounded-md px-2 py-1 text-left text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          style={{ paddingLeft: `${8 + (h.level - 1) * 12}px` }}
          title={h.text}
          onClick={() => {
            if (source && sourceRef.current) {
              revealSourceHeading(sourceRef.current, h.pos);
            } else if (editor) {
              editor
                .chain()
                .focus()
                .setTextSelection(h.pos + 1)
                .scrollIntoView()
                .run();
            }
          }}
        >
          {h.text}
        </button>
      ))}
    </div>
  );
};

const Row = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex flex-col gap-0.5">
    <span className="text-xs text-muted-foreground">{label}</span>
    <span className="text-sm break-all">{value}</span>
  </div>
);

const Properties = () => {
  const frontmatter = useEditorStore((s) => s.frontmatter);
  const activePath = useEditorStore((s) => s.activePath);
  const words = useEditorStore((s) => s.words);
  const vaultPath = useSettingsStore((s) => s.vaultPath);
  const t = useSettingsStore((s) => s.t);

  if (!frontmatter || !activePath) return null;

  const relative = vaultRelativePath(activePath, vaultPath);
  const fmt = (d: string) => (d ? dayjs(d).format("YYYY-MM-DD HH:mm") : "—");

  return (
    <div className="flex flex-col gap-4 p-4">
      <Row label={t.propPath} value={relative} />
      <Row label={t.propCreated} value={fmt(frontmatter.created)} />
      <Row label={t.propUpdated} value={fmt(frontmatter.updated)} />
      <Row
        label={t.propTags}
        value={
          frontmatter.tags.length > 0 ? (
            <span className="flex flex-wrap gap-1">
              {frontmatter.tags.map((tag) => (
                <span key={tag} className="rounded-full bg-muted px-2 py-0.5 text-xs">
                  {tag}
                </span>
              ))}
            </span>
          ) : (
            "—"
          )
        }
      />
      <Row label={t.propWords} value={words} />
      <Row label={t.propId} value={<span className="text-xs">{frontmatter.id}</span>} />
    </div>
  );
};

const RightPanel = ({ sourceRef }: Props) => {
  const rightPanel = useUiStore((s) => s.rightPanel);
  const activePath = useEditorStore((s) => s.activePath);
  const t = useSettingsStore((s) => s.t);

  if (!rightPanel || !activePath) return null;

  return (
    <aside className={cn("h-full w-60 max-w-[45%] shrink-0 border-l border-border", "flex flex-col")}>
      <div className="border-b border-border px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {rightPanel === "outline" ? t.outlineTitle : t.propertiesTitle}
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {rightPanel === "outline" ? <Outline sourceRef={sourceRef} /> : <Properties />}
      </ScrollArea>
    </aside>
  );
};

export default RightPanel;
