import { create } from "zustand";
import { llmApi, type ChatMessage, type LlmEvent } from "@/lib/tauri";
import { errorMessage } from "@/lib/ipcErrors";
import { useSettingsStore } from "./SettingsStore";

export type { LlmEvent, ChatMessage } from "@/lib/tauri";
type LlmState = {
  status: "idle" | "streaming" | "done" | "error";
  output: string;
  error: string | null;
  start: (messages: ChatMessage[]) => Promise<void>;
  cancel: () => void;
  reset: () => void;
};

export const useLlmStore = create<LlmState>()((set, get) => {
  let generation = 0;
  const stop = () => {
    if (get().status === "streaming") void llmApi.cancel(generation).catch(() => {});
  };
  return {
    status: "idle",
    output: "",
    error: null,

    start: async (messages) => {
      const requestId = (generation = Math.max(generation + 1, Date.now() * 1000));
      const { llmModel } = useSettingsStore.getState();
      if (!llmModel) {
        set({ status: "error", error: useSettingsStore.getState().t.modelRequired });
        return;
      }
      set({ status: "streaming", output: "", error: null });

      const onEvent = (event: LlmEvent) => {
        if (requestId !== generation || get().status !== "streaming") return;
        if (event.type === "delta") {
          set((s) => ({ output: s.output + event.data }));
        } else if (event.type === "done") {
          if (get().status === "streaming") set({ status: "done" });
        } else {
          set({ status: "error", error: errorMessage(event.data, useSettingsStore.getState().t) });
        }
      };

      try {
        await llmApi.stream(requestId, llmModel, messages, onEvent);
      } catch (e) {
        if (requestId !== generation || get().status !== "streaming") return;
        set({ status: "error", error: errorMessage(e, useSettingsStore.getState().t) });
      }
    },

    cancel: () => {
      stop();
      set((s) => (s.status === "streaming" ? { status: "done" } : {}));
    },

    reset: () => {
      stop();
      set({ status: "idle", output: "", error: null });
    },
  };
});
