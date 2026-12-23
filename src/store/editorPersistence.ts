import type { StoreApi } from "zustand";
import type { EditorState } from "./EditorStore";
import { vaultApi } from "@/lib/tauri";
import { errorCode } from "@/lib/ipcErrors";
import { countWords } from "@/lib/words";
const SAVE_DEBOUNCE_MS = 800;

// Each store owns its timers and writer. All navigation and recovery paths use this instance.
export function createPersistence(
  set: StoreApi<EditorState>["setState"],
  get: () => EditorState,
  vault: () => string | null,
  invalidate: () => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<boolean> | undefined;

  let pending: (() => string) | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let editGeneration = 0;
  const resetDraft = () => {
    clearTimeout(idleTimer);
    clearTimeout(maxTimer);
    idleTimer = maxTimer = undefined;
    pending = undefined;
  };
  const stats = (text: string) => ({ words: countWords(text), outlineBody: text });
  const latestBody = () => {
    let text: string;
    try {
      text = pending ? pending() : get().liveBody;
    } catch {
      set({ saveStatus: "error" });
      throw new Error("markdown_serialization_failed");
    }
    resetDraft();
    if (text !== get().outlineBody || text !== get().liveBody) set({ liveBody: text, ...stats(text) });
    return text;
  };
  const updateDerived = () => {
    try {
      latestBody();
    } catch {
      /* Retain the failing snapshot until corrected or retried. */
    }
  };
  const edit = (value: string | (() => string)) => {
    if (!get().activePath) return;
    invalidate();
    ++editGeneration;
    pending = typeof value === "string" ? undefined : value;
    set({
      dirty: true,
      ...(typeof value === "string" ? { liveBody: value } : {}),
      saveStatus: writing ? "saving" : "idle",
    });
    clearTimeout(idleTimer);
    idleTimer = setTimeout(updateDerived, 150);
    maxTimer ??= setTimeout(updateDerived, 1000);
    clearTimeout(timer);
    if (!get().conflict) timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
  };

  // New rich input may not yet have a string when an earlier IPC write returns.
  const writeDraft = async () => {
    if (get().conflict) return false;
    while (get().dirty) {
      const { activePath, frontmatter, loadCounter, version } = get();
      const generation = editGeneration;
      const v = vault();
      if (!v || !activePath || !frontmatter) return false;
      set({ saveStatus: "saving" });
      try {
        const liveBody = latestBody();
        const updated = await vaultApi.writeNote(v, activePath, frontmatter, liveBody, version);
        if (v !== vault() || get().loadCounter !== loadCounter || get().activePath !== activePath) {
          return false;
        }
        const dirty = editGeneration !== generation;
        set({
          frontmatter: updated.frontmatter,
          version: updated.version,
          body: liveBody,
          dirty,
          saveStatus: dirty ? "saving" : "saved",
        });
      } catch (e) {
        if (errorCode(e) === "note_conflict") {
          clearTimeout(timer);
          set({ conflict: true, saveStatus: "error" });
        } else {
          set({ saveStatus: "error" });
          if (!(e instanceof Error && e.message === "markdown_serialization_failed"))
            console.error("failed to save note:", e);
        }
        return false;
      }
    }
    return true;
  };

  const flush = () => {
    clearTimeout(timer);
    if (writing) return writing;
    if (!get().dirty) return Promise.resolve(true);
    writing = writeDraft().finally(() => {
      writing = undefined;
    });
    return writing;
  };

  return {
    edit,
    flush,
    latestBody,
    resetDraft,
    stats,
    waitForWrite: () => writing,
    cancelAutosave: () => clearTimeout(timer),
  };
}
