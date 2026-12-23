import { Modal } from "@/components/ui/Modal";
import { useEffect, useRef, useState } from "react";
import { SparklesIcon, XIcon } from "lucide-react";
import { useUiStore } from "@/store/UiStore";
import { useEditorStore } from "@/store/EditorStore";
import { useSettingsStore } from "@/store/SettingsStore";
import { useLlmStore, type ChatMessage } from "@/store/LlmStore";
import { secretsApi } from "@/lib/tauri";
import { Button } from "@/components/ui/button";

const SYSTEM_PROMPT =
  "You are a writing assistant inside a markdown note-taking app. " +
  "Respond with well-formatted markdown only — no preamble, no code fences around the whole answer.";

const SUMMARIZE_PROMPT =
  "Summarize the following markdown note concisely. " +
  "Answer in the same language the note is written in, as a short markdown section " +
  "with a few bullet points capturing the key ideas.";

const AiPanel = () => {
  const mode = useUiStore((s) => s.aiPanel);
  const setAiPanel = useUiStore((s) => s.setAiPanel);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const editor = useEditorStore((s) => s.editor);
  const t = useSettingsStore((s) => s.t);
  const { status, output, error, start, cancel, reset } = useLlmStore();

  const [prompt, setPrompt] = useState("");
  const [keyStatus, setKeyStatus] = useState<"checking" | "ready" | "missing" | "error">("checking");
  const outputRef = useRef<HTMLDivElement>(null);

  // reset per open, check key, and kick off summarize immediately
  useEffect(() => {
    if (!mode) return;
    setPrompt("");
    reset();
    let active = true;
    setKeyStatus("checking");
    secretsApi
      .hasApiKey()
      .then((has) => {
        if (!active) return;
        setKeyStatus(has ? "ready" : "missing");
        if (has && mode === "summarize") {
          const edState = useEditorStore.getState();
          const note = edState.latestBody();
          const messages: ChatMessage[] = [
            { role: "system", content: SUMMARIZE_PROMPT },
            { role: "user", content: note },
          ];
          start(messages);
        }
      })
      .catch(() => {
        if (active) setKeyStatus("error");
      });
    return () => {
      active = false;
    };
  }, [mode, reset, start]);

  // keep the streaming output scrolled to the bottom
  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [output]);

  if (!mode) return null;

  const close = () => {
    if (status === "streaming") cancel();
    setAiPanel(null);
  };

  const submit = () => {
    if (!prompt.trim() || status === "streaming") return;
    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ];
    start(messages);
  };

  const insert = () => {
    if (editor) {
      editor.chain().focus().insertContent(output, { contentType: "markdown" }).run();
    } else {
      const edState = useEditorStore.getState();
      const current = edState.latestBody();
      const next = current ? `${current}\n\n${output}` : output;
      edState.markDirty(next);
      void edState.flush();
    }
    close();
  };

  return (
    <Modal label={mode === "ask" ? t.askAi : t.summarizeNote} onDismiss={() => close()}>
      <div
        className="flex max-h-full w-[560px] max-w-full flex-col overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <SparklesIcon size={15} className="text-muted-foreground" />
            {mode === "ask" ? t.askAi : t.summarizeNote}
          </span>
          <button
            aria-label={t.closeEsc}
            className="grid h-6 w-6 place-items-center rounded hover:bg-accent hover:text-accent-foreground"
            onClick={close}
          >
            <XIcon size={14} />
          </button>
        </div>

        {keyStatus === "checking" ? (
          <p className="p-6 text-sm text-muted-foreground">{t.credentialChecking}</p>
        ) : keyStatus !== "ready" ? (
          <div className="flex flex-col items-center gap-3 p-6 text-sm text-muted-foreground">
            <p>{keyStatus === "error" ? t.credentialError : t.aiNoKeyTitle}</p>
            <Button
              size="sm"
              onClick={() => {
                setAiPanel(null);
                setSettingsOpen(true);
              }}
            >
              {t.aiOpenSettings}
            </Button>
          </div>
        ) : (
          <>
            {mode === "ask" && (
              <div className="border-b border-border p-3">
                <textarea
                  autoFocus
                  aria-label={t.askAi}
                  rows={3}
                  className="w-full resize-none rounded-md bg-muted/50 p-2 text-sm outline-none"
                  placeholder={t.aiPromptPlaceholder}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      submit();
                    }
                  }}
                />
              </div>
            )}

            {(output || status === "streaming" || error) && (
              <div
                ref={outputRef}
                className="max-h-[45vh] overflow-y-auto whitespace-pre-wrap p-4 text-sm"
              >
                {output}
                {status === "streaming" && <span className="animate-pulse">▍</span>}
                {error && <p className="text-destructive">{error}</p>}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-border px-3 py-2">
              {status === "streaming" && (
                <Button variant="secondary" size="sm" onClick={cancel}>
                  {t.aiStop}
                </Button>
              )}
              {mode === "ask" && status !== "streaming" && (
                <Button size="sm" onClick={submit} disabled={!prompt.trim()}>
                  {output ? t.aiRegenerate : t.aiGenerate}
                </Button>
              )}
              {status === "done" && output && (
                <Button size="sm" onClick={insert}>
                  {t.aiInsert}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

export default AiPanel;
