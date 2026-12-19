# Provider card states

- Model state (`engine.js` `modelHealth`): `failing`, `slower`, `normal`, `learning`, or `idle`. A model with no calls in the window is always `idle`, even when its 7-day baseline has fewer than 20 successful calls. `learning` needs at least one call in the window.
- Card state (`view.js` `card`): the lead model is picked by `LEAD_ORDER` (`failing`, `slower`, `normal`, `learning`, `idle`), not by `STATES[].rank`. Ties go to more window calls. So a learning sidecar never hides a normal model.
- Card sort and the panel's bar dot still use `STATES[].rank`: failing, slower, learning, normal, idle, notReporting. Learning stays above normal there on purpose.
- `notReporting` is the card state when `report().providers[].weekCalls` is 0, the calls in the 7 days before `now`. `idle` is the state when the provider has calls in 7 days but none in the window. Calls from canary runs count toward `weekCalls`.
- The provider and model JSON keep the old `state` strings, plus the new key `notReporting`. Pills are `Idle` and `Not reporting`. The summary says "N idle" and "N not reporting" apart.
- Fleet Health reads `state` for colour (`Theme::statusInk`: normal, slower and failing have colours; idle, notReporting and learning use the foreground). Its pill words come from `apps/fleet-health/src/ProviderState.js`. A new state needs a `qsTr` line there and an entry in `i18n/en.json` and `i18n/da.json`; the Qt test `englishCatalogListsEveryString` enforces it.
- Omarchy bar and cards show the CLI's `pill` and `dot` as sent. Idle and Not reporting both use the muted dot, and the pill ink is checked at 4.5:1 for every official theme.
- Tests: `packages/health/test/engine.test.js` (model rules), `view.test.js` (card rules, Idle versus Not reporting, the window), `status.test.js` (the CLI), and `apps/fleet-health/tests/fleet-health_tests.cpp` (Qt pills, translation, contrast).
- Related: [[codebase/fleet-health-board]], [[codebase/fleet-map]], [[codebase/omarchy-plugin]]
