# Phase 2 — One window

Back to [[plans/one-app/overview]].

## Goal

Fleet Health is an Omarchy application in the app launcher. The bar dot can open that same app later. `watch` prints the same board in the terminal and does not grow its own features.

## Changes

- `apps/fleet-health`: the Qt window. `ops/install.sh` builds it and copies the binary, `.desktop`, icon, and license under `~/.local`, from the checkout the script is run in.
- The dot stays the plugin. Open on the popup launches the same app. Super+Space lists Fleet Health.
- No Tauri crate. No second web server. `pnpm live` in the other repo stays a prototype.

## Data structures

The panel keeps reading `tracefleet-health status` JSON. No new document yet.

## Verification

Static: `pnpm --filter @tracefleet-health/omarchy-plugin test`.

Runtime: `apps/fleet-health/bin/test`, then `ops/install.sh` from the checkout that should keep running. Super+Space opens Fleet Health, Open on the bar popup opens that same window, and one real call moves a card off "Not reporting". Empty store stays the grey dot.
