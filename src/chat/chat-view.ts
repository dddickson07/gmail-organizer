/**
 * Frontend logic for the chat UI.
 * This is bundled as chat.js and loaded in chat.html.
 * Handles message history, natural language routing, and confirmation flow.
 */

import type { ChatTurn, BgRequest, BgResponse } from "../shared/messages";
import type { PendingWriteAction } from "../shared/types";

type MessageBubble = {
  role: "user" | "assistant";
  content: string;
  id: string;
};

type PendingAction = {
  id: string;
  preview: string;
  action: PendingWriteAction;
};

let messageHistory: ChatTurn[] = [];
let pendingActions: PendingAction[] = [];

async function loadMessageHistory(): Promise<ChatTurn[]> {
  return new Promise((resolve) => {
    chrome.storage.session.get(["sync_chat_history"], (result) => {
      const history = (result.sync_chat_history as ChatTurn[] | undefined) ?? [];
      resolve(history);
    });
  });
}

async function saveMessageHistory(history: ChatTurn[]): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.session.set({ sync_chat_history: history }, () => {
      resolve();
    });
  });
}

async function sendMessage(text: string): Promise<{
  assistantMessage: string;
  pendingWrites?: PendingWriteAction[];
}> {
  return new Promise((resolve, reject) => {
    const request: BgRequest = {
      type: "CHAT",
      text,
      prior: messageHistory,
    };

    chrome.runtime.sendMessage(request, (response: BgResponse) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      if (response.type === "ERROR") {
        reject(new Error(response.message));
        return;
      }

      if (response.type === "CHAT_DONE") {
        resolve({
          assistantMessage: response.assistantMessage,
          pendingWrites: response.pendingWrites,
        });
        return;
      }

      reject(new Error("Unexpected response type"));
    });
  });
}

async function confirmWrites(actions: PendingWriteAction[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const request: BgRequest = {
      type: "CONFIRM_WRITES",
      actions,
    };

    chrome.runtime.sendMessage(request, (response: BgResponse) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      if (response.type === "ERROR") {
        reject(new Error(response.message));
        return;
      }

      if (response.type === "WRITES_DONE") {
        resolve();
        return;
      }

      reject(new Error("Unexpected response type"));
    });
  });
}

function renderMessageBubble(bubble: MessageBubble): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = `message-wrapper message-${bubble.role}`;
  wrapper.id = bubble.id;

  const bubbleEl = document.createElement("div");
  bubbleEl.className = `message-bubble message-${bubble.role}`;
  bubbleEl.textContent = bubble.content;

  wrapper.appendChild(bubbleEl);
  return wrapper;
}

function renderActionCard(action: PendingAction): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "message-wrapper message-action";
  wrapper.id = `action-${action.id}`;

  const card = document.createElement("div");
  card.className = "action-card";

  const preview = document.createElement("div");
  preview.className = "action-preview";
  preview.textContent = action.preview;
  card.appendChild(preview);

  const buttons = document.createElement("div");
  buttons.className = "action-buttons";

  const confirmBtn = document.createElement("button");
  confirmBtn.className = "btn-confirm";
  confirmBtn.textContent = "Confirm";
  confirmBtn.onclick = () => handleConfirmAction(action);

  const cancelBtn = document.createElement("button");
  cancelBtn.className = "btn-cancel";
  cancelBtn.textContent = "Cancel";
  cancelBtn.onclick = () => handleCancelAction(action);

  buttons.appendChild(confirmBtn);
  buttons.appendChild(cancelBtn);
  card.appendChild(buttons);

  wrapper.appendChild(card);
  return wrapper;
}

async function handleConfirmAction(action: PendingAction): Promise<void> {
  try {
    const cardEl = document.getElementById(`action-${action.id}`);
    if (cardEl) cardEl.remove();

    await confirmWrites([action.action]);

    pendingActions = pendingActions.filter((a) => a.id !== action.id);

    showToast("Action confirmed!", "success");
  } catch (error) {
    console.error("Failed to confirm action:", error);
    showToast(
      `Failed to confirm action: ${error instanceof Error ? error.message : String(error)}`,
      "error"
    );
  }
}

