# Dot Notify Skill

Pushes agent reply summaries to **Dot e-ink display devices** via
a local [quote0_server](https://github.com/Aesir2698/dsh_dot_notify)
instance.

## Architecture

```
Agent receives user message
    │
    ├─ System prompt instructs to call push_dot_notification tool
    ├─ agent/turn-stopping  → auto reply (heuristic summary)
    ├─ tools/result         → auto step  (when todo_write completes)
    ├─ goal/changed         → auto done  (when goal completes)
    ├─ agent/error          → auto alert
    └─ user-questions       → auto wait
```

### Host plugin (`index.js`)

- Registers a `push_dot_notification` DSH tool with `title` (≤16 chars) and `message` (≤32 chars) parameters
- Injects a system prompt section telling the agent to call this tool after every response
- Three automatic hooks eliminate reliance on the agent remembering:
  - `agent/turn-stopping` → heuristic reply summary
  - `tools/result` → detects `todo_write` completion → auto step with progress
  - `goal/changed` → detects goal completion → auto done
- POSTs to `{server}/api/notify` with `{ event, title, message, agent, device_id }`

### Client plugin (`client.js`)

- Registers a settings section (Settings → Dot Notify) with Server URL, Device ID, Agent name, and Enable toggle
- Test Connection button sends a test notification and displays the result

## API reference

### POST /api/notify

```
{ "event": "reply", "title": "标题≤16字", "message": "正文≤32字",
  "agent": "YOUR_AGENT", "device_id": "YOUR_DEVICE_ID", "refresh_now": true }
```

### Notification types

| Event | Meaning | Trigger |
|-------|---------|---------|
| `reply` | Assistant response summary | tool / turn-stopping hook |
| `step` | Subtask milestone | tools/result hook (todo_write) |
| `done` | Goal completed | goal/changed hook |
| `wait` | User input required | user-questions/request |
| `alert` | Agent error | agent/error |

## Throttle

Duplicate messages (same event + same content) within 2 seconds are dropped.

## Requirements

- A running **quote0_server** instance on your local network.
- A **Dot e-ink display** paired with the server.
- The **Canvas API** (画板 API) content item added in the Dot. App
  Content Studio — otherwise the server returns a `400` error.