import type { PendingWriteAction } from "./types";

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type BgRequest =
  | { type: "GET_SETTINGS" }
  | { type: "CHAT"; text: string; prior: ChatTurn[] }
  | { type: "CONFIRM_WRITES"; actions: PendingWriteAction[] }
  | { type: "REVOKE_GOOGLE" };

export type BgResponse =
  | { type: "SETTINGS"; settings: import("./types").ExtensionSettings }
  | {
      type: "CHAT_DONE";
      assistantMessage: string;
      pendingWrites?: PendingWriteAction[];
    }
  | { type: "WRITES_DONE"; assistantMessage: string; results: string[] }
  | { type: "ERROR"; message: string };
