// @vitest-environment node
/**
 * The P2 exit criterion (spec §12): the full flow in a web profile. A REAL
 * `dsh --profile web` boots against a temporary DSH_HOME, the shop package
 * and the hello fixture are installed with the REAL `dsh plugin --profile web
 * add file:…` path, and a real chromium walks dsh's sidebar to the shop's
 * page: the fixture entry renders unclaimed, every install (community or
 * verified) starts on the first click with no dialog and no disclosure line,
 * and the install runs to its terminal state through the once-per-second
 * status poll.
 *
 * Install-target decision (documented in the task report): no usable
 * dsh.bundle-declaring package exists on npm for a REAL successful install —
 * the only candidate, dsh-plugin-shop@0.1.0, is a stale pre-tab artifact.
 * The fixture entry therefore names `dsh-e2e-fixture-plugin@1.0.0`, which
 * does NOT exist on npm: the browser install fails with REAL pnpm stderr, and
 * the failed view's recovery hint (`pnpm failed in the profile. Run: …`) is
 * what proves the installStatus poll ran to a terminal state end to end. The
 * "a bundle actually lands" half of the flow is proven at the manifest level
 * with the file:-installed hello fixture (the P1 pattern) — both bundles are
 * asserted below, and the failed fixture name is asserted absent.
 *
 * The hot-mount scenarios (market borrowings §4, Task 18) ride the same
 * composition: a local npm registry (tests/fixtures/local-registry.ts) serves
 * five live fixtures — `dsh-shop-e2e-live` (a plain `- id:` / `name:` patch,
 * the only form the hot tree can mount), `dsh-shop-e2e-config` (a config-row
 * patch, valid for the bundle layer but not hot-mountable), `dsh-shop-e2e-peer`
 * (the same hot-mountable patch as the live fixture, plus peers and a
 * `dsh.compatibility` declaration this harness does not meet — see
 * tests/fixtures/catalog-server.ts for the exact split), and
 * `dsh-shop-e2e-client` (the same hot-mountable patch again, plus a
 * `dsh.client` declaration — the first three are host-only, so none of them
 * can prove the reload path, which is exactly the blind spot the 2026-09-11
 * activation-model reports came through), and `dsh-shop-e2e-update` (the
 * same patch once more, at two versions: 1.0.0 is installed before dsh boots
 * and 2.0.0 is the catalog's, and each activation records the version of the
 * code that actually ran). The profile's .npmrc points at the
 * registry once the profile exists (pnpm, unlike npm, never reads the
 * registry from env vars), so gateway-spawned pnpm resolves those installs
 * locally while the beforeAll `file:` installs keep the real registry. The
 * live install must report done with activation `live` and the entry must
 * appear in the loader inventory (the strict liveness read — a route-based
 * probe is unavailable, see the fixture's index.js comment); the config
 * install must report done with the localized restart reason and the §8
 * restart offer instead; the peer install proves the harness-compatibility
 * badge renders for a genuinely absent declared peer and for both halves of
 * an unmet `dsh.compatibility`, that a peer the browser's module table seeds
 * is never named — on that card, or as a badge on the seed-only live card —
 * that from dsh 0.1.7-rc.1 the harness peer dsh itself refuses puts the
 * refused label in the button's place until the command the card shows
 * records dsh's exemption (and that on an older dsh, which refuses nothing,
 * the card keeps its button), and that the install, warn never block, still
 * reaches done; the client install must
 * report done with activation `reload` and offer the reload panel, and the
 * reload must deliver its browser half: the served graph gains the package and
 * the page runs the fixture's client script. (This has flipped twice. It read
 * `restart` with a client-half reason from 2026-09-14 to 2026-09-26, on a
 * measurement taken while the shop hung the hot tree off the typert gateway's
 * context, where dsh's client registry never composed it.) The update must
 * report `restart` with the already-loaded reason and leave the running
 * instance alone: the process imported 1.0.0 at boot, Node will not import a
 * second copy from the same URL, and a hot swap would re-run 1.0.0 under the
 * new version's name — reported `live` until 2026-09-26.
 *
 * Both restart-offering flows above go through `expectRestartOffer`, which
 * reads the offer the HOST allows rather than assuming the POSIX one: on
 * Windows `shop/restart` is refused before anything is torn down, so the card
 * carries that refusal's notice in the button's place.
 *
 * All of the above is the CLI path, which the 0.1.5 leg keeps asserting. On
 * 0.1.7 every change the shop makes goes through dsh's own `pluginManager`
 * (design 2026-09-26-plugin-manager-delegation), and `managerPath` says which
 * leg is running. There the failed install reads dsh's `not-found` sentence
 * rather than the recovery hint; dsh composes a bundle itself, at the root of
 * its plugin tree, so the live entry is `include:e2e-live` rather than one
 * under the shop; and the config fixture, which the shop's own hot tree
 * cannot mount, is composed live too. The failed install, the hot-mount
 * case's install and uninstall, and the update also read the line the shop
 * writes first into each such record, `via dsh's plugin manager: <operation>
 * <spec>`, so a silent fall back to the CLI fails them instead of passing.
 *
 * Skipped unless the machine has both the real `dsh` CLI on PATH and a
 * playwright chromium installed (CI installs both; see .github/workflows).
 *
 * plugin.yml runs this on BOTH ubuntu-latest and windows-latest (its `test`
 * job is a matrix over the two platforms and over the harnesses named below),
 * with `DSH_SHOP_REQUIRE_E2E` set on each, so
 * every platform branch below is executed by CI rather than by hand. It was
 * not always: until 2026-09-14 the only automated leg was ubuntu, the win32
 * arms were asserted by nothing, and the divergence they now pin was found
 * as an opaque 10s timeout on a host behaving exactly as designed.
 *
 * Written against harnesses 0.1.5-rc.3, 0.1.7-rc.2, 0.2.0-rc.2, 0.2.1-rc.5, 0.2.2-rc.5, 0.3.0-rc.5 and 0.4.0-rc.1:
 * the versions `.github/workflows/plugin.yml` installs globally, one per leg of
 * its `dsh` matrix, and therefore the ones every selector below was measured
 * on. The two are held together mechanically: `repo-guards.test.ts` fails the
 * build if this line and that matrix name different versions. The pin has
 * moved twice already, and both times the mismatch surfaced as an opaque
 * timeout rather than as a diff someone could read. Each leg also names its
 * harness in DSH_SHOP_EXPECT_DSH, and the boot below fails when the `dsh` it
 * launched answers any other `--version`.
 *
 * Pinned selectors (all verified against the live app, zh-CN):
 * - the app root frame: `[class*="frame"]` — the frame class is CSS-module
 *   hashed, and the live app's root element carries a class containing `frame`
 * - the two first-run dialogs (内测声明 — 预览版说明 from 0.2.0-rc.1 — then
 *   添加一个 API Key 开始使用) are NOT selectors this suite uses any more:
 *   `seedOnboarding` turns both off before dsh boots, because they mask the
 *   page until dismissed and dismissing them is a race no timeout wins
 *   reliably. `expectNoDialog` is the tripwire.
 * - settings trigger: `settingsEntry` — the sidebar foot's
 *   `page.getByRole('button', { name: '设置', exact: true })` through
 *   0.2.1-alpha.1; from 0.2.1-rc.1 that button is the Account menu (`账号菜单`,
 *   its text 更多) and `openSettings` presses its `menuitem` 设置
 * - settings modal: `page.getByRole('dialog', { name: '设置' })`
 * - plugins section: `dialog.getByRole('button', { name: PLUGINS_SECTION })` —
 *   插件 on 0.1.5-rc.3, 内置插件 from 0.1.7-rc.2, and 插件管理 from
 *   0.2.3-alpha.3 (it opens the main Plugins page and closes Settings). From
 *   0.3.0-alpha.1 dsh removes the section entirely: the sidebar's 插件 row is
 *   the way into the Plugins page, and Settings asserts the absence.
 * - shop page: `openShopPage` presses the sidebar row
 *   (`page.getByRole('button', { name: '插件商店', exact: true })`, glyph
 *   `[data-shop-glyph]`), its own row since 0.9.0, directly under dsh's
 *   插件 row from 0.1.7-rc.1 on (that row measured on 0.1.7-rc.2). The page
 *   is `[data-shop-page]`, its title `[data-shop-page-title]` and its intro
 *   `[data-shop-page-intro]`; Settings has no shop section. `leaveShopPage`
 *   leaves it.
 * - dsh's own Plugins page: `openDshPluginsPage` presses that 插件 row and
 *   waits for what the case reads there; a list dsh could not read whole is
 *   its `role="alert"` (`DSH_PLUGINS_PARTIAL`) beside a button named 重试,
 *   which it presses. From 0.4.0-alpha.1 the page is a two-column workspace:
 *   `openDshPluginsPage` first selects the bundle's sidebar entry — an entry
 *   button whose accessible name is the bundle title, its package name when
 *   it declares none — and the detail pane then carries the switch, the
 *   `查看 <title>` replacement and the shop's `plugins.detail.actions` buttons
 * - shop panel + entry: `[data-shop-tab]`, `[data-shop-entry=<name>]`
 * - install: `[data-shop-install]` (one click, no dialog; a refused install
 *   shows `[data-shop-refused]` instead of the button); failure view: 安装失败
 *   + the detail paragraph; state lines are plain text (no data attributes)
 * - harness compatibility: `[data-shop-blocker]` (badge, on both the
 *   catalog card and the installed row) and one
 *   `[data-shop-incompatible-detail="<kind>"]` line per blocker —
 *   `missing-peers` (a declared peer neither the host nor the browser's
 *   module table provides), `harness-range` and `harness-profile` (an unmet
 *   half of `dsh.compatibility`); there is no `[data-shop-install-done]` —
 *   the done view below is the only terminal signal
 * - install done view: `[data-shop-restart-notice]` always renders (the
 *   no-restart copy for activation `live`, the reload copy for `reload`, or
 *   the host's reason code localized under `restart`), alongside the offer
 *   that matches the activation: the §4 reload panel `[data-shop-reload]`,
 *   whose value names which change made the page stale (`install`,
 *   `uninstall` or `toggle`) (activation `reload`), the §8 offer `[data-shop-restart]` (activation
 *   `restart` && the host can restart), or `[data-shop-restart-disabled]`
 *   (activation `restart` && the host cannot restart); `live` offers neither
 * - restart gate: `[data-shop-restart-gate]`, which the §8 offer opens, its
 *   title the first paragraph and 取消 closing it again
 * - uninstall: `[data-shop-uninstall]`; done view `[data-shop-uninstall-done]`
 * - loader inventory from 0.2.3-alpha.3: read the `pluginInventory.list`
 *   response requested by the main Plugins page. The page shows bundles,
 *   while the response exposes each Loader entry's enablement and phase.
 *   The page is reached through Settings' 插件管理 through 0.2.x and from the
 *   sidebar's 插件 row at 0.3.0-alpha.1, which is where dsh removed that
 *   Settings entry.
 * - loader inventory on older harnesses: `openPluginList` (插件列表: a bare
 *   page from 0.1.7-rc.2; on 0.1.5-rc.3 the second tab beside 插件配置), then
 *   `expandGlobalPlane` — the tab splits into 会话插件 (the selected agent
 *   preset's composition rows) and 全局插件 (the Loader entries), and the second
 *   is COLLAPSED whenever a preset roster exists. The `include:` prefix on the
 *   entry id is what separates the two planes, and it is the ONLY thing that
 *   does: a preset row's id comes from `compositionInventory()` rather than
 *   `pluginEntryId()`, but it renders the same card through the same
 *   `PluginCard`, phase dot included once its roster is mounted. So a Loader
 *   card is ABSENT rather than hidden while the plane is shut — but the preset
 *   plane above it stays open, and its cards keep answering an unprefixed
 *   `[data-plugin-entry]` and every dot selector.
 *   Each Loader card is `[data-plugin-entry=<entryId>]`, and its enabled tag
 *   and phase dot are read through the ACCESSIBILITY contract: the tag through
 *   the card button's `aria-label` (`<title>, <entryId>, 已启用`) and the dot
 *   through `role=img` named by the localized phase (运行中 for active; the
 *   inner `StateDot` is `aria-hidden` and contributes nothing). 0.1.7-rc.2
 *   dots only the transitional phases (pending, loading, unloading) and names
 *   the active one as text in the card's opened details, so the one active
 *   read in this file opens the card and accepts either form.
 *   NOT through the tag's and dot's own data attributes. Those belong to the
 *   design system rather than to the inventory, and they have now moved twice
 *   underneath this file — `data-enabled=true`, then `data-kind=enabled` and
 *   `data-phase=active` at 0.1.2-rc.1, then `data-tone=success` and
 *   `data-state=done` at 0.1.5-rc.1, when `StateTag`/`PhaseDot` were refactored
 *   onto the shared `Tag`/`StateDot` primitives — each move costing a debugging
 *   round for a rename that changed nothing a user can see. The accessible
 *   names are also the sharper read of the two: `PHASE_DOT_STATES` folds
 *   `loading` and `unloading` onto one `data-state=ongoing`, and it is emitted
 *   by a `StateDot` that eleven harness packages render (measured 2026-09-10,
 *   this one among them), where the label is 1:1 with the phase and is the
 *   inventory's own.
 * - settings modal close: `.VOzbGW_close` (visually-hidden label 关闭)
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, errors, type Browser, type Locator, type Page } from 'playwright'
import { gte } from 'semver'
import { isSeq, parseDocument } from 'yaml'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { dshCommand, resolveDshScript } from '../../src/host/dsh-cli.ts'
import { startInstall } from '../../src/host/executor.ts'

/** Expand the 插件列表 tab's 全局插件 section, which holds the Loader entries.
 *
 * Harness 0.1.2-rc.1 split that tab in two — agent presets first, then the
 * global plane — and collapses the global plane whenever a preset roster is
 * composed, which the `web` profile always has. Both halves survive unchanged
 * into 0.1.5-rc.1. A collapsed section renders no `<li>`, so a Loader card is
 * absent rather than hidden: every assertion below this point either times out
 * or, worse, passes vacuously. The two dialog-scoped `count()).toBe(0)`
 * "nothing is live" checks are exactly that hazard — an empty collapsed
 * section satisfies them for free. (The other `count()).toBe(0)` assertions in
 * this file read the shop's body, `[data-shop-tab]`, or a card in it, or dsh's
 * sidebar before Settings first opens, and this disclosure can empty none of
 * them.)
 *
 * What it must NOT be guarded with is a bare dot or entry selector: the preset
 * plane is open by default and renders both, so `[data-plugin-entry]` and
 * `[data-state]` are satisfied with the Loader plane still shut. Anything
 * downstream that needs "the Loader snapshot rendered" already has it from
 * this helper's postcondition and must not re-derive it more weakly.
 *
 * Expanded through its own disclosure and NOT the 搜索插件 box: search also
 * FILTERS the list, which would make those same "nothing is live" assertions
 * vacuous in the other direction.
 *
 * The postcondition waits for an `include:`-prefixed entry rather than for
 * `aria-expanded`, because that prefix is what distinguishes a Loader entry
 * from a preset composition row — it proves the right section rendered, not
 * merely that a button was clicked. The disclosure itself is waited for
 * explicitly: it renders after the tab's content, and Playwright's implicit
 * wait on `click()` would hide that ordering from a reader.
 */
async function expandGlobalPlane(dialog: Locator): Promise<void> {
  const disclosure = dialog.getByRole('button', { name: /全局插件/ }).first()
  await disclosure.waitFor({ state: 'visible', timeout: 15_000 })
  if ((await disclosure.getAttribute('aria-expanded')) !== 'true') await disclosure.click()
  await dialog.locator('[data-plugin-entry^="include:"]').first()
    .waitFor({ state: 'visible', timeout: 15_000 })
}

/** Open the shop's own page from its row in dsh's sidebar (design
 * 2026-10-16-shop-sidebar-page §4): close Settings when a case left it open,
 * press the row, and wait for the shop body. Returns the page's root, the
 * scope every shop query in a case reads through. The row's accessible name
 * is its label, and with Settings closed nothing else carries that name. */
async function openShopPage(app: Page): Promise<Locator> {
  await closeSettings(app)
  await app.getByRole('button', { name: '插件商店', exact: true }).click({ timeout: 15_000 })
  const shop = app.locator('[data-shop-page]')
  await shop.locator('[data-shop-tab]').waitFor({ state: 'visible', timeout: 15_000 })
  return shop
}

/** Leave the shop page for another page of dsh: dsh's own Plugins row from
 * 0.1.7-rc.1 on; on 0.1.5-rc.3, which has no other global row, the new
 * session button, which returns the main column to the conversation.
 *
 * Both names were read off live pages on all three harnesses on 2026-10-17.
 * The Plugins row is `插件` on 0.1.7-rc.2 and 0.2.0-rc.2 and absent on
 * 0.1.5-rc.3. The new session button's accessible name is its aria-label,
 * `新建会话`, while its visible text is `新会话`, so the name is matched,
 * never the text; two buttons carry it on every harness (the sidebar head's
 * icon and the New Session row), and either starts a session. */
async function leaveShopPage(app: Page, dshVersion: string): Promise<void> {
  if (gte(dshVersion, '0.1.7-rc.1')) await app.getByRole('button', { name: '插件', exact: true }).click({ timeout: 15_000 })
  else await app.getByRole('button', { name: '新建会话', exact: true }).first().click({ timeout: 15_000 })
  await app.locator('[data-shop-page]').waitFor({ state: 'detached', timeout: 15_000 })
}

/** What dsh's own Plugins page says in a `role="alert"` beside its 重试 when
 * a read of its plugin list failed (dsh-client-ui-plugin-manager, zh
 * `error`), and what 0.2.0-rc.2 says there instead once a press of 重试
 * failed as well (`refreshError`). */
const DSH_PLUGINS_PARTIAL = /可能由于网络问题，无法读取全部插件|刷新失败，请重试/
/** How long dsh's Plugins page may take to settle once its row is pressed:
 * its first read of the list, or the list it already holds. */
const DSH_PLUGINS_SETTLE_MS = 30_000
/** How many times a case presses dsh's 重试 before it fails by name. */
const DSH_PLUGINS_RETRIES = 3
/** What one press of 重试 is given to bring the list back. */
const DSH_PLUGINS_RETRY_MS = 15_000

/**
 * Open dsh's own Plugins page from its sidebar row and wait for it to settle
 * on `needed`, the part of its list the case goes on to use. When dsh says
 * instead that it could not read the whole list, press dsh's own 重试, at
 * most DSH_PLUGINS_RETRIES times and each press given DSH_PLUGINS_RETRY_MS,
 * and fail by name if the list never comes back.
 *
 * Why it is needed: the page reads its list with three requests —
 * `pluginInventory.list`, then `pluginManager.listBundles` and
 * `pluginManager.listPlugins` (`PluginManagerController.read` in
 * dsh-client-ui-plugin-manager, the same on 0.1.7-rc.2 and 0.2.0-rc.2) — and
 * when any of them fails, whether the request itself fails or the host
 * answers it with an error, the page keeps the list it had and says
 * 可能由于网络问题，无法读取全部插件 beside a 重试. Nothing reads the list
 * again by itself: its store lives as long as the page load, showing the
 * page again reads only a list never read, and otherwise only 重试, 刷新, a
 * change made through the page or announced by the host, or a reconnect
 * reads it. So the partial list stays, and 重试 is how a reader recovers.
 * PR #99's Windows 0.1.7-rc.2 leg met one on 2026-10-18: the main page's
 * first read after the bundle-switch case failed, only the four official
 * entries were listed, and the case timed out waiting for the shop's card.
 * Aborting that first `api/pluginInventory/list` request reproduces it
 * exactly, and no second request followed in the 30 s the case then waited
 * (0.1.7-rc.2, measured 2026-10-18).
 *
 * After a press, 0.1.7-rc.2 keeps the alert up until a read succeeds, so only
 * the press's time running out tells a failed re-read there; 0.2.0-rc.2 takes
 * the alert down while it reads and, when that read fails too, puts it back
 * as 刷新失败，请重试 if it holds no list, which ends the press at once, or
 * keeps the list it has and says so in a toast.
 *
 * Each press prints one line to the e2e's output, naming the attempt, the
 * harness and the case, so a CI log counts how often dsh's read fails here;
 * a run in which dsh never fails prints none.
 *
 * `leaveShopPage` presses the same row only to leave the shop page. It reads
 * nothing on dsh's page, so a partial list cannot fail it, and it does not
 * wait for one.
 */
async function openDshPluginsPage(app: Page, needed: Locator, dshVersion: string, bundle?: string): Promise<void> {
  await app.getByRole('button', { name: '插件', exact: true }).click({ timeout: 15_000 })
  const partial = app.getByRole('alert').filter({ hasText: DSH_PLUGINS_PARTIAL })
  /** Wait until `ready` (or the partial-list alert) shows, pressing dsh's 重试
   * through the retries this helper allows. */
  const settle = async (ready: Locator, what: string): Promise<void> => {
    try {
      await ready.or(partial).first().waitFor({ state: 'visible', timeout: DSH_PLUGINS_SETTLE_MS })
    } catch (error) {
      throw new Error(
        `dsh's Plugins page showed neither ${what} nor its partial-list alert within ${DSH_PLUGINS_SETTLE_MS} ms (openDshPluginsPage)`,
        { cause: error },
      )
    }
    let lastTimeout: unknown
    for (let presses = 0; await partial.isVisible() || !await ready.isVisible(); presses += 1) {
      if (presses === DSH_PLUGINS_RETRIES) {
        const shows = await partial.isVisible() ? `"${(await partial.textContent() ?? '').trim()}"` : `no alert, and not ${what}`
        throw new Error(
          `dsh's Plugins page did not bring its list back after ${presses} presses of its 重试, each given ${DSH_PLUGINS_RETRY_MS} ms; it shows ${shows} (openDshPluginsPage)`,
          { cause: lastTimeout },
        )
      }
      const caseName = expect.getState().currentTestName?.split(' > ').pop() ?? 'an unnamed case'
      console.log(`dsh Plugins page reported a partial list; pressing 重试 (attempt ${presses + 1} of ${DSH_PLUGINS_RETRIES}, dsh ${dshVersion}) in "${caseName}"`)
      const deadline = Date.now() + DSH_PLUGINS_RETRY_MS
      // Never 0, which Playwright reads as no timeout at all.
      const left = (): number => Math.max(1, deadline - Date.now())
      try {
        await app.getByRole('button', { name: '重试', exact: true }).click({ timeout: left() })
        await partial.waitFor({ state: 'hidden', timeout: left() })
        await ready.or(partial).first().waitFor({ state: 'visible', timeout: left() })
      } catch (error) {
        // Only this press's time running out is swallowed: the loop then reads
        // the page again, and presses once more or fails by name above.
        if (!(error instanceof errors.TimeoutError)) throw error
        lastTimeout = error
      }
    }
  }
  // From 0.4.0-alpha.1 the Plugins page is a two-column workspace: its list
  // holds no bundle switch, no `查看 <title>` title button and no detail slot.
  // The reader selects the bundle's sidebar entry first — an entry button
  // whose accessible name is the bundle title, its package name when it
  // declares none — and the detail pane then carries all three. `bundle`
  // names the entry to select; older harnesses ignore it.
  if (bundle !== undefined && gte(dshVersion, '0.4.0-alpha.1')) {
    const entry = app.getByRole('button', { name: bundle, exact: true })
    await settle(entry, `the sidebar entry "${bundle}"`)
    await entry.click({ timeout: 15_000 })
  }
  await settle(needed, 'what the case needs')
}

/** The sidebar foot's way into Settings on this harness: a Settings button
 * (设置) through 0.2.1-alpha.1; from 0.2.1-rc.1 the Account menu (账号菜单,
 * its visible text 更多), whose items are 设置, 意见反馈 and 登录 (measured on
 * 0.2.1-rc.1 and 0.2.1-rc.2, 2026-10-19). */
function settingsEntry(app: Page, dshVersion: string): Locator {
  return app.getByRole('button', { name: gte(dshVersion, '0.2.1-rc.1') ? '账号菜单' : '设置', exact: true })
}

/** Open Settings from the sidebar foot and return its dialog. */
async function openSettings(app: Page, dshVersion: string): Promise<Locator> {
  await settingsEntry(app, dshVersion).click({ timeout: 15_000 })
  if (gte(dshVersion, '0.2.1-rc.1')) await app.getByRole('menuitem', { name: '设置', exact: true }).click({ timeout: 15_000 })
  const settings = app.getByRole('dialog', { name: '设置' })
  await settings.waitFor({ state: 'visible', timeout: 10_000 })
  return settings
}

/** Close Settings when it is open; nothing otherwise. Both steps are bounded,
 * so a case can count what this costs it against its own timeout. */
async function closeSettings(app: Page): Promise<void> {
  const settings = app.getByRole('dialog', { name: '设置' })
  if (!await settings.isVisible()) return
  await settings.locator('.VOzbGW_close').click({ timeout: 10_000 })
  await settings.waitFor({ state: 'hidden', timeout: 10_000 })
}

/** The Settings section on 0.2.3-alpha.3 opens the sidebar's Plugins page.
 * 0.3.0-alpha.1 removed that entry entirely (release notes: "remove the
 * Plugin Manager entry from Settings"), leaving the sidebar row as the only
 * way in, so the dialog is closed and the row pressed instead. */
async function openManagedPluginsPage(app: Page, dialog: Locator, dshVersion: string): Promise<void> {
  if (gte(dshVersion, '0.3.0-alpha.1')) {
    await closeSettings(app)
    await app.getByRole('button', { name: '插件', exact: true }).click({ timeout: 15_000 })
  } else {
    await dialog.getByRole('button', { name: '插件管理', exact: true }).click({ timeout: 15_000 })
    await dialog.waitFor({ state: 'hidden', timeout: 15_000 })
  }
  await app.getByRole('button', { name: '插件', exact: true }).and(app.locator('[aria-current="page"]'))
    .waitFor({ state: 'visible', timeout: 15_000 })
}

/** Read the real Loader snapshot from a fresh page's first visit to Plugins.
 * Through 0.2.x the page reads `pluginInventory.list`. From 0.3.0-alpha.1 it
 * reads `pluginManager.listPlugins` (whose `PluginInfo` extends the inventory
 * entry) and asks `pluginInventory.list` only when that read fails, so the
 * older endpoint produces no response on a healthy harness. */
async function readManagedInventory(app: Page, dialog: Locator, dshVersion: string) {
  const endpoint = new URL(
    gte(dshVersion, '0.3.0-alpha.1') ? '/api/pluginManager/listPlugins' : '/api/pluginInventory/list',
    app.url(),
  ).href
  const [response] = await Promise.all([
    app.waitForResponse(candidate => candidate.request().method() === 'POST' && candidate.url() === endpoint,
      { timeout: 15_000 }),
    openManagedPluginsPage(app, dialog, dshVersion),
  ])
  expect(response.ok(), `Plugin inventory HTTP status ${response.status()}`).toBe(true)
  const { result } = await response.json() as {
    result: { ok: false } | {
      ok: true
      value: { entries: Array<{ entryId: string; enabled: boolean; fiberPhase: string | null }> }
        | Array<{ entryId: string; enabled: boolean; fiberPhase: string | null }>
    }
  }
  if (!result.ok) throw new Error("dsh's plugin inventory read failed")
  const value = result.value
  const entries = Array.isArray(value) ? value : value.entries
  expect(entries.some(entry => entry.entryId.startsWith('include:'))).toBe(true)
  return entries
}

/** Open 插件/内置插件 on its plugin list. Without the shop, 0.1.7-rc.2 and
 * later hold 插件列表 alone there and render its page with no tab bar;
 * 0.1.5-rc.3 also registers 插件配置, at order 0, so its bar opens on that
 * tab and 插件列表 has to be pressed. Waits for whichever renders, and
 * presses the tab only where it exists and is not already selected. */
async function openPluginList(dialog: Locator): Promise<void> {
  await dialog.getByRole('button', { name: PLUGINS_SECTION }).click()
  const tab = dialog.getByRole('tab', { name: '插件列表' })
  await tab.or(dialog.getByRole('button', { name: /全局插件/ })).first()
    .waitFor({ state: 'visible', timeout: 15_000 })
  if (await tab.count() > 0 && (await tab.getAttribute('aria-selected')) !== 'true') await tab.click()
}
import { zh } from '../../src/client/locales.ts'
import { FIXTURE_ICON_DATA_URL, startCatalogServer, type CatalogServer } from '../fixtures/catalog-server.ts'
import { DEFAULT_ICON_DATA_URL } from '../../src/client/EntryIcon.tsx'
import { startLocalRegistry, type LocalRegistry } from '../fixtures/local-registry.ts'
import { welcomeNoticeVersion } from '../fixtures/onboarding.ts'

const PLUGINS_SECTION = /^(?:插件|内置插件|插件管理)$/

/**
 * Stop dsh and everything it spawned.
 *
 * Two mechanisms, because a process group is a POSIX idea. On POSIX the spawn
 * is `detached`, so a negative pid signals the whole group and the gateway's
 * pnpm children go with it. Windows has no group to signal: `process.kill`
 * with a negative pid throws there, and the fallback this used to carry —
 * `child.kill()` — terminates dsh alone and orphans the node and pnpm
 * processes it started. Those orphans hold handles under `tmpHome`, which is
 * what turns the `rmSync` in `afterAll` into an EBUSY that fails a file whose
 * every assertion passed. `taskkill /T` is the Windows spelling of "and its
 * descendants", and `/F` because a console application that is not pumping
 * messages will not answer the polite request.
 *
 * Neither call is allowed to throw: teardown runs after a failure too, and a
 * dead pid must not replace the real failure with a confusing one.
 */
function stopProcessTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-pid, 'SIGTERM') // the whole process group
  } catch {
    // No group (dsh already exited, or never started one): fall back to the
    // process itself, and accept that it too may already be reaped.
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Already gone. Nothing to stop, and nothing to report.
    }
  }
}

/**
 * Turn both onboarding dialogs off before dsh boots, rather than clicking
 * through them.
 *
 * The same recipe `scripts/shoot-readme-screenshots.ts` uses, and for a reason
 * this file learned the hard way: a configured provider suppresses "add an API
 * key to get started", and `welcomeNoticeVersion` suppresses the first-run
 * notice. The key is an obvious placeholder — nothing here ever sends a model
 * request, and the profile is a temp directory removed in `afterAll`.
 *
 * The notice's value depends on the harness: dsh compares it for exact
 * equality, and 0.2.0-rc.1 replaced 内测声明 with 预览版说明 under a new
 * version (`welcomeNoticeVersion` in tests/fixtures/onboarding.ts owns the
 * table), so beforeAll seeds it only once `dsh --version` has answered. Seeded
 * with 0.1's value, 0.2.0-rc.2 raised the notice and eight of nine cases
 * failed behind it (2026-10-05).
 *
 * What this replaces is what made CI red on 2026-09-14 (run 34858951558, five
 * of six cases): the first case used to dismiss the API-key dialog behind a 5s
 * `waitFor` whose `catch` read a timeout as "the prompt is not present". That
 * cannot be told apart from "the prompt has not rendered yet", and on a loaded
 * runner it is the second: the escape hatch gives up, the mask arrives a moment
 * later, and the next click on 设置 spends its full 15s being intercepted by an
 * `aria-hidden` overlay. Every later case then fails too, because the dialog
 * each one reopens was never opened. The screenshot script's docblock records
 * the identical lesson from the identical mistake.
 *
 * Both halves of this are load-bearing, and both were measured rather than
 * assumed (2026-09-14, dsh 0.1.5-rc.1):
 *
 * - The credentials file is REQUIRED, not decoration. The screenshot script's
 *   comment attributes the suppression to "a configured provider"; that is
 *   incomplete. Removing this write and keeping `agent-default-model` raises
 *   添加一个 API Key 开始使用 anyway — what suppresses the dialog is a provider
 *   whose credential reference RESOLVES. `expectNoDialog` is how that was
 *   measured: it named the dialog instead of leaving a timeout to interpret.
 * - 0600, and a chmod AFTER the write, because `writeFileSync`'s `mode`
 *   applies only when it CREATES the file. At 0644 dsh does not merely warn:
 *   `assertOwnerOnly` fails the whole plugin tree — "credentials-local: … is
 *   readable beyond its owner (mode 644)" — and nothing boots.
 *
 * On Windows the mode is moot and the chmod is a no-op there: dsh's own check
 * opens with `if (process.platform === "win32") return`. Left unconditional
 * anyway, because a POSIX-only `if` here would be a second platform branch
 * guarding something Windows already ignores.
 */
function seedOnboarding(home: string, dshVersion: string): void {
  writeFileSync(join(home, 'settings.yaml'), [
    'agent-default-model:',
    '  provider: deepseek-official',
    '  model: deepseek-v4-pro',
    'ui-onboarding:',
    `  welcomeNoticeVersion: ${welcomeNoticeVersion(dshVersion)}`,
    '',
  ].join('\n'))
  const credentials = join(home, '.credentials.yaml')
  writeFileSync(credentials,
    'version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-e2e-placeholder-not-a-key\n', { mode: 0o600 })
  chmodSync(credentials, 0o600)
}

/**
 * Keep dsh 0.1.7 from opening its first-use workspace, on every platform.
 *
 * 0.1.7 creates `<Documents>/deepseek-harness/default-workspace` on first
 * load, and from then on every page load that finds a workspace connects a
 * blank session in it and navigates there (dsh-client-ui-workspace:
 * `replaceMain` after `layout.beginNavigation()`). That navigation closes a
 * Settings dialog opened a moment before it lands. It is how the first
 * Windows 0.1.7-rc.2 runs failed, twice, in two different cases: Windows
 * always answers a Documents folder, while a Linux runner's `xdg-user-dir`
 * answers none, so creation failed there, nothing navigated, and the same
 * cases passed.
 *
 * Pointing the workspace controller's `documentsDirectory` at a regular file
 * makes creation fail everywhere: the state every Linux run and every local
 * run has measured, now on Windows too. The path is absolute, as the
 * controller's constructor requires. The row goes into the profile's user
 * layer, which dsh wrote when the pre-boot installs created the profile.
 *
 * The failure has a second use: 0.1.7 reports it in a toast on every page
 * load, and that toast is the marker `waitForFirstRun` waits for. A seed that
 * let creation succeed would fail every 0.1.7 case there, by name.
 */
function seedNoDefaultWorkspace(home: string): void {
  const blocker = join(home, 'documents-is-a-file')
  writeFileSync(blocker, 'A file, so the first-use workspace cannot be created under it (seedNoDefaultWorkspace).\n')
  const layer = join(home, 'profiles', 'web', 'cordis.patch.yml')
  const document = parseDocument(readFileSync(layer, 'utf8'))
  if (!isSeq(document.contents)) throw new Error(`${layer} is not a YAML list of patch rows`)
  document.contents.flow = false
  document.add({ id: 'workspace-controller', config: { documentsDirectory: blocker } })
  writeFileSync(layer, document.toString({ lineWidth: 0 }))
}

/**
 * Refuse to continue while any dialog covers the page.
 *
 * The tripwire for `seedOnboarding`: a seed that stops working (a dsh release
 * renaming a settings key, say) fails HERE, naming the dialog, instead of as an
 * opaque click timeout in whichever case happens to run first. Checked once the
 * app's own chrome is up, which is when a boot-raised dialog is up too.
 *
 * It is a tripwire and not a guarantee — a dialog raised after an async check
 * could still arrive later — so the seed, not this, is what makes the suite
 * deterministic. Nothing here dismisses anything: a dismissal is per page load
 * and would quietly re-introduce the race it exists to remove.
 */
async function expectNoDialog(app: Page): Promise<void> {
  const dialogs = app.locator('[role="dialog"]')
  for (let i = 0; i < await dialogs.count(); i += 1) {
    const one = dialogs.nth(i)
    if (!await one.isVisible().catch(() => false)) continue
    const label = (await one.getAttribute('aria-label'))
      ?? ((await one.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').slice(0, 80)
    throw new Error(`a dialog is covering the page before the flow starts: ${JSON.stringify(label)}`)
  }
}

/** What dsh 0.1.7 says in a `role="alert"` toast when it cannot create the
 * default workspace (dsh-client-ui-workspace, `defaultWorkspace.failed`). */
const DEFAULT_WORKSPACE_FAILED = '无法创建默认工作区'

/**
 * On a page just loaded, wait until dsh 0.1.7 has done the first-run work
 * that closes an open Settings dialog.
 *
 * 0.1.7's Settings shell closes itself when an onboarding step appears while
 * it is open (dsh-client-ui-settings-general, SettingsRoot: `if (appeared &&
 * open) close()`). Its steps are registered on every page load, and one
 * appears when the host first answers the sessions list and onboarding
 * becomes active. Under `seedOnboarding` the steps show nothing, so nothing
 * visible marks that moment, but a case that opens Settings before it loses
 * the dialog under its next click. The push run of a914f87 failed that way
 * three times, on ubuntu and Windows, each in the first Settings visit after
 * a page load, while the pull request run of the same commit passed all four
 * legs: the answer usually lands first, and on a loaded runner it did not.
 *
 * One consequence of that answer is visible. Once the sessions and workspace
 * lists have both answered, 0.1.7 tries to create the default workspace,
 * which `seedNoDefaultWorkspace` makes fail, and says so in a toast. The
 * toast needs a host round trip after the answer, so once it is visible the
 * close is spent. Measured 2026-09-27 on 0.1.7-rc.2 by holding the host's
 * WebSocket messages back 4 s after the page connected: Settings, opened at
 * once, closed as the messages landed, and the toast followed 74 ms later.
 *
 * The toast is held for 3 s, so the wait starts right after the load that
 * raises it, never later.
 */
async function waitForFirstRun(page: Page, dshVersion: string): Promise<void> {
  if (!gte(dshVersion, '0.1.7-rc.1')) return
  try {
    await page.getByRole('alert').filter({ hasText: DEFAULT_WORKSPACE_FAILED })
      .waitFor({ state: 'visible', timeout: 30_000 })
  } catch (error) {
    throw new Error(
      `dsh ${dshVersion} raised no "${DEFAULT_WORKSPACE_FAILED}" alert after the page loaded, so the onboarding close`
        + ' that closes Settings cannot be waited out (waitForFirstRun)',
      { cause: error },
    )
  }
}

/**
 * A port to boot the web profile on, held only long enough to learn its
 * number.
 *
 * `--port 0` would be simpler and is what this suite used to pass, but the
 * shop refuses a restart under it — the OS hands the NEW process a different
 * port and the browser would be stranded on a dead origin — and the host now
 * ADVERTISES that refusal in `version().restartBlocked` rather than raising it
 * only when the button is pressed. Booting that way would therefore make every
 * restart-required install below render the port-zero notice, and the suite
 * would stop exercising the restart offer altogether. It would also be the
 * wrong thing to assert: the offer this file used to wait for was one this
 * very composition guaranteed the host would refuse.
 *
 * Bound on the unspecified address, not loopback, so the reservation covers
 * the interfaces dsh may bind. A collision in the gap between close and dsh's
 * own bind fails at boot, loudly, with dsh's stdout and stderr attached.
 */
async function reservePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject)
    probe.listen(0, resolve)
  })
  const address = probe.address()
  await new Promise<void>(resolve => { probe.close(() => { resolve() }) })
  if (address === null || typeof address === 'string') {
    throw new Error('could not reserve a port for the dsh web profile')
  }
  return address.port
}

/**
 * The §8 activation offer for a restart-required install, as the HOST's own
 * contract decides it.
 *
 * Written once and called from both flows that reach it. Two copies of this
 * branch existed and had already drifted on the single fact they both explain
 * — one named the composition that makes it safe, the other claimed the
 * platform decides alone — which is the defect `ActivationOffer`'s own
 * docblock describes on the product side of the same rule.
 *
 * The version gate is load-bearing and is why this takes the shop's page as
 * well as the card. The client treats the advisory version check as fail-open
 * (`selfVersion?.restartBlocked ?? null`), so a bare wait for
 * `[data-shop-restart]` is satisfied by that default whether the host answered
 * `null`, answered nothing, or threw. `[data-shop-version]` renders if and
 * only if the check RESOLVED, so waiting on it first makes both branches
 * claims about the host rather than about a default.
 *
 * The win32 branch asserts the notice's TEXT, not merely its presence. Asking
 * only "did some notice render" is what let the shop tell every Windows reader
 * that dsh runs as a systemd service and to set an override the platform gate
 * — first of the three and the only one with no override — could never reach.
 */
async function expectRestartOffer(shop: Locator, card: Locator): Promise<void> {
  await shop.locator('[data-shop-version]').waitFor({ state: 'visible', timeout: 30_000 })
  if (process.platform === 'win32') {
    const blocked = card.locator('[data-shop-restart-disabled]')
    await blocked.waitFor({ state: 'visible', timeout: 10_000 })
    expect(await blocked.textContent()).toBe(zh.restartBlockedWindowsNotice)
    expect(await card.locator('[data-shop-restart]').count()).toBe(0)
  } else {
    await card.locator('[data-shop-restart]').waitFor({ state: 'visible', timeout: 10_000 })
    // The other direction, which only this branch can check and which CI is
    // the sole runner of: a regression rendering both the offer and a notice
    // would otherwise pass on the one platform every merge goes through.
    expect(await card.locator('[data-shop-restart-disabled]').count()).toBe(0)
  }
}

