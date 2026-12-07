# Dot Notify Skill

Push DeepSeek Harness agent reply summaries to **Dot e-ink display** devices through a local [quote0_server](https://github.com/Aesir2698/dot_notify_skill) instance.

## How it works

1. The plugin registers a `push_dot_notification` tool that the agent can call
2. A system prompt section instructs the agent to call this tool after every response
3. The tool takes `title` (≤16 chars) and `message` (≤32 chars) and pushes to Dot
4. If the model forgets, a heuristic fallback extracts a summary from the response text

No DOM manipulation, no regex parsing, no separate LLM calls.

## Features

- **Tool-based architecture** — agent calls `push_dot_notification` for LLM-quality summaries
- **Automatic fallback** — heuristic summary when the model forgets
- **Settings page** — configure server URL, device ID, and agent name in Settings → Dot 通知
- **Test Connection** — one-click verify your setup
- **Throttle** — duplicate messages within 2 seconds are dropped

## Requirements

- A running [quote0_server](https://github.com/Aesir2698/dot_notify_skill) instance
- A Dot e-ink display paired with the server
- A **Canvas API** (画板 API) content item in the Dot. App Content Studio

## Installation

### From DSH Plugin Hub

1. Open DSH → **Plugins** → **Discover**
2. Search for `dot-notify-skill`
3. Click **Install**

### Manual

```bash
git clone https://github.com/Aesir2698/dot_notify_skill.git
```

Then install via **Plugins → Add plugin** in DSH, pointing to the cloned directory.
Alternatively, use the Plugin Manager API:

```bash
# In your profile directory
dsh plugin install "D:/path/to/dot_notify_skill"
```

## Configuration

| Field | Required | Description |
|-------|----------|-------------|
| Server URL | Yes | Base URL of quote0_server, e.g. `http://192.168.1.5:1887` |
| Device ID | No | Target device (leave empty for auto) |
| Agent name | No | Name displayed on Dot (default: session agent) |
| Enabled | — | Toggle push notifications on/off |

## License

MIT