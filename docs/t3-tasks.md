# New T3 task

Each card on the Fleet Health Board has a **New T3 task** button. It starts a new [T3 Code](https://t3.codes) thread on that card's provider, without leaving the Board.

## Start a task

1. Select **New T3 task** on a card. The composer opens, pinned to that provider. The badge names the T3 provider and the model it will use.
2. Pick a project. The list shows T3 Code's active projects, most recently updated first, and preselects the first. The folder is shown under the list. A project whose folder no longer exists is left out.
3. Write the prompt and select **Start task**, or press Ctrl+Enter. Enter adds a line.

When the thread exists, the composer shows its thread ID. **Open in T3** opens the thread in your web browser. The browser may ask you to pair with T3 Code first. The button is left out when T3 Code does not run on an address of this machine. **Copy thread ID** puts the ID on the clipboard.

Esc or **Close** closes the composer and keeps the draft. A task that is already starting carries on, and the same card's button shows how it ended. While a task is starting, the other cards' buttons are off.

## Which provider and model

| Card | T3 provider | Default model |
| --- | --- | --- |
| Claude | `claudeAgent` | `claude-opus-5-5` |
| Codex | `codex` | `gpt-6.3-astra` |
| Gemini | `antigravity` | `gemini-4-carbon` |
| Grok | `cursor` | `default` |

The model is the first of these that applies:

1. The model in T3 Code's `defaultModelSelection` or `fallbackModelSelection` setting, when that setting names the same T3 provider.
2. The default in the table, when T3 Code's model manifest lists it or has no list for that provider.
3. The first model the manifest lists for that provider.

## What it can and cannot touch

- It only runs `t3 thread start`. No code path sends a message to a thread, changes a thread's settings, or stops one.
- It runs `t3` directly with a list of arguments, never through a shell. The prompt goes over stdin, so quotes, `$(...)` and a leading `-` arrive as you typed them.
- It refuses an unknown provider, an empty prompt, and a project that is neither in T3 Code's list nor an existing absolute folder.
- It reads T3 Code's project database read-only.
- The link opens only when it is `http` or `https` on this machine.

The new thread uses the project's own T3 Code workspace setting. If that setting is the project folder, the thread works in the same files as any other thread in that folder. Choose worktrees in T3 Code to keep them apart.

## When it does not work

| Message | What to do |
| --- | --- |
| The t3 command was not found. | Install T3 Code, or put `t3` on `PATH`. |
| T3 Code has no data here yet. | Open T3 Code once and add a project. If T3 Code uses another folder, set `T3CODE_HOME`. |
| T3 Code's project list could not be read. | Restart T3 Code. |
| T3 Code has no active projects. | Add a project in T3 Code. |
| T3 Code is not running. | Start T3 Code. You can keep the composer open. |
| Could not start the task. | The line below it is T3 Code's own reason. The draft is kept. |

`t3` gets 60 seconds to answer. If it does not answer, or answers without a thread ID, the thread may still exist. Check T3 Code before you try again, so you do not start the task twice.

## Commands

```sh
tracefleet-health t3-projects --json
echo "Fix the flaky test" | tracefleet-health t3-launch --provider openai --project ~/Work/app --json
tracefleet-health t3-launch --provider xai --project ~/Work/app --prompt "Review the diff" --dry-run
```

`--project` takes a T3 project id or an absolute folder path. `--dry-run` prints the command and starts nothing. Other local users may see `--prompt` text in the process list, so use stdin for anything private.

`T3CODE_HOME` sets T3 Code's data folder (default `~/.t3`). `TRACEFLEET_T3_BIN` sets the `t3` command to run (default `t3` on `PATH`).
