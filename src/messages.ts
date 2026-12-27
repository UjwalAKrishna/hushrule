import type { LogEntry, State, Status } from "./model.ts";

export type Snapshot = { state: State; status: Status };

/** Sent by the popup and the editor. */
export type UiMessage =
  | { type: "get" }
  | { type: "save"; state: State }
  | { type: "log" }
  | { type: "clear-log" }
  | { type: "drop-page-access" };

/** Sent by the page bridge. */
export type PageMessage =
  | { type: "page-rules" }
  | { type: "page-hit"; ruleId: string; url: string; method: string };

/** What the page needs to run a delay or mock rule. */
export type PageRule = {
  id: string;
  source: string;
} & (
  | { type: "delay"; ms: number }
  | { type: "mock"; status: number; contentType: string; body: string }
);

export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export interface Replies {
  get: Snapshot;
  save: Snapshot;
  log: LogEntry[];
  "clear-log": null;
  "drop-page-access": null;
}

export async function send<T extends UiMessage>(
  message: T,
): Promise<Replies[T["type"]]> {
  const reply = (await chrome.runtime.sendMessage(message)) as Reply<
    Replies[T["type"]]
  >;
  if (!reply.ok) {
    throw new Error(reply.error);
  }
  return reply.value;
}