/** Read the browser's colours, including colour-mix and translucent ancestor
 * backgrounds. These controls use solid fills; stop at the first opaque one. */
async function readPill(pill: Locator) {
  return pill.evaluate(el => {
    type Rgba = [number, number, number, number]
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('Canvas is required to resolve CSS colours')
    const rgba = (value: string): Rgba => {
      if (!CSS.supports('color', value)) throw new Error(`Unresolved colour: ${value}`)
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
      if (r === undefined || g === undefined || b === undefined || a === undefined) throw new Error('Missing pixel')
      return [r / 255, g / 255, b / 255, a / 255]
    }
    const over = (fg: Rgba, bg: Rgba): Rgba => [
      fg[0] * fg[3] + bg[0] * (1 - fg[3]),
      fg[1] * fg[3] + bg[1] * (1 - fg[3]),
      fg[2] * fg[3] + bg[2] * (1 - fg[3]), 1,
    ]
    const luminance = ([r, g, b]: Rgba): number => {
      const linear = (v: number): number => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      return linear(r) * 0.2126 + linear(g) * 0.7152 + linear(b) * 0.0722
    }
    const ratio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    /** The opaque colour seen through `start` and its ancestors' fills. */
    const composite = (start: Element | null): Rgba => {
      const layers: Rgba[] = []
      for (let node: Element | null = start; node !== null; node = node.parentElement) {
        const style = getComputedStyle(node)
        if (style.backgroundImage !== 'none') throw new Error('Contrast measurement requires a solid background')
        const colour = rgba(style.backgroundColor)
        layers.push(colour)
        if (colour[3] === 1) break
      }
      let out: Rgba = [1, 1, 1, 1]
      for (const layer of layers.reverse()) out = over(layer, out)
      return out
    }
    const background = composite(el)
    // What the pill's edge is seen against: the bar around it, without the
    // pill's own fill. The fill does run under the border (background-clip is
    // border-box), so a translucent border is composited over it first.
    const surround = composite(el.parentElement)
    const style = getComputedStyle(el)
    const fg = luminance(over(rgba(style.color), background))
    const bg = luminance(background)
    // The count is a span inside the pill and carries its own colour and
    // opacity, so the pill's `color` does not describe it: at 75% alpha the
    // count composited to 3.4:1 while the label cleared 5.8:1 (review,
    // 2026-11-11). Measure the text the reader actually sees.
    const countEl = el.querySelector(':scope > span:last-child')
    const countStyle = countEl === null ? null : getComputedStyle(countEl)
    const countOpacity = countStyle === null ? 1 : Number(countStyle.opacity)
    const countColor = countStyle === null ? null : rgba(countStyle.color)
    const countFg = countColor === null
      ? null
      : over([countColor[0], countColor[1], countColor[2], countColor[3] * countOpacity], background)
    const border = rgba(style.borderTopColor)
    const read = (name: string): Rgba | null => {
      const value = style.getPropertyValue(name).trim()
      return value === '' ? null : rgba(value)
    }
    // The incompatible filter holds a switch track (and the track a knob);
    // the eight pills hold neither. Found by structure rather than class:
    // class names are content-hashed at bundle time.
    const trackEl = el.firstElementChild
    const knobEl = trackEl?.firstElementChild ?? null
    const trackStyle = trackEl === null ? null : getComputedStyle(trackEl)
    return {
      contrast: ratio(fg, bg),
      countContrast: countFg === null ? null : ratio(luminance(countFg), bg),
      width: el.getBoundingClientRect().width,
      border,
      borderContrast: ratio(luminance(over(border, background)), luminance(surround)),
      ring: style.boxShadow,
      // Each is null on the control that does not set it — the pills have no
      // `--switch-hue`, the filter left the hue table when it stopped being a
      // pill — and a custom property has no inherited value to fall back on
      // here, so an unguarded read hands rgba() the empty string and throws.
      hue: read('--category-hue'),
      switchHue: read('--switch-hue'),
      foreground: read('--dsw-alias-label-primary'),
      track: trackStyle === null ? null : {
        border: rgba(trackStyle.borderTopColor),
        width: trackEl?.getBoundingClientRect().width ?? 0,
        height: trackEl?.getBoundingClientRect().height ?? 0,
      },
      // 'none' while off; a matrix once the knob has slid.
      knob: knobEl === null ? null : getComputedStyle(knobEl).transform,
    }
  })
}

/** The shelf's three arrangements, chosen by the tab root's inline size — the
 * page's own width, not the window's (design 2026-11-02-shop-widescreen-layout
 * §3). dsh's sidebar and the page's padding sit between the two, so the run
 * measures that chrome once (at 1024, where the tab is below every
 * breakpoint) and derives three windows that target tab widths of 1180,
 * 1000 and 804. A hard-coded pair of windows would assert the HOST's sidebar
 * width, not this page's layout: the 0.1.5 leg's chrome differs from
 * 0.2.x's. The sticky check runs in the short window the restore case uses,
 * the only one here that makes a six-card shelf scroll. */
async function checkShelfLayout(app: Page, shop: Locator): Promise<void> {
  const read = (): Promise<{ panel: number; rail: number; position: string; display: string; tracks: number; overhang: number; unfilled: number; railButton: number; glyphWidth: number; labelGap: number; switchWidth: number; switchRightGap: number; barToSwitch: number; favoritesLines: number; incompatibleLines: number }> =>
    shop.evaluate(el => {
      const tab = el.querySelector('[data-shop-tab]')
      const controls = el.querySelector('[data-shop-controls]')
      const shelf = el.querySelector('[data-shop-shelf]')
      const cards = el.querySelector('[data-shop-results] ul')
      const column = cards?.parentElement ?? null
      const items = [...(cards?.querySelectorAll(':scope > li') ?? [])]
      // The rail's inside: the All button, its label and count spans, and
      // the switch. A geometry-only check of the rail's box passed while
      // every wide rule for these was overridden by a later base rule
      // (review, 2026-11-02), so these are measured too.
      const all = el.querySelector('[data-shop-category-all]')
      const spans = [...(all?.querySelectorAll(':scope > span') ?? [])]
      const filter = el.querySelector('[data-shop-hide-incompatible]')
      // The search glyph is inline SVG. It replaced a `url()` background whose
      // SVG namespace the client build's CSS-modules rewrite corrupted, so
      // the shipped field drew nothing (review, 2026-11-11); a box is what
      // that failure would have left behind either way, so its size is read.
      const glyph = el.querySelector('[data-shop-search-glyph]')
      // By position, not aria-label: this page runs in zh-CN, where the group
      // is named 插件目录. The switch is the group's SIBLING, so the only
      // group inside the controls row is the category bar.
      const bar = el.querySelector('[data-shop-controls] [role="group"]')
      // How many lines a switch's words take. A row that cannot fit its items
      // shrinks EVERY one of them, so a switch squeezed below its own content
      // broke its label mid-word — 只看收 / 藏 — while every box check above
      // still passed (reported 2026-11-06). The text's line boxes are counted
      // by their tops; two fragments of one line sit within a few pixels.
      const lines = (button: Element | null): number => {
        if (button === null) return Number.NaN
        const range = document.createRange()
        const tops: number[] = []
        for (const node of button.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE || (node.textContent ?? '').trim() === '') continue
          range.selectNodeContents(node)
          for (const rect of range.getClientRects()) if (rect.width > 0) tops.push(rect.top)
        }
        tops.sort((a, b) => a - b)
        return tops.filter((top, index) => index === 0 || top - (tops[index - 1] ?? top) > 4).length
      }
      return {
        panel: tab?.getBoundingClientRect().width ?? 0,
        rail: controls?.getBoundingClientRect().width ?? 0,
        position: controls === null ? 'missing' : getComputedStyle(controls).position,
        display: shelf === null ? 'missing' : getComputedStyle(shelf).display,
        // Resolved to pixels: "434px 434px" is two tracks, "1078px" one.
        tracks: cards === null ? 0 : getComputedStyle(cards).gridTemplateColumns.split(' ').length,
        // How far a card pokes out of its results column (0 when none does).
        overhang: column === null ? 0 : Math.max(0, ...items.map(item => item.getBoundingClientRect().right - column.getBoundingClientRect().right)),
        // How far a card's own box stops short of its grid cell's bottom.
        // `margin-top: auto` on the action row can only line two cards' buttons
        // up if the card fills the cell first (design
        // 2026-11-02-shop-widescreen-layout §5).
        unfilled: Math.max(0, ...items.map(item => {
          const card = item.querySelector('[data-shop-entry]')
          return card === null ? 0 : item.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom
        })),
        railButton: all?.getBoundingClientRect().width ?? 0,
        glyphWidth: glyph?.getBoundingClientRect().width ?? 0,
        labelGap: spans.length === 2
          ? (spans[1]?.getBoundingClientRect().left ?? 0) - (spans[0]?.getBoundingClientRect().right ?? 0)
          : Number.NaN,
        switchWidth: filter?.getBoundingClientRect().width ?? 0,
        switchRightGap: filter !== null && controls !== null
          ? controls.getBoundingClientRect().right - filter.getBoundingClientRect().right
          : Number.NaN,
        barToSwitch: filter !== null && bar !== null
          ? filter.getBoundingClientRect().left - bar.getBoundingClientRect().right
          : Number.NaN,
        favoritesLines: lines(el.querySelector('[data-shop-favorites-filter]')),
        incompatibleLines: lines(filter),
      }
    })
  // Two frames after a resize: a container query re-evaluates with layout, and
  // the read below forces it, but the second frame keeps the first paint from
  // being the one measured.
  const settle = (): Promise<unknown> => app.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => { resolve(null) }))
  }))
  const measureAt = async (width: number, height: number) => {
    await app.setViewportSize({ width, height })
    await settle()
    return read()
  }
  try {
    // The window is not the tab: dsh's sidebar and the page's own padding sit
    // between. Measure that chrome once, in a window whose tab is below every
    // breakpoint, then derive the three windows from it, so no host's sidebar
    // width is hard-coded — the 0.1.5 leg's differs from 0.2.x's, and a fixed
    // 1440 could land on the rail there and on two columns here.
    const probe = await measureAt(1024, 1000)
    expect(probe.panel, '1024px window: the tab is not below the two-column bound').toBeLessThan(872)
    const chrome = 1024 - probe.panel
    expect(chrome, 'the window-to-tab chrome is not positive').toBeGreaterThan(96)
    const wideWidth = Math.round(1140 + chrome + 40)
    const cases = [
      { width: wideWidth, min: 1140, max: Number.POSITIVE_INFINITY },
      { width: Math.round(1000 + chrome), min: 872, max: 1140 },
      { width: Math.round(804 + chrome), min: 0, max: 872 },
    ]
    for (const one of cases) {
      const measured = await measureAt(one.width, 1000)
      const where = `${String(one.width)}px window: panel ${String(Math.round(measured.panel))}px`
      expect(measured.panel, where).toBeGreaterThanOrEqual(one.min)
      expect(measured.panel, where).toBeLessThan(one.max)
      const wide = measured.panel >= 1140
      expect(measured.position, `${where}: controls position`).toBe(wide ? 'sticky' : 'static')
      expect(measured.display, `${where}: shelf arrangement`).toBe(wide ? 'grid' : 'flex')
      expect(measured.tracks, `${where}: card columns`).toBe(measured.panel >= 872 ? 2 : 1)
      expect(measured.overhang, `${where}: a card pokes out of its column`).toBeLessThanOrEqual(1)
      expect(measured.unfilled, `${where}: a card stops short of its grid cell`).toBeLessThanOrEqual(1)
      // The glyph lives at every width and is inline, not a rewritten `url()`.
      expect(measured.glyphWidth, `${where}: the search glyph's box`).toBe(14)
      // At every width: each switch's words on one line.
      expect(measured.favoritesLines, `${where}: the favorites switch's words break across lines`).toBe(1)
      expect(measured.incompatibleLines, `${where}: the incompatible switch's words break across lines`).toBe(1)
      if (wide) {
        expect(Math.round(measured.rail), `${where}: rail width`).toBe(232)
        // The rail's inside, not only its box: the All button fills the rail
        // and splits its label and count, and the switch is a full-width row.
        // A review on 2026-11-02 measured these overridden while the box
        // checks passed.
        expect(measured.railButton, `${where}: the rail's button is not a full-width row`).toBeGreaterThan(200)
        expect(measured.labelGap, `${where}: the button does not split label and count`).toBeGreaterThan(40)
        expect(measured.switchWidth, `${where}: the switch is not a full-width row`).toBeGreaterThan(200)
      } else if (measured.tracks === 2) {
        // Two columns without the rail: the switch is the bar's sibling and
        // must sit flush right with room to spare — what `margin-left: auto`
        // buys. The rail cannot show this: its switch is a full-width row
        // whatever the margin does.
        expect(measured.switchRightGap, `${where}: the switch is not flush with the controls row`).toBeLessThanOrEqual(1)
        expect(measured.barToSwitch, `${where}: no room between the bar and the switch`).toBeGreaterThan(20)
      }
    }
    // Sticky: in a short window, compare the rail's movement with the
    // results' over the same 100px of scroll. A stuck rail moves less; a
    // static one moves exactly as far, which is the failure `.panel`'s
    // `overflow: clip` could cause if `clip` had made it a scrollport.
    //
    // The window must be short enough that the page can scroll PAST the point
    // where the rail reaches its sticky offset, or the comparison proves
    // nothing: both columns move together and the assertion reads 100 vs 100.
    // A fixed 480px worked before the 2026-11-11 restyle put one more toolbar
    // row above the rail and removed the stats row; the page then had 149px
    // of room and the rail needed more, so it never stuck (review,
    // 2026-11-11). Measure the gap instead of guessing a height, and leave
    // the rail stuck for at least the whole 100px it scrolls back.
    await app.setViewportSize({ width: wideWidth, height: 480 })
    await settle()
    const stickyPlan = await shop.evaluate(el => {
      const controls = el.querySelector('[data-shop-controls]')
      if (controls === null) throw new Error('the shelf has no controls rail')
      const style = getComputedStyle(controls)
      return {
        position: style.position,
        railTop: controls.getBoundingClientRect().top,
        stickyTop: Number.parseFloat(style.top),
        room: el.scrollHeight - el.clientHeight,
      }
    })
    expect(stickyPlan.position, 'the controls are not sticky at this width').toBe('sticky')
    expect(Number.isFinite(stickyPlan.stickyTop), 'the sticky offset is not a length').toBe(true)
    const neededRoom = stickyPlan.railTop - stickyPlan.stickyTop + 110
    if (stickyPlan.room < neededRoom) {
      const height = Math.max(240, 480 - Math.ceil(neededRoom - stickyPlan.room))
      await app.setViewportSize({ width: wideWidth, height })
      await settle()
      const grown = await shop.evaluate(el => el.scrollHeight - el.clientHeight)
      expect(grown, `the page did not grow enough room for the rail to stick (height ${String(height)})`).toBeGreaterThanOrEqual(neededRoom)
    }
    const room = await shop.evaluate(el => el.scrollHeight - el.clientHeight)
    expect(room, 'the shelf does not scroll, so the sticky edge is not exercised').toBeGreaterThan(120)
    // At the bottom, then 100px above it. The results move the full 100px
    // between the two; a sticky rail moves less, because part of that range
    // is spent holding its edge. A static rail moves exactly as far as the
    // results do, which is the failure `overflow: clip` could cause if it
    // had made the panel a scrollport.
    const positions = (): Promise<{ rail: number; results: number; top: number; height: number }> => shop.evaluate(el => ({
      rail: el.querySelector('[data-shop-controls]')?.getBoundingClientRect().top ?? Number.NaN,
      results: el.querySelector('[data-shop-identity]')?.getBoundingClientRect().top ?? Number.NaN,
      top: el.scrollTop,
      height: el.scrollHeight,
    }))
    const start = await positions()
    await shop.evaluate(el => {
      if (el instanceof HTMLElement) el.scrollTop = el.scrollHeight - el.clientHeight
    })
    await settle()
    const bottom = await positions()
    // 100px above where the page IS, never re-derived from scrollHeight. The
    // cards are `content-visibility: auto`: one that last rendered at another
    // of the widths above keeps that height until it comes into range, the
    // scroll to the bottom brings it there, and the page grows between the
    // two reads. A second position taken from the grown scrollHeight sits
    // that much lower than meant — on Windows against dsh 0.2.1-rc.5 the
    // results moved 6px of the 100 (2026-11-06), and a bare page switching
    // six such cards from one column to two shows the same arithmetic.
    await shop.evaluate(el => {
      if (el instanceof HTMLElement) el.scrollTop = Math.max(0, el.scrollTop - 100)
    })
    await settle()
    const up = await positions()
    const resultsMoved = Math.abs(up.results - bottom.results)
    const railMoved = Math.abs(up.rail - bottom.rail)
    // Printed on a pass too: whether the page grew under the first scroll
    // shows nowhere else in a CI log.
    const scrolled = `scrollHeight ${String(start.height)} -> ${String(bottom.height)} -> ${String(up.height)}, scrollTop ${String(start.top)} -> ${String(bottom.top)} -> ${String(up.top)}`
    console.log(`sticky check: ${scrolled}`)
    expect(resultsMoved, `the results did not move, so the comparison proves nothing (${scrolled})`).toBeGreaterThan(90)
    expect(railMoved, `the rail moved with the results (${scrolled})`).toBeLessThan(resultsMoved - 2)
    await shop.evaluate(el => { if (el instanceof HTMLElement) el.scrollTop = 0 })
  } finally {
    await app.setViewportSize({ width: 1680, height: 1000 })
  }
}

