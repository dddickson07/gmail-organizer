import type { BgRequest, BgResponse } from "../shared/messages";
import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
} from "../shared/types";
import { executePendingWrites, runChatTurn } from "./agent";

const STORAGE_KEY = "workspaceAiSettings";

async function loadSettings(): Promise<ExtensionSettings> {
  const got = await chrome.storage.sync.get(STORAGE_KEY);
  const raw = got[STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
  return { ...DEFAULT_SETTINGS, ...raw };
}

chrome.runtime.onMessage.addListener(
  (request: BgRequest, _sender, sendResponse: (r: BgResponse) => void) => {
    void (async () => {
      try {
        if (request.type === "GET_SETTINGS") {
          const settings = await loadSettings();
          sendResponse({ type: "SETTINGS", settings });
          return;
        }
        if (request.type === "REVOKE_GOOGLE") {
          await new Promise<void>((resolve, reject) => {
            chrome.identity.getAuthToken({ interactive: false }, async (token) => {
              if (chrome.runtime.lastError || !token) {
                resolve();
                return;
              }
              try {
                await chrome.identity.removeCachedAuthToken({ token });
                await fetch(
                  `https://accounts.google.com/o/oauth2/revoke?token=${encodeURIComponent(token)}`
                ).catch(() => undefined);
              } finally {
                resolve();
              }
            });
          });
          sendResponse({
            type: "SETTINGS",
            settings: await loadSettings(),
          });
          return;
        }
        if (request.type === "CHAT") {
          const settings = await loadSettings();
          if (!settings.llmApiKey.trim()) {
            sendResponse({
              type: "ERROR",
              message:
                "Add an LLM API key in the extension options (Gemini or OpenAI-compatible).",
            });
            return;
          }
          const { assistantMessage, pendingWrites } = await runChatTurn(
            settings,
            request.prior,
            request.text
          );
          sendResponse({
            type: "CHAT_DONE",
            assistantMessage,
            pendingWrites,
          });
          return;
        }
        if (request.type === "CONFIRM_WRITES") {
          const results = await executePendingWrites(request.actions);
          sendResponse({
            type: "WRITES_DONE",
            assistantMessage: `Completed actions:\n${results.join("\n")}`,
            results,
          });
          return;
        }
      } catch (e) {
        sendResponse({
          type: "ERROR",
          message: e instanceof Error ? e.message : String(e),
        });
      }
    })();
    return true;
  }
);
