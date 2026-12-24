# BrandPilot MCP

Lets Claude (Desktop / Code / any MCP client) drive BrandPilot with natural
language — "write an SEO blog about X for the Dhaka market", "list my runs",
"show me that draft". Claude calls tools that run the same agent pipelines you
use in the dashboard.

There are **two ways to run it** — pick one:

- **Remote (recommended for deploy):** the app serves MCP over HTTP at
  **`https://<your-host>/mcp`**. Nothing to install or host separately — it
  deploys with BrandPilot. See "Remote endpoint" below.
- **Local (stdio):** a small server on your machine, launched by the client.
  Generated from [`brandpilot-openapi.yaml`](brandpilot-openapi.yaml) with
  MCPify. See "Local stdio server" below.

Both authenticate with a personal API key (Settings → API keys), sent as
`Authorization: Bearer bpk_...`, and act as that user (their model keys, their
private runs).

## Quick start (auth token)

1. **Get a token:** BrandPilot → Settings → *API keys* → **Generate key** → copy
   the `bpk_...` value (shown once). It acts as you.
2. **Connect** — pick one:

   **Claude Code (this repo)** — a project [`.mcp.json`](../.mcp.json) is already
   committed pointing at the remote endpoint. Just set the token and start:
   ```bash
   export BRANDPILOT_API_KEY=bpk_your_key      # PowerShell: $env:BRANDPILOT_API_KEY="bpk_..."
   # optional, if self-hosting: export BRANDPILOT_MCP_URL=https://your-host/mcp
   claude    # approve the "brandpilot" server when prompted
   ```

   **Claude Code (anywhere, one line):**
   ```bash
   claude mcp add --transport http brandpilot https://brandpilot.ibos.io/mcp \
     --header "Authorization: Bearer bpk_your_key"
   ```

   **Claude Desktop / Cursor / VS Code** — use
   [`claude_desktop_config.example.json`](claude_desktop_config.example.json)
   (local stdio) or add an HTTP server with the URL + `Authorization` header.

   **OpenCode** — a project [`opencode.json`](../opencode.json) is already
   committed (remote endpoint, `Authorization: Bearer {env:BRANDPILOT_API_KEY}`).
   Just export the token and run `opencode`:
   ```bash
   export BRANDPILOT_API_KEY=bpk_your_key      # PowerShell: $env:BRANDPILOT_API_KEY="bpk_..."
   opencode
   ```
   Or add it globally in `~/.config/opencode/opencode.json` under `"mcp"` (same
   block). For the local-stdio variant see
   [`opencode.local.example.json`](opencode.local.example.json) (build the server
   first). Self-hosting? Edit the `url` in `opencode.json` to your `/mcp` host.

## Remote endpoint (`/mcp`)

Once BrandPilot is deployed, the endpoint is live at `https://<host>/mcp` — no
extra hosting. Connect any client that supports the streamable-HTTP transport
with a custom header:

**Claude Code**
```bash
claude mcp add --transport http brandpilot https://brandpilot.ibos.io/mcp \
  --header "Authorization: Bearer bpk_your_key"
```

**Cursor / VS Code** — add an HTTP MCP server with URL
`https://brandpilot.ibos.io/mcp` and header `Authorization: Bearer bpk_your_key`.

**claude.ai / Claude Desktop (OAuth connector)** — the `/mcp` endpoint is a full
OAuth 2.1 resource, so no manual key is needed:

1. Add a custom connector with URL `https://brandpilot.ibos.io/mcp`.
2. The client discovers OAuth automatically (via `WWW-Authenticate` →
   `/.well-known/oauth-protected-resource` → `/.well-known/oauth-authorization-server`),
   registers itself, and opens the authorize page.
3. You **log in to BrandPilot and click Approve** — the connector gets a token
   and acts as you (your model keys, your private runs). Tokens refresh
   automatically.

OAuth details: dynamic client registration (`/oauth/register`), PKCE-only
authorization (`/oauth/authorize`), refresh tokens (`/oauth/token`). Access
tokens are HMAC-signed with `AUTH_SECRET`; codes are single-use.

## Local stdio server

Generated from [`brandpilot-openapi.yaml`](brandpilot-openapi.yaml) with MCPify
(`npx mcpify-cli swagger`), then patched to send the API key as a Bearer token.

## Tools

| Tool | What it does |
|------|--------------|
| `listBrands` | Your brand profiles (use a brand id in a brief) |
| `generateContent` | Start a run from a brief → returns a `runId` |
| `listRuns` | Your recent runs and their status |
| `getRun` | A run's status + the finished deliverable (markdown) |

Generation is async: `generateContent` returns a `runId` immediately; Claude
polls `getRun` until `status` is `completed`, then reads the deliverable.

## Setup

1. **Build the server** (one time):
   ```bash
   cd mcp/server
   npm install
   npm run build
   ```

2. **Get an API key**: BrandPilot → Settings → *API keys* → Generate key. Copy it
   (shown once). It acts as you — your model keys, your private runs.

3. **Point it at your BrandPilot**: set the base URL to wherever BrandPilot runs
   (e.g. `http://localhost:3001` locally, or `https://brandpilot.ibos.io`).

4. **Register with Claude Desktop** — add to `claude_desktop_config.json`
   (Settings → Developer → Edit Config):

   ```json
   {
     "mcpServers": {
       "brandpilot": {
         "command": "node",
         "args": ["D:/Claude Code/BrandPilot/brandpilot-automation/mcp/server/dist/server.js"],
         "env": {
           "MCPIFY_API_BASE_URL": "https://brandpilot.ibos.io",
           "BRANDPILOT_API_KEY": "bpk_your_key_here"
         }
       }
     }
   }
   ```
   (Ready-made in [`claude_desktop_config.example.json`](claude_desktop_config.example.json).
   Use `MCPIFY_API_BASE_URL=http://localhost:3001` to point at a local dev server.)

   Restart Claude Desktop — the BrandPilot tools appear in the chat.

   The same `command`/`args`/`env` block works for Claude Code
   (`claude mcp add`) and Cursor/VS Code MCP config.

## Regenerating

If the API changes, edit `brandpilot-openapi.yaml` and re-run:

```bash
npx mcpify-cli swagger mcp/brandpilot-openapi.yaml --output mcp/server
```

Then re-apply the Bearer-token patch in `server/handlers.ts` (MCPify does not
wire security schemes) and rebuild.
