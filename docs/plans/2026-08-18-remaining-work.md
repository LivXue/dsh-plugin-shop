# Remaining work

Date: 2026-08-18 (launch state updated 2026-08-25; P1 and P2 state updated 2026-08-25; github channel added 2026-08-30)
Status: P0 merged and published; P1 complete; P2 complete; P3 absorbed into P2; github direct-install channel implemented (design: ../design/2026-08-30-github-install-channel.md, spec amendment in the main design)

This is the handover document. It assumes you have no context from the session that built P0.

## How to pick this up

1. Read [CLAUDE.md](../../CLAUDE.md) — the architectural rules and invariants.
2. Read the spec, [docs/design/2026-08-18-dsh-plugin-shop-design.md](../design/2026-08-18-dsh-plugin-shop-design.md). It is the authority. Sections 5, 7, 8, and 9 are what P1 implements.
3. Skim [docs/notes/2026-08-18-p0-execution-ledger.md](../notes/2026-08-18-p0-execution-ledger.md) if you want to know why a decision was made the way it was. Every ruling taken during P0 is recorded there with its cost if wrong.
4. Then start at "Decisions only a human can make" below.

## Where things stand

P0 — the catalog pipeline — is complete: 24 commits on branch `feat/p0-registry`, merged into `main` and published on 2026-08-25 as https://github.com/LivXue/dsh-plugin-shop. Pages serves the catalog at https://LivXue.github.io/dsh-plugin-shop/v1/index.json.

- 82 tests across 7 files pass; `pnpm typecheck` is clean.
- The pipeline harvests by keyword, gates, tiers, and emits deterministic artifacts. `pnpm build:catalog` has been run once against the live registry and works end to end.
- The catalog format is at `schemaVersion` 2, because dual-track listings (spec D7) made `summary.zh` optional.

P1 — the Host half — is complete (2026-08-25, branch `feat/p1-host`, merged): the npm package `dsh-plugin-shop` lives at `packages/dsh-plugin-shop/` (the typert generator hardcodes `packages/` as its package container; spec §5.1 was amended accordingly), exposing the five `shop/*` Remote methods. The P1 exit criterion — the real-installation test of spec §11.3.3 — passes against the real dsh CLI, locally and in CI (`plugin.yml`). Execution record: [2026-08-25-p1-host.md](2026-08-25-p1-host.md).

