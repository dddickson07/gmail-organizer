# Workspace AI Agent (Chrome extension)

Conversational assistant bar on Gmail, Google Docs, and Google Sheets. Uses your **LLM API key** (Gemini or OpenAI-compatible) and **Google OAuth** for Gmail + Sheets. **Every write** (labels, trash, drafts, send, sheet append) requires an in-panel preview and **Confirm** before it runs.

## Build

```bash
npm install
npm run build
```

Load **unpacked** extension from the `dist/` folder in `chrome://extensions` (Developer mode).

## Configure

1. **Google Cloud**
   - Create a project; enable **Gmail API** and **Google Sheets API**.
   - OAuth consent screen (External or Internal) with scopes `gmail.modify` and spreadsheets.
   - Credentials → **Chrome extension** OAuth client ID → paste your extension ID from `chrome://extensions`.
   - Put that client ID in `public/manifest.json` (`oauth2.client_id`), then `npm run build` again.

2. **Extension options**
   - Open the extension’s options page; set provider, API key, and model (e.g. `gemini-2.0-flash` or a Groq model id).

3. **Use**
   - Open Gmail, Docs, or Sheets; click the **Workspace AI** chip; chat. When the agent proposes writes, review the yellow panel and press **Confirm all** or **Cancel**.

## Develop

```bash
npm run dev
```

Rebuild is written to `dist/`; reload the extension after changes.

## Notes

- Replace the placeholder `client_id` in `public/manifest.json` before shipping; never commit real secrets.
- Gmail `send` uses `gmail_send_draft` with an existing draft id after you create a draft via the agent (still confirm before send).
