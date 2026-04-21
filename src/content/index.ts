import type { BgResponse } from "../shared/messages";
import type { ChatTurn } from "../shared/messages";
import type { PendingWriteAction } from "../shared/types";

const HOST_ID = "workspace-ai-agent-host";

const CSS = `
:host {
  all: initial;
  font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  font-size: 14px;
  color: #1a1a1a;
  --bg: #ffffff;
  --border: #dadce0;
  --accent: #1a73e8;
  --muted: #5f6368;
  --danger: #c5221f;
}
* { box-sizing: border-box; }
.wrap {
  position: fixed;
  z-index: 2147483646;
  bottom: 16px;
  right: 16px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: min(420px, calc(100vw - 32px));
  pointer-events: none;
}
.wrap > * { pointer-events: auto; }
.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 24px;
  padding: 8px 14px;
  box-shadow: 0 2px 12px rgba(0,0,0,0.15);
  cursor: pointer;
  user-select: none;
}
.bar:hover { border-color: #bdc1c6; }
.bar kbd { font-size: 11px; color: var(--muted); }
.panel {
  display: none;
  flex-direction: column;
  width: min(400px, calc(100vw - 32px));
  max-height: min(560px, 70vh);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 4px 24px rgba(0,0,0,0.18);
  overflow: hidden;
}
.panel.open { display: flex; }
.head {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  font-weight: 600;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.head button {
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--muted);
  font-size: 18px;
  line-height: 1;
  padding: 4px 8px;
}
.messages {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.bubble {
  max-width: 100%;
  padding: 8px 10px;
  border-radius: 10px;
  white-space: pre-wrap;
  word-break: break-word;
}
.bubble.user {
  align-self: flex-end;
  background: #e8f0fe;
  border: 1px solid #c6dafc;
}
.bubble.assistant {
  align-self: flex-start;
  background: #f8f9fa;
  border: 1px solid var(--border);
}
.pending {
  border-top: 1px solid var(--border);
  padding: 10px 12px;
  background: #fff8e6;
  max-height: 200px;
  overflow-y: auto;
}
.pending h3 {
  margin: 0 0 8px;
  font-size: 13px;
  color: #b06000;
}
.pending pre {
  margin: 0 0 8px;
  font-size: 11px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 120px;
  overflow-y: auto;
  background: #fff;
  padding: 6px;
  border: 1px solid #f0d090;
  border-radius: 6px;
}
.row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.row button {
  padding: 6px 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
  cursor: pointer;
  background: #fff;
}
.row button.primary {
  background: var(--accent);
  color: #fff;
  border-color: var(--accent);
}
.row button.danger {
  background: var(--danger);
  color: #fff;
  border-color: var(--danger);
}
.input-row {
  display: flex;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--border);
}
.input-row textarea {
  flex: 1;
  resize: none;
  min-height: 44px;
  max-height: 120px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  font: inherit;
}
.input-row button {
  align-self: flex-end;
  padding: 8px 14px;
  border-radius: 8px;
  border: none;
  background: var(--accent);
  color: #fff;
  cursor: pointer;
  font-weight: 600;
}
.input-row button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.err {
  color: var(--danger);
  font-size: 12px;
  padding: 0 12px 8px;
}
`;

function ensureHost(): HTMLElement {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement("div");
    el.id = HOST_ID;
    document.documentElement.appendChild(el);
  }
  return el;
}