P2 — the Client half — is complete (2026-08-25, branch `feat/p2-client`, merged): the shop tab under `settings.plugins.tab` (browse, detail, the §9.3 acknowledgement gate, install with polling, enable/disable, and the outdated list; a Settings section of its own from 2026-10-15 and, decided 2026-10-16, a page in dsh's sidebar for 0.9.0, design §5.1 amendments), the XSS regression of §11.3.4, and the web full-flow e2e. Execution record: [2026-08-25-p2-client.md](2026-08-25-p2-client.md). Two wire-level facts the spec gained as §7.3 amendments: the install method is `shop/installStart` (the namespace service owns `install`), and a self-mounting client consumes its namespace via `ctx.get('remote.shop')`. P3 was absorbed into P2 (enable/disable and `shop/outdated` shipped there); the §12 deviation note records that a successful shop-driven install is deferred until a real npm package with `dsh.bundle` exists.

What does **not** exist yet: nothing further in the P0-P3 plan. Remaining are the operational items below (upstream PRs U1-U4, carried-over cleanups). A review workflow was on this list until 2026-09-08 and is not remaining work: decision 4 declines it.

### The one thing to understand before touching anything

The live ecosystem is real and it is large. On 2026-09-04 the `dsh-plugin` keyword carried 3,731 npm packages; a 100-package sample found 94% declaring `dsh.bundle` and **none** declaring `dsh.catalog`. That measurement is what forced dual-track listings, and it is why the gate must never require a field this project invented. If you find yourself adding a required field to the author-facing contract, check it against that number first.

Re-probe it before you cite it — one `size=1` search per keyword is the whole measurement — because this paragraph has now been wrong twice. It said 1390 until 2026-09-04, and then said ~5,100 of `dsh-plugin`, which is the size of the OTHER harvest keyword, `deepseek-harness` (5,132 the same day). The measured total for each keyword is kept in one place, `PARTITION_KEYWORDS`'s comment in `registry/scripts/src/npm-client.ts`, because the partition arithmetic there is counted against it.

## Decisions only a human can make

These block a real launch, not the code.

1. **The GitHub owner and the published URL.** Both READMEs and the workflow assume `https://dsh-plugin-shop.github.io/v1/index.json`, which is only correct if the GitHub account itself is named `dsh-plugin-shop` and Pages serves from the repository root. If the repo lands under a different owner, the URL needs an extra path segment and both READMEs change together.
   → Resolved 2026-08-25: the repo lives at https://github.com/LivXue/dsh-plugin-shop; the published URL is https://LivXue.github.io/dsh-plugin-shop/v1/index.json. Both READMEs and the deploy environment's `url:` carry it.
   → Renamed 2026-08-26: the npm name `dsh-plugin-shop` was already taken (see the
   §5.1 note in the design), so the package, the repository and the Pages URL all
   became `dsh-plugin-shop`. The catalog now publishes at
   https://LivXue.github.io/dsh-plugin-shop/v1/index.json.
2. **GitHub Pages must be configured with Source = "GitHub Actions"** in repository settings. Without it, `actions/deploy-pages` fails on its very first run with a "Get Pages site failed" error that reads like a workflow bug rather than a settings gap.
   → Resolved 2026-08-25: Pages enabled via the API with `build_type=workflow`.
3. **Whether `main` allows the Actions bot to push.** The daily workflow commits `registry/snapshots/manifest.lock`. Branch protection that blocks direct pushes makes that step fail — it is marked `continue-on-error` so the publish survives, but the snapshot then silently stops updating. Either allow the bot or move the snapshot to a pull request.
   → Resolved 2026-08-25: `main` carries no branch protection (verified via API), so the Actions bot may push directly.
4. **Who reviews — decided 2026-09-04, no longer open.** Review is automated and the LLM classifier is the reviewer; a human corrects a particular verdict when one is worth correcting (CLAUDE.md, "Who reviews"). Be precise about the scope, because the two halves are not the same question: the classifier judges **presentation** — an entry's category, and whether a name is a competing market — and nothing automated judges whether a plugin's code is safe. That second question is what `verified` means, so `verified.yml` stays empty and every entry stays `community` by design. The shop is an awesome-list with a UI, deliberately, and the acknowledgement every install asks for is what carries the risk instead. What this closed is the framing: not an unstaffed backlog, a posture. What it did not close is that a `verified` tier nobody populates is a feature with no users — leave it a door held open, and do not build anything whose only exit is a human walking through it.
   → Superseded 2026-09-08: this line read "review will be handled by a future workflow, tracked in issue #1". The decision above reverses that premise — there is no future workflow, and a mechanism whose only exit is a human is a permanent no-op ([2026-09-03-market-judge.md](../design/2026-09-03-market-judge.md) §4) — so issue #1 is closed as not planned and nothing tracks a review process. `verified` stays empty by design, not pending anything.
5. **The daily build starts failing in late September 2026, and no refinement can stop it.** `keywords:dsh-plugin` crosses `SEARCH_WINDOW` around 2026-09-29, and its coverage was measured before the fact rather than after a red build. Two structural facts, neither of which a later measurement changes: the packages this project cannot partition on carry `dsh-plugin` and mostly nothing else, so **"add a keyword" is not available** — the first case where the shipped mechanism has no move at all; and they are publisher-clustered tightly enough that one owner holds more than `MAX_UNREACHABLE_RESIDUAL` alone, so a single family landing past the window reddens the build the day it lands rather than after weeks of drift. Every figure lives in `PARTITION_KEYWORDS`' comment in `registry/scripts/src/npm-client.ts` ("THE OTHER HARVEST KEYWORD"), per the note above; the design doc's 2026-09-08 amendment states the conclusions, and [2026-09-08-publisher-partition.md](2026-09-08-publisher-partition.md) is the answer — **built, and shipped in 0.8.1** (PRs #33 and #35): the vocabulary is persisted in `registry/publisher-state.json` and its cells join the partition, which is the only axis with a move against the shape described above. That it EXISTS is not that it suffices: the coverage arithmetic still decides per run whether the result may publish, and a vocabulary only covers publishers already seen. Re-measure before acting — the date moves with the total. **Re-measured 2026-09-16: 5,024 against the 5,250 window at ~72/day, so it crosses about 2026-09-19 rather than late September, and item 5 is now days away.** The daily build has meanwhile gone red on the OTHER keyword: `MAX_UNREACHABLE_RESIDUAL` was raised 10 -> 14 that day to publish at all, which spends the bracket this item was relying on.

   What needs a human is which structural option to take, because each changes what the shop publishes or how loudly it fails: scale the tolerance to the measured overshoot, derive the refinement vocabulary from harvested packuments instead of by hand, drop the over-window keyword, or pay for the `replicate.npmjs.com` feed, which is the only provably complete route and is its own project. The design doc lists them with prices. Doing nothing means the catalog publishes short of what npm reports, by a margin that grows, until a family event turns it into a red build.

   → Amended 2026-09-18: the publisher axis this item calls "the only axis
   with a move" has itself gained one.
   [docs/design/2026-09-17-publisher-pinning.md](../design/2026-09-17-publisher-pinning.md)
   is implemented on this branch and gives that axis the memory this item
   found missing: a name at risk (no `PARTITION_KEYWORDS` refinement beyond
   its own harvest keyword) seeds its maintainers into a persisted pinned
   set, so they are probed because they are residue owners rather than by
   the probability of a uniform rotation landing on their slice (design doc
   §2-4). That narrows the shortfall this item names — "a vocabulary only
   covers publishers already seen" — for the slice seeding can reach; the
   design doc's own §4 amendment sizes that slice and its limits rather than
   restating them here. It does not make the human decision above moot:
   nothing guarantees that the publisher axis probes and pages the specific
   cell holding a given past-window at-risk name in any given run (design
   doc §4(c)), so a keyword that has already crossed still has no
   guaranteed route back — seeding and the outcome path both keep reaching
   for such a name every run, and neither one, nor their union, is
   guaranteed to find it. The coverage
   arithmetic still decides per run whether the result may publish, and the
   crossing date itself has moved again since this item's 2026-09-16
   reading — read it from the design doc's own header, which supersedes it,
   rather than trusting either figure without re-measuring.

   -> Amended 2026-10-04: the fourth option above, the
   `replicate.npmjs.com` feed, is built in its filtered form
   (`docs/design/2026-10-04-change-feed-harvest.md`).
   `MAX_UNREACHABLE_RESIDUAL` stays 60 until two `main` runs publish
   with it.

   -> Amended 2026-10-06: the feed's first `main` run read both
   keywords whole, and the follow-up change lowers the cap to 14, the
   bracket's ceiling, so a fifteen-name partition gap is refused again.
   Issue #38 -- search alone reaching the residue -- stays open: on a
   day the feed cannot be read the harvest is search's alone, and that
   day now fails the build.

   -> Amended 2026-10-21: from 2026-10-19 every catalog run but one
   stopped at Classify on `keywords:deepseek-harness`'s tail cap, and a
   red run commits nothing.
   [2026-10-20-cross-keyword-credit-and-feed-aware-pins.md](../design/2026-10-20-cross-keyword-credit-and-feed-aware-pins.md)
   holds the runs (§0), the census behind them (§1) and the fix, built on
   branch `fix/tail-cross-keyword-pins`: a name counts toward every
   harvest keyword its search object lists, pins are seeded and earned
   only for names the change feed does not carry, and a judged pin that
   seeding no longer names is released. Two things wait:
   - The pins move only once a run passes and commits
     `registry/publisher-state.json`. Until one does, every run starts
     from the pinned set the last passing run left (§0, §4.3).
   - The stale-carrier change is deferred to its own PR (§2, §8). npm's
     replication feed emits no row for an unpublish, so a carrier npm has
     since unpublished goes on being credited, and removing those credits
     raises the reported shortfall by as many names, which is why it
     follows this fix.

   -> Amended 2026-10-22: the first wait is over. The fix merged as PR
   #108, and its first passing run (2026-10-21) released the pinned sets
   to 47 and 49.
   - **A red run no longer commits nothing.** One that fails its coverage
     check after every keyword has reported now commits
     `registry/publisher-state.json` alone, cursor and pins together, so
     red runs accumulate pins instead of re-running one slice:
     [2026-10-22-publisher-axis-on-a-red-run.md](../design/2026-10-22-publisher-axis-on-a-red-run.md).
   - **The stale-carrier change still waits, now on a measurement.** On
     2026-10-22, 16 of the 11,270 `deepseek-harness` carriers were gone
     or unpublished, and npm's search counted none of them. 14 of them
     were already gone when the 2026-10-21 run credited them, and 2 were
     unpublished after it, so that run's "3 short" was about 17 real
     misses, and removing the stale credits today would turn the build
     red. Re-measure once the rotation
     and the red-run commit have had their runs.
6. **dsh 0.1.7 — two open questions, raised 2026-09-26.** The shop is ready
   for it ([2026-09-26-dsh-017-readiness.md](../design/2026-09-26-dsh-017-readiness.md))
   and runs on 0.1.5-rc.3 and 0.1.7-rc.2 alike, but two things are not code
   decisions. **(a) 0.1.7 ships its own Plugins page** in the sidebar, which
   installs, enables, disables and removes plugins and records dsh's
   exemptions. It overlaps what the shop does; it has no catalog, no
   acknowledgement gate and no compatibility verdicts. What the shop should
   be beside it was a product question. **Decided 2026-09-26: direction A.**
   The shop stays the catalog, the gates and the acknowledgement, and on a
   harness offering `pluginManager` the mechanics go through that service;
   designed in [2026-09-26-plugin-manager-delegation.md](../design/2026-09-26-plugin-manager-delegation.md),
   built on branch `feat/plugin-manager-delegation`. **(b) CI pins the harness at
   0.1.5-rc.3**, so it never runs the 0.1.7 half of the e2e: the refusal
   branch, the harness-package badge (readiness B5), and every fix that
   made the 0.1.7 UI load. A second leg costs one
   more e2e job per `packages/**` change.
   **Done 2026-09-27:** a `dsh` matrix axis runs 0.1.5-rc.3 and 0.1.7-rc.2 on
   both platforms, and each leg checks that the harness it boots is the one
   it installed (readiness, Release).
7. **dsh 0.2 — released in 0.8.5, 2026-10-06.** npm's `latest` became
   0.2.0-rc.2 on 2026-09-29, and that dsh skipped the shop at boot, because
   the shop's harness peers read `^0.1.1-rc.2`. The peers now admit the 0.2
   line and CI runs a third harness
   ([2026-10-05-dsh-020-readiness.md](../design/2026-10-05-dsh-020-readiness.md)).
   0.8.5 carries the README pins, the six screenshots and the "Built-in
   plugins" path, and its release note tells 0.2 readers to reinstall the
   shop once, since a shop dsh skips cannot update itself.
8. **The shop's restart on macOS — reported 2026-10-06, cause not
   established.** A restart confirmed after a self-update reloaded the page
   into the very process it had asked to go, and the row kept the old
   version. The shop now checks which process answers it, after a
   restart's reload and after every reconnect, and says when a restart
   never happened. It also stamps the handoff in `restart.log` (design §8,
   2026-10-06 amendment). Open: why that process stayed. The next report's
   `restart.log` settles it. A commit with no exit line after it means an
   old process that never left. Both lines followed by a boot that died
   means a new dsh that failed.
9. **Refusals the card did not predict — raised 2026-09-28, re-scoped
   2026-10-10.** Until 0.8.7 the shop refused ahead of dsh only on an npm
   entry's own harness peers, so every github entry dsh refuses failed after
   pnpm instead: 1,270 of them on dsh 0.2.0-rc.2, measured 2026-10-10. The
   catalog now records github entries' harness peers with their manifest
   version, and from 0.8.7 the shop refuses those ahead of dsh too, with a
   label in place of the install button. A bundle's
   components (2 cards) and the unloadable-bundle rule (6 entries) are not
   built. [2026-09-28-bundle-components-and-github-peers.md](../design/2026-09-28-bundle-components-and-github-peers.md)
   section 13.
10. **The shop's own sidebar page — shipped in 0.9.0, 2026-10-20.** The shop
    moves from its Settings section (0.8.7) to a page in dsh's left sidebar,
    keeps the whole page across leaving and returning in a page store on
    `globalThis`, and gains two buttons on dsh's Plugins page (0.1.7 and
    later). [2026-10-16-shop-sidebar-page.md](../design/2026-10-16-shop-sidebar-page.md).
    Two things wait:
    - a row in dsh's Add plugin menu needs `plugins.add.actions`, which
      0.2.1-rc.2 declares, and 0.2.1-rc.2 became `latest` on 2026-10-17, so
      the row no longer waits on dsh, only on being built (sources in that
      design's §2 item 3; item 11);
    - a running install is not found again after a page reload (that
      design's §5.8).
11. **dsh 0.2.1 — shipped in 0.9.0 (beta.2 and beta.3), 2026-10-20.** The
    work landed on `main` as #104 (rebased; `fix/dsh-021-readiness` is gone)
    and #105, and reached npm through the beta tag. npm's `latest` became
    0.2.1-rc.2 on 2026-10-17
    ([2026-10-19-dsh-021-readiness.md](../design/2026-10-19-dsh-021-readiness.md)).
    The branch reads the refusal list under its new name, blocks the in-page
    restart of a dsh launched with `--from-default-profile`, continues an
    update dsh's plugin manager refuses in place through the CLI, and runs
    the e2e on a fourth leg. Still open, each in that design:
    - `engines.dsh` in the catalog: 0.2.1 lets it decide alone, and the
      prediction judges peers only (§4, the known gap);
    - `plugins.add.actions` and `plugins.tab` are unused (§1, §6; item 10);
    - measure a github or tarball update through 0.2.1's manager before the
      beta is promoted: such a spec passes the already-installed guard, and
      the reconcile after it may make the new code live before the restart
      the shop reports (§2). A tarball URL from the local registry passes
      the guard the way a github spec does, so it can be measured offline.
      → **Measured 2026-10-20, and fixed:** `applied` with no
      `restartReason`, new code live at +2.0 s; the shop's restart notice
      was false and `managerOutcome` now reads `applied` as already running
      where the harness's `hmr` provides `reconcileProfile` (0.2.1 on;
      0.1.7 and 0.2.0 keep the restart). The fix goes to the beta after
      0.9.0-beta.2 (§2 has the measurement);
    - a shop installed with `file:` stops answering after a continued
      self-update and a reconcile before the restart (§2);
    - on the desktop profile the shop's own self-update fails with "uninstall
      it, then install it again" (§2), to settle with the open review item
      R45, the desktop sentence in `desktopBuildsDetail`;
    - ~~`shoot-readme-screenshots.ts` presses the 设置 button, which 0.2.1
      moved into the Account menu (§5)~~ — resolved by the 0.9.0 promotion,
      which navigates to the shop's own sidebar row and so presses no Settings
      button at all.
12. **dsh 0.2.2-rc.1 — shipped in 0.9.2, 2026-11-06.** dsh 0.2.2-rc.1
    became npm's `latest` on 2026-11-04 and moved `PROFILE_TEMPLATES` from
    `dsh-app-boot` into `@deepseek-ai/dsh-official-bundles`; the shop now
    reads it there when app-boot exports none, restoring the
    `harness-profile` badge. The CI matrix gained a 0.2.2-rc.1 leg on both
    platforms.
    [2026-11-06-dsh-022-profile-templates.md](../design/2026-11-06-dsh-022-profile-templates.md).
    No open item.
13. **dsh 0.2.2-rc.2 — 2026-11-12.** dsh 0.2.2-rc.2 is npm's `next` tag
    (published 2026-11-12); `latest` is still 0.2.2-rc.1, so what a reader
    installs has not moved. Measured against both installs side by side, it is
    the same harness to this shop: `PROFILE_TEMPLATES` identical, and
    `dsh-app-boot` / `dsh-official-bundles` / `dsh-home-paths` export the same
    names. `dsh-plugin-manager` only adds `pinnedGitOrigin` and three
    git-update methods, with nothing removed or renamed. The full e2e passes
    against it (12/12, `DSH_SHOP_EXPECT_DSH` set), and the CI matrix's 0.2.2
    leg now runs rc.2.
    [2026-11-12-dsh-022-rc2.md](../design/2026-11-12-dsh-022-rc2.md).
    **2026-11-23: the 0.2.2 leg now runs rc.5.** dsh 0.2.2-rc.5 is npm's
    `latest` and `next` since 2026-11-18. 326 of the 337 packages in the
    installed tree moved from rc.2, but the surfaces the shop reads did not:
    `dsh-app-boot` 57 names, `dsh-official-bundles` 12 (with the same five
    `PROFILE_TEMPLATES` keys), `dsh-home-paths` 16 and `dsh-plugin-manager`
    6, and `PluginManager` keeps the same 40 members. The rc.3–rc.5 notes
    touch no surface the shop reads. The full suite is green against rc.5:
    57 files / 2028 tests, 0 skipped, including 12/12 e2e and 3/3
    real-install with `DSH_SHOP_EXPECT_DSH` set.
    [2026-11-23-dsh-022-rc5.md](../design/2026-11-23-dsh-022-rc5.md).
    No open item.
14. **A second artifact in dsh's own market-index format — proposed
    2026-11-12, not built.** dsh ships `@deepseek-ai/dsh-plugin-market-index`
    (a shared validator for readers and generators) and
    `@deepseek-ai/dsh-plugin-market`, the host reader behind the Discover
    page and the `plugin_market` tool. Mapping the published catalog onto
    format 1 and running it through that validator gives **17,983 plugins,
    6.92 MiB gzipped** with today's data; the harness accepts it. Decided
    2026-11-12: **both transports** (Pages and the catalog package, which
    grows by about 6.9 MiB) and **no size work** (icons stay inlined, every
    optional field written), and **the `DECLARATIONS_RULE` 6 re-read** so a
    github entry keeps its manifest version without a declaration
    (**+6,849 entries**, 17,983 to 24,832). One decision waits: whether the
    450 tag-pinned entries resolve to commits at harvest.
    [2026-11-12-market-index-format-1.md](../design/2026-11-12-market-index-format-1.md).
    Open: the one question left in its §8.
15. **dsh 0.3.0-rc.1 — 2026-12-13.** dsh 0.3.0-rc.1 is npm's `next` tag
    (published 2026-12-12); `latest` is still 0.2.2-rc.5. This is the first
    minor-line move since 0.2: the shop's harness peers widen from
    `<0.3.0-0` to `<0.4.0-0`, because dsh 0.3.0-rc.1 refuses the old manifest
    before a browser opens. Every host surface the shop reads moved
    additively — `dsh-app-boot` 57→58, `dsh-official-bundles` 12→15,
    `dsh-home-paths` 16→17, `dsh-plugin-manager` 6→7, `PluginManager` 40→42
    members, none removed — and `PROFILE_TEMPLATES` gains `sdk-preset`.
    0.3.0-alpha.1 also removed Settings' Plugin Manager entry and its Plugins
    page reads `pluginManager.listPlugins` instead of `pluginInventory.list`,
    which the e2e now follows; no shop source changed. The full suite is
    green against rc.1: 57 files / 2031 tests, 0 skipped, including 12/12 e2e
    and 3/3 real-install with `DSH_SHOP_EXPECT_DSH` set. The CI matrix gains
    a 0.3.0-rc.1 leg on both platforms; 0.2.2-rc.5 stays because it is
    `latest`.
    [2026-12-13-dsh-030-rc1.md](../design/2026-12-13-dsh-030-rc1.md).
    **Shipped as 0.9.6 on 2026-12-13** (npm `latest`, tag `v0.9.6`).
    **2026-12-15: the 0.3.0 leg now runs rc.2.** dsh 0.3.0-rc.2 is npm's
    `latest` and `next` (published 2026-12-14). Its changes are the Computer
    Use bundle move and a legacy-profile migration inside dsh; the
    shop-facing surfaces hold, and the existing `<0.4.0-0` range admits it.
    The full suite is green against rc.2: 57 files / 2031 tests, 0 skipped,
    including 12/12 e2e and 3/3 real-install with
    `DSH_SHOP_EXPECT_DSH=0.3.0-rc.2`.
    [2026-12-15-dsh-030-rc2.md](../design/2026-12-15-dsh-030-rc2.md).
    **2026-12-25: the 0.3.0 leg now runs rc.5.** dsh 0.3.0-rc.5 is npm's
    `next` (published 2026-12-23); `latest` is 0.3.0-rc.4. Between rc.2 and
    rc.5 the seven packages the shop reads are byte-identical apart from
    their package.json, so the existing `<0.4.0-0` range admits both and no
    shop source changed. The full suite is green against rc.5: 57 files /
    2031 tests, 0 skipped, including 12/12 e2e and 3/3 real-install with
    `DSH_SHOP_EXPECT_DSH=0.3.0-rc.5`. **0.4.0-alpha.1** (npm's `alpha`,
    published 2026-12-23) is the next minor line: dsh refuses the published
    shop's `<0.4.0-0` peers there, and its cordis and Plugins-page UI changes
    need an adaptation pass when the 0.4 line reaches rc.
    [2026-12-25-dsh-030-rc5.md](../design/2026-12-25-dsh-030-rc5.md).
    **2026-12-26: the 0.4.0 line opens and earns its own leg.** npm now
    serves `latest` 0.3.0-rc.5, `next` 0.4.0-rc.1 and `alpha` 0.4.0-alpha.3;
    the 0.4.0 line ran alpha.1 (12-23), alpha.2, alpha.3 and rc.1 (all
    12-26). The three harness peers widen to `>=0.1.1-rc.2 <0.5.0-0`. No
    shop source changed; dsh's breaking plugin changes (Cordis `:` service
    keys, `ctx.on` options, removed agent APIs) do not touch the shop, and
    its exported surfaces, `PluginManager` members and `PROFILE_TEMPLATES`
    hold. The e2e's Plugins-page navigation follows 0.4.0's two-column
    workspace: `openDshPluginsPage` selects the bundle's sidebar entry before
    waiting for the detail pane's switch and shop buttons. The full suite is
    green against both 0.4.0-alpha.1 and 0.4.0-rc.1: 57 files / 2031 tests,
    0 skipped, including 12/12 e2e and 3/3 real-install with
    `DSH_SHOP_EXPECT_DSH` set. The CI matrix adds a `0.4.0-rc.1` leg beside
    `0.3.0-rc.5`; published 0.9.6 still refuses 0.4.0 until a release carries
    the widened range.
    [2026-12-26-dsh-040-rc1.md](../design/2026-12-26-dsh-040-rc1.md).
    **Shipped as 0.9.7 on 2026-12-28** (npm `latest`, tag `v0.9.7`).
    No open item.

## P1 — the Host half (done 2026-08-25)

The shop's server side: `packages/dsh-plugin-shop/src/host/`, registering the `shop/*` Remote. Spec sections 5.3, 7.2, 7.3, and 9 define it. Exit criterion: the real-installation test in spec section 11.3 passes. Implemented per [2026-08-25-p1-host.md](2026-08-25-p1-host.md): all five `shop/*` methods, catalog fetch/verify/cache with stale degradation, the four rejection paths through the executor, per-profile mutex, hot setEnabled, and the CI gate. Kept below as the record of the constraints P1 was built under.

Build it in this order, because the failure-prone parts come first:

1. **`shop/catalog`** — fetch the published `index.json`, verify the data file's sha256 against the pointer, cache it on disk, and serve the cached copy with a `stale` flag when the network is unavailable. A `schemaVersion` higher than this build supports must be refused loudly, never silently degraded.
2. **`shop/installStart`** and **`shop/installStatus`** — the five rejection paths (`not-in-catalog`, `denied`, `version-mismatch`, `needs-acknowledgement`, plus the pnpm failure path) must be **tested through the executor**, not by asserting that a UI disabled a button. Progress is polled, not pushed; see the constraint below.
3. **`shop/setEnabled`** and **`shop/outdated`** — P3 in the spec's phasing, but they share the profile plumbing, so pick them up when that plumbing is fresh.

### Constraints P1 inherits, verified against the dsh source during design

- The Host accepts `{ name, version }`, never an arbitrary pnpm spec, and validates against its own cached snapshot rather than anything the browser sent.
- Installation shells out to `dsh plugin --profile <p> add <name>@<version>`. The orchestration lives in `apps/cli/src/plugin.ts` in the dsh repository and is **exported from no package**, so calling the binary is correct and copying its reconcile loop is not.
- **Progress must be polled.** `API_REMOTE_FORWARDED_EVENTS` in `packages/api/remotes/src/remote-events.ts` is a hardcoded in-repository array, so an out-of-tree plugin cannot push events to the browser.
- The shop never writes `allowBuilds`. A plugin needing build scripts cannot be installed from the shop; say so and print the CLI command.
- Installs serialize per profile behind a mutex. A pnpm failure surfaces stderr verbatim and never rolls back automatically.

## P2 — the Client half (done 2026-08-25)

`packages/dsh-plugin-shop/src/client/`, contributing one tab to `settings.plugins.tab` (one `settings.section` entry from 2026-10-15; for 0.9.0, decided 2026-10-16, its page in dsh's main column, its sidebar row and two Plugins page buttons, design §5.1 amendments). It holds no privilege beyond the five `shop/*` methods.

Two requirements that are easy to miss:

- **A derived listing renders as unclaimed.** Spec section 6.1 requires it, and it is the signal that prompts an author to describe their own plugin. Do not render a derived entry as though the author wrote it.
- **`summary` and `description` render as plain text.** No Markdown, no links. That text comes from a third party's `package.json` and reaches the browser.

The community-tier acknowledgement must say what the spec's section 9.3 says: the plugin gets the same privileges as a built-in one — files, shell, and the model request stream — and has not been reviewed. Wording like "please install with care" carries no information and is not acceptable.

## Carried-over cleanups

None of these block a merge. They are recorded so they are not rediscovered as if they were new.

| Area | Item |
|---|---|
| `schema.ts` | `catalogSectionSchema` carries no explicit `z.ZodType<CatalogSection>` annotation, so shape drift surfaces at the consumer rather than the declaration |
| `config.ts` | Only the first zod issue is surfaced on a malformed registry file; two missing fields need two fix-and-rerun cycles |
| `config.ts` | `reviewedVersion` is validated as a non-empty string rather than as semver; a non-semver value is caught only downstream in the tier comparison |
| `emit.ts` | `Artifacts` documents only `pluginsFileName`; the other four fields have no per-field doc |
| `emit.test.ts` | The empty-catalog `manifestLock === ''` carve-out is verified only by hand, not asserted |
| `pipeline.test.ts` | The order-shuffle test uses `.reverse()` rather than a true shuffle |
| `npm-client.ts` | `normalizeRepository`'s plain-string form has no test; only the `{ url }` object form is exercised |
| `build.ts` | `CONCURRENCY = 8` is a hardcoded constant |
| `build.ts` | The wiring that shapes a fetch failure into a `fetch-failed` rejection has no test; `build.ts` is a top-level-await entry point with no exports |
| repo | No coverage gate is configured, so untested branches are not caught by CI |
| workflow | The `github-pages` environment has no `url:` wired to the deployment output, so the deployed URL does not surface in the GitHub UI |
| workflow | The step named "Publish to Pages" only uploads the artifact; the actual publish is the deploy job's step. Misleading when debugging a failed publish |
| `index.ts` hot mount | The loader keeps one `subtree` per entry, so a second hot mount in one session replaces the first as the shop entry's subtree: read from the loader's source, the first package keeps running but drops out of `loader.entries()` until the next boot. Not measured end to end (design 2026-09-26-dsh-017-readiness, B0.3) |

## Optional upstream PRs to DeepSeek Harness

None of these block anything. Each removes a workaround.

| # | Change | What it buys |
|---|---|---|
| U1 | Lift `runPlugin` into `dsh-app-boot` with injectable stdio | The shop calls a library instead of locating the `dsh` executable |
| U2 | Move settings-namespace exposure from `WEB_SETTINGS_NAMESPACES` to `settings.register()` | Out-of-tree plugins can expose their own configuration card. That file already lists this as deferred work |
| U3 | Let out-of-tree plugins register forwarded events | Install progress becomes a push instead of a poll |
| U4 | Give `pluginInventory` a write path | The shop stops orchestrating profile mutation itself |
| U5 | Teach `classifyInstallFailure` (dsh-plugin-manager) pnpm 12's allocation abort, `memory allocation of N bytes failed` | dsh's own Plugins page names pnpm/pnpm#15362 and its fix instead of `unknown` ([market borrowings §7](../design/2026-09-26-market-borrowings.md)) |

## Working habits this repository earned the hard way

Both of these came from real defects caught in P0 review, not from theory.

- **Recompute test-data arithmetic.** Two fixtures shipped with edit distances that were wrong, and both passed for the wrong reason. If a fixture's name or comment claims a distance or a version relationship, verify it rather than trusting it.
- **Assert on every artifact a property claims to cover.** The determinism test originally checked one of four stable outputs, so a timestamp leaking into the build report would have gone unnoticed by the whole suite.