/** Exercise real hover/click states under both harness theme palettes. */
async function checkCategoryBar(app: Page, shop: Locator): Promise<void> {
  const all = shop.locator('[data-shop-category-all]')
  const tool = shop.locator('[data-shop-category-tab="tool"]')
  const categories = ['tool', 'provider', 'ui', 'workflow', 'integration', 'theme', 'other']
  const tabs = [
    { name: 'all', locator: all },
    ...categories.map(name => ({ name, locator: shop.locator(`[data-shop-category-tab="${name}"]`) })),
    { name: 'installed', locator: shop.locator('[data-shop-category-installed]') },
  ]
  const originalTheme = await app.evaluate(() => document.body.getAttribute('data-ds-dark-theme'))
  const check = async (pill: Locator, label: string, selected: boolean, width?: number): Promise<void> => {
    const measured = await readPill(pill)
    expect(measured.contrast, `${label}: text contrast`).toBeGreaterThanOrEqual(4.5)
    // The count is 11px text on the same pill and has its own colour and
    // opacity; measuring the label alone left it free to fall to 3.4:1
    // (review, 2026-11-11).
    expect(measured.countContrast, `${label}: no count span to measure`).not.toBeNull()
    expect(measured.countContrast ?? 0, `${label}: count contrast`).toBeGreaterThanOrEqual(4.5)
    if (width !== undefined) expect(measured.width, `${label}: width changed`).toBe(width)
    if (selected) {
      // The border carries category identity, mixed 30% toward the theme
      // foreground so it clears 3:1 for every hue. Equality with that mix is
      // what catches the hover rule winning while the pointer stays on the
      // tab just clicked: hover mixes the same hue another way.
      const { hue, foreground } = measured
      expect(hue, `${label}: no --category-hue`).not.toBeNull()
      expect(foreground, `${label}: no --dsw-alias-label-primary`).not.toBeNull()
      if (hue !== null && foreground !== null) {
        // Each input was read back through an 8-bit canvas, so the mix of the
        // read-backs can sit a step from the browser's mix of the exact values.
        for (let channel = 0; channel < 3; channel++) {
          const expected = (hue[channel] ?? 0) * 0.7 + (foreground[channel] ?? 0) * 0.3
          expect(Math.abs((measured.border[channel] ?? 0) - expected), `${label}: selected border is not the pressed mix`).toBeLessThanOrEqual(2 / 255)
        }
      }
      expect(measured.borderContrast, `${label}: selected border against the bar`).toBeGreaterThanOrEqual(3)
      expect(measured.ring, `${label}: a second line on the selected pill`).toBe('none')
    }
  }
  try {
    for (const theme of ['light', 'dark']) {
      await app.evaluate(dark => document.body.toggleAttribute('data-ds-dark-theme', dark), theme === 'dark')
      for (const { name, locator } of tabs) {
        await (name === 'all' ? tool : all).click()
        await app.mouse.move(0, 0)
        const { width } = await readPill(locator)
        await locator.hover()
        await check(locator, `${theme}/${name}/hover`, false, width)
        await locator.click()
        expect(await locator.getAttribute('aria-pressed')).toBe('true')
        await check(locator, `${theme}/${name}/selected-hover`, true, width)
        await app.mouse.move(0, 0)
        await check(locator, `${theme}/${name}/selected`, true, width)
      }
      // Installed intentionally omits this modifier. Return to the shelf and
      // restore its off state afterwards. This one is a switch, not a pill, so
      // `check` does not apply: it has no border to carry a hue. What it has
      // instead is a track, and a label that no longer changes — so width
      // invariance becomes assertable here, where the old flipping label made
      // it a documented exception.
      await all.click()
      const filter = shop.locator('[data-shop-hide-incompatible]')
      // `.switch` transitions its fill and border over 120ms and a click
      // returns long before that lands, so a read taken at t=0 still carries
      // the colour the track is LEAVING — for the on-hover read below, the
      // hover mix, which is indistinguishable from the scoping defect that
      // assertion exists to catch. Waiting on the animations themselves is
      // exact where a slept millisecond count is a guess that gets loosened
      // the first time CI is slow.
      const settled = async () => {
        await filter.evaluate(async el => {
          await Promise.all(el.getAnimations({ subtree: true })
            .map(animation => animation.finished.catch(() => undefined)))
        })
        return readPill(filter)
      }
      await app.mouse.move(0, 0)
      const off = await settled()
      expect(off.contrast, `${theme}/filter/off: text contrast`).toBeGreaterThanOrEqual(4.5)
      expect(off.knob, `${theme}/filter/off: knob has already slid`).toBe('none')
      expect(off.track, `${theme}/filter: no switch track`).not.toBeNull()
      expect(off.switchHue, `${theme}/filter: no --switch-hue`).not.toBeNull()
      expect(off.track?.border, `${theme}/filter/off: an off track wearing the hue`).not.toEqual(off.switchHue)

      await filter.hover()
      const hovered = await settled()
      expect(hovered.contrast, `${theme}/filter/hover: text contrast`).toBeGreaterThanOrEqual(4.5)
      expect(hovered.width, `${theme}/filter/hover: width changed`).toBe(off.width)

      await filter.click()
      const onHovered = await settled()
      expect(onHovered.contrast, `${theme}/filter/on-hover: text contrast`).toBeGreaterThanOrEqual(4.5)
      expect(onHovered.width, `${theme}/filter/on-hover: width changed`).toBe(off.width)
      // The pointer has not moved since the click, which is exactly when a
      // reader looks for confirmation — and `:hover .switch` outranks
      // `.switchOn` by a class, so an unscoped hover rule would take the hue
      // straight back off the border at that moment.
      expect(onHovered.track?.border, `${theme}/filter/on-hover: hover stripped the hue`).toEqual(onHovered.switchHue)

      await app.mouse.move(0, 0)
      const on = await settled()
      expect(on.contrast, `${theme}/filter/on: text contrast`).toBeGreaterThanOrEqual(4.5)
      expect(on.width, `${theme}/filter/on: width changed`).toBe(off.width)
      expect(on.knob, `${theme}/filter/on: knob did not slide`).not.toBe('none')
      expect(on.track?.border, `${theme}/filter/on: track lost its hue`).toEqual(on.switchHue)
      // One geometry for both wearers of `.switch`, whatever element it is on.
      expect(on.track?.width, `${theme}/filter/on: track width`).toBe(32)
      expect(on.track?.height, `${theme}/filter/on: track height`).toBe(18)

      await filter.click()
    }
  } finally {
    await app.evaluate(value => {
      if (value === null) document.body.removeAttribute('data-ds-dark-theme')
      else document.body.setAttribute('data-ds-dark-theme', value)
    }, originalTheme)
    await all.click()
    await app.mouse.move(0, 0)
  }
}

/** State-coloured text clears 4.5:1 in both harness palettes.
 *
 * `css-tokens.client.spec.ts` pins WHICH colour each rule paints with; this
 * measures the result, because the failure is a composited one — a badge's
 * text reads on its own 14% fill, and the uninstall button's on a 10% fill
 * under the pointer. dsh's state tokens miss as text in the light theme: the
 * error red measures 4.498:1 on white and 3.57:1 on the badge's tint, the
 * warn amber 2.15:1 and the success green 2.28:1 on white. So the mixes
 * `.panel` derives from them have to be re-measured against the live palette
 * rather than trusted.
 *
 * Each target is measured at rest and, when `hover`, under the pointer too:
 * the button's hover fill is the surface it shipped failing on. */
async function checkTextContrast(app: Page, targets: Array<{ label: string; locator: Locator; hover?: boolean }>): Promise<void> {
  const originalTheme = await app.evaluate(() => document.body.getAttribute('data-ds-dark-theme'))
  try {
    for (const theme of ['light', 'dark']) {
      await app.evaluate(dark => document.body.toggleAttribute('data-ds-dark-theme', dark), theme === 'dark')
      for (const { label, locator, hover } of targets) {
        await app.mouse.move(0, 0)
        const resting = await readPill(locator)
        expect(resting.contrast, `${theme}/${label}: text contrast`).toBeGreaterThanOrEqual(4.5)
        if (hover !== true) continue
        await locator.hover()
        const hovered = await readPill(locator)
        expect(hovered.contrast, `${theme}/${label}/hover: text contrast`).toBeGreaterThanOrEqual(4.5)
      }
    }
  } finally {
    await app.evaluate(value => {
      if (value === null) document.body.removeAttribute('data-ds-dark-theme')
      else document.body.setAttribute('data-ds-dark-theme', value)
    }, originalTheme)
    await app.mouse.move(0, 0)
  }
}

/** The state texts no flow in this run reaches, measured from their own rules:
 * the warn and success ones, and the one red that sits on the panel itself
 * rather than on a card. The fixture catalog is all community tier, so
 * neither reviewed tier badge renders and neither does the reviewed line; the
 * stale badge needs a cached catalog served in place of an origin that
 * failed, the refresh failure a refresh every origin refused, and the
 * self-update's failure heading a self-update that failed. So each is a
 * stand-in: an
 * element carrying the class the bundle generated for it — looked up in the
 * page's own stylesheet, because class names are content-hashed at bundle
 * time — placed in the container the component renders it in, and read like
 * any other text. The rule, the tokens and the ground are the live ones; only
 * the element is not. */
async function checkStandInText(app: Page, shop: Locator, entry: string): Promise<void> {
  type StandIn = { label: string; local: string; tag: 'span' | 'p'; container: string | null; tier?: string }
  // `container: null` is the card: the tier badges sit in its header and the
  // reviewed line in its detail, and neither of those has a fill of its own.
  const standIns: StandIn[] = [
    { label: 'stale badge', local: 'staleBadge', tag: 'span', container: 'toolbarRight' },
    { label: 'refresh failed', local: 'catalogRefreshFailed', tag: 'span', container: 'queryMeta' },
    { label: 'verified tier', local: 'tierBadge', tag: 'span', container: null, tier: 'verified' },
    { label: 'verified-stale tier', local: 'tierBadge', tag: 'span', container: null, tier: 'verified-stale' },
    { label: 'reviewed line', local: 'reviewedLine', tag: 'p', container: null },
    // The self-update panel has no fill of its own, and neither has the page
    // around it, so its heading reads on dsh's main column: #151517 in the
    // dark theme, below a card's #232324. (Settings, the shop's home until
    // 0.9.0, put it on #2c2c2e, above a card's, where plain red was at its
    // thinnest.)
    { label: 'self-update failure heading', local: 'failedHeading', tag: 'p', container: 'panel' },
  ]
  await shop.evaluate((root, { items, entry }) => {
    const classOf = (local: string): string => {
      const pattern = new RegExp(`\\.(s[0-9a-f]{6}_${local})(?![\\w-])`)
      for (const sheet of Array.from(document.styleSheets)) {
        let list: CSSRuleList
        try {
          list = sheet.cssRules
        } catch {
          // A cross-origin stylesheet refuses `cssRules`. The shop's rules are
          // a style tag its own bundle injects, which never does, so the
          // search goes on and still throws below if the rule is absent.
          continue
        }
        for (const rule of Array.from(list)) {
          const found = rule instanceof CSSStyleRule ? pattern.exec(rule.selectorText) : null
          if (found?.[1] !== undefined) return found[1]
        }
      }
      throw new Error(`no rule for .${local} in the page's stylesheets`)
    }
    const card = root.querySelector(`[data-shop-entry="${entry}"]`)
    if (card === null) throw new Error(`no card ${entry} to hold the stand-ins`)
    for (const item of items) {
      const parent = item.container === null ? card : root.querySelector(`.${classOf(item.container)}`)
      if (parent === null) throw new Error(`no .${item.container} to hold the ${item.label} stand-in`)
      const el = document.createElement(item.tag)
      el.className = classOf(item.local)
      if (item.tier !== undefined) el.setAttribute('data-tier', item.tier)
      el.setAttribute('data-shop-e2e-stand-in', item.label)
      el.textContent = item.label
      parent.appendChild(el)
    }
  }, { items: standIns, entry })
  try {
    await checkTextContrast(app, standIns.map(({ label }) => ({
      label,
      locator: shop.locator(`[data-shop-e2e-stand-in="${label}"]`),
    })))
  } finally {
    await shop.evaluate(root => {
      for (const el of root.querySelectorAll('[data-shop-e2e-stand-in]')) el.remove()
    })
  }
}

/** The restart offer's text in both palettes, whichever this platform
 * renders: the gate's warn title on the gate's own 8% tint — opened, read and
 * cancelled again, so the case goes on from the offer it was handed — or the
 * success-coloured notice that takes the button's place where dsh cannot
 * restart itself. */
async function checkRestartOfferText(app: Page, card: Locator): Promise<void> {
  if (process.platform === 'win32') {
    await checkTextContrast(app, [{ label: 'restart-disabled notice', locator: card.locator('[data-shop-restart-disabled]') }])
    return
  }
  const restart = card.locator('[data-shop-restart]')
  await restart.click()
  const gate = card.locator('[data-shop-restart-gate]')
  await gate.waitFor({ state: 'visible', timeout: 10_000 })
  try {
    await checkTextContrast(app, [{ label: 'restart gate title', locator: gate.locator('p').first() }])
  } finally {
    await gate.getByRole('button', { name: zh.cancel, exact: true }).click()
  }
  await restart.waitFor({ state: 'visible', timeout: 10_000 })
}

/** Every element in the tab draws at most one 1px line: no border side wider
 * than 1px, no box-shadow, no outline. `css-tokens.client.spec.ts` pins the
 * declarations; this reads the computed style, which is where a rule from the
 * host or a user-agent default would add a line the stylesheet does not show.
 * The pointer leaves the tab first, because a hovered card lifts on a shadow,
 * and focus leaves it too, because a focus ring is the one outline allowed.
 * Then the scan waits out the transitions that leaving starts: the card's
 * shadow fades over 120ms, and a probe of the live catalog read one card at
 * alpha 0.0008 on its way out. Finite animations only — an infinite one, such
 * as a spinner, never finishes. */
async function checkOneLine(app: Page, shop: Locator): Promise<void> {
  await app.mouse.move(0, 0)
  const tab = shop.locator('[data-shop-tab]')
  const offenders = await tab.evaluate(async root => {
    const active = document.activeElement
    if (active instanceof HTMLElement && root.contains(active)) active.blur()
    await Promise.all(root.getAnimations({ subtree: true })
      .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => undefined)))
    const out: string[] = []
    const elements = [root, ...root.querySelectorAll('*')]
    for (const el of elements) {
      const style = getComputedStyle(el)
      const name = `${el.tagName.toLowerCase()}${[...el.attributes].filter(a => a.name.startsWith('data-shop')).map(a => `[${a.name}]`).join('')}.${el.className}`
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
        const width = style.getPropertyValue(`border-${side.toLowerCase()}-width`)
        if (width !== '0px' && width !== '1px') out.push(`${name}: border-${side.toLowerCase()} ${width}`)
      }
      if (style.boxShadow !== 'none') out.push(`${name}: box-shadow ${style.boxShadow}`)
      if (style.outlineStyle !== 'none' && style.outlineWidth !== '0px') out.push(`${name}: outline ${style.outlineWidth} ${style.outlineStyle}`)
    }
    return {
      tabs: root.querySelectorAll('[data-shop-category-tab]').length,
      cards: root.querySelectorAll('[data-shop-entry]').length,
      out,
    }
  })
  // A scan that reached nothing would pass, so it must have read the bar and
  // the shelf it guards.
  expect(offenders.tabs, 'the one-line scan missed the category bar').toBe(7)
  expect(offenders.cards, 'the one-line scan missed the shelf').toBeGreaterThan(0)
  expect(offenders.out).toEqual([])
}

// The test needs the real dsh executable on PATH and a playwright chromium.
// CI installs both (the dsh CLI in the workflow, chromium by the
// `playwright install chromium` step); the skip fires only on machines that
// never set them up, so the P2 exit criterion still gates the CI run.
// The probe goes through the SAME resolution the executor uses rather than
// `spawnSync('dsh', …)` directly — the identical correction `real-install.ts`
// already carries, which this file was missed by. npm installs the CLI as
// `dsh`, `dsh.cmd` and `dsh.ps1` with no `.exe`, and libuv resolves a bare
// name against `.com`/`.exe` only, so `spawnSync('dsh', …)` is ENOENT on every
// Windows machine. Measured 2026-09-07 on Windows 11 with a working
// `dsh 0.1.2-rc.1`: the bare form reports `status: null, error: ENOENT` while
// the resolved form reports `status: 0`. `hasDsh` was therefore false there
// and the P2 exit criterion — the one test that walks the real shop UI —
// skipped itself on the only platform whose bugs CI cannot see.
const hasDsh = (() => {
  const { command, args } = dshCommand({
    dshBin: 'dsh',
    args: ['--version'],
    platform: process.platform,
    execPath: process.execPath,
    script: resolveDshScript(
      { exists: path => existsSync(path), read: path => readFileSync(path, 'utf8') },
      { argv1: process.argv[1], path: process.env.PATH },
    ),
  })
  try {
    return spawnSync(command, args, { stdio: 'ignore' }).status === 0
  } catch {
    // spawnSync throws rather than reporting when the binary cannot be started
    // at all (a Windows .cmd shim throws EINVAL); either way the CLI is
    // unusable from here and the case skips.
    return false
  }
})()

const hasChromium = existsSync(chromium.executablePath())

/** Keep fixture traffic local even on builders that route every HTTP request
 * through a corporate proxy. pnpm honours both spellings depending on its
 * transport; preserve the builder's existing bypass list alongside ours. */
function localRegistryEnv(): NodeJS.ProcessEnv {
  const noProxy = [process.env.NO_PROXY, process.env.no_proxy, '127.0.0.1', 'localhost']
    .filter((value): value is string => value !== undefined && value !== '')
    .join(',')
  return { ...process.env, NO_PROXY: noProxy, no_proxy: noProxy }
}

/**
 * When set, a skipped exit-criterion case is a FAILURE rather than a silent
 * pass.
 *
 * Both this file and web-full-flow.e2e.ts probe for a working `dsh` and skip
 * when they cannot find one. That is right locally — not every machine has the
 * harness installed — and wrong in CI, where these two files ARE the P1 and P2
 * exit criteria. Reproduced 2026-09-05: with `dsh` hidden from PATH the run
 * reported `1 skipped` and **exited 0**, so a green CI run was not evidence
 * that either criterion had executed.
 *
 * plugin.yml sets it, because that workflow installs the harness precisely so
 * these can run. A machine without `dsh` still skips.
 */
const requireE2E = process.env.DSH_SHOP_REQUIRE_E2E === '1'

describe('the P2 exit criterion is allowed to skip only where that is honest', () => {
  it('has the harness and the browser it needs, when the environment says it must', () => {
    expect(
      !requireE2E || (hasDsh && hasChromium),
      `DSH_SHOP_REQUIRE_E2E=1 but the web flow cannot run (dsh: ${hasDsh}, chromium: `
        + `${hasChromium}), so the P2 exit criterion would have skipped and the run would `
        + 'still have exited 0.',
    ).toBe(true)
  })
})

/** Where a failed case leaves its evidence: a screenshot and the visible text
 * of each page it had open, and dsh's own output. plugin.yml uploads the
 * directory when a leg fails, and nothing writes it while every case passes.
 * Added 2026-09-27: the first run of the Windows 0.1.7-rc.2 leg failed two
 * cases with nothing to read but locator timeouts, on a runner no one can
 * open. */
const E2E_EVIDENCE_DIR = fileURLToPath(new URL('../../test-results/e2e/', import.meta.url))

/** One case's evidence directory, named after the case. */
function evidenceDir(caseName: string): string {
  return join(E2E_EVIDENCE_DIR, caseName.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 80))
}

/** The session token dsh prints in its URL, out of anything the evidence
 * writes: an uploaded artifact is public. */
const redact = (text: string): string => text.replace(/token=[^&\s]+/g, 'token=<redacted>')

/** Save what `open` shows under `name`. Best effort, because evidence must
 * never be what fails a case. */
async function saveEvidence(open: Page, dir: string, name: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  await open.screenshot({ path: join(dir, `${name}.png`), fullPage: true }).catch(() => {
    // A crashed or closed page cannot be shot; its text below still says why.
  })
  const text = await open.evaluate(() => document.body.innerText).catch((error: unknown) => `innerText failed: ${String(error)}`)
  writeFileSync(join(dir, `${name}.txt`), `${redact(open.url())}\n\n${redact(text)}`)
}