async function handleCancelAction(action: PendingAction): Promise<void> {
  try {
    const cardEl = document.getElementById(`action-${action.id}`);
    if (cardEl) cardEl.remove();

    pendingActions = pendingActions.filter((a) => a.id !== action.id);

    showToast("Action cancelled.", "info");
  } catch (error) {
    console.error("Failed to cancel action:", error);
    showToast("Failed to cancel action", "error");
  }
}

function showToast(
  message: string,
  type: "success" | "error" | "info" = "info"
): void {
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;

  document.body.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3000);
}

function appendMessageToChat(bubble: MessageBubble): void {
  const historyEl = document.getElementById("chat-messages");
  if (!historyEl) return;

  const el = renderMessageBubble(bubble);
  historyEl.appendChild(el);

  historyEl.scrollTop = historyEl.scrollHeight;
}

function appendActionToChat(action: PendingAction): void {
  const historyEl = document.getElementById("chat-messages");
  if (!historyEl) return;

  const el = renderActionCard(action);
  historyEl.appendChild(el);

  historyEl.scrollTop = historyEl.scrollHeight;
}

async function handleSendMessage(): Promise<void> {
  const input = document.getElementById("message-input") as HTMLInputElement;
  if (!input) return;

  const text = input.value.trim();
  if (!text) return;

  input.value = "";
  input.focus();

  try {
    const userBubble: MessageBubble = {
      role: "user",
      content: text,
      id: crypto.randomUUID(),
    };
    appendMessageToChat(userBubble);

    messageHistory.push({ role: "user", content: text });

    const loadingEl = document.createElement("div");
    loadingEl.id = "loading-indicator";
    loadingEl.className = "loading-indicator";
    loadingEl.innerHTML = '<div class="spinner"></div> Thinking...';
    document.getElementById("chat-messages")?.appendChild(loadingEl);

    const { assistantMessage, pendingWrites } = await sendMessage(text);

    loadingEl.remove();

    const assistantBubble: MessageBubble = {
      role: "assistant",
      content: assistantMessage,
      id: crypto.randomUUID(),
    };
    appendMessageToChat(assistantBubble);

    messageHistory.push({ role: "assistant", content: assistantMessage });

    if (pendingWrites && pendingWrites.length > 0) {
      for (const write of pendingWrites) {
        const action: PendingAction = {
          id: write.id,
          preview: write.preview,
          action: write,
        };
        pendingActions.push(action);
        appendActionToChat(action);
      }
    }

    await saveMessageHistory(messageHistory);
  } catch (error) {
    console.error("Failed to send message:", error);
    showToast(
      `Failed to send message: ${error instanceof Error ? error.message : String(error)}`,
      "error"
    );
  }
}

async function init(): Promise<void> {
  try {
    messageHistory = await loadMessageHistory();

    const historyEl = document.getElementById("chat-messages");
    if (historyEl) {
      historyEl.innerHTML = "";
      for (const msg of messageHistory) {
        const bubble: MessageBubble = {
          role: msg.role,
          content: msg.content,
          id: crypto.randomUUID(),
        };
        appendMessageToChat(bubble);
      }
    }

    const sendBtn = document.getElementById("send-button");
    const input = document.getElementById("message-input") as HTMLInputElement;

    if (sendBtn) {
      sendBtn.onclick = () => handleSendMessage();
    }

    if (input) {
      input.onkeypress = (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          handleSendMessage();
        }
      };
      input.focus();
    }
  } catch (error) {
    console.error("Failed to initialize chat:", error);
    showToast(
      `Failed to load chat: ${error instanceof Error ? error.message : String(error)}`,
      "error"
    );
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
