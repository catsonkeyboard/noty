import { it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { useLlmStore as llm, type LlmEvent } from "../LlmStore";
import { useSettingsStore } from "../SettingsStore";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
const ipc = vi.mocked(invoke);
beforeEach(() => {
  llm.setState(llm.getInitialState());
  useSettingsStore.setState({ llmModel: "dummy" });
  ipc.mockReset().mockResolvedValue(undefined);
});
const send = (i: number, event: LlmEvent) =>
  (ipc.mock.calls[i][1] as { onEvent: { onmessage: (e: LlmEvent) => void } }).onEvent.onmessage(event);
it("drops late channel messages and errors after restart", async () => {
  let reject!: (reason: string) => void;
  ipc.mockReturnValueOnce(
    new Promise((_, r) => {
      reject = r;
    }),
  );
  const first = llm.getState().start([]);
  await llm.getState().start([]);
  send(1, { type: "delta", data: "new" });
  send(0, { type: "delta", data: "old" });
  send(0, { type: "done" });
  reject("late failure");
  await first;
  expect(llm.getState()).toMatchObject({ output: "new", status: "streaming", error: null });
});
it("cancels exactly the current id and ignores later tokens", async () => {
  await llm.getState().start([]);
  const { requestId } = ipc.mock.calls[0][1] as { requestId: number };
  expect(requestId).toBeTypeOf("number");
  llm.getState().cancel();
  expect(ipc).toHaveBeenLastCalledWith("llm_cancel", { requestId });
  send(0, { type: "delta", data: "late" });
  expect(llm.getState().output).toBe("");
});
it("ignores events after reset", async () => {
  await llm.getState().start([]);
  llm.getState().reset();
  send(0, { type: "error", data: "late" });
  expect(llm.getState()).toMatchObject({ status: "idle", error: null });
});
