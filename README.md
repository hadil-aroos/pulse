# Pulse

A live side panel for Claude Code that updates while Claude works. Real data only. Pick the sections you want under **⚙ Tweak**:

**On by default**

- **Live view**: where Claude is working right now (browser pane, Chrome, your desktop, a terminal), the site or command, what it just did, and the last screenshot it saw. Below it, a history of past steps; click one to see that step's screen.
- **Live code**: lines streaming in as Claude writes them, syntax-highlighted, with a running +/− count per file. Click a file name to open it.
- **Activity**: every tool call (read, edit, bash, search, browser) as a compact timeline with duration and success/fail.
- **Context**: how full the context window is.

**Off by default, turn on under ⚙ Tweak**

- **Usage**: a smooth chart of your 5-hour and weekly plan usage, % used, time to reset, what the last prompt used, and an amber/red warning when you're on pace to hit the limit before reset (subscription plans).
- **Task timer**: elapsed time for the current prompt and a sparkline of the last 10.

Tweak also switches the accent colours (four presets or your own three hex colours), and each section's title collapses it. `/pulse` reopens the panel.

Pulse makes no model calls and adds nothing to the conversation, so it costs no plan usage. Screenshots it shows are ones Claude already took; it keeps pictures for the last 8 only.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install pulse --marketplace hadil-aroos/pulse
```

Answer `y` to add the marketplace, then press Enter to install for your user.

From a shell:

```
claude plugin install pulse --marketplace hadil-aroos/pulse
```

In the Claude desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `hadil-aroos/pulse`, then **Add plugin**.

## License

MIT
