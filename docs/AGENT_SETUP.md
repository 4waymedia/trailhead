# Connecting AI Agents to Trailhead MCP

Trailhead supports both **Streamable HTTP** (recommended when Trailhead Desktop is running) and **Local `stdio`** (`mcp.mjs`).

---

## 1. ChatGPT / HTTP Connectors (Streamable HTTP)

1. Open your client's **Connect to a custom MCP** settings.
2. Set **Type** to **`Streamable HTTP`**.
3. Set **URL** to:
   ```text
   http://127.0.0.1:47418/mcp
   ```
4. Under **Headers**, add:
   - Key: `ai_agent` → Value: `chatgpt` *(or `claude`, `codex`, `qwen`)*
   - Optional: `x-trailhead-app` → `<your client name>`
5. *(Optional)* If you enabled `TRAILHEAD_AUTH_TOKEN` on `@trailhead/server`, configure **Bearer token env var** (`MCP_BEARER_TOKEN`).

---

## 2. Cloud-Hosted AI (e.g., ChatGPT Cloud)

Cloud-hosted AI services cannot reach `127.0.0.1` directly. To connect a cloud agent safely:
1. Set an auth token before starting `@trailhead/server` (or Trailhead Desktop):
   ```powershell
   $env:TRAILHEAD_AUTH_TOKEN = "your-strong-random-token"
   ```
2. Expose `http://127.0.0.1:47418` over HTTPS using **Cloudflare Tunnel** or **ngrok**:
   ```powershell
   cloudflared tunnel --url http://127.0.0.1:47418
   # or: ngrok http 47418
   ```
3. Use `<https-tunnel-url>/mcp` as the MCP URL and pass your token as the Bearer token.

---

## 3. Local IDE & CLI Clients (`mcp.json`)

Copy the exact config from **Trailhead Desktop → Settings → MCP Client Config (`mcp.json`)**:

### Option A — Streamable HTTP (Shares live single-writer server with Desktop)
```json
{
  "mcpServers": {
    "trailhead": {
      "type": "http",
      "url": "http://127.0.0.1:47418/mcp"
    }
  }
}
```

### Option B — Local `stdio` (Spawns `mcp.mjs` directly)
```json
{
  "mcpServers": {
    "trailhead": {
      "command": "node",
      "args": ["<installed path to resources/mcp.mjs>"],
      "env": {
        "TRAILHEAD_DB": "<path to your trailhead.db>",
        "TRAILHEAD_DEVICE_ID": "workstation_01"
      }
    }
  }
}
```

- **Claude Desktop (`%APPDATA%\Claude\claude_desktop_config.json`):** Use Option B (`stdio`) or `mcp-remote` if HTTP is not enabled.
- **Claude Code (`.mcp.json` or CLI):**
  ```bash
  claude mcp add --transport http trailhead http://127.0.0.1:47418/mcp --header "ai_agent: claude"
  ```
- **Gemini in Antigravity (`~/.gemini/antigravity/mcp_config.json`):**
  ```json
  {
    "mcpServers": {
      "trailhead": {
        "httpUrl": "http://127.0.0.1:47418/mcp",
        "headers": {
          "ai_agent": "gemini"
        }
      }
    }
  }
  ```
- **Gemini CLI (`~/.gemini/settings.json` or `.gemini/settings.json`):** Use the same `trailhead` block (`httpUrl` with `"ai_agent": "gemini"`, or Option B `stdio`).
- **Cursor:** `.cursor/mcp.json`
- **Codex CLI (`~/.codex/config.toml`):**
  ```toml
  [mcp_servers.trailhead]
  command = "node"
  args = ["<installed path to resources/mcp.mjs>"]
  env = { TRAILHEAD_DB = "<path to your trailhead.db>", TRAILHEAD_DEVICE_ID = "workstation_01" }
  ```

---

## 4. First Prompt for Your Agent

Once connected, tell your agent:
> *"Call `trailhead_setup` first, inspect `get_project_state` and `get_task_context` for your assigned tasks, and register your session with `start_session`."*
