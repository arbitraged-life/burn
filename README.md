# Burn

See what each agent thread has cost, while it runs.

Burn puts a cost pill such as `$4.82 +$0.31` in pi's footer and in bb's prompt box: the thread's total, then what the last prompt added. Behind the pill is what every prompt, model and call cost, budgets that warn you before a thread gets expensive, and your spend across every thread.

## Maintained fork

The `personal` branch in [arbitraged-life/burn](https://github.com/arbitraged-life/burn) is our BB plugin source. It combines upstream Burn with the maintained optional CodeBurn integration. Upstream merged the OMP accounting contribution ([PR #13](https://github.com/kalindudc/burn/pull/13)) and refined partial-history handling in [b64a6c1](https://github.com/kalindudc/burn/commit/b64a6c12c161904a226440a8ba92044974693d79); this fork retains that upstream implementation. The CodeBurn contribution ([PR #14](https://github.com/kalindudc/burn/pull/14)) remains open and unmerged as of 2026-12-03, so Machine usage still requires the maintained fork.

Install the reviewed fork revision, not the catalogue's upstream range. The branch command below follows `personal`; replace `personal` with a reviewed commit SHA to pin an installation. Changing an already-installed managed Git source requires BB's remove/reinstall flow: back up its settings and persistent plugin storage first. Burn keeps the same plugin ID and storage format. The standalone `codeburn` BB plugin is no longer needed once **Machine usage** is verified; keep the CodeBurn CLI, configuration, logs and caches.

Fork maintenance and installation are separate. The existing [Scheduled upstream sync](https://github.com/arbitraged-life/burn/blob/main/.github/workflows/upstream-sync.yml) runs daily at 07:17 UTC from the fork's default `main` branch. It proposes upstream `main` against `personal` and checks a trial merge; it does not approve or merge the proposal, resolve conflicts, publish a release, or update an installed plugin. Review and merge manually, resolving conflicts while retaining the fork integration. An open proposal is reused rather than replaced with a proposal for every new upstream commit. After reviewing the resulting fork revision, update or replace the installed revision separately as described below.

<p align="center">
  <img src="assets/screenshots/bb-chip-card.png" alt="The Burn card in bb, opened from the cost chip under the prompt box" width="760">
</p>

## What you get

**In bb**, for every thread, whatever harness runs it (pi, OpenCode, Codex, Claude Code or another):

- A chip beside the context circle, with a card behind it that breaks the cost down and charts every call.
- A Burn tab in the side panel that charts cumulative thread spend, lists every prompt, and adds the cost of child threads, such as minions.
- A Burn page with **BB threads** for spend by day, project, model and harness, including a cumulative hourly chart in the Day view, and optional **Machine usage** for CodeBurn's reports, settings and native exports.

<table>
  <tr>
    <td width="40%"><img src="assets/screenshots/bb-panel.png" alt="The Burn tab in a thread's side panel"></td>
    <td width="60%"><img src="assets/screenshots/bb-burn-page.png" alt="The Burn page: spend across all threads for the last 30 days"></td>
  </tr>
</table>

**In standalone pi**, in the terminal:

- A pill in pi's status line.
- A `/burn` overlay with four views: an overview, what each prompt cost, cost by model, and this project's spend across sessions.

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/pi-burn-overview.png" alt="/burn overview: total, where the money went, spend over time"></td>
    <td width="50%"><img src="assets/screenshots/pi-burn-turns.png" alt="/burn turns: what each prompt cost"></td>
  </tr>
</table>

**Budgets** work in both. Burn warns at 80% and at 100% of a thread's budget. It never stops a thread unless you turn on the stop setting, which is off by default. In bb, **Include child threads** in the budget editor opts that budget into counting the whole family, including workflow workers; with stopping enabled, Burn stops their running work together when the combined cost crosses the limit. Existing budgets remain thread-only.

## Install

Use the bb plugin in bb and the optional pi extension in standalone pi. The pi extension does not run inside bb, where Burn's plugin owns the display and budget stops.

```bash
# bb plugin
bb plugin install git:https://github.com/arbitraged-life/burn.git@personal

# pi extension
pi install git:github.com/kalindudc/burn
```

From a local checkout instead:

```bash
git clone --branch personal https://github.com/arbitraged-life/burn.git && cd burn
npm ci --ignore-scripts
bb plugin install path:"$PWD"
pi install "$PWD"
```

For a branch-tracking installation, run `bb plugin update burn`. A commit-pinned installation stays pinned until explicitly replaced with another reviewed revision. The optional pi commands above continue to use upstream; `pi update git:github.com/kalindudc/burn` updates that package, while a bare `pi update` updates pi itself.

Requirements: bb 0.49 or newer. Machine usage additionally requires the standalone CodeBurn CLI 0.9.28 or newer on the selected machine; it is optional and is not installed by Burn. The pi extension needs pi 1.x, which provides `ctx.mode`.

Do not install the bb plugin from npm. The npm package ships only the pi extension, and bb needs the whole repository to build the plugin.

Threads that are already running show their cost as soon as the bb plugin is installed. If a bb-managed pi thread already loaded an older Burn pi extension, restart the thread after updating it so the old extension cannot apply its cached stop policy.

## Documentation

- [Burn in bb](docs/bb.md): the chip, the card, the Burn tab, thread spend, CodeBurn machine usage, and settings.
- [Burn in pi](docs/pi.md): the pill, the `/burn` views, commands, and settings.
- [How Burn works](docs/how-it-works.md): where the numbers come from, and how the two halves talk.
- [Troubleshooting and limits](docs/troubleshooting.md).
- [Changelog](CHANGELOG.md): what changed in each release.

## Development

```bash
npm install
npm test
npm run typecheck
bb plugin build
```

If you installed with `npm ci --ignore-scripts` (the local-checkout install above), run `npm rebuild better-sqlite3` before `npm test`. The plugin SDK's test host uses its native binding, and without the rebuild 16 tests fail on a fresh checkout.

The shared report, formatting and budget code is in `src/`. The pi extension is in `extensions/pi`, and the bb plugin is in `extensions/bb`. `test/layout.test.ts` keeps the halves from importing each other's dependencies.

The screenshots come from a sandboxed bb and pi with made-up projects and threads.

## Credits

Support for OpenCode threads, which Burn reads from opencode's own database, is by [Nikolai Berezovskii](https://github.com/brzvsk) ([#1](https://github.com/kalindudc/burn/pull/1)).

Subagent accounting, which reads Claude Code transcripts and separates Codex child counters, is by [Artur Karapetyan](https://github.com/architawr) ([#2](https://github.com/kalindudc/burn/pull/2)).

The optional CodeBurn integration is contributed by [arbitraged-life](https://github.com/arbitraged-life), bringing their standalone BB plugin into Burn. It keeps machine-wide accounting separate from Burn's overlapping thread totals.

## License

[MIT](LICENSE.md)