describe.skipIf(!hasDsh || !hasChromium)('web full flow', () => {
  let catalogServer: CatalogServer | undefined
  let localRegistry: LocalRegistry | undefined
  let tmpHome = ''
  let webUrl = ''
  /** What the launched dsh CLI answers to `--version`, read in beforeAll. */
  let launchedDshVersion = ''
  /** Whether this harness offers dsh's pluginManager, so the shop's
   * mutations go through it (design 2026-09-26-plugin-manager-delegation). */
  let managerPath = false
  /** The launched dsh CLI's own script, resolved in beforeAll, for a spec
   * that runs a command the way a reader would in a terminal. */
  let dshScript: ReturnType<typeof resolveDshScript> = null
  let dshProcess: ChildProcess | undefined
  let browser: Browser | undefined
  let page: Page | undefined
  /** Everything the booted dsh printed, in order, for a failed case's
   * evidence (see E2E_EVIDENCE_DIR). */
  const dshLog: string[] = []

  afterEach(async context => {
    if (context.task.result?.state !== 'fail') return
    const dir = evidenceDir(context.task.name)
    const pages = browser?.contexts().flatMap(browserContext => browserContext.pages()) ?? []
    for (const [index, open] of pages.entries()) await saveEvidence(open, dir, `page-${index}`)
    mkdirSync(dir, { recursive: true })
    // The URL dsh prints carries its session token. Dead with the runner, but
    // an uploaded artifact is public, so it goes out redacted.
    writeFileSync(join(dir, 'dsh.log'), dshLog.map(line => redact(line)).join('\n'))
  })

  const shopPackageDir = fileURLToPath(new URL('../../', import.meta.url))
  const helloFixtureDir = fileURLToPath(
    new URL('../fixtures/hello-packages/dsh-plugin-shop', import.meta.url),
  )
  const liveFixtureDir = fileURLToPath(
    new URL('../fixtures/live-packages/dsh-shop-e2e-live', import.meta.url),
  )
  const configFixtureDir = fileURLToPath(
    new URL('../fixtures/live-packages/dsh-shop-e2e-config', import.meta.url),
  )
  const peerFixtureDir = fileURLToPath(
    new URL('../fixtures/live-packages/dsh-shop-e2e-peer', import.meta.url),
  )
  const clientFixtureDir = fileURLToPath(
    new URL('../fixtures/live-packages/dsh-shop-e2e-client', import.meta.url),
  )
  const updateFixtureDirs = ['v1', 'v2'].map(version => fileURLToPath(
    new URL(`../fixtures/update-packages/${version}`, import.meta.url),
  ))
  /** The versions the update fixture's activations recorded, oldest first —
   * each line is the MODULE-SCOPE version of the code that ran (see the
   * fixture's header). Empty until the boot has activated it once. */
  const updateActivations = (): string[] => {
    const file = join(tmpHome, 'dsh-shop-e2e-update.activations')
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(line => line !== '') : []
  }

  /** Check a fresh Loader snapshot. Both the legacy Settings tab and the
   * main Plugins page can keep the snapshot they last showed. */
  const expectInventoryEntry = async (entryId: string, state: 'active' | 'absent'): Promise<void> => {
    const probe = await browser!.newPage({ locale: 'zh-CN', viewport: { width: 1680, height: 1000 } })
    try {
      await probe.goto(webUrl, { waitUntil: 'load' })
      await waitForFirstRun(probe, launchedDshVersion)
      await probe.waitForSelector('[class*="frame"]', { timeout: 30_000 })
      const inventory = await openSettings(probe, launchedDshVersion)
      if (gte(launchedDshVersion, '0.2.3-alpha.3')) {
        const entries = await readManagedInventory(probe, inventory, launchedDshVersion)
        const entry = entries.find(candidate => candidate.entryId === entryId)
        if (state === 'absent') expect(entry, entryId).toBeUndefined()
        else expect(entry, entryId).toMatchObject({ enabled: true, fiberPhase: 'active' })
        return
      }
      await openPluginList(inventory)
      await expandGlobalPlane(inventory)
      const liveEntry = inventory.locator(`[data-plugin-entry="${entryId}"]`)
      if (state === 'absent') {
        expect(await liveEntry.count(), entryId).toBe(0)
        return
      }
      await liveEntry.waitFor({ state: 'visible', timeout: 15_000 })
      const cardButton = liveEntry.getByRole('button', { name: /已启用/ })
      await cardButton.waitFor({ state: 'visible', timeout: 15_000 })
      // The active phase. 0.1.5-rc.3 names it on a dot beside the tag;
      // 0.1.7-rc.2 dots only the transitional phases (pending, loading,
      // unloading) and names the active one in the card's opened details
      // instead. The card is opened on both, and either reading counts.
      await cardButton.click()
      await liveEntry.getByRole('img', { name: '运行中' }).or(liveEntry.getByText('运行中', { exact: true }))
        .first().waitFor({ state: 'visible', timeout: 15_000 })
    } catch (error) {
      // The probe is closed below, before the afterEach that collects a
      // failed case's evidence can see it.
      await saveEvidence(probe, evidenceDir(expect.getState().currentTestName?.split(' > ').pop() ?? 'inventory'), 'probe')
      throw error
    } finally {
      await probe.close()
    }
  }

  beforeAll(async () => {
    catalogServer = await startCatalogServer()
    // The hot-mount installs resolve through this registry — the profile's
    // .npmrc points at it (written below, once the profile exists), so the
    // gateway's `dsh plugin add <name>@<version>` finds the fixtures locally
    // (and the failed-install name still 404s here, like it does on npm).
    localRegistry = await startLocalRegistry([liveFixtureDir, configFixtureDir, peerFixtureDir, clientFixtureDir, ...updateFixtureDirs])
    tmpHome = mkdtempSync(join(tmpdir(), 'dsh-home-'))

    // The REAL install path: the same executor the gateway runs, spawning
    // `dsh plugin --profile web add file:<…>` in the profile.
    for (const [spec, expectedName] of [
      [pathToFileURL(shopPackageDir).href, 'dsh-plugin-shop'],
      [pathToFileURL(helloFixtureDir).href, 'dsh-hello-fixture'],
    ] as const) {
      const install = startInstall({
        profile: 'web',
        spec,
        env: { ...process.env, DSH_HOME: tmpHome },
        expectedName,
      })
      const status = await install.finished
      // The log carries the dsh/pnpm stderr verbatim; surface it when the
      // install itself failed so the failure is actionable.
      expect(status.state, status.log.join('\n')).toBe('done')
    }

    // pnpm (unlike npm) does not read the registry from npm_config_* env
    // vars — the project .npmrc is the lever. Point the profile's .npmrc at
    // the local registry so the gateway's pnpm runs resolve the fixture
    // installs locally; the file: installs above never needed a registry,
    // and the user .npmrc's npmjs token stays scoped to npmjs hosts.
    writeFileSync(
      join(tmpHome, 'profiles', 'web', '.npmrc'),
      `registry=${localRegistry.baseUrl}\n`,
    )

    // The update fixture's OLD version, through the same real install path and
    // BEFORE dsh boots, so the boot composition imports it — the state every
    // real update starts from. Registry-resolved rather than `file:`, so the
    // manifest records a version the catalog's 2.0.0 reads as behind.
    const oldVersion = startInstall({
      profile: 'web',
      spec: 'dsh-shop-e2e-update@1.0.0',
      env: { ...localRegistryEnv(), DSH_HOME: tmpHome },
      expectedName: 'dsh-shop-e2e-update',
    })
    const oldVersionStatus = await oldVersion.finished
    expect(oldVersionStatus.state, oldVersionStatus.log.join('\n')).toBe('done')

    // Boot the real web profile against the fixture catalog on a port
    // reserved up front (see `reservePort`: `--port 0` is itself a restart
    // refusal the host advertises, and booting under it would cost this file
    // its restart-offer coverage). dsh prints the BOUND port in
    // `dsh web: <url>` once the Loader tree settles (the web-app bundle
    // announces readiness), so the URL is still parsed from stdout rather than
    // assumed to be the one we asked for.
    // Through the same resolution as `hasDsh` above: a bare `dsh` is ENOENT on
    // Windows, and this spawn is what boots the harness the whole flow drives.
    const script = resolveDshScript(
      { exists: path => existsSync(path), read: path => readFileSync(path, 'utf8') },
      { argv1: process.argv[1], path: process.env.PATH },
    )
    dshScript = script
    const web = dshCommand({
      dshBin: 'dsh',
      args: ['--profile', 'web', '--no-open', '--port', String(await reservePort())],
      platform: process.platform,
      execPath: process.execPath,
      script,
    })
    // The oracle for the running version a harness-range detail names: the
    // same CLI, same command and same script as the spawn below, asked for
    // its own `--version`. dsh answers from its own manifest, so this is
    // independent of `src/host/harness.ts`, the code under test, which finds
    // that version its own way (the package that owns the script dsh was
    // started with).
    const versionCommand = dshCommand({
      dshBin: 'dsh',
      args: ['--version'],
      platform: process.platform,
      execPath: process.execPath,
      script,
    })
    const versionAnswer = spawnSync(versionCommand.command, versionCommand.args, { encoding: 'utf8' })
    expect(versionAnswer.status, `dsh --version failed:\n${versionAnswer.stderr}`).toBe(0)
    launchedDshVersion = versionAnswer.stdout.trim()
    expect(launchedDshVersion, 'dsh --version printed no version').toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
    // The harness this leg installed, when plugin.yml names one. Checked
    // before anything boots: every version branch below keys on
    // `launchedDshVersion`, and a different harness on PATH turns them
    // vacuous while the run stays green (2026-09-26: a /tmp checkout booted a
    // stray 0.1.5-rc.1 in place of the 0.1.7-rc.2 it had installed).
    const expectedDsh = process.env.DSH_SHOP_EXPECT_DSH
    if (expectedDsh !== undefined && expectedDsh !== '') {
      expect(launchedDshVersion, `this leg installed dsh ${expectedDsh}, but the dsh on PATH answers ${launchedDshVersion}`)
        .toBe(expectedDsh)
    }
    // The other pre-boot seed: neither onboarding dialog is ever raised, so no
    // case has to click one away and none can be blocked by one. Here rather
    // than with the installs above, because the notice's value is this
    // harness's own (see seedOnboarding).
    seedOnboarding(tmpHome, launchedDshVersion)
    managerPath = gte(launchedDshVersion, '0.1.7-rc.1')
    // Only 0.1.7 has the first-use workspace (see seedNoDefaultWorkspace).
    if (gte(launchedDshVersion, '0.1.7-rc.1')) seedNoDefaultWorkspace(tmpHome)
    dshProcess = spawn(web.command, web.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...localRegistryEnv(),
        DSH_HOME: tmpHome,
        DSH_SHOP_CATALOG_URL: catalogServer.baseUrl,
        // `detectSupervisor` reads these two plus ppid 1. The ppid half is
        // already unreachable (dsh is a child of the vitest worker), but the
        // markers are inherited, and a runner started as a systemd unit
        // exports them into every descendant. Dropping them makes the
        // platform the only restart reason this composition can produce —
        // which is what `expectRestartOffer`'s branch claims, now enforced
        // rather than assumed.
        INVOCATION_ID: undefined,
        JOURNAL_STREAM: undefined,
      },
      detached: true, // its own process group, so teardown kills the whole tree
    })
    const stdout: string[] = []
    const stderr: string[] = []
    webUrl = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(
          `dsh web did not print its URL in time.\nstdout:\n${stdout.join('\n')}\nstderr:\n${stderr.join('\n')}`,
        ))
      }, 90_000)
      dshProcess?.stdout?.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString().split('\n')) {
          if (line === '') continue
          stdout.push(line)
          dshLog.push(`out ${line}`)
          const match = /dsh web: (http:\/\/\S+)/.exec(line)
          if (match?.[1] !== undefined) {
            clearTimeout(timeout)
            resolve(match[1])
          }
        }
      })
      dshProcess?.stderr?.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString().split('\n')) {
          if (line === '') continue
          stderr.push(line)
          dshLog.push(`err ${line}`)
        }
      })
      dshProcess?.on('exit', code => {
        clearTimeout(timeout)
        reject(new Error(
          `dsh web exited (code ${String(code)}) before printing its URL.\nstdout:\n${stdout.join('\n')}\nstderr:\n${stderr.join('\n')}`,
        ))
      })
    })

    browser = await chromium.launch()
    page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1680, height: 1000 } })
  }, 180_000)

  afterAll(async () => {
    await browser?.close().catch(() => {})
    if (dshProcess !== undefined && dshProcess.pid !== undefined) {
      stopProcessTree(dshProcess.pid)
    }
    await catalogServer?.close().catch(() => {})
    await localRegistry?.close().catch(() => {})
    // `maxRetries`, not just `force`: `force` suppresses ENOENT and nothing
    // else, and on Windows a file another process still holds cannot be
    // unlinked at all. The gateway's pnpm children can outlive the kill above
    // by a moment, and an EBUSY here fails the whole FILE after every
    // assertion in it has passed — a red run that says nothing about the
    // product.
    if (tmpHome !== '') rmSync(tmpHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }, 30_000)

  it(
    'browses the shop, installs directly (no acknowledgement dialog), sees the real failure and the recovery hint, and the manifest reflects the file: installs',
    async () => {
      expect(page).toBeDefined()
      const app = page!

      // Onboarding is seeded OFF rather than clicked through (`seedOnboarding`),
      // so nothing is dismissed here — only checked.
      await app.goto(webUrl, { waitUntil: 'load' })
      await waitForFirstRun(app, launchedDshVersion)
      await app.waitForSelector('[class*="frame"]', { timeout: 30_000 })
      await settingsEntry(app, launchedDshVersion).waitFor({ state: 'visible', timeout: 30_000 })
      await expectNoDialog(app)

      // The shop's own page, from its row in dsh's sidebar (design
      // 2026-10-16-shop-sidebar-page §4.1): directly under dsh's 插件 row from
      // 0.1.7-rc.1 on, that row measured on 0.1.7-rc.2; on 0.1.5-rc.3, which
      // has no Plugins page, the only global row.
      const shopRow = app.getByRole('button', { name: '插件商店', exact: true })
      await shopRow.waitFor({ state: 'visible', timeout: 30_000 })
      expect(await shopRow.locator('[data-shop-glyph]').count()).toBe(1)
      const pluginsRow = app.getByRole('button', { name: '插件', exact: true })
      if (gte(launchedDshVersion, '0.1.7-rc.1')) {
        const above = await pluginsRow.boundingBox()
        const below = await shopRow.boundingBox()
        expect(above, 'dsh\'s 插件 row has a box').not.toBeNull()
        expect(below, 'the shop\'s row has a box').not.toBeNull()
        if (above !== null && below !== null) {
          // The next row down in the same column.
          expect(below.y).toBeGreaterThan(above.y)
          expect(below.y - above.y).toBeLessThan(2 * above.height)
          expect(Math.abs(below.x - above.x)).toBeLessThan(2)
        }
      } else {
        expect(await pluginsRow.count()).toBe(0)
      }
      // Settings has no shop section any more (design
      // 2026-10-16-shop-sidebar-page §2). Through 0.2.2 it still holds dsh's
      // own plugin section; 0.3.0-alpha.1 removed that entry too, leaving the
      // sidebar row as the only management surface, so from there the absence
      // is asserted instead of the presence.
      const settings = await openSettings(app, launchedDshVersion)
      // Read once the nav has drawn a row, so an absence below is read off a
      // drawn section list rather than an empty one.
      await settings.locator('nav button').first().waitFor({ state: 'visible', timeout: 10_000 })
      const navLabels = (await settings.locator('nav button').allTextContents()).map(text => text.trim())
      if (gte(launchedDshVersion, '0.3.0-alpha.1')) {
        expect(await settings.getByRole('button', { name: PLUGINS_SECTION }).count()).toBe(0)
        expect(navLabels.some(label => PLUGINS_SECTION.test(label)), JSON.stringify(navLabels)).toBe(false)
      } else {
        await settings.getByRole('button', { name: PLUGINS_SECTION }).waitFor({ state: 'visible', timeout: 10_000 })
        expect(navLabels.some(label => PLUGINS_SECTION.test(label)), JSON.stringify(navLabels)).toBe(true)
      }
      expect(await settings.getByRole('button', { name: '插件商店', exact: true }).count()).toBe(0)
      expect(navLabels, JSON.stringify(navLabels)).not.toContain('插件商店')
      await closeSettings(app)
      const shop = await openShopPage(app)
      expect(await shopRow.getAttribute('aria-current')).toBe('page')
      expect(await shop.locator('[data-shop-page-title]').textContent()).toBe('插件商店')
      expect(await shop.locator('[data-shop-page-intro]').textContent()).toBe('浏览、安装和更新插件。')
      await checkTextContrast(app, [
        { label: 'page title', locator: shop.locator('[data-shop-page-title]') },
        { label: 'page intro', locator: shop.locator('[data-shop-page-intro]') },
      ])

      // The fixture entry renders with the community tier badge (§6.1).
      const card = shop.locator('[data-shop-entry="dsh-e2e-fixture-plugin"]')
      await card.waitFor({ state: 'visible', timeout: 15_000 })
      // The community tier is NOT badged: every entry in the live catalog
      // carries it, so the label was on every card and said nothing. This
      // fixture is community tier, so its absence is the assertion.
      expect(await card.textContent()).not.toContain('社区')
      // Both source marks, in a real browser: this fixture installs from npm
      // and its repository is on GitHub — the ordinary shape, 4892 of the
      // live catalog's 4915 entries.
      await card.locator('[data-shop-source-npm]').waitFor({ state: 'visible', timeout: 10_000 })
      await card.locator('[data-shop-source-github]').waitFor({ state: 'visible', timeout: 10_000 })

      // The author, in a real browser, on the COLLAPSED card's action row —
      // the shop asserts nothing about who is genuine, but a person comparing
      // two listings that look alike should not have to open each one to see
      // who published it.
      const author = card.locator('[data-shop-author]')
      await author.waitFor({ state: 'visible', timeout: 10_000 })
      expect(await author.textContent()).toContain('octocat')
      // "Same row as the install button, right-aligned" is the requirement, and
      // the action row is a WRAPPING flex — so assert the geometry a real
      // browser produced, not just that both elements exist. Vertical centres
      // within a few pixels means one row; a left edge past the button's right
      // edge means it is the row's right-hand end.
      const authorBox = await author.boundingBox()
      const installBox = await card.locator('[data-shop-install]').boundingBox()
      expect(authorBox).not.toBeNull()
      expect(installBox).not.toBeNull()
      if (authorBox !== null && installBox !== null) {
        const authorMid = authorBox.y + authorBox.height / 2
        const installMid = installBox.y + installBox.height / 2
        expect(Math.abs(authorMid - installMid)).toBeLessThan(6)
        expect(authorBox.x).toBeGreaterThan(installBox.x + installBox.width)
      }

      // The size, left of the author on the same collapsed row. Only this
      // lane proves the whole chain: the catalog server serves
      // `unpackedSize: 847407`, the host's zod has to keep the key rather than
      // strip it (a non-strict schema strips what it does not declare — the
      // silent failure mode for a new field), and the client has to format it
      // decimally. jsdom sees the format; nothing but a browser sees the other
      // two links of that chain.
      //
      // That failure mode is not hypothetical: `installSize` spent from 0.8.1
      // to 0.8.2 being published for every github entry and stripped by every
      // client, because no lane asserted a size that came in under a key only
      // the host's zod could admit. The `dsh-shop-e2e-live` assertion further
      // down is that lane; this one holds the OLD key, so the pair pins both
      // sides of the parse-boundary merge — the client reads `installSize`
      // alone, and `catalog.ts`'s transform is what makes this older row
      // render at all.
      const size = card.locator('[data-shop-size]')
      await size.waitFor({ state: 'visible', timeout: 10_000 })
      expect(await size.textContent()).toBe('847.4 kB')
      // Left of the author, on one row — the geometry, not just the DOM order,
      // because `.cardMeta` owns the `margin-left: auto` that puts the pair at
      // the row's right end and a wrapping flex is free to break it.
      const sizeBox = await size.boundingBox()
      if (sizeBox !== null && authorBox !== null) {
        expect(Math.abs((sizeBox.y + sizeBox.height / 2) - (authorBox.y + authorBox.height / 2))).toBeLessThan(6)
        expect(sizeBox.x + sizeBox.width).toBeLessThanOrEqual(authorBox.x + 1)
      }
      // And it says WHICH size, for anyone who might read it as the download.
      // "磁盘占用" and not "解包后" since `installSize`: a commit-pinned github
      // entry unpacks nothing, its figure being the sum of its git tree's
      // blobs, so one phrase has to hold for both sources. The number is
      // unchanged, so the shelf and npmjs.com still agree.
      //
      // Through the dictionary, not the interpolated string: this file already
      // asserts templated copy that way (`zh.hideIncompatible.replace(...)`
      // below), and a copy change must not red the slowest lane in the suite
      // for a reason that has nothing to do with sizes.
      expect(await size.getAttribute('title')).toBe(zh.sizeLabel.replace('{size}', '847.4 kB'))

      // The other half of the pair: a size that arrives ONLY as `installSize`.
      // Not "the shape every github entry has" — this row declares no
      // `source`, so the parse defaults it to `npm`; what it proves is the
      // KEY, which was undeclared yesterday, surviving a real host zod and
      // reaching a real card. If the host does not declare it, a non-strict
      // schema drops it in silence and this card shows nothing — which is
      // exactly what shipped in 0.8.1 and 0.8.2. The github SHAPE is covered
      // where it can be: the parse in `tests/host/catalog.test.ts`, the render
      // in `tests/client/ShopTab.client.spec.tsx`; this name cannot carry it,
      // because the hot-mount spec below installs it from the local npm
      // registry (see `liveFixtureDir`).
      //
      // Card first, then the size inside it — the idiom the hot-mount spec
      // uses, and here it is load-bearing. `.card` carries
      // `content-visibility: auto` (ShopTab.module.css), so a card below the
      // fold has a render-skipped subtree whose children report a 0x0 rect and
      // never become "visible", while the card itself always has a box —
      // that is what `contain-intrinsic-size` is for — and `waitFor` does not
      // scroll. So each of the three things that can break says so on its own:
      // a missing card fails as a missing CARD, a stripped key fails the
      // `attached` wait (the DOM question this actually asks), and a
      // mis-formatted figure fails one of the two assertions below.
      const liveCard = shop.locator('[data-shop-entry="dsh-shop-e2e-live"]')
      await liveCard.waitFor({ state: 'visible', timeout: 15_000 })
      const liveSize = liveCard.locator('[data-shop-size]')
      await liveSize.waitFor({ state: 'attached', timeout: 10_000 })
      expect(await liveSize.textContent()).toBe('4.1 MB')
      expect(await liveSize.getAttribute('title')).toBe(zh.sizeLabel.replace('{size}', '4.1 MB'))

      // The icon, end to end: the card whose fixture entry declares one draws
      // the very bytes the catalog server carried, and a card that declares
      // none draws the default artwork (design 2026-10-23 §8). Comparing the
      // `src` with the served data URL is what tells the two apart — a client
      // that ignored the sidecar would show the default on both.
      const iconCard = shop.locator('[data-shop-entry="dsh-shop-e2e-config"]')
      await iconCard.waitFor({ state: 'visible', timeout: 15_000 })
      const iconImage = iconCard.locator('img')
      await iconImage.waitFor({ state: 'attached', timeout: 10_000 })
      expect(await iconImage.getAttribute('src')).toBe(FIXTURE_ICON_DATA_URL)
      await liveCard.locator('img').waitFor({ state: 'attached', timeout: 10_000 })
      expect(await liveCard.locator('img').getAttribute('src')).toBe(DEFAULT_ICON_DATA_URL)

      // The three arrangements of the shelf, each against the width the tab
      // actually gets, and the rail's sticky edge.
      await checkShelfLayout(app, shop)
      // Both themes and all three active states: readable text, the shared
      // category hue on the selected border, and exact category-tab widths.
      await checkCategoryBar(app, shop)
      // Then the whole tab: one 1px line per control, as the cascade resolves it.
      await checkOneLine(app, shop)
      // And the warn and success texts this run never stages, from their rules.
      await checkStandInText(app, shop, 'dsh-e2e-fixture-plugin')
      // The page keeps the reader's place across leaving and returning: the
      // card at its top edge comes back at the same height (design
      // 2026-10-16-shop-sidebar-page §5.7). Since 2026-11-02 the shelf is a
      // two-column grid at this width; the restore reads the card's rect,
      // never the column count, so the anchor returns at the top of its row
      // (design 2026-11-02-shop-widescreen-layout §4). Six cards fit the
      // usual viewport, so a short one makes the page scroll; the usual one
      // comes back even when a step here fails, so no later case runs short.
      await app.setViewportSize({ width: 1680, height: 480 })
      try {
        await shop.locator('[data-shop-page-title]').hover()
        await app.mouse.wheel(0, 4000)
        // Settled, never slept for: two reads two frames apart agree. The
        // page writes its place on every scroll event, at most one a frame,
        // so the settled place is also the one its store holds.
        const settledTop = (): Promise<number> => shop.evaluate(el => new Promise<number>(resolve => {
          const first = el.scrollTop
          requestAnimationFrame(() => requestAnimationFrame(() => { resolve(el.scrollTop === first ? first : -1) }))
        }))
        await expect.poll(settledTop, { timeout: 5_000 }).toBeGreaterThan(0)
        // The card at the top edge, read as the page reads it: the first
        // whose bottom lies below the edge, by the identity its shelf item
        // carries, and its top's offset from the edge.
        const atEdge = (): Promise<{ identity: string | null; offset: number }> => shop.evaluate(el => {
          const edge = el.getBoundingClientRect().top
          const card = [...el.querySelectorAll('[data-shop-identity]')].find(item => item.getBoundingClientRect().bottom > edge)
          return { identity: card?.getAttribute('data-shop-identity') ?? null, offset: card === undefined ? Number.NaN : card.getBoundingClientRect().top - edge }
        })
        const left = await atEdge()
        // The wheel went past the head and the toolbar: a card meets the
        // edge, so the check below reads a card, never a missing one.
        expect(left.identity).not.toBeNull()
        await leaveShopPage(app, launchedDshVersion)
        await openShopPage(app)
        // The same card, at its height to within the page's own correction
        // threshold of a pixel. The scroll position is not compared: the
        // page puts back the card, and the position followed only because
        // every card here renders, so none lays out at its placeholder.
        await expect.poll(async () => (await atEdge()).identity, { timeout: 10_000 }).toBe(left.identity)
        await expect.poll(async () => Math.abs((await atEdge()).offset - left.offset), { timeout: 10_000 }).toBeLessThanOrEqual(1)
        // The reopen left the pointer on the sidebar row, where a wheel
        // scrolls the sidebar: back over the page first.
        await shop.hover()
        await app.mouse.wheel(0, -4000)
      } finally {
        await app.setViewportSize({ width: 1680, height: 1000 })
      }

      // The expanded detail's npm row: the link to the package's own npm page,
      // the other half of that same comparison.
      await card.locator('button[aria-expanded]').click()
      const npmRow = card.locator('[data-shop-npm]')
      await npmRow.waitFor({ state: 'visible', timeout: 10_000 })
      expect(await npmRow.locator('a').getAttribute('href'))
        .toBe('https://www.npmjs.com/package/dsh-e2e-fixture-plugin')
      // Collapse again so the install flow below starts from the same state
      // the rest of this walk-through assumes.
      await card.locator('button[aria-expanded]').click()

      // The starred fixture renders its badge through the real wire → host →
      // client path.
      await shop.getByText('★ 4.3k').waitFor({ state: 'visible', timeout: 15_000 })

      // Install → starts immediately: no §9.3 dialog, no confirm button, and
      // since 2026-10-15 no line on the page restates the dialog's facts. The
      // card and its star badge were waited for above, so these counts read a
      // rendered shelf, not an empty one.
      expect(await shop.locator('[data-shop-tab] [data-shop-disclosure]').count()).toBe(0)
      expect(await shop.locator('[data-shop-tab]').getByText('安装后，插件拥有与内置插件相同的权限').count()).toBe(0)
      expect(await card.locator('[data-shop-confirm]').count()).toBe(0)
      await card.locator('[data-shop-install]').click()
      await card.getByText('安装失败').waitFor({ timeout: 60_000 })
      if (managerPath) {
        // Through the service, dsh classifies the 404 as `not-found` and the
        // detail is rule 3's sentence (design
        // 2026-09-26-plugin-manager-delegation, section 5). The optional "at
        // the registry" admits both `failedAt` answers dsh may give for a
        // registry spec. The service never falls from a private registry to
        // a public one (section 8), so the local registry's 404 is the only
        // answer and this leg makes no internet request.
        await card.getByText(/^dsh-plugin-shop: the install failed( at the registry)?: the package could not be found\.$/)
          .waitFor({ state: 'visible', timeout: 60_000 })
        expect(await card.locator('[data-shop-log-line]').first().textContent())
          .toBe("via dsh's plugin manager: install dsh-e2e-fixture-plugin@1.0.0")
      } else {
        await card
          .getByText(/pnpm failed in the profile\. Run: dsh plugin --profile web install —/)
          .waitFor({ timeout: 15_000 })
      }

      // The manifest-level half of the flow (the P1 pattern): both file:
      // installs landed in `dsh.profile.bundles`; the failed fixture name did
      // not. The brief's original restart-notice assertion is replaced by
      // this — the fixture install fails by design (see the file header).
      const manifest = JSON.parse(
        readFileSync(join(tmpHome, 'profiles', 'web', 'package.json'), 'utf8'),
      ) as { dependencies?: Record<string, string>; dsh?: { profile?: { bundles?: string[] } } }
      expect(manifest.dsh?.profile?.bundles).toContain('dsh-plugin-shop')
      expect(manifest.dsh?.profile?.bundles).toContain('dsh-hello-fixture')
      expect(manifest.dsh?.profile?.bundles).not.toContain('dsh-e2e-fixture-plugin')
      // pnpm records the spec under the package's true name; the value is
      // the normalized file: spec (a file:///… URL is written as file:/…).
      expect(manifest.dependencies?.['dsh-plugin-shop']).toMatch(/^file:/)
      expect(manifest.dependencies?.['dsh-hello-fixture']).toMatch(/^file:/)
    },
    120_000,
  )

  it(
    'hot-mounts a simple-patch fixture: install done without a restart, the loader inventory lists it live, uninstall stops it immediately',
    async ({ onTestFinished }) => {
      expect(page).toBeDefined()
      const app = page!

      // The shop page case 1 leaves showing, the live fixture card beside the
      // failed-install card. Pressing the row of a page that is showing
      // changes nothing, and a case 1 that stopped early does not take this
      // case down with it.
      const shop = await openShopPage(app)
      const card = shop.locator('[data-shop-entry="dsh-shop-e2e-live"]')
      await card.waitFor({ state: 'visible', timeout: 15_000 })

      // Leaving mid-install and coming back (design
      // 2026-10-16-shop-sidebar-page §5): the search text and the category
      // are kept, and the install, polled while no page showed it, has its
      // receipt waiting.
      onTestFinished(async () => {
        // The store persists these filters across navigation and test cases.
        const shelf = await openShopPage(app)
        await shelf.locator('input[type="search"]').fill('', { timeout: 5000 })
        await shelf.locator('[data-shop-category-all]').click({ timeout: 5000 })
      })
      await shop.locator('input[type="search"]').fill('e2e-live')
      // A derived entry, as every fixture is, reads as `other` (present.ts
      // `categoryKey`), so this category keeps the card on the shelf.
      const other = shop.locator('[data-shop-category-tab="other"]')
      await other.click()
      // The store's own status poll coming back terminal. dsh carries the RPC
      // as a POST to `api/shop/installStatus` and answers
      // `{"type":"server-response","result":{"ok":true,"value":{"found":true,
      // "state":"done",…}}}` once the install is done (read off live pages on
      // all three harnesses, 2026-10-17). This case starts one install, so
      // that is the only one the store polls; the wait is armed before the
      // install starts, so no answer can land ahead of it.
      const finished = app.waitForResponse(async response => {
        if (response.request().method() !== 'POST' || !response.url().endsWith('/api/shop/installStatus')) return false
        const body = await response.json().catch(() => null) as { result?: { ok?: boolean; value?: { found?: boolean; state?: string } } } | null
        const status = body?.result?.ok === true ? body.result.value : undefined
        // Terminal as the store folds it: done, failed, or a record lost.
        return status !== undefined && (status.found === false || status.state === 'done' || status.state === 'failed')
      }, { timeout: 60_000 })
      // A step below that throws must not leave this to reject unheard.
      void finished.catch(() => {})
      await card.locator('[data-shop-install]').click()
      await leaveShopPage(app, launchedDshVersion)
      // The install finishes with no page mounted, and the store hears it
      // first: its poll comes back terminal while the column shows another
      // page.
      await finished
      // Then the two witnesses that do not depend on the shop. The profile
      // manifest lists the package,
      const dependencies = (): string[] => Object.keys(
        (JSON.parse(readFileSync(join(tmpHome, 'profiles', 'web', 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {},
      )
      expect(dependencies()).toContain('dsh-shop-e2e-live')
      // and the loader inventory lists it live, the strict read of what is
      // actually mounted. A route-based probe is unavailable: the harness
      // bundles no plugin-side HTTP router for the fixture to register on
      // (see the fixture's index.js comment). On the CLI path the hot entry
      // carries the mkt- prefixed row id at the end of its inventory id chain
      // (the shop registers the hot tree from its own context, so the tree
      // is the subtree of the shop's own loader entry and the loader lists it
      // as `include:shop:mkt-e2e-live`), plus the enabled tag and the active
      // phase dot. It read `include:typert-gateway:…` until 2026-09-26,
      // while the tree was still registered from whichever context made the
      // RPC call (ShopGateway's `home` field). Through dsh's plugin manager,
      // dsh composes the bundle itself, at the root of its plugin tree, so
      // the entry is the fixture's own row, beside the boot-composed ones.
      const liveId = managerPath ? 'include:e2e-live' : 'include:shop:mkt-e2e-live'
      await expectInventoryEntry(liveId, 'active')
      await openShopPage(app)
      expect(await shop.locator('input[type="search"]').inputValue()).toBe('e2e-live')
      expect(await other.getAttribute('aria-pressed')).toBe('true')

      // activation `live`: the done view renders the no-restart notice
      // (never a restart reason) and offers no restart. A hot-mount failure
      // would surface the host's localized reason here instead (under
      // activation `restart`), failing this.
      const notice = card.locator('[data-shop-restart-notice]')
      await notice.waitFor({ state: 'visible', timeout: 60_000 })
      expect(await notice.textContent()).toContain('已安装并生效')
      // The success colour, on the card it reports for.
      await checkTextContrast(app, [{ label: 'install notice', locator: notice }])
      // Both offers, not just the enabled one: under activation `restart` a
      // host that cannot restart renders `[data-shop-restart-disabled]`
      // instead, so counting `[data-shop-restart]` alone would be satisfied by
      // exactly the regression this line refuses — on Windows, silently.
      expect(await card.locator('[data-shop-restart], [data-shop-restart-disabled]').count()).toBe(0)
      if (managerPath) {
        expect(await card.locator('[data-shop-log-line]').first().textContent())
          .toBe("via dsh's plugin manager: install dsh-shop-e2e-live@1.0.0")
      }

      const settings = await openSettings(app, launchedDshVersion)
      if (gte(launchedDshVersion, '0.2.3-alpha.3')) {
        await openManagedPluginsPage(app, settings, launchedDshVersion)
        await openShopPage(app)
      } else {
        // 0.1.5-rc.3 shows two tabs. Later legacy dialogs render 插件列表
        // alone, with no tab bar. Closing either dialog reveals the shop.
        await openPluginList(settings)
        const pluginTabs = (await settings.getByRole('tab').allTextContents()).map(text => text.trim())
        expect(pluginTabs).toEqual(gte(launchedDshVersion, '0.1.7-rc.2') ? [] : ['插件配置', '插件列表'])
        await closeSettings(app)
      }
      const card2 = shop.locator('[data-shop-entry="dsh-shop-e2e-live"]')
      await card2.waitFor({ state: 'visible', timeout: 15_000 })
      const uninstall = card2.locator('[data-shop-uninstall]')
      await uninstall.waitFor({ state: 'visible', timeout: 15_000 })
      // The one red text with a tint UNDER the pointer: hovering paints a 10%
      // red fill behind the word, which is the surface it shipped failing on.
      await checkTextContrast(app, [{ label: 'uninstall', locator: uninstall, hover: true }])

      // Toggle: the REAL pluginInventory returns a snapshot object, not a
      // bare array — a click that fails here means the host misread the
      // service shape again (the 0.5.2 regression pin).
      const toggle = card2.locator('[data-shop-toggle]')
      await toggle.waitFor({ state: 'visible', timeout: 15_000 })
      const ariaBefore = await toggle.getAttribute('aria-checked')
      await toggle.click()
      let ariaAfter: string | null = ariaBefore
      for (let i = 0; i < 40 && ariaAfter === ariaBefore; i++) {
        await app.waitForTimeout(250)
        ariaAfter = await toggle.getAttribute('aria-checked')
      }
      expect(ariaAfter).not.toBe(ariaBefore)
      // The row names the CONFIG id the fixture's bundle patch inserts, never
      // the live id the entry was found by. This test used to assert
      // `mkt-e2e-live`, the ephemeral hot spelling — and agreed with the host
      // that wrote it, which is why both stayed green while no toggle in a
      // real profile did anything. The harness applies this file with
      // applyEntryPatches, which looks each row's id up among the ids the
      // bundle patches declared: `mkt-e2e-live` exists in no such list, and
      // the restart that would compose this plugin brings it up as `e2e-live`.
      const userLayer = readFileSync(join(tmpHome, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
      expect(userLayer).toContain('e2e-live')
      expect(userLayer).not.toContain('mkt-')
      // Re-enable so the uninstall below starts from the enabled state.
      await toggle.click()
      let ariaRestored: string | null = null
      for (let i = 0; i < 40; i++) {
        ariaRestored = await toggle.getAttribute('aria-checked')
        if (ariaRestored === ariaBefore) break
        await app.waitForTimeout(250)
      }
      expect(ariaRestored).toBe(ariaBefore)

      // Uninstall: no gate. Once the poll reaches done, installed() runs
      // again and the card immediately returns to the Install action.
      await card2.locator('[data-shop-uninstall]').click()
      await card2.locator('[data-shop-install]').waitFor({ state: 'visible', timeout: 60_000 })
      if (managerPath) {
        // The install's record left the card when the uninstall settled, so
        // the uninstall receipt's log is the only one on it.
        expect(await card2.locator('[data-shop-log-line]').first().textContent())
          .toBe("via dsh's plugin manager: remove dsh-shop-e2e-live")
      }
      expect(await card2.locator('[data-shop-uninstall]').count()).toBe(0)
      // Both offers, for the reason the install-side twin above states: this
      // is the only assertion that an uninstall did not report `restart`.
      expect(await card2.locator('[data-shop-restart], [data-shop-restart-disabled]').count()).toBe(0)

      await expectInventoryEntry(liveId, 'absent')
    },
    120_000,
  )

  it(
    'a fixture whose patch carries a config row: the restart offer on the CLI path, and what dsh answers through its plugin manager',
    async () => {
      expect(page).toBeDefined()
      const app = page!

      const shop = await openShopPage(app)
      const card = shop.locator('[data-shop-entry="dsh-shop-e2e-config"]')
      // The taller alpha.3 shell can leave this content-visibility card
      // outside the viewport after the previous case.
      await card.scrollIntoViewIfNeeded({ timeout: 15_000 })

      // Install: the same one click and poll.
      await card.locator('[data-shop-install]').click()
      const notice = card.locator('[data-shop-restart-notice]')
      await notice.waitFor({ state: 'visible', timeout: 60_000 })

      if (managerPath) {
        // Through dsh's plugin manager, dsh composes the bundle itself,
        // config row and all, so its answer decides. 0.1.7-rc.2 answers
        // `applied`, and the fixture has no browser half: the install is
        // live, offers no restart, and dsh lists the row at the root of its
        // plugin tree, as the hot-mount case's fixture.
        expect(await notice.textContent()).toContain('已安装并生效')
        // Both offers, for the reason the hot-mount case states.
        expect(await card.locator('[data-shop-restart], [data-shop-restart-disabled]').count()).toBe(0)
        await expectInventoryEntry('include:e2e-config', 'active')
      } else {
        // The config-row patch is a valid bundle-layer patch the shop's hot
        // tree cannot replicate, so the install reports done with activation
        // `restart` and the host's published localized reason
        // (parseSimplePatch rejects the row; the reason renders verbatim on
        // the notice).
        expect(await notice.textContent()).toContain('已安装，但插件配置需要重启 dsh 才能加载。')
        // The section 8 restart offer for a restart-required install, as the
        // host allows it on THIS platform; see `expectRestartOffer`.
        await expectRestartOffer(shop, card)

        await expectInventoryEntry('include:shop:mkt-e2e-config', 'absent')
      }
    },
    120_000,
  )

  it(
    'badges a peer nothing provides and an unmet dsh.compatibility, never a seeded module, and still installs on one click',
    async () => {
      expect(page).toBeDefined()
      const app = page!

      const shop = await openShopPage(app)
      const card = shop.locator('[data-shop-entry="dsh-shop-e2e-peer"]')
      await card.waitFor({ state: 'visible', timeout: 15_000 })

      // The catalog entry declares two peers, and the verdict takes both stages
      // (design 2026-09-01 §9.1). `@dsh-shop-e2e/absent-peer` is provided by
      // nothing: node resolution from the profile finds no package, and the
      // browser's module table has no such word, so it is named — in the
      // card's visible text, via the always-rendered detail line, not just the
      // badge's title attribute. `@deepseek-ai/dsh-client-store` — the module
      // whose absence broke a real user's harness on the 0.1.1-rc.2 line — has
      // no package on disk either, so the host still lists it; but on this
      // harness it is a platform seed word, the client's module table serves
      // it, and it must NOT be named. Until 2026-09-24 this spec asserted the
      // opposite, and so asserted a false alarm as the correct answer.
      // `@deepseek-ai/dsh-llm` is a host package the harness ships, and must
      // not be named either: 0.1.5 links it into this profile's DSH_HOME,
      // while 0.1.7 keeps no link farm and serves it only through its runtime
      // resolution, which the host asks through `pluginPackages` (design
      // 2026-09-01-harness-compatibility §11). Before that, on 0.1.7 this card
      // named it, as 2,214 live cards named some harness package. The
      // missing-peers line is the one every harness renders, so it is what
      // this waits on.
      await card.locator('[data-shop-incompatible-detail="missing-peers"]').waitFor({ state: 'visible', timeout: 15_000 })
      expect(await card.textContent()).toContain('@dsh-shop-e2e/absent-peer')
      expect(await card.textContent(), 'a peer the module table seeds was reported missing').not.toContain('@deepseek-ai/dsh-client-store')
      expect(await card.textContent(), 'a package the harness ships was reported missing').not.toContain('@deepseek-ai/dsh-llm')
      if (gte(launchedDshVersion, '0.1.7-rc.1')) {
        // dsh refuses this install on its harness peers (below), so the card
        // is refused: no button and no badge, and the label carries the short
        // word, on the visible card and in the accessible name alike. The
        // refusal's own line is waited on first, because it is the verdict
        // that decides all of this, and it may land after the card.
        await card.locator('[data-shop-incompatible-detail="harness-peers"]').waitFor({ state: 'visible', timeout: 15_000 })
        expect(await card.locator('[data-shop-install]').count()).toBe(0)
        expect(await card.locator('[data-shop-blocker]').count()).toBe(0)
        const refused = card.locator('[data-shop-refused]')
        await refused.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await refused.textContent()).toBe(zh.incompatibleBadge)
        // A name conflict would have decided the word; on this harness the
        // kind is harness-peers, and the label marks it for the test and the
        // screen reader alike.
        expect(await refused.getAttribute('data-shop-blocker-kind')).toBe('harness-peers')
        expect(await refused.getAttribute('role')).toBe('img')
        expect((await refused.getAttribute('aria-label') ?? '').split('\n').length).toBeGreaterThan(1)
        expect(await refused.getAttribute('title')).toBe(await refused.getAttribute('aria-label'))
        // Its text is the page's base colour on its own red fill.
        await checkTextContrast(app, [{ label: 'refused label', locator: refused }])
      } else {
        // Below 0.1.7-rc.1 nothing here refuses: every reason is advisory, so
        // the card keeps its button and the badge carries the word.
        const badge = card.locator('[data-shop-blocker]')
        await badge.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await badge.textContent()).toBe(zh.incompatibleBadge)
        expect(await card.locator('[data-shop-refused]').count()).toBe(0)
      }

      // The same entry declares a `dsh.compatibility` that fails both halves.
      // Only a real host parse can carry the key to here — the jsdom specs
      // build their snapshot directly and never cross the host zod, which is
      // how `installSize` was published for weeks and shown nowhere — and only
      // the real harness can say what is running. The expected running
      // version is the launched CLI's own `dsh --version` (beforeAll). It used
      // to be read from the link farm the harness heals into this profile's
      // DSH_HOME, the host's old source, and passed only because the two
      // agree in this profile.
      expect(await card.locator('[data-shop-incompatible-detail="harness-range"]').textContent())
        .toBe(zh.harnessRangeDetail.replace('{range}', '0.1.2-rc.1').replace('{running}', launchedDshVersion))
      expect(await card.locator('[data-shop-incompatible-detail="harness-profile"]').textContent())
        .toBe(zh.harnessProfileDetail.replace('{declared}', 'acp').replace('{running}', 'web'))

      // dsh's OWN refusal (design 2026-09-26-dsh-017-readiness, B1). The same
      // entry declares an optional peer on `@deepseek-ai/dsh` that no 0.1
      // build satisfies: optional, so the required-peer verdict above is
      // unchanged, and dsh's installer checks optional peers all the same.
      // From 0.1.7-rc.1 — the first app-boot to export the check; every
      // earlier published one, 0.1.7-alpha.2 included, has none (measured
      // 2026-09-26) — dsh refuses that install before pnpm runs, so the card
      // states the refusal and the label stands in the button's place. The
      // verdict is the running app-boot's own rule on this profile's own
      // exemptions, which only a real harness supplies. Below 0.1.7-rc.1 dsh
      // refuses nothing on its peers, and a label there would be the shop
      // refusing an install dsh performs.
      const refusal = card.locator('[data-shop-incompatible-detail="harness-peers"]')
      const installButton = card.locator('[data-shop-install]')
      const label = card.locator('[data-shop-refused]')
      if (gte(launchedDshVersion, '0.1.7-rc.1')) {
        await refusal.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await refusal.textContent())
          .toBe(zh.harnessPeersDetail.replace('{running}', launchedDshVersion).replace('{peers}', '@deepseek-ai/dsh 0.1.2-rc.1'))
        const shown = await card.locator('[data-shop-allow-command]').textContent()
        expect(shown).toBe(`dsh plugin --profile web allow-version dsh-shop-e2e-peer@1.0.0 --dsh-version ${launchedDshVersion} --accept-risk`)
        // dsh's refusal renders as a LABEL, never a button: the most honest
        // thing here is "nothing will happen if I press this", not a disabled
        // button that says otherwise. The label's title carries the whole
        // verdict, and it has no click target, hover or colour change.
        await label.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await label.textContent()).toBe(zh.incompatibleBadge)
        // And the label is the box of the button it replaces: one 1px border,
        // the same 5px 14px padding, 6px radius, 13px font and line-height,
        // and no hand cursor. Its height is compared with the button's once
        // the exemption brings the button back, never with a pixel count:
        // both follow the font's metrics, and the label alone measured 31px
        // on one machine and 27px on the CI runner.
        const labelBox = await label.boundingBox()
        expect(labelBox, 'a bounding box = the label is laid out').not.toBeNull()
        expect(['auto', 'default']).toContain(await label.evaluate(el => getComputedStyle(el).cursor))
        // The way out, through the real CLI: the command exactly as the card
        // shows it, then Refresh, and the host's next read of this profile's
        // exemptions clears the refusal, which is also what brings the button
        // back. The install that ends this spec then proves dsh honours the
        // exemption it recorded, at its preflight and again after pnpm.
        const [program, ...argv] = (shown ?? '').split(' ')
        expect(program).toBe('dsh')
        const allow = dshCommand({ dshBin: 'dsh', args: argv, platform: process.platform, execPath: process.execPath, script: dshScript })
        const allowed = spawnSync(allow.command, allow.args, { encoding: 'utf8', env: { ...process.env, DSH_HOME: tmpHome } })
        expect(allowed.status, `the exemption command failed:\n${allowed.stderr}`).toBe(0)
        await shop.locator('[data-shop-catalog-refresh]').click()
        await refusal.waitFor({ state: 'detached', timeout: 15_000 })
        await label.waitFor({ state: 'detached', timeout: 15_000 })
        await installButton.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await installButton.isDisabled()).toBe(false)
        const buttonBox = await installButton.boundingBox()
        expect(buttonBox?.height, 'the button came back in a different box from the label').toBe(labelBox?.height)
      } else {
        expect(await refusal.count(), 'a harness that refuses nothing on its peers was shown a refusal').toBe(0)
        expect(await label.count(), 'a harness that refuses nothing got a label anyway').toBe(0)
        await installButton.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await installButton.isDisabled()).toBe(false)
      }

      // The fold, on every harness. By now the card's red block is its three
      // advisory lines (from 0.1.7-rc.1 the exemption above took the refusal
      // and its command with it), and the missing-peers sentence alone is two
      // lines, so the block holds more than the clamp lets through and the
      // toggle under it is offered. What is read is the block's rendered
      // height, because a `line-clamp` hides lines without taking them out of
      // the DOM, and `isVisible` would call every one of them visible either
      // way. `[data-shop-remedy]` marks the fold block itself; the inner one a
      // refusal's command sits in has gone with the refusal.
      const block = card.locator('[data-shop-remedy]').first()
      await block.waitFor({ state: 'visible', timeout: 15_000 })
      const tall = async (): Promise<number> => block.evaluate(el => el.getBoundingClientRect().height)
      const foldToggle = card.locator('[data-shop-fold]')
      await foldToggle.waitFor({ state: 'visible', timeout: 15_000 })
      expect(await foldToggle.getAttribute('aria-expanded')).toBe('false')
      const collapsed = await tall()
      const firstLine = block.locator('[data-shop-incompatible-detail]').first()
      const lineHeight = await firstLine.evaluate(el => {
        const style = getComputedStyle(el)
        const n = Number.parseFloat(style.lineHeight)
        return Number.isFinite(n) ? n : Number.parseFloat(style.fontSize) * 1.5
      })
      expect(collapsed, `the fold shows about two lines (${lineHeight.toFixed(1)}px each)`).toBeGreaterThan(lineHeight * 1.4)
      expect(collapsed).toBeLessThan(lineHeight * 2.6)
      // Open, the same block is at least 1.5x that height: the lines the clamp
      // held back are shown. The click is dispatched in the engine against the
      // node the locator resolves, and the block's own rect is what the
      // assertion rests on.
      await foldToggle.evaluate(el => (el as HTMLButtonElement).click())
      await expect.poll(async () => tall(), { timeout: 60_000 }).toBeGreaterThan(collapsed * 1.5)
      // The press that opened the fold leaves its toggle, now the one that
      // closes it: an open block fits by construction, and reading that as
      // "nothing to fold" once took the toggle away with the press.
      await expect.poll(async () => foldToggle.getAttribute('aria-expanded'), { timeout: 15_000 }).toBe('true')
      // The card's own expand must not undo the fold.
      await card.locator('[class*="entryHeader"]').click()
      await expect.poll(async () => tall(), { timeout: 60_000 }).toBeGreaterThan(collapsed * 1.5)

      // Every red text this card still carries, on every harness: the three
      // advisory lines on the card's own surface, and the badge on its own
      // tint beside the button it qualifies, the thinnest of the reds. The
      // specs pin the token; only the browser composites the fill.
      const afterKinds = ['missing-peers', 'harness-range', 'harness-profile'] as const
      const lineTargets: Array<{ label: string; locator: Locator }> = []
      for (const kind of afterKinds) {
        lineTargets.push({ label: `detail/${kind}`, locator: card.locator(`[data-shop-incompatible-detail="${kind}"]`) })
      }
      lineTargets.push({ label: 'badge', locator: card.locator('[data-shop-blocker]') })
      await checkTextContrast(app, lineTargets)

      // And the seed-only card says nothing at all. Its two peers, `react` and
      // `react-dom`, have no package on disk, so node resolution alone would
      // badge it — the false alarm 755 live entries carried. The peer card's
      // badge above is rendered, so the refined verdict has arrived and this
      // count is final.
      const liveCard = shop.locator('[data-shop-entry="dsh-shop-e2e-live"]')
      expect(await liveCard.count()).toBe(1)
      expect(await liveCard.locator('[data-shop-blocker]').count(), 'a seed-only card was badged').toBe(0)

      // The copy is two sentences separated by a `\n` it carries itself, and
      // NOTHING else in this suite can prove that renders. The component tests
      // stub `t` with a hand-rolled dictionary lookup, so they establish only
      // that the dictionary holds a newline — whether the harness's own i18n
      // passes it through untouched, and whether the bundled stylesheet still
      // says pre-line by the time a browser reads it, are answerable only
      // here, against the real dsh and a real chromium.
      const detail = card.locator('[data-shop-incompatible-detail="missing-peers"]')
      await detail.waitFor({ state: 'visible', timeout: 15_000 })
      const shape = await detail.evaluate(el => ({ text: el.textContent ?? '', whiteSpace: getComputedStyle(el).whiteSpace }))
      expect(shape.text, 'the harness i18n dropped the newline the copy carries').toContain('\n')
      expect(shape.whiteSpace, 'pre-line did not survive into the bundled stylesheet').toBe('pre-line')

      // The incompatible filter, against verdicts the real host and the real
      // module table formed: its count comes from their run, not from a
      // fixture that asserts the answer, and this fixture profile makes
      // exactly one of the six shelf entries incompatible.
      const filter = shop.locator('[data-shop-hide-incompatible]')
      await filter.waitFor({ state: 'visible', timeout: 10_000 })
      expect(await filter.textContent()).toBe(zh.hideIncompatible.replace('{count}', '1'))
      expect(await filter.getAttribute('aria-checked')).toBe('false')
      // It sits at the far edge of the controls row: its RIGHT edge is the
      // row's right edge, which is what `margin-left: auto` guarantees and
      // only a browser lays out. Since 2026-11-02 the switch is a SIBLING of
      // the bar, so the row — not the bar — is the edge it answers to; the
      // two coincidentally share an edge in the rail, where the switch is a
      // full-width row, which is why `checkShelfLayout` asserts the narrow
      // and middle arrangements' free space as well.
      //
      // Stated as edge alignment rather than "further right than the last
      // tab" because the bar WRAPS. That first form passed on Windows, where
      // the nine pills fit one line, and failed on CI's font metrics, where
      // they do not: the filter had wrapped to a line of its own — still
      // flush right, still correct — and a same-line comparison read that as
      // the control being in the wrong place. Edge alignment holds in both
      // layouts, which is why it is the property and the other was an
      // accident of how one machine broke the line.
      const filterBox = await filter.boundingBox()
      const controlsBox = await shop.locator('[data-shop-controls]').boundingBox()
      expect(filterBox).not.toBeNull()
      expect(controlsBox).not.toBeNull()
      if (filterBox !== null && controlsBox !== null) {
        expect(
          Math.abs((filterBox.x + filterBox.width) - (controlsBox.x + controlsBox.width)),
          'the filter is not flush with the right edge of the controls row',
        ).toBeLessThan(2)
      }

      await filter.click()
      // The card is gone from the shelf, and the switch says so. The label is
      // the same string it was — it names what the switch does, not which way
      // it is thrown — so `aria-checked` is where the state is read.
      await card.waitFor({ state: 'detached', timeout: 10_000 })
      expect(await filter.textContent()).toBe(zh.hideIncompatible.replace('{count}', '1'))
      expect(await filter.getAttribute('aria-checked')).toBe('true')
      // The compatible fixtures stayed — the seed-only live card among them,
      // which the filter would have taken too if node resolution alone had
      // decided.
      expect(await shop.locator('[data-shop-entry="dsh-shop-e2e-live"]').count()).toBe(1)
      await filter.click()
      await card.waitFor({ state: 'visible', timeout: 10_000 })

      // Install → starts directly, no dialog. The card's blocker lines are
      // the only surface that states them anywhere, once each: the `detail`
      // attributes read as JavaScript counts, not duplicated print. Three
      // advisory kinds remain on every harness by now: from 0.1.7-rc.1 the
      // exemption above released the `harness-peers` line along with the
      // refusal, and below it dsh never refused.
      await card.locator('[data-shop-install]').click()
      expect(await card.locator('[data-shop-incompatible-warning]').count()).toBe(0)
      expect(await card.locator('[data-shop-incompatible-detail]').count()).toBe(3)
      for (const kind of ['missing-peers', 'harness-range', 'harness-profile']) {
        expect(await card.locator(`[data-shop-incompatible-detail="${kind}"]`).count(), `${kind} stated once`).toBe(1)
      }

      // One click carries the acknowledgement: the host's pnpm run only warns
      // on the unresolvable peer (the profile's autoInstallPeers: false, same
      // as every real dsh profile) and still reaches its terminal done state —
      // never the failed or rejected view.
      await card.locator('[data-shop-restart-notice]').waitFor({ state: 'visible', timeout: 60_000 })
    },
    120_000,
  )

  it(
    'a hot-mounted package with a browser half reports reload, and the reload delivers its browser half',
    async () => {
      expect(page).toBeDefined()
      const app = page!

      const shop = await openShopPage(app)
      const card = shop.locator('[data-shop-entry="dsh-shop-e2e-client"]')
      await card.waitFor({ state: 'visible', timeout: 15_000 })

      // Install: the same one click and poll as every other hot-mount scenario.
      // The one thing new about this fixture is the `dsh.client` declaration
      // in its package.json — the three older live fixtures declare only
      // `dsh.bundle`, so every hot-mount assertion elsewhere in this suite
      // was made about a package with no browser half.
      await card.locator('[data-shop-install]').click()

      // activation `reload`, and the measurement under it is why.
      //
      // The host half hot-mounts live, exactly like the plain live fixture —
      // the sibling spec reads that shape straight out of the loader
      // inventory. What this fixture adds is a `dsh.client` declaration, and
      // a browser half arrives by another route: it reaches a tab only
      // through `window.__DSH_BOOT__`, which dsh's client registry composes
      // from the loader entries it enumerates. The shop hangs the hot tree off
      // its own loader entry, so the registry composes the package as it
      // mounts — into the graph the NEXT page load is served, while the tab
      // already open predates it.
      //
      // The done view must therefore render the reload copy and the reload
      // panel — never the no-restart line (the §0 `dsh-theme-endfield`
      // report: told nothing was needed, needed more) and never a restart
      // offer, which would cost the reader every running session for a step a
      // reload covers.
      const notice = card.locator('[data-shop-restart-notice]')
      await notice.waitFor({ state: 'visible', timeout: 60_000 })
      expect(await notice.textContent()).toBe(zh.installedReloadNotice)
      await card.locator('[data-shop-reload="install"]').waitFor({ state: 'visible', timeout: 10_000 })
      // Both restart offers, not just the enabled one: a host that cannot
      // restart renders the disabled notice instead, and counting only one of
      // them would pass a `restart` activation on that host.
      expect(await card.locator('[data-shop-restart], [data-shop-restart-disabled]').count()).toBe(0)

      // The measurement the activation rests on, taken here rather than
      // asserted from the design, because the design has said both things.
      //
      // 2026-09-26, dsh 0.1.5-rc.3 and 0.1.7-rc.2: across a reload following
      // the hot mount the served graph gains `dsh-shop-e2e-client` under a
      // new `rev`, and the page runs the fixture's client script, which sets
      // `window.__dshShopE2eClient` as it evaluates. The shop's own client
      // half is in the graph before and after — it is boot-composed, the
      // control that separates "the graph moved" from "the graph gained this
      // package".
      //
      // 2026-09-14 took the same measurement and found the graph
      // BYTE-IDENTICAL, which moved installs to `restart`. The shop then
      // registered the tree from whichever context made the RPC call, the
      // typert gateway's, and the registry never composed a tree hung there.
      //
      // This is also the only thing in the suite that executes the fixture's
      // browser half at all. Without it `dsh-shop-e2e-client/client.js` and
      // its `exports["./client"]` are loaded by nothing, and the suite stayed
      // green while asserting only what the shop SAID.
      //
      // If these lines ever fail, the harness has stopped composing a hot
      // mount into the client registry — and that is the signal to move the
      // install path back to `restart`, not to relax the assertion.
      const boot = async (): Promise<{ rev: string; ids: string[] }> => app.evaluate(() => {
        const graph = (window as unknown as { __DSH_BOOT__?: { rev?: string; entries?: Array<{ id?: string }> } }).__DSH_BOOT__
        return { rev: graph?.rev ?? '', ids: (graph?.entries ?? []).map(entry => entry.id ?? '') }
      })
      const before = await boot()
      expect(before.ids).not.toContain('dsh-shop-e2e-client')
      expect(before.ids).toContain('dsh-plugin-shop')
      await app.reload({ waitUntil: 'domcontentloaded' })
      // Later cases use this page again, so its first run is waited out here,
      // while the toast that marks it is still up.
      await waitForFirstRun(app, launchedDshVersion)
      await app.waitForFunction(
        () => (window as unknown as { __DSH_BOOT__?: unknown }).__DSH_BOOT__ !== undefined,
        undefined,
        { timeout: 30_000 },
      )
      const after = await boot()
      expect(after.rev).not.toBe(before.rev)
      expect(after.ids).toContain('dsh-shop-e2e-client')
      expect(after.ids).toContain('dsh-plugin-shop')
      await app.waitForFunction(
        () => (window as unknown as { __dshShopE2eClient?: unknown }).__dshShopE2eClient === true,
        undefined,
        { timeout: 30_000 },
      )
    },
    120_000,
  )

  it(
    'switches a boot-composed plugin off and on, and it runs again',
    async () => {
      // The update fixture, because the boot composed it and it has no
      // browser half: on 0.1.5 the user layer reaches only boot-composed
      // entries, and on 0.1.7 the service answers `unaddressable` for a tree
      // the shop mounted itself. The update case reads its baseline
      // activations at its own start, so the lines this case adds never
      // reach its assertions.
      expect(browser).toBeDefined()
      const before = updateActivations().length
      // A page of its own, as the bundle-switch case below has: the update
      // case opens the shop on the main page next and expects that page as
      // the client case's reload left it, with no dialog open and no shop
      // holding this case's data or filter.
      const fresh = await browser!.newPage({ locale: 'zh-CN', viewport: { width: 1680, height: 1000 } })
      try {
        await fresh.goto(webUrl, { waitUntil: 'load' })
        await waitForFirstRun(fresh, launchedDshVersion)
        await fresh.waitForSelector('[class*="frame"]', { timeout: 30_000 })
        const shop = await openShopPage(fresh)

        // The package is outdated here (1.0.0 installed, 2.0.0 in the
        // catalog), so its switch is drawn twice, on its card and on its row
        // in the updatable section. This is the card's.
        const row = shop.locator('[data-shop-entry="dsh-shop-e2e-update"] [data-shop-enabled-switch="dsh-shop-e2e-update"]')
        const toggle = row.locator('[data-shop-toggle]')
        await toggle.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await toggle.getAttribute('aria-checked')).toBe('true')

        await toggle.click()
        await row.locator('[data-shop-hot-apply]').waitFor({ state: 'visible', timeout: 15_000 })
        expect(await toggle.getAttribute('aria-checked')).toBe('false')
        if (managerPath) {
          // Open item O3: dsh wrote the row itself, in place, not beside it.
          const layer = readFileSync(join(tmpHome, 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
          expect(layer.match(/id: e2e-update\b/g)?.length, layer).toBe(1)
        }

        // The fixture appends its module-scope version each time it
        // activates, so a new line proves the entry went down and came back,
        // on both legs.
        await toggle.click()
        await expect.poll(() => updateActivations().length, { timeout: 15_000 }).toBeGreaterThan(before)
        // Polled, not read once: the fixture activates while dsh reloads, so
        // its line can land before the switch's answer does, and the switch
        // flips only on that answer.
        await expect.poll(() => toggle.getAttribute('aria-checked'), { timeout: 15_000 }).toBe('true')
        expect(await row.locator('[data-shop-toggle-error]').count()).toBe(0)
      } catch (error) {
        // The page is closed below, before the afterEach that collects a
        // failed case's evidence can see it.
        await saveEvidence(fresh, evidenceDir(expect.getState().currentTestName?.split(' > ').pop() ?? 'switch'), 'fresh')
        throw error
      } finally {
        await fresh.close()
      }
    },
    120_000,
  )

  it(
    'an update of a package this dsh already imported reports restart and leaves the imported version running',
    async () => {
      expect(page).toBeDefined()
      const app = page!

      // The client case ended on a page reload, which leaves the main column
      // on the conversation: wait for the app's own chrome, then open the
      // shop page from its row.
      await app.waitForSelector('[class*="frame"]', { timeout: 30_000 })
      const shop = await openShopPage(app)
      const card = shop.locator('[data-shop-entry="dsh-shop-e2e-update"]')
      await card.waitFor({ state: 'visible', timeout: 15_000 })

      // The boot imported 1.0.0 and nothing else: the only code this process
      // has run for the package, and the baseline the update is measured
      // against.
      const booted = updateActivations()
      expect(booted.length, 'the boot never activated the update fixture').toBeGreaterThan(0)
      expect(new Set(booted)).toEqual(new Set(['1.0.0']))

      // Update through the real wire: one click, then the poll to done.
      await card.locator('[data-shop-update]').click()
      const notice = card.locator('[data-shop-restart-notice]')
      await notice.waitFor({ state: 'visible', timeout: 60_000 })

      // The update landed on disk...
      const onDisk = JSON.parse(readFileSync(
        join(tmpHome, 'profiles', 'web', 'node_modules', 'dsh-shop-e2e-update', 'package.json'), 'utf8',
      )) as { version?: string }
      expect(onDisk.version).toBe('2.0.0')
      // ...and nothing was activated because of it. Until 2026-09-26 the shop
      // swapped the running entry for a hot mount here and reported `live`:
      // the mount imported the package's URL again, Node answered from its
      // module cache, and the line that activation appended read 1.0.0 — the
      // old code, running under the new version's name. Checked before the
      // notice, so a regression prints what actually ran and not only what
      // the shop said.
      const during = updateActivations().slice(booted.length)
      expect(during, `activations the update caused (module-scope versions): ${JSON.stringify(during)}`).toEqual([])
      if (managerPath) {
        expect(await card.locator('[data-shop-log-line]').first().textContent())
          .toBe("via dsh's plugin manager: install dsh-shop-e2e-update@2.0.0")
      }
      // On 0.2.1-rc.1 and later dsh's plugin manager refuses to update an
      // installed package in place, so the shop continues this update through
      // dsh's CLI inside the same record, which gains one line naming the
      // refusal and the command (design 2026-10-19-dsh-021-readiness §2). The
      // line is what tells that continuation from a manager that updated in
      // place: both end in the same restart notice and the same version on
      // disk.
      if (gte(launchedDshVersion, '0.2.1-rc.1')) {
        const lines = await card.locator('[data-shop-log-line]').allTextContents()
        expect(lines, JSON.stringify(lines)).toContain(
          "dsh-plugin-shop: dsh's plugin manager cannot update this package directly (already-installed). Continuing with: `dsh plugin --profile web add dsh-shop-e2e-update@2.0.0`",
        )
      }

      // What the reader is told instead: restart, and why.
      expect(await notice.textContent()).toBe(zh.hotAlreadyLoadedNotice)
      await expectRestartOffer(shop, card)
      await checkRestartOfferText(app, card)
      expect(await card.locator('[data-shop-reload]').count()).toBe(0)
    },
    120_000,
  )

  it(
    "reads a bundle dsh's own Plugins page switched off as off, and turns it back on through dsh",
    async context => {
      // dsh 0.1.5 has no bundle switch: nothing there takes a package out of
      // `dsh.profile.bundles` while it stays installed (design
      // 2026-09-26-market-borrowings, section 2.3).
      if (!gte(launchedDshVersion, '0.1.7-rc.1')) context.skip()
      expect(browser).toBeDefined()

      const profileDir = join(tmpHome, 'profiles', 'web')
      const selected = (): string[] =>
        (JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8')) as { dsh?: { profile?: { bundles?: string[] } } })
          .dsh?.profile?.bundles ?? []
      expect(selected()).toContain('dsh-shop-e2e-update')
      const activationsBefore = updateActivations().length

      // A page of its own, as the toggle case has: its shop has a store of its
      // own, so this case reads nothing the earlier cases left on the main
      // page, and the cases after it do not inherit its Installed view.
      const fresh = await browser!.newPage({ locale: 'zh-CN', viewport: { width: 1680, height: 1000 } })
      try {
        await fresh.goto(webUrl, { waitUntil: 'load' })
        await waitForFirstRun(fresh, launchedDshVersion)
        await fresh.waitForSelector('[class*="frame"]', { timeout: 30_000 })

        // Off, with the switch a person uses: the bundle switch on the card
        // dsh's own Plugins page shows for the package. dsh takes the package
        // out of the selection and leaves it installed.
        const dshSwitch = fresh.getByRole('switch', { name: '启用 dsh-shop-e2e-update' })
        await openDshPluginsPage(fresh, dshSwitch, launchedDshVersion, 'dsh-shop-e2e-update')
        expect(await dshSwitch.getAttribute('aria-checked')).toBe('true')
        await dshSwitch.click()
        await expect.poll(selected, { timeout: 15_000 }).not.toContain('dsh-shop-e2e-update')
        await expect.poll(() => dshSwitch.getAttribute('aria-checked'), { timeout: 15_000 }).toBe('false')
        expect(existsSync(join(profileDir, 'node_modules', 'dsh-shop-e2e-update', 'package.json'))).toBe(true)

        // The shop reads it as off. dsh keeps no inventory entry for a
        // deselected bundle, and before 2026-09-27 the shop read that silence
        // as "enabled".
        const shop = await openShopPage(fresh)
        await shop.locator('[data-shop-category-installed]').click()
        const row = shop.locator('[data-shop-enabled-switch="dsh-shop-e2e-update"]')
        const toggle = row.locator('[data-shop-toggle]')
        await toggle.waitFor({ state: 'visible', timeout: 15_000 })
        expect(await toggle.getAttribute('aria-checked')).toBe('false')

        // On, from the shop, which asks dsh's plugin manager to select the
        // bundle again. The package runs again: its fixture appends a line on
        // every activation.
        await toggle.click()
        await row.locator('[data-shop-hot-apply]').waitFor({ state: 'visible', timeout: 15_000 })
        expect(await toggle.getAttribute('aria-checked')).toBe('true')
        expect(await row.locator('[data-shop-toggle-error]').count()).toBe(0)
        expect(selected()).toContain('dsh-shop-e2e-update')
        await expect.poll(() => updateActivations().length, { timeout: 15_000 }).toBeGreaterThan(activationsBefore)
      } catch (error) {
        // The page is closed below, before the afterEach that collects a
        // failed case's evidence can see it.
        await saveEvidence(fresh, evidenceDir(expect.getState().currentTestName?.split(' > ').pop() ?? 'bundle-switch'), 'fresh')
        throw error
      } finally {
        await fresh.close()
      }
    },
    120_000,
  )

  it(
    "leads into the shop from dsh's Plugins page: from the shop's own bundle page, and from another bundle's",
    async context => {
      if (!gte(launchedDshVersion, '0.1.7-rc.1')) context.skip()
      expect(page).toBeDefined()
      const app = page!
      // A shelf the reader set up and walked away from: a search, a category
      // and the incompatible filter, none of them the default.
      const shop = await openShopPage(app)
      const search = shop.locator('input[type="search"]')
      const other = shop.locator('[data-shop-category-tab="other"]')
      const filter = shop.locator('[data-shop-hide-incompatible]')
      await search.fill('e2e')
      await other.click()
      await filter.click()
      expect(await filter.getAttribute('aria-checked')).toBe('true')
      // dsh's Plugins page, then the shop's own card on its Installed list.
      // A card opens from its title button, which dsh names `查看 <title>`
      // (`openDetail`, the same on 0.1.7-rc.2 and 0.2.0-rc.2), and these
      // packages declare no title, so it is their name.
      const ownBundle = 'dsh-plugin-shop'
      const shopCard = app.getByRole('button', {
        name: gte(launchedDshVersion, '0.4.0-alpha.1') ? ownBundle : `查看 ${ownBundle}`,
        exact: true,
      })
      if (gte(launchedDshVersion, '0.4.0-alpha.1')) {
        await openDshPluginsPage(app, app.locator('[data-shop-open-shop]'), launchedDshVersion, ownBundle)
      } else {
        await openDshPluginsPage(app, shopCard, launchedDshVersion)
        await shopCard.click({ timeout: 15_000 })
      }
      const openShop = app.locator('[data-shop-open-shop]')
      await openShop.waitFor({ state: 'visible', timeout: 15_000 })
      expect(await openShop.textContent()).toBe(zh.openShop)
      await openShop.click()
      await shop.locator('[data-shop-tab]').waitFor({ state: 'visible', timeout: 15_000 })
      // Open Plugin shop selects the page as the reader left it (design
      // 2026-10-16-shop-sidebar-page §7): all three are still set.
      expect(await search.inputValue()).toBe('e2e')
      expect(await other.getAttribute('aria-pressed')).toBe('true')
      expect(await filter.getAttribute('aria-checked')).toBe('true')
      // Another bundle the shelf lists: its page offers the shelf, and the
      // shelf opens on that plugin alone, its card expanded. The search is
      // replaced, and the category and the filter are cleared (design
      // 2026-10-16-shop-sidebar-page §7).
      const updateBundle = 'dsh-shop-e2e-update'
      const updateCard = app.getByRole('button', {
        name: gte(launchedDshVersion, '0.4.0-alpha.1') ? updateBundle : `查看 ${updateBundle}`,
        exact: true,
      })
      if (gte(launchedDshVersion, '0.4.0-alpha.1')) {
        await openDshPluginsPage(app, app.locator('[data-shop-view-in-shop]'), launchedDshVersion, updateBundle)
      } else {
        await openDshPluginsPage(app, updateCard, launchedDshVersion)
        await updateCard.click({ timeout: 15_000 })
      }
      const viewInShop = app.locator('[data-shop-view-in-shop]')
      await viewInShop.waitFor({ state: 'visible', timeout: 15_000 })
      expect(await viewInShop.textContent()).toBe(zh.viewInShop)
      await viewInShop.click()
      await shop.locator('[data-shop-tab]').waitFor({ state: 'visible', timeout: 15_000 })
      expect(await search.inputValue()).toBe('dsh-shop-e2e-update')
      expect(await shop.locator('[data-shop-category-all]').getAttribute('aria-pressed')).toBe('true')
      expect(await filter.getAttribute('aria-checked')).toBe('false')
      const card = shop.locator('[data-shop-entry="dsh-shop-e2e-update"]')
      await card.waitFor({ state: 'visible', timeout: 15_000 })
      expect(await shop.locator('[data-shop-entry]').count()).toBe(1)
      expect(await card.locator('button[aria-expanded]').getAttribute('aria-expanded')).toBe('true')
      // What the next case expects: an unfiltered shelf. The page's store
      // keeps the whole shelf, and View has already cleared the category and
      // the filter.
      await search.fill('')
    },
    // Above the named waits' sum, 335 s (each `openDshPluginsPage` counts
    // 90 s: its row, its settle and three presses of 重试), so a slow run
    // fails on the wait that ran out rather than on this.
    360_000,
  )

  it(
    'keeps every card inside the column after the window narrows',
    async () => {
      // The page's tab follows the window -- 1280px on a wide one, 662px at
      // 1024 -- and a card the browser skips (`content-visibility: auto` on
      // `.card`) keeps the size it last rendered at. Browsing at 1440 and
      // narrowing to 1024 once left every card 960px wide in the 662px
      // column, its right side clipped -- badges, version, chevron, size and
      // author (measured on dsh 0.2.1-rc.2, 0.2.0-rc.2 and 0.1.7-rc.2 on
      // 2026-10-22). Only a real layout shows it: jsdom lays nothing out.
      //
      // Since 2026-11-02 the wide shelf is a two-column grid, so a fixed
      // 1024 no longer narrows below a wide card: its single 662px column is
      // WIDER than a 634px wide-grid card, and the case would pass without
      // exercising anything. The narrow window is therefore derived from the
      // card's own measured width and from the chrome between window and tab,
      // the way `checkShelfLayout` derives its windows.
      expect(page).toBeDefined()
      const app = page!
      const shop = await openShopPage(app)
      await shop.locator('input[type="search"]').fill('')
      await shop.locator('[data-shop-category-all]').click()
      await shop.locator('[data-shop-entry]').first().waitFor({ state: 'visible', timeout: 15_000 })
      const tabWidth = (): Promise<number> => shop.evaluate(el => el.querySelector('[data-shop-tab]')?.getBoundingClientRect().width ?? Number.NaN)
      try {
        await app.setViewportSize({ width: 1024, height: 1000 })
        const chrome = 1024 - await tabWidth()
        expect(chrome, 'the window-to-tab chrome is not positive').toBeGreaterThan(96)
        // Wide first, tall enough that the shelf scrolls, so every card is
        // rendered once at the wide column on the way through.
        await app.setViewportSize({ width: 1680, height: 480 })
        // Every card renders once at the wide column: through the shelf a
        // frame at a time, then back to the top.
        await shop.evaluate(async el => {
          const frame = (): Promise<void> => new Promise(resolve => { requestAnimationFrame(() => { resolve() }) })
          for (let top = 0; top <= el.scrollHeight; top += 120) {
            el.scrollTop = top
            await frame()
            await frame()
          }
          el.scrollTop = 0
          await frame()
        })
        const wideCard = await shop.evaluate(el => el.querySelector('[data-shop-entry]')?.getBoundingClientRect().width ?? Number.NaN)
        expect(wideCard, 'no card to measure').toBeGreaterThan(300)
        // Then shorter than any card, so every card sits far outside the
        // viewport and the browser skips its contents. At 160px the grid's
        // three rows left the last one inside Chromium's proximity margin on
        // Ubuntu and the precondition failed there while Windows passed; at
        // 60px the whole shelf is past it.
        await app.setViewportSize({ width: 1680, height: 60 })
        // The case is about skipped cards, so it first finds some: a card
        // skipping its contents reports its header as not visible.
        const skipped = (): Promise<number> => shop.evaluate(el => [...el.querySelectorAll('[data-shop-entry] > button[aria-expanded]')]
          .filter(header => !header.checkVisibility({ contentVisibilityAuto: true })).length)
        await expect.poll(skipped, { timeout: 5_000, message: 'no card is skipped, so the kept width is not exercised' }).toBeGreaterThan(0)
        // Narrower than one wide card: a card that kept its wide width
        // overhangs the tab, which is the defect this case guards. The
        // first window is derived from the chrome measured at 1024, but dsh's
        // sidebar collapses at narrow windows, so the tab does not shrink by
        // the window's own delta; the loop measures the tab it actually got
        // and shrinks the window by whatever is still missing.
        let narrowWidth = Math.round(wideCard - 60 + chrome)
        let narrowTab = Number.POSITIVE_INFINITY
        for (let attempt = 0; attempt < 6 && narrowWidth > 320; attempt++) {
          await app.setViewportSize({ width: narrowWidth, height: 60 })
          narrowTab = await tabWidth()
          if (narrowTab < wideCard) break
          narrowWidth = Math.round(narrowWidth - (narrowTab - wideCard + 40))
        }
        // The case only means something if the tab is now NARROWER than one
        // wide card: without this a host whose chrome collapses could pass
        // without any card overhanging anything.
        expect(narrowTab, 'the narrow window is not narrower than one wide card').toBeLessThan(wideCard)
        // Settled: two reads two frames apart agree on every card's width.
        const overhang = (): Promise<string> => shop.evaluate(el => new Promise<string>(resolve => {
          const read = (): string => {
            const tab = el.querySelector('[data-shop-tab]')?.getBoundingClientRect()
            if (tab === undefined) return 'no tab'
            return [...el.querySelectorAll('[data-shop-entry]')]
              .map(card => ({ id: card.getAttribute('data-shop-entry'), over: Math.round(card.getBoundingClientRect().right - tab.right) }))
              .filter(card => card.over > 0)
              .map(card => `${String(card.id)} +${String(card.over)}px`)
              .join(', ')
          }
          const first = read()
          requestAnimationFrame(() => requestAnimationFrame(() => { resolve(read() === first ? first : 'unsettled') }))
        }))
        await expect.poll(overhang, { timeout: 5_000 }).not.toBe('unsettled')
        expect(await overhang(), 'cards wider than the tab').toBe('')
      } finally {
        await app.setViewportSize({ width: 1680, height: 1000 })
      }
    },
    60_000,
  )

  it(
    'a hot swap of the shop with its page showing leaves the page showing and offers the restart',
    async () => {
      // Last in the file: it rewrites the installed shop, and nothing after
      // it may read the copy it leaves.
      expect(page).toBeDefined()
      const app = page!
      const shop = await openShopPage(app)
      // The showing page's version answer is in, and names no waiting update.
      // A call still out would read the manifest rewritten below, because the
      // host asks npm before it reads the profile's copy, and put the panel on
      // the old instance's page with no swap at all: the Plugins page case
      // ends on a page it has just mounted (measured 2026-10-17 on 0.1.7-rc.2
      // and 0.2.0-rc.2). From here, only a page mounted after the swap can
      // show the panel.
      await shop.locator('[data-shop-version]').waitFor({ state: 'visible', timeout: 30_000 })
      expect(await shop.locator('[data-shop-self-update-done]').count()).toBe(0)
      const installed = realpathSync(join(tmpHome, 'profiles', 'web', 'node_modules', 'dsh-plugin-shop'))
      // The profile's own copy, never the package under test: its realpath
      // must sit outside the source tree, or the writes below would land there.
      expect(installed.startsWith(fileURLToPath(new URL('../../', import.meta.url)))).toBe(false)
      // What a self-update leaves on disk: a newer manifest and a new client.
      // Each file is replaced, never edited in place, since it can be a hard
      // link into pnpm's content-addressed store. On Windows a refused rename
      // is tried again a moment later: dsh's HMR polls and serves
      // `lib/client.js`, and Windows refuses a rename over a file that another
      // process or a scanner holds open (graceful-fs retries for the same
      // reason).
      const replace = async (file: string, text: string): Promise<void> => {
        writeFileSync(`${file}.e2e-swap`, text)
        for (let attempt = 1; ; attempt += 1) {
          try {
            renameSync(`${file}.e2e-swap`, file)
            return
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code ?? ''
            if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(code) || attempt >= 20) throw error
            await new Promise(resolve => { setTimeout(resolve, 50) })
          }
        }
      }
      const manifestPath = join(installed, 'package.json')
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
      const client = join(installed, 'lib', 'client.js')
      // Taken before the rewrite, so neither can be missed: the showing
      // page's own root, which the swap must be seen to take away, and the
      // swap's own witness, dsh fetching the new bundle. All three harnesses
      // fetch it as `/plugins/??dsh-plugin-shop/client.js&rev=<rev>`, once per
      // swap (read 2026-10-17).
      const before = await shop.elementHandle()
      try {
        const fetched = app.waitForRequest(
          request => request.url().includes('dsh-plugin-shop/') && request.url().includes('client.js'),
          { timeout: 45_000 },
        )
        // A rename below that throws must not leave this to reject unheard.
        void fetched.catch(() => {})
        await replace(manifestPath, `${JSON.stringify({ ...manifest, version: '99.0.0' }, null, 2)}\n`)
        await replace(client, `${readFileSync(client, 'utf8')}\n// e2e hot swap\n`)
        // dsh's client HMR swaps the shop's client: it fetches the new bundle,
        // the page leaves with the old instance, and the new one brings it
        // back once its first version answer says an update waits for a
        // restart (design 2026-10-16-shop-sidebar-page §6, rule 1, where the
        // page was measured leaving on all three harnesses). The fetch
        // witnesses the swap, and the old root's detach proves the panel
        // below belongs to a page mounted after it; the guard above removes
        // the cause measured.
        await fetched
        await app.waitForFunction(node => !node.isConnected, before, { timeout: 45_000 })
      } finally {
        await before.dispose()
      }
      await shop.locator('[data-shop-self-update-done]').waitFor({ state: 'visible', timeout: 45_000 })
      expect(await app.getByRole('button', { name: '插件商店', exact: true }).getAttribute('aria-current')).toBe('page')
      // The offer the host allows on this platform, read the way
      // `expectRestartOffer` reads a card's: on Windows the refusal's notice
      // in the panel and no Restart anywhere, elsewhere the version row's
      // Restart and no refusal anywhere.
      if (process.platform === 'win32') {
        const blocked = shop.locator('[data-shop-self-update-done] [data-shop-restart-disabled]')
        await blocked.waitFor({ state: 'visible', timeout: 10_000 })
        expect(await blocked.textContent()).toBe(zh.restartBlockedWindowsNotice)
        expect(await shop.locator('[data-shop-restart]').count()).toBe(0)
      } else {
        await shop.locator('[data-shop-version] ~ [data-shop-restart]').waitFor({ state: 'visible', timeout: 10_000 })
        expect(await shop.locator('[data-shop-restart-disabled]').count()).toBe(0)
      }
    },
    // Above the named waits' sum, 225 s, so a slow run fails on the wait that
    // ran out rather than on this.
    240_000,
  )
})
