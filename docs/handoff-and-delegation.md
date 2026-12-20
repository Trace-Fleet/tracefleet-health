# Hand off and review

Each card on the Fleet Health Board has a **Hand off / review** button. It opens a dialog with two tabs, both pinned to that card's provider:

- **Hand off** moves a stopped [T3 Code](https://t3.codes) thread's work to the provider, on the same branch and in the same folder.
- **Read-only review** sends a branch's diff to the provider's own command-line tool and shows the answer. It can run while a thread works.

## Hand off a thread

1. Stop the thread in T3 Code, or let it finish. tracefleet-health never stops a thread for you.
2. Select **Hand off / review** on the card of the provider that should take over.
3. Pick the thread. One that cannot be handed off says why below the list.
4. Write the next steps if you want to, then select **Hand off now** or press Ctrl+Enter.

The dialog then shows the new thread's ID, the commit, and the path of the handoff note. **Open in T3** opens the thread. Closing the window does not interrupt a handoff that is under way.

### What happens

1. **Check the threads.** T3 Code must report the thread at rest, with no open question and no background work. No other thread may be running in the same worktree, subagents and archived threads included. A thread that will resume by itself when its usage limit resets also counts as running.
2. **Check the branch.** The folder must be a git worktree on its own branch. `main`, `master`, a detached `HEAD`, unresolved conflicts, and an unfinished merge, rebase, cherry-pick, revert or bisect are refused.
3. **Commit.** Uncommitted and untracked files become one commit, `wip(handoff): checkpoint from <source> to <target>`. Ignored files are left out. A clean worktree gets no commit. Your commit hooks run, and if the commit fails, your staged files are put back as they were. Without a git identity, the commit's author is `tracefleet-health`.
4. **Write the note.** It records the source thread, branch, base, commit, changed files, target, the thread's last reply and your next steps.
5. **Check the threads again, then start the new one** with the note as its prompt.

If a step after the commit fails, the message names the commit and the note. Nothing is lost, and you can run the handoff again.

### What it adds to T3 Code

`t3 thread start` in T3 Code 0.1.17 has no option for an existing worktree. Given a worktree path, it starts in the project folder or creates a second worktree. The handoff therefore does two things:

- It adds the worktree to T3 Code as a project, named after the project and branch, and starts the thread there. Later handoffs reuse it. Remove it in T3 Code when the branch is done.
- It detaches the worktree's `HEAD` at the checkpoint commit while `t3 thread start` runs, usually a few seconds, then puts the branch back. T3 Code uses the folder as it is only when `HEAD` is detached. No files change.

Afterwards it asks T3 Code where the thread runs. If that is another worktree, the handoff reports an error and names the thread to stop.

If the computer loses power in those seconds, the worktree can stay detached. Run `git switch <branch>` in it. The note tells the new agent to do the same.

## Ask for a review

1. Open the **Read-only review** tab. It says whether the provider's command is installed.
2. Pick a branch. The list has the worktrees of T3 Code's threads, then its project folders.
3. Pick **Diff review**, **Security review** or **Second opinion**, and add a question if you have one.
4. Select **Start review** or press Ctrl+Enter. It can take a few minutes, and stops after 10. Closing the window stops it, and the provider's command with it.

The review goes to your own signed-in tool and counts against that subscription:

| Card | Command | How it is kept read-only |
| --- | --- | --- |
| Claude | `claude` | Plan mode with no tools, and no hooks, plugins or MCP servers. |
| Codex | `codex` | Read-only sandbox, with the shell, apps and plugins off and your config ignored. |
| Gemini | `gemini` | Plan mode, with no extensions or MCP servers. |
| Grok | `grok` | Plan mode with every tool removed. |

Every command also runs in an empty temporary folder, not in your repository. Git is only read, without taking its index lock.

The Gemini arguments come from `gemini --help` in version 0.74.1. They have not been run against a signed-in Gemini.

### What is sent

The branch name, the commit, `git status`, the last 5 commit titles, your question, and the diff against the branch's base, uncommitted changes included. The base is the first of these that exists: the branch's upstream when that is another branch, a remote's default branch, then `main`, `master`, `trunk` or `develop`, each from `origin` first. If none exists, only uncommitted changes are sent, and the prompt, the report and the dialog say so. Use `--base` in the terminal to name one.

The diff is cut at 48 KiB, and the dialog says when that happened. Untracked files are sent by name only. A secret inside a tracked file is part of the diff, so check before you send one.

## Where the files are

| Files | Folder |
| --- | --- |
| Handoff notes | `~/.local/state/tracefleet/handoffs/` |
| Reviews | `~/.local/state/tracefleet/delegations/` |

Only your user can read them. They stay until you delete them. `XDG_STATE_HOME` moves both.

## Commands

```sh
tracefleet-health t3-threads --json
tracefleet-health t3-handoff --thread THREAD_ID --provider openai --next "Finish the parser" --dry-run
echo "Finish the parser" | tracefleet-health t3-handoff --thread THREAD_ID --provider openai --next - --json
tracefleet-health delegate-targets --json
tracefleet-health delegate --provider xai --kind security-review --path ~/Work/app --json
tracefleet-health delegate --provider anthropic --kind second-opinion --thread THREAD_ID --base main --prompt "Is the cache worth it?"
```

`--dry-run` makes every check and prints the note or prompt, and changes nothing. `--notes` adds a status to the note beside `--next`. A value of `-` reads stdin, which keeps the text out of the process list.

`T3CODE_HOME` and `TRACEFLEET_T3_BIN` work as they do for [New T3 task](t3-tasks.md#commands).