function mount(): void {
  const host = ensureHost();
  if (host.shadowRoot) return;

  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = CSS;
  root.appendChild(style);

  const wrap = document.createElement("div");
  wrap.className = "wrap";

  const bar = document.createElement("div");
  bar.className = "bar";
  bar.innerHTML = `<span>Workspace AI</span><kbd>click</kbd>`;

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.innerHTML = `
    <div class="head">
      <span>Agent</span>
      <button type="button" title="Close" data-close>&times;</button>
    </div>
    <div class="messages" data-messages></div>
    <div class="err" data-err></div>
    <div class="pending" data-pending style="display:none"></div>
    <div class="input-row">
      <textarea data-input placeholder="Ask to organize mail, list urgent threads, append to a sheet…" rows="2"></textarea>
      <button type="button" data-send>Send</button>
    </div>
  `;

  wrap.appendChild(panel);
  wrap.appendChild(bar);
  root.appendChild(wrap);

  const messagesEl = panel.querySelector("[data-messages]") as HTMLDivElement;
  const errEl = panel.querySelector("[data-err]") as HTMLDivElement;
  const pendingEl = panel.querySelector("[data-pending]") as HTMLDivElement;
  const inputEl = panel.querySelector("[data-input]") as HTMLTextAreaElement;
  const sendBtn = panel.querySelector("[data-send]") as HTMLButtonElement;

  let open = false;
  let chatTurns: ChatTurn[] = [];
  let pendingWrites: PendingWriteAction[] | null = null;

  function setOpen(v: boolean): void {
    open = v;
    panel.classList.toggle("open", v);
  }

  bar.addEventListener("click", () => setOpen(!open));
  panel.querySelector("[data-close]")?.addEventListener("click", () => setOpen(false));

  function appendBubble(role: "user" | "assistant", text: string): void {
    const div = document.createElement("div");
    div.className = `bubble ${role}`;
    div.textContent = text;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function showError(msg: string): void {
    errEl.textContent = msg;
  }

  function clearError(): void {
    errEl.textContent = "";
  }

  function renderPending(actions: PendingWriteAction[] | null): void {
    pendingWrites = actions;
    if (!actions?.length) {
      pendingEl.style.display = "none";
      pendingEl.innerHTML = "";
      return;
    }
    pendingEl.style.display = "block";
    pendingEl.innerHTML = `
      <h3>Confirm writes (required)</h3>
      <p style="margin:0 0 8px;font-size:12px;color:#666">Review each action. Nothing runs until you confirm.</p>
      ${actions
        .map(
          (a, i) => `
        <pre data-idx="${i}">${escapeHtml(a.preview)}</pre>`
        )
        .join("")}
      <div class="row">
        <button type="button" class="primary" data-confirm-all>Confirm all</button>
        <button type="button" data-cancel-pending>Cancel</button>
      </div>
    `;
    pendingEl.querySelector("[data-confirm-all]")?.addEventListener("click", () => {
      void confirmWrites(actions);
    });
    pendingEl.querySelector("[data-cancel-pending]")?.addEventListener("click", () => {
      renderPending(null);
      appendBubble("assistant", "Cancelled pending actions.");
    });
  }

  function escapeHtml(s: string): string {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function confirmWrites(actions: PendingWriteAction[]): Promise<void> {
    clearError();
    sendBtn.disabled = true;
    try {
      const res = (await chrome.runtime.sendMessage({
        type: "CONFIRM_WRITES",
        actions,
      })) as BgResponse;
      if (res.type === "ERROR") {
        showError(res.message);
        return;
      }
      if (res.type === "WRITES_DONE") {
        renderPending(null);
        chatTurns.push({ role: "assistant", content: res.assistantMessage });
        appendBubble("assistant", res.assistantMessage);
      }
    } finally {
      sendBtn.disabled = false;
    }
  }

  async function sendChat(): Promise<void> {
    const text = inputEl.value.trim();
    if (!text) return;
    clearError();
    inputEl.value = "";
    appendBubble("user", text);
    sendBtn.disabled = true;

    const prior: ChatTurn[] = [...chatTurns];
    chatTurns.push({ role: "user", content: text });

    try {
      const res = (await chrome.runtime.sendMessage({
        type: "CHAT",
        text,
        prior,
      })) as BgResponse;

      if (res.type === "ERROR") {
        showError(res.message);
        chatTurns.pop();
        const last = messagesEl.lastElementChild;
        if (last?.classList.contains("user")) last.remove();
        return;
      }
      if (res.type === "CHAT_DONE") {
        chatTurns.push({
          role: "assistant",
          content: res.assistantMessage,
        });
        appendBubble("assistant", res.assistantMessage);
        if (res.pendingWrites?.length) {
          renderPending(res.pendingWrites);
        } else {
          renderPending(null);
        }
      }
    } catch (e) {
      showError(e instanceof Error ? e.message : String(e));
      chatTurns.pop();
      const last = messagesEl.lastElementChild;
      if (last?.classList.contains("user")) last.remove();
    } finally {
      sendBtn.disabled = false;
    }
  }

  sendBtn.addEventListener("click", () => void sendChat());
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendChat();
    }
  });
}

mount();
