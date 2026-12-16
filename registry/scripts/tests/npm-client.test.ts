import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { applyAxisReport, MAX_EVICTIONS_PER_RUN, MAX_PINNED_PER_KEYWORD, type PublisherState } from '../src/publisher-state.ts'
import { accountForDepartures, BIN_MAX_COUNT, BIN_NAME_MAX_LENGTH, binNamesOf, declaresInstallScripts, type Cell, cellKey, cellQuery, COMPATIBILITY_PROFILES_MAX_COUNT, COMPATIBILITY_RANGE_MAX_LENGTH, CoverageCheckError, DEPENDENCIES_MAX_COUNT, dependencyCountOf, DSH_PEER_RANGE_MAX_LENGTH, dshPeersOf, enginesDshOf, FetchTimeoutError, fetchCandidate, fetchCandidates, HARVEST_CONCURRENCY, HARVEST_KEYWORDS, keywordQuery, keywordsOf, KEYWORD_MAX_LENGTH, KEYWORDS_MAX_COUNT, maintainersOf, MAINTAINERS_MAX_COUNT, MAX_PACKUMENT_BYTES, MAX_SEARCH_BODY_BYTES, MAX_SEARCH_FROM, MAX_SEARCH_SHORTFALL, MAX_UNREACHABLE_RESIDUAL, MIN_UNREACHABLE_RECOVERY, describePublisherAxis, describeShortfall, parseKeywordShortfall, parsePublisherAxisReport, type KeywordShortfall, PARTITION_KEYWORDS, partitionKeyword, PEER_NAME_MAX_LENGTH, PEERS_MAX_COUNT, PROFILE_NAME_MAX_LENGTH, type PublisherAxisReport, PUBLISHER_PROBE_BUDGET_DEFAULT, readDeparture, SEARCH_WINDOW, searchByKeywords, toCandidate, withTimeout } from '../src/npm-client.ts'
import { ENTRY_PAYLOAD_MAX_BYTES, entryPayloadBytes } from '../src/gate.ts'
import { iconDetail, shownPath } from '../src/icon-declaration.ts'
import { MAX_TARBALL_BYTES } from '../src/github-client.ts'
import { headersThenBodyError, headersThenSlowBody, headersThenStalledBody } from './stalling-fetch.ts'
import { describeFeedCoverage, FEED_MAX_CONFIRMATIONS, FEED_MAX_DISAGREEMENTS, FEED_VERIFY_OWNERS, NO_FEED, type FeedCoverage, type FeedInput, type FeedRead } from '../src/feed-state.ts'
import type { Candidate } from '../src/types.ts'

describe('HARVEST_KEYWORDS', () => {
  it('leads with the ecosystem keyword and adds the harness keyword, neither branded', () => {
    expect(HARVEST_KEYWORDS).toEqual(['dsh-plugin', 'deepseek-harness'])
  })
})

describe('toCandidate', () => {
  const packument = {
    name: 'dsh-hello-plugin',
    'dist-tags': { latest: '1.2.0' },
    time: { '1.2.0': '2026-08-01T12:00:00.000Z' },
    versions: {
      '1.2.0': {
        dist: { integrity: 'sha512-hello' },
        license: 'MIT',
        repository: { url: 'git+https://github.com/you/hello-plugin.git' },
        description: 'Says hello.',
        dsh: {
          bundle: { patch: './cordis.patch.yml' },
          catalog: { category: 'tool', summary: { en: 'x', zh: 'y' }, capabilities: [] },
        },
      },
    },
  }

  it('reads an empty deprecated string as NOT deprecated, which is how npm spells un-deprecate', () => {
    // `npm deprecate <pkg> ""` is the documented way to undo a deprecation
    // and it leaves the key in place with an empty value. Reading "the key
    // exists" published "Marked deprecated on npm." for a package whose
    // author had explicitly withdrawn that.
    const undeprecated = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], deprecated: '' } },
    }
    expect(toCandidate(undeprecated)?.deprecated).toBe(false)
    const blank = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], deprecated: '   ' } },
    }
    expect(blank && toCandidate(blank)?.deprecated).toBe(false)
  })

  it('still reads a real deprecation message, and a bare boolean', () => {
    const withMessage = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], deprecated: 'use dsh-hello-2 instead' } },
    }
    expect(toCandidate(withMessage)?.deprecated).toBe(true)
    // Some manifests carry `true` rather than a message; refusing to read it
    // would list a deprecated package.
    const withBoolean = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], deprecated: true } },
    }
    expect(toCandidate(withBoolean)?.deprecated).toBe(true)
  })

  it('reads the legacy license object and licenses array npm still serves', () => {
    const legacyObject = {
      ...packument,
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], license: { type: 'MIT', url: 'http://example.test/LICENSE' } },
      },
    }
    expect(toCandidate(legacyObject)?.license).toBe('MIT')
    const legacyArray = {
      ...packument,
      versions: {
        '1.2.0': {
          ...packument.versions['1.2.0'],
          license: undefined,
          licenses: [{ type: 'Apache-2.0', url: 'http://example.test/LICENSE' }],
        },
      },
    }
    expect(toCandidate(legacyArray)?.license).toBe('Apache-2.0')
    const legacyStringArray = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], license: undefined, licenses: ['ISC'] } },
    }
    expect(toCandidate(legacyStringArray)?.license).toBe('ISC')
  })

  it('reports no license only when nothing declares one', () => {
    const none = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], license: undefined } },
    }
    expect(toCandidate(none)?.license).toBeNull()
    const empty = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], license: '  ' } },
    }
    expect(toCandidate(empty)?.license).toBeNull()
    const objectWithoutType = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], license: { url: 'http://example.test/L' } } },
    }
    expect(toCandidate(objectWithoutType)?.license).toBeNull()
  })

  it('never takes the publisher from the unverified author field', () => {
    // `author` is free text the publisher writes, and a clone inherits it
    // verbatim: `dsh-agent-squad`, published by the account `shenzhsjtu`,
    // carries the name and email of the author of the package it copied.
    // Presenting that as the publisher would print the original author's name
    // on the clone — the exact opposite of what the row is for.
    const withAuthor = {
      ...packument,
      maintainers: [{ name: 'realauthor' }],
      versions: {
        '1.2.0': {
          ...packument.versions['1.2.0'],
          _npmUser: { name: 'realauthor', email: 'real@example.com' },
          author: { name: 'Someone Else', email: 'someone@else.test' },
        },
      },
    }
    expect(toCandidate(withAuthor)?.publisher).toBe('realauthor')
  })

  it('carries no publisher when there is no maintainer account to name', () => {
    // With no maintainers there is nothing corroborating `_npmUser`, and an
    // uncorroborated value can be the CI robot. No answer beats a wrong one.
    const orphan = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], _npmUser: { name: 'GitHub Actions' } } },
    }
    expect(toCandidate(orphan)?.publisher).toBeUndefined()
  })

  it('falls back to the owning account when the publish came from CI', () => {
    // Measured on 250 live npm entries: 30 of them report `_npmUser` as the
    // literal robot identity "GitHub Actions" — the trusted-publisher path a
    // well-run project uses. Showing that would name no one, and it would
    // read WORSE for the original than for a clone: `@nanmicoder/dsh-agent-
    // teams` publishes from CI while the clone `dsh-agent-squad` was pushed
    // by hand, so the clone would be the one showing a human account. A
    // `_npmUser` that is not among the maintainers is not an identity.
    const ci = {
      ...packument,
      maintainers: [{ name: 'realauthor' }, { name: 'second' }],
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], _npmUser: { name: 'GitHub Actions' } },
      },
    }
    expect(toCandidate(ci)?.publisher).toBe('realauthor')
  })

  it('prefers the publishing account when it IS one of the maintainers', () => {
    // 220 of those 250 publish under their own account; that account is both
    // the owner and the one npm recorded for this version, so it is the
    // strongest single answer even when the package has several maintainers.
    const own = {
      ...packument,
      maintainers: [{ name: 'first' }, { name: 'realauthor' }],
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], _npmUser: { name: 'realauthor' } },
      },
    }
    expect(toCandidate(own)?.publisher).toBe('realauthor')
  })

  it('carries no publisher when npm records no account at all', () => {
    // Older packages predate `_npmUser`; the field stays absent rather than
    // falling back to the unverified `author`.
    expect(toCandidate(packument)?.publisher).toBeUndefined()
  })

  it('never carries the publisher email into the candidate', () => {
    const withUser = {
      ...packument,
      maintainers: [{ name: 'realauthor', email: 'real@example.com' }],
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], _npmUser: { name: 'realauthor', email: 'real@example.com' } },
      },
    }
    // npm publishes the address; our artifact has no use for it and must not
    // republish it. The publisher IS resolved here, so the assertion bites.
    expect(toCandidate(withUser)?.publisher).toBe('realauthor')
    expect(JSON.stringify(toCandidate(withUser))).not.toContain('real@example.com')
  })

  it('reads the latest version', () => {
    expect(toCandidate(packument)?.version).toBe('1.2.0')
  })

  it('projects the npm description onto the candidate', () => {
    expect(toCandidate(packument)?.description).toBe('Says hello.')
  })

  it('reports a missing description as null, not undefined', () => {
    const noDescription = {
      ...packument,
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], description: undefined },
      },
    }
    expect(toCandidate(noDescription)?.description).toBeNull()
  })

  it('normalizes a git repository url to https', () => {
    expect(toCandidate(packument)?.repository).toBe('https://github.com/you/hello-plugin')
  })

  it('reads the publication time of that version', () => {
    expect(toCandidate(packument)?.publishedAt).toBe('2026-08-01T12:00:00.000Z')
  })

  it('reports the presence of dsh.bundle', () => {
    expect(toCandidate(packument)?.hasBundle).toBe(true)
  })

  it('carries dsh.catalog through unvalidated', () => {
    expect(toCandidate(packument)?.catalog).toMatchObject({ category: 'tool' })
  })

  it('marks a deprecated version', () => {
    const deprecated = {
      ...packument,
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], deprecated: 'do not use' },
      },
    }
    expect(toCandidate(deprecated)?.deprecated).toBe(true)
  })

  it('returns null when the latest tag names a missing version', () => {
    expect(toCandidate({ ...packument, 'dist-tags': { latest: '9.9.9' } })).toBeNull()
  })

  it('returns null for a packument with no name', () => {
    expect(toCandidate({ 'dist-tags': { latest: '1.0.0' } })).toBeNull()
  })

  it('extracts keywords from the manifest', () => {
    const doc = {
      ...packument,
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], keywords: ['dsh-plugin', 'files', 'git'] },
      },
    }
    const candidate = toCandidate(doc)
    expect(candidate?.keywords).toEqual(['dsh-plugin', 'files', 'git'])
  })

  it('uses an empty keyword list when the manifest has none', () => {
    const candidate = toCandidate(packument)
    expect(candidate?.keywords).toEqual([])
  })

  it('keeps only string keywords', () => {
    const doc = {
      ...packument,
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], keywords: ['ok', 42, null, 'also-ok'] },
      },
    }
    const candidate = toCandidate(doc)
    expect(candidate?.keywords).toEqual(['ok', 'also-ok'])
  })

  it('keeps the names of the peer dependencies, dropping the ranges', () => {
    // Shape copied from dsh-timeline@0.1.4, the package whose peer on
    // @deepseek-ai/dsh-client-store broke a user's harness: every range there
    // is "*", which is why ranges are not recorded. Declared out of
    // alphabetical order (react first) so this assertion cannot pass against
    // an implementation that sorts peers instead of preserving manifest order.
    const withPeers = {
      ...packument,
      versions: {
        '1.2.0': {
          ...packument.versions['1.2.0'],
          peerDependencies: {
            react: '^18.2.0',
            '@deepseek-ai/cordis': '*',
            '@deepseek-ai/dsh-client-store': '*',
          },
        },
      },
    }
    expect(toCandidate(withPeers)?.peers).toEqual([
      'react',
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh-client-store',
    ])
  })

  it('reads no peers when the manifest declares none', () => {
    expect(toCandidate(packument)?.peers).toEqual([])
  })

  it('reads dist.unpackedSize as the entry size', () => {
    // The figure npm computed at publish time. Measured 2026-09-07, all 250
    // live `dsh-plugin` packages carry one, so this is the ordinary path.
    const sized = {
      ...packument,
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], dist: { integrity: 'sha512-hello', unpackedSize: 847407 } },
      },
    }
    expect(toCandidate(sized)?.unpackedSize).toBe(847407)
  })

  it('carries no size when the packument records none', () => {
    // npm has recorded unpackedSize since npm 5.6 (2017); a version published
    // before that has none. Absent stays absent — a 0 would tell every reader
    // the package is empty.
    expect(toCandidate(packument)?.unpackedSize).toBeUndefined()
    expect('unpackedSize' in (toCandidate(packument) ?? {})).toBe(false)
  })

  it('drops an unpackedSize that is not a safe non-negative integer, and keeps the listing', () => {
    // Hostile or broken npm metadata. Each of these would reach a published
    // artifact and then a size label on the shelf: a string renders as
    // "NaN kB" or worse, a negative as "-1.0 kB", a fraction as a size no
    // package can have, and a value past 2^53 cannot round-trip through JSON.
    // The size is a decoration, so a bad one costs the size and NOT the
    // listing — every case below still yields a candidate.
    for (const bad of ['847407', -1, 1.5, Number.MAX_SAFE_INTEGER + 2, null, {}, [], true]) {
      const hostile = {
        ...packument,
        versions: {
          '1.2.0': { ...packument.versions['1.2.0'], dist: { integrity: 'sha512-hello', unpackedSize: bad } },
        },
      }
      const candidate = toCandidate(hostile)
      expect(candidate, `${JSON.stringify(bad)} took the whole candidate down`).not.toBeNull()
      expect(candidate?.unpackedSize, `${JSON.stringify(bad)} reached the candidate`).toBeUndefined()
      // The rest of the manifest is unaffected: the size is read beside
      // `integrity`, and a bad one must not cost the entry its hash.
      expect(candidate?.integrity).toBe('sha512-hello')
    }
    // Zero is a legal answer and NOT dropped: npm really does report 0 for an
    // empty tarball, and that is a fact about the package worth showing.
    const empty = {
      ...packument,
      versions: {
        '1.2.0': { ...packument.versions['1.2.0'], dist: { integrity: 'sha512-hello', unpackedSize: 0 } },
      },
    }
    expect(toCandidate(empty)?.unpackedSize).toBe(0)
  })

  it('reads no peers when peerDependencies is not an object', () => {
    const hostile = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], peerDependencies: 'everything' } },
    }
    expect(toCandidate(hostile)?.peers).toEqual([])
  })

  it('reads no peers when peerDependencies is an array, not a plain object', () => {
    // Object.keys on an array yields index strings ('0', '1', ...) rather than
    // throwing, so without this guard those indices would be recorded as peer
    // names and later reported to a user as peers the harness does not provide
    // — a false accusation manufactured from hostile input. An array is refused
    // outright rather than read.
    const hostileArray = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], peerDependencies: ['react', 'vue'] } },
    }
    expect(toCandidate(hostileArray)?.peers).toEqual([])
  })

  it('reads no peers when peerDependencies is null', () => {
    // typeof null === 'object' in JS, which is exactly why the guard checks
    // `!== null` before checking `typeof === 'object'`. Without that clause,
    // Object.keys(null) throws TypeError, uncaught by fetchCandidate or the
    // batch in fetchCandidates — one package publishing this legal JSON would
    // take down the whole harvest instead of becoming one fetch-failed entry.
    const hostileNull = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], peerDependencies: null } },
    }
    expect(toCandidate(hostileNull)?.peers).toEqual([])
  })

  it('caps the number of recorded peers, dropping the rest rather than rejecting the package', () => {
    // peerDependencies keys are hostile npm input with no size limit of
    // their own; a manifest declaring far more than any real dependency
    // list needs must not inflate the published catalog or hand every
    // reader's host that many resolutions to attempt on each catalog load.
    const many = Object.fromEntries(
      Array.from({ length: PEERS_MAX_COUNT + 50 }, (_, i) => [`peer-${i}`, '*']),
    )
    const hostile = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], peerDependencies: many } },
    }
    const candidate = toCandidate(hostile)
    expect(candidate?.peers).toHaveLength(PEERS_MAX_COUNT)
    expect(candidate?.peers).toEqual(Object.keys(many).slice(0, PEERS_MAX_COUNT))
  })

  it('drops a peer name past the length bound, the way it drops the count tail', () => {
    // Every recorded peer name reaches every reader's plugins.json verbatim,
    // and a `peerDependencies` key carries no bound of its own. The documented
    // policy for this field is "the excess is dropped, never rejected" — an
    // oversized manifest costs the author the tail, not the listing.
    const result = toCandidate({
      ...packument,
      versions: {
        '1.2.0': {
          ...packument.versions['1.2.0'],
          peerDependencies: { ok: '*', ['x'.repeat(215)]: '*' },
        },
      },
    })
    expect(result?.peers).toEqual(['ok'])
  })

  it('keeps a peer name of exactly the bound, and no longer keeps the 214 npm allows', () => {
    // This pinned 214 on the rationale that 214 is npm's OWN name limit, so a
    // name of exactly that length is legal, publishable, and must survive the
    // filter. That rationale is retired, deliberately. The bound was never a
    // grammar check — a `peerDependencies` key is an arbitrary JSON key and
    // this filter only ever measured its length — and 200 names of 214 make
    // this one field 45,239 serialized bytes, 3.68x gate.ts's byte budget for
    // an ENTIRE entry. Measured against the published catalog on 2026-09-04,
    // the longest peer name any of 9,422 entries declares is 50 characters.
    // So the cap is a measured 128, 2.56x that, and a peer name of 129 to 214
    // characters — legal on npm, never yet observed — is now DROPPED. The
    // author loses the tail of one list, silently, by this field's own
    // documented policy; never the listing.
    //
    // The literals are written out rather than derived from
    // PEER_NAME_MAX_LENGTH, or the fixture would move with the constant and
    // pin nothing. Two off-by-one mutations are what it exists for: `<=` to
    // `<`, and 128 to 127.
    const kept = 'p'.repeat(128)
    const dropped = 'q'.repeat(214)
    const result = toCandidate({
      ...packument,
      versions: {
        '1.2.0': {
          ...packument.versions['1.2.0'],
          peerDependencies: { [kept]: '*', [dropped]: '*' },
        },
      },
    })
    expect(PEER_NAME_MAX_LENGTH).toBe(128)
    expect(result?.peers).toEqual([kept])
  })

  it('drops an empty peer name, which is no package at all', () => {
    // JSON permits "" as a key. It is not a resolvable package, and recording
    // it hands every reader's host a blank requirement to render and resolve.
    const result = toCandidate({
      ...packument,
      versions: {
        '1.2.0': {
          ...packument.versions['1.2.0'],
          peerDependencies: { '': '*', ok: '*' },
        },
      },
    })
    expect(result?.peers).toEqual(['ok'])
  })

  /** The fixture packument with its latest manifest's peer fields replaced. */
  const withPeerFields = (peerDependencies: unknown, peerDependenciesMeta?: unknown): unknown => ({
    ...packument,
    versions: {
      '1.2.0': {
        ...packument.versions['1.2.0'],
        peerDependencies,
        ...(peerDependenciesMeta === undefined ? {} : { peerDependenciesMeta }),
      },
    },
  })

  it('leaves out a peer its author marked optional, and keeps the required ones in order', () => {
    // An optional peer is by definition one the environment need NOT provide,
    // so recording it as a requirement badges a working plugin incompatible.
    // That is what the catalog did: measured 2026-09-24 against the live
    // catalog (11,864 entries, built 2026-09-23), 465 of the 1,493 entries
    // badged incompatible named a peer their author had marked optional, and
    // 381 were badged on optional peers alone. The optional one sits in the
    // MIDDLE, so the survivors keeping manifest order is asserted, not assumed.
    const candidate = toCandidate(withPeerFields(
      { react: '^18.2.0', '@deepseek-ai/cordis': '*', '@deepseek-ai/dsh-client-store': '*' },
      { '@deepseek-ai/cordis': { optional: true } },
    ))
    expect(candidate?.peers).toEqual(['react', '@deepseek-ai/dsh-client-store'])
  })

  it('records no peers for a package that marks every peer optional', () => {
    // The shape dsh-plugin-shop 0.8.3 itself publishes: five peers, all five
    // optional — every one of them something the package runs without.
    const shopPeers = [
      '@deepseek-ai/cordis',
      '@deepseek-ai/cordis-plugin-include',
      '@deepseek-ai/dsh-app-boot',
      '@deepseek-ai/dsh-home-paths',
      '@deepseek-ai/dsh-typert-protocol',
    ]
    const candidate = toCandidate(withPeerFields(
      Object.fromEntries(shopPeers.map(name => [name, '*'])),
      Object.fromEntries(shopPeers.map(name => [name, { optional: true }])),
    ))
    expect(candidate?.peers).toEqual([])
  })

  it('reads a malformed peerDependenciesMeta as marking nothing optional', () => {
    // The requirement is declared in peerDependencies; only an exact,
    // well-formed `optional: true` withdraws it. A qualifier we cannot read is
    // not a withdrawal, so a malformed meta must never cost a required peer —
    // whatever the author meant by `optional: "true"`, we do not guess it.
    for (const meta of [
      'react', 42, true, null, ['react'],
      { react: true }, { react: null }, { react: 'optional' }, { react: [{ optional: true }] },
      { react: {} }, { react: { optional: false } }, { react: { optional: 'true' } },
      { react: { optional: 1 } }, { react: { optional: null } },
    ]) {
      expect(toCandidate(withPeerFields({ react: '*', vue: '*' }, meta))?.peers, JSON.stringify(meta))
        .toEqual(['react', 'vue'])
    }
    // An array meta is refused outright rather than read. `Object.hasOwn(['x'],
    // '0')` is true, so a peer whose name looks like an index would otherwise be
    // looked up in it — and withdrawn by an array element.
    expect(toCandidate(withPeerFields({ 0: '*' }, [{ optional: true }]))?.peers).toEqual(['0'])
  })

  it('asks only the meta’s OWN keys, so a name Object.prototype also answers to is judged on what the author wrote', () => {
    // `constructor` is a legal npm name, and an index read on a plain object
    // answers for Object.prototype. Undeclared in the meta it stays required;
    // declared optional there it is withdrawn like any other name.
    expect(toCandidate(withPeerFields({ constructor: '*', react: '*' }, { react: { optional: true } }))?.peers)
      .toEqual(['constructor'])
    expect(toCandidate(withPeerFields({ constructor: '*', react: '*' }, { constructor: { optional: true } }))?.peers)
      .toEqual(['react'])
    // An INHERITED answer is not the author's, at either level. JSON.parse
    // cannot build an object with a prototype, so no packument reaches this —
    // the realistic input is the pair above — and these pin the rule itself
    // for any caller that is not handing over parsed JSON.
    expect(toCandidate(withPeerFields({ react: '*' }, Object.create({ react: { optional: true } })))?.peers)
      .toEqual(['react'])
    expect(toCandidate(withPeerFields({ react: '*' }, { react: Object.create({ optional: true }) }))?.peers)
      .toEqual(['react'])
  })

  it('never records a name that appears only in peerDependenciesMeta', () => {
    // The meta qualifies peers declared elsewhere and declares none itself: a
    // reader iterating the meta's keys would invent `vue` as a requirement.
    expect(toCandidate(withPeerFields({ react: '*' }, { vue: { optional: false } }))?.peers).toEqual(['react'])
  })

  it('drops optional peers BEFORE the count cap, so none of them takes a required peer’s slot', () => {
    // PEERS_MAX_COUNT + 2 declared, the first two optional. Filtered first,
    // the PEERS_MAX_COUNT required names fill the cap exactly. Capped first,
    // the two optional names would take two of the slots and then be filtered
    // out, recording PEERS_MAX_COUNT - 2 — two requirements lost to names that
    // are not requirements at all. None of the names is integer-like, so the
    // object keeps them in exactly the order they are listed here.
    const required = Array.from({ length: PEERS_MAX_COUNT }, (_, i) => `required-${i}`)
    const declared = Object.fromEntries(['optional-a', 'optional-b', ...required].map(name => [name, '*']))
    expect(Object.keys(declared)).toHaveLength(PEERS_MAX_COUNT + 2)
    const candidate = toCandidate(withPeerFields(declared, {
      'optional-a': { optional: true },
      'optional-b': { optional: true },
    }))
    expect(candidate?.peers).toHaveLength(PEERS_MAX_COUNT)
    expect(candidate?.peers).toEqual(required)
  })

  /** The fixture packument with `dsh.compatibility` set on its latest manifest. */
  const withCompatibility = (compatibility: unknown): unknown => ({
    ...packument,
    versions: {
      '1.2.0': {
        ...packument.versions['1.2.0'],
        dsh: { ...packument.versions['1.2.0'].dsh, compatibility },
      },
    },
  })

  it('records a well-formed dsh.compatibility verbatim', () => {
    // @xmanrui/dsh-im@4.19.2's own declaration: an exact list of the harness
    // versions it supports, which nothing here read until 2026-09-24. The
    // range is copied, never parsed — whether it is satisfied is a question
    // about the reader's installation, answered on the reader's machine.
    const declared = {
      dsh: '0.1.2-alpha.4 || 0.1.2-alpha.5 || 0.1.2-rc.1 || 0.1.3-alpha.1 || 0.1.5-alpha.1',
      profiles: ['web'],
    }
    expect(toCandidate(withCompatibility(declared))?.compatibility).toEqual(declared)
  })

  it('keeps the half that is well formed and drops the half that is not', () => {
    // A malformed half must not cost the other: the author told us something
    // usable, and exactly that much is published.
    expect(toCandidate(withCompatibility({ dsh: '0.1.5', profiles: 'web' }))?.compatibility).toEqual({ dsh: '0.1.5' })
    expect(toCandidate(withCompatibility({ dsh: 5, profiles: ['web'] }))?.compatibility).toEqual({ profiles: ['web'] })
  })

  it('omits the field entirely when nothing in it survives', () => {
    // Absent, not `{}`: an empty object in the artifact reads as a declaration
    // the author did not make. `undefined` is the package that declares none,
    // the common case.
    for (const value of [undefined, null, 'web', 42, [], ['web'], {}, { dsh: 42, profiles: [7] }, { dsh: '', profiles: [] }]) {
      const candidate = toCandidate(withCompatibility(value))
      expect(candidate, JSON.stringify(value)).not.toBeNull()
      expect(candidate !== null && 'compatibility' in candidate, JSON.stringify(value)).toBe(false)
    }
    // A `dsh` that is not an object carries no declaration either, and costs
    // nothing else: the listing's own fields are read as before.
    const oddDsh = {
      ...packument,
      versions: { '1.2.0': { ...packument.versions['1.2.0'], dsh: 'compatible with everything' } },
    }
    expect(toCandidate(oddDsh)?.compatibility).toBeUndefined()
    expect(toCandidate(oddDsh)?.version).toBe('1.2.0')
  })

  it('keeps each profile name that is a non-empty string, in the author’s order', () => {
    expect(toCandidate(withCompatibility({ profiles: ['web', 7, null, '', { name: 'x' }, 'tui'] }))?.compatibility)
      .toEqual({ profiles: ['web', 'tui'] })
  })

  it('bounds the range string and each profile name, dropping what is past them', () => {
    // Dropped, not rejected — the same policy as every decoration the harvest
    // bounds: an oversized declaration costs the author that value, never the
    // listing. The literals are written out rather than derived from the
    // constants, so the fixture cannot move with the bound it pins: `<=` to
    // `<` and 256 to 255 are the mutations it exists for.
    const keptRange = 'x'.repeat(256)
    const keptProfile = 'p'.repeat(64)
    expect(toCandidate(withCompatibility({ dsh: keptRange, profiles: [keptProfile] }))?.compatibility)
      .toEqual({ dsh: keptRange, profiles: [keptProfile] })
    expect(toCandidate(withCompatibility({ dsh: 'x'.repeat(257), profiles: ['web', 'q'.repeat(65)] }))?.compatibility)
      .toEqual({ profiles: ['web'] })
  })

  it('bounds how many profiles it records, keeping the first', () => {
    const many = Array.from({ length: COMPATIBILITY_PROFILES_MAX_COUNT + 5 }, (_, i) => `profile-${i}`)
    expect(toCandidate(withCompatibility({ profiles: many }))?.compatibility)
      .toEqual({ profiles: many.slice(0, COMPATIBILITY_PROFILES_MAX_COUNT) })
  })

  it('projects a packument that is not an object shape to no candidate, rather than throwing', () => {
    // `null` is legal JSON, so a 200 whose whole body is those four bytes
    // parses cleanly and reaches here — and every property read below the
    // cast throws a TypeError on it. github-client's twin projection took
    // this guard on this branch after a real public repository served exactly
    // that; the npm twin never got it. A throw here is not a rejection: it
    // escapes fetchCandidate (whose catches wrap the transport and the JSON
    // parse, not the projection), rejects fetchCandidates' Promise.all, and
    // neither build.ts nor classify.ts has an outer catch — one hostile
    // packument out of thousands would take the daily catalog down.
    for (const body of [null, undefined, 'a string', 42, true, ['an', 'array']]) {
      expect(toCandidate(body)).toBe(null)
    }
  })

  it('projects a null version entry to no candidate, rather than throwing', () => {
    // The second instance of the same input class, inside this same function:
    // `versions['1.2.0']: null` passes the `!== undefined` check the manifest
    // guard used to be, and `manifest.dist?.integrity` then throws on it. A
    // version entry that is not an object carries no manifest, so it names no
    // usable latest version — the same answer as a missing one, and the same
    // author-readable `fetch-failed` row rather than an aborted harvest.
    for (const entry of [null, 'not a manifest', 42, ['an', 'array']]) {
      expect(toCandidate({ ...packument, versions: { '1.2.0': entry } })).toBe(null)
    }
  })
})

describe('toCandidate and the icon declaration (design 2026-10-23-shop-plugin-icons §4)', () => {
  const tarball = 'https://registry.npmjs.org/dsh-iconic/-/dsh-iconic-1.0.0.tgz'
  /** A packument whose latest version carries `manifest` beside the dist npm always writes. */
  const withManifest = (manifest: Record<string, unknown>, dist: Record<string, unknown> = { integrity: 'sha512-iconic', tarball }) => ({
    name: 'dsh-iconic',
    'dist-tags': { latest: '1.0.0' },
    time: { '1.0.0': '2026-10-23T00:00:00.000Z' },
    versions: { '1.0.0': { dist, license: 'MIT', ...manifest } },
  })

  it('records the declaration of the latest version, and the tarball its bytes are read from', () => {
    const candidate = toCandidate(withManifest({ icon: './icon.svg' }))
    expect(candidate?.icon).toEqual({ kind: 'declared', declaration: { source: 'icon', path: 'icon.svg', mediaType: 'image/svg+xml' } })
    // Kept beside a declaration and nowhere else: the icon step downloads the
    // listed version's own tarball, and npm gives its URL only here.
    expect(candidate?.distTarball).toBe(tarball)
  })

  it('records no icon and no tarball, and no key for either, for a version that declares none', () => {
    // `dist.tarball` is on every version, so a tarball kept for all of them
    // would put a URL on every candidate for the sake of the few that declare
    // an icon.
    const candidate = toCandidate(withManifest({}))
    expect(candidate).not.toBeNull()
    expect(candidate !== null && 'icon' in candidate).toBe(false)
    expect(candidate !== null && 'distTarball' in candidate).toBe(false)
  })

  it('reads the ./icon export when the manifest has no icon field, as dsh 0.2.1 does', () => {
    const candidate = toCandidate(withManifest({ exports: { './icon': './assets/logo.png' } }))
    expect(candidate?.icon).toEqual({ kind: 'declared', declaration: { source: 'export', path: 'assets/logo.png', mediaType: 'image/png' } })
    expect(candidate?.distTarball).toBe(tarball)
  })

  it('reads the icon field through the manifest\'s exports, which decide whether dsh sees the field at all', () => {
    // dsh finds package.json through `exports`: a map that does not expose
    // `./package.json` leaves the field unread, and the author is told why.
    const hidden = toCandidate(withManifest({ icon: './icon.svg', exports: { '.': './index.js' } }))
    expect(hidden?.icon).toEqual({ kind: 'refused', detail: iconDetail.fieldUnreachable() })
    const exposed = toCandidate(withManifest({ icon: './icon.svg', exports: { '.': './index.js', './package.json': './package.json' } }))
    expect(exposed?.icon).toMatchObject({ kind: 'declared', declaration: { source: 'icon', path: 'icon.svg' } })
  })

  it('records a refusal with its sentence and no tarball, since there is nothing to fetch', () => {
    const url = 'https://example.com/icon.svg'
    for (const [icon, detail] of [
      [url, iconDetail.notRelative(shownPath(url))],
      [7, iconDetail.notString()],
    ] as const) {
      const candidate = toCandidate(withManifest({ icon }))
      expect(candidate?.icon, JSON.stringify(icon)).toEqual({ kind: 'refused', detail })
      expect(candidate !== null && 'distTarball' in candidate, JSON.stringify(icon)).toBe(false)
    }
  })

  it('keeps a declared icon and leaves the tarball out when the dist carries no tarball string', () => {
    // Hostile input, and not worth a listing: the icon step needs both, and
    // plans nothing for a candidate that lacks either.
    for (const dist of [{ integrity: 'sha512-iconic' }, { integrity: 'sha512-iconic', tarball: 7 }, { integrity: 'sha512-iconic', tarball: null }]) {
      const candidate = toCandidate(withManifest({ icon: './icon.svg' }, dist))
      expect(candidate?.icon, JSON.stringify(dist)).toMatchObject({ kind: 'declared' })
      expect(candidate !== null && 'distTarball' in candidate, JSON.stringify(dist)).toBe(false)
    }
  })

  it('does not consult `files`: npm packed this tarball by it, so the tarball is the truth', () => {
    // The GitHub channel checks `files` because a git install packs the tree
    // by it. Here the bytes the build reads are the published tarball, which
    // either holds the file or does not, and the icon step says which.
    const candidate = toCandidate(withManifest({ icon: './icon.svg', files: ['dist'] }))
    expect(candidate?.icon).toMatchObject({ kind: 'declared', declaration: { path: 'icon.svg' } })
  })
})

describe('the peers bounds', () => {
  // Measured against the published catalog on 2026-09-04, 9,422 entries: the
  // largest peerDependencies list any listed package declares is 58 names,
  // and the longest single peer name is 50 characters.
  const LIVE_MAX_PEER_COUNT = 58
  const LIVE_MAX_PEER_NAME_LENGTH = 50

  it('admits every peers list the live catalog holds', () => {
    // A peer dropped by these bounds is dropped SILENTLY: there is no
    // rejection code for it and no published `detail` an author can read. A
    // bound that cuts into real data therefore costs somebody a resolution
    // they declared and tells nobody, which is why both must clear the live
    // maximum outright rather than merely approach it.
    expect(PEERS_MAX_COUNT).toBeGreaterThanOrEqual(LIVE_MAX_PEER_COUNT)
    expect(PEER_NAME_MAX_LENGTH).toBeGreaterThanOrEqual(LIVE_MAX_PEER_NAME_LENGTH)
  })

  it('stays within reach of that maximum instead of an order of magnitude above it', () => {
    // 200 x 214 is 3.4x the live count and 4.3x the live name length, and the
    // two MULTIPLY. A per-field bound that far above anything real is not
    // bounding the field — it leaves gate.ts's byte budget to do all the work,
    // which is exactly what was happening.
    expect(PEERS_MAX_COUNT).toBeLessThan(LIVE_MAX_PEER_COUNT * 3)
    expect(PEER_NAME_MAX_LENGTH).toBeLessThan(LIVE_MAX_PEER_NAME_LENGTH * 3)
  })

  it('no longer lets the peers block alone dwarf gate.ts\u2019s whole per-entry budget', () => {
    // Measured through gate.ts's own serializer, so the two files cannot
    // disagree about the number. At 200 x 214 the peers block alone serialized
    // to 45,239 bytes — 3.68x ENTRY_PAYLOAD_MAX_BYTES, which is the budget for
    // an ENTIRE entry — so this one field set the per-entry ceiling. At
    // 128 x 128 it is 17,959, and the largest peers list actually listed
    // (58 x 50) is 3,635, under a third of the budget.
    //
    // Still ABOVE the budget, deliberately: a field bound says what one value
    // may look like, the budget says what a whole entry may cost, and a
    // package maxing out every field at once is refused entirely. The two are
    // not meant to be jointly satisfiable, so this pins that the peers block
    // no longer DOMINATES the budget — not that it fits inside it.
    const worst = Array.from({ length: PEERS_MAX_COUNT }, () => 'p'.repeat(PEER_NAME_MAX_LENGTH))
    expect(entryPayloadBytes({ peers: worst })).toBeLessThan(ENTRY_PAYLOAD_MAX_BYTES * 2)
    const live = Array.from({ length: LIVE_MAX_PEER_COUNT }, () => 'p'.repeat(LIVE_MAX_PEER_NAME_LENGTH))
    expect(entryPayloadBytes({ peers: live })).toBeLessThan(ENTRY_PAYLOAD_MAX_BYTES / 2)
  })
})

describe('the compatibility bounds', () => {
  // The longest `dsh.compatibility.dsh` seen on 2026-09-11 is
  // @xmanrui/dsh-im's five-version list; dsh 0.1.5-rc.3's own shipped profile
  // templates (`@deepseek-ai/dsh-app-boot`'s `PROFILE_TEMPLATES`) are `acp`,
  // `web`, `headless`, `sdk` and `sdk-minimal` — `tui` is not one of them.
  const LIVE_LONGEST_RANGE = '0.1.2-alpha.4 || 0.1.2-alpha.5 || 0.1.2-rc.1 || 0.1.3-alpha.1 || 0.1.5-alpha.1'
  const DSH_PROFILES = ['acp', 'web', 'headless', 'sdk', 'sdk-minimal']

  it('states the bounds as literals', () => {
    // Quoted to authors in docs/schema.md: a bound that moves is a published
    // statement that went false.
    expect(COMPATIBILITY_RANGE_MAX_LENGTH).toBe(256)
    expect(PROFILE_NAME_MAX_LENGTH).toBe(64)
    expect(COMPATIBILITY_PROFILES_MAX_COUNT).toBe(16)
  })

  it('admits every declaration seen in the wild, with room to spare', () => {
    // A value past these bounds is dropped SILENTLY — no rejection code and
    // no published `detail` covers it, as for a trimmed peers list — so a
    // bound must clear what exists outright.
    expect(LIVE_LONGEST_RANGE).toHaveLength(78)
    expect(COMPATIBILITY_RANGE_MAX_LENGTH).toBeGreaterThan(LIVE_LONGEST_RANGE.length * 3)
    expect(PROFILE_NAME_MAX_LENGTH).toBeGreaterThan(Math.max(...DSH_PROFILES.map(name => name.length)) * 3)
    // The count bound is the tight one of the three, with the real five
    // templates: 16 clears 5 x 3 = 15 by exactly one, not "with room to
    // spare" like the other two above. A sixth shipped template would fail
    // this assertion outright — which is the point: it is a live canary on
    // `COMPATIBILITY_PROFILES_MAX_COUNT`, not slack to spend elsewhere.
    expect(COMPATIBILITY_PROFILES_MAX_COUNT).toBeGreaterThan(DSH_PROFILES.length * 3)
  })

  it('keeps the whole declaration inside the per-entry budget even at every bound', () => {
    // Unlike the peers bounds, these do NOT multiply into something past the
    // budget: at every bound at once the block is 12.9% of what one entry may
    // cost, so no author reaching them loses a listing to this field alone.
    // Both figures are quoted in the constants' comment, so they are asserted
    // here rather than left to go stale there.
    const marginal = (compatibility: unknown): number =>
      entryPayloadBytes({ name: 'x', compatibility }) - entryPayloadBytes({ name: 'x' })
    const worst = {
      dsh: 'x'.repeat(COMPATIBILITY_RANGE_MAX_LENGTH),
      profiles: Array.from({ length: COMPATIBILITY_PROFILES_MAX_COUNT }, () => 'p'.repeat(PROFILE_NAME_MAX_LENGTH)),
    }
    expect(marginal(worst)).toBe(1588)
    expect(marginal(worst)).toBeLessThan(ENTRY_PAYLOAD_MAX_BYTES / 4)
    expect(marginal({ dsh: LIVE_LONGEST_RANGE, profiles: ['web'] })).toBe(179)
  })
})

describe('dshPeersOf', () => {
  // What dsh 0.1.7 judges an install by (app-boot `evaluatePluginCompatibility`):
  // every peer named `@deepseek-ai/dsh` or `@deepseek-ai/dsh-*`, with its range
  // verbatim. It keeps what that check reads and `peerNamesOf` drops.

  it('keeps the harness peers with their ranges, in manifest order, and nothing else', () => {
    expect(dshPeersOf({
      peerDependencies: {
        react: '^18.2.0',
        '@deepseek-ai/dsh-client-runtime': '^0.1.1-rc.2',
        '@deepseek-ai/cordis': '^4.0.1',
        '@deepseek-ai/dsh': '>=0.1.5',
        '@deepseek-ai/dshx': '1.0.0',
      },
    })).toEqual({ '@deepseek-ai/dsh-client-runtime': '^0.1.1-rc.2', '@deepseek-ai/dsh': '>=0.1.5' })
  })

  it('keeps an OPTIONAL harness peer, because dsh ignores peerDependenciesMeta', () => {
    // dsh-plugin-shop 0.8.3 marks all five of its peers optional, and dsh 0.1.7
    // still refuses it on a range it does not satisfy.
    expect(dshPeersOf({
      peerDependencies: { '@deepseek-ai/dsh-app-boot': '^0.1.1-rc.2' },
      peerDependenciesMeta: { '@deepseek-ai/dsh-app-boot': { optional: true } },
    } as { peerDependencies: unknown })).toEqual({ '@deepseek-ai/dsh-app-boot': '^0.1.1-rc.2' })
  })

  it('keeps an EMPTY range, which dsh reads as unsatisfiable, and a workspace one verbatim', () => {
    expect(dshPeersOf({ peerDependencies: { '@deepseek-ai/dsh-a': '', '@deepseek-ai/dsh-b': 'workspace:^' } }))
      .toEqual({ '@deepseek-ai/dsh-a': '', '@deepseek-ai/dsh-b': 'workspace:^' })
  })

  it('is absent, never empty, for a manifest with no harness peer or no usable peerDependencies', () => {
    for (const peerDependencies of [undefined, null, 'x', ['@deepseek-ai/dsh'], {}, { react: '*' }]) {
      expect(dshPeersOf({ peerDependencies }), JSON.stringify(peerDependencies)).toBeUndefined()
    }
  })

  it('drops a peer past its bounds, or with a range that is not a string, and keeps the rest', () => {
    const long = `@deepseek-ai/dsh-${'x'.repeat(PEER_NAME_MAX_LENGTH)}`
    expect(dshPeersOf({
      peerDependencies: {
        [long]: '*',
        '@deepseek-ai/dsh-range': 'x'.repeat(DSH_PEER_RANGE_MAX_LENGTH + 1),
        '@deepseek-ai/dsh-number': 1,
        '@deepseek-ai/dsh-kept': '^1.0.0',
      },
    })).toEqual({ '@deepseek-ai/dsh-kept': '^1.0.0' })
  })

  it('stops at PEERS_MAX_COUNT harness peers', () => {
    const many = Object.fromEntries(Array.from({ length: PEERS_MAX_COUNT + 5 }, (_, i) => [`@deepseek-ai/dsh-p${i}`, '*']))
    expect(Object.keys(dshPeersOf({ peerDependencies: many }) ?? {})).toHaveLength(PEERS_MAX_COUNT)
  })

  it('never writes a prototype key: the name filter admits only the harness scope', () => {
    const hostile = JSON.parse('{"__proto__": "*", "@deepseek-ai/dsh-a": "*"}') as Record<string, unknown>
    const peers = dshPeersOf({ peerDependencies: hostile })
    expect(peers).toEqual({ '@deepseek-ai/dsh-a': '*' })
    expect(Object.getPrototypeOf(peers)).toBe(Object.prototype)
  })

  it('is read by toCandidate into the candidate', () => {
    const doc = {
      name: 'dsh-peered',
      'dist-tags': { latest: '1.0.0' },
      time: { '1.0.0': '2026-09-26T00:00:00.000Z' },
      versions: { '1.0.0': { dist: { integrity: 'sha512-x' }, peerDependencies: { '@deepseek-ai/dsh': '^0.1.7-0' } } },
    }
    expect(toCandidate(doc)?.dshPeers).toEqual({ '@deepseek-ai/dsh': '^0.1.7-0' })
    const bare = { ...doc, versions: { '1.0.0': { dist: { integrity: 'sha512-x' } } } }
    expect(toCandidate(bare) !== null && 'dshPeers' in toCandidate(bare)!).toBe(false)
  })
})

describe('enginesDshOf', () => {
  // dsh 0.2.1 reads an own `engines.dsh` BEFORE the peers and never reads them
  // when it is present (design 2026-11-02-market-borrowings §1), so this field
  // is what makes the shop's compatibility verdict agree with the install.

  it('keeps the declared range verbatim', () => {
    expect(enginesDshOf({ engines: { dsh: '>=0.2.1-rc.2' } })).toBe('>=0.2.1-rc.2')
    expect(enginesDshOf({ engines: { node: '>=20', dsh: '^0.3.0' } })).toBe('^0.3.0')
  })

  it('keeps the empty range, which dsh reads as unsatisfiable, rather than dropping the deciding field', () => {
    expect(enginesDshOf({ engines: { dsh: '' } })).toBe('')
    expect(enginesDshOf({ engines: { dsh: '   ' } })).toBe('   ')
  })

  it('is absent for no declaration, a foreign engines object, or a value that is not a string', () => {
    for (const engines of [undefined, null, 'x', [], {}, { node: '>=20' }, { dsh: 1 }, { dsh: null }]) {
      expect(enginesDshOf({ engines }), JSON.stringify(engines)).toBeUndefined()
    }
  })

  it('drops a range past DSH_PEER_RANGE_MAX_LENGTH, the bound a peer range gets', () => {
    expect(enginesDshOf({ engines: { dsh: 'x'.repeat(DSH_PEER_RANGE_MAX_LENGTH + 1) } })).toBeUndefined()
    expect(enginesDshOf({ engines: { dsh: 'x'.repeat(DSH_PEER_RANGE_MAX_LENGTH) } })).toHaveLength(DSH_PEER_RANGE_MAX_LENGTH)
  })

  it('does not read an inherited key as a declaration', () => {
    const inherited = Object.create({ dsh: '^1.0.0' }) as Record<string, unknown>
    expect(enginesDshOf({ engines: inherited })).toBeUndefined()
  })
})

describe('dependencyCountOf', () => {
  it('counts the runtime dependencies and nothing else', () => {
    expect(dependencyCountOf({ dependencies: { a: '1', b: '2' }, devDependencies: { c: '3', d: '4' } } as { dependencies?: unknown })).toBe(2)
  })

  it('is absent for none, for a malformed map, and past the bound', () => {
    for (const dependencies of [undefined, null, 'x', [], {}, 3]) {
      expect(dependencyCountOf({ dependencies }), JSON.stringify(dependencies)).toBeUndefined()
    }
    const many = Object.fromEntries(Array.from({ length: DEPENDENCIES_MAX_COUNT + 1 }, (_, i) => [`d${i}`, '1']))
    expect(dependencyCountOf({ dependencies: many })).toBeUndefined()
  })
})

describe('binNamesOf', () => {
  it('takes the keys of an object bin, in declaration order', () => {
    expect(binNamesOf({ bin: { 'dsh-a': './a.js', 'dsh-b': './b.js' } }, 'dsh-a')).toEqual(['dsh-a', 'dsh-b'])
  })

  it('links a string bin under the package name\'s basename, as npm does', () => {
    // `npm-normalize-package-bin` keys it by the basename: a scoped package's
    // command is `tool`, never `@scope/tool`.
    expect(binNamesOf({ bin: './cli.js' }, '@scope/tool')).toEqual(['tool'])
    expect(binNamesOf({ bin: './cli.js' }, 'dsh-plain')).toEqual(['dsh-plain'])
    expect(binNamesOf({ bin: './cli.js' }, undefined)).toBeUndefined()
  })

  it('drops an object-form entry whose target is not a string, which npm never links', () => {
    expect(binNamesOf({ bin: { 'dsh-a': './a.js', 'dsh-b': 1 } }, 'p')).toEqual(['dsh-a'])
  })

  it('basenames an object-form key too, as npm does', () => {
    expect(binNamesOf({ bin: { 'cli/tool': './tool.js' } }, 'p')).toEqual(['tool'])
  })

  it('dedupes, bounds the count and drops a blank or over-long name', () => {
    const long = 'x'.repeat(BIN_NAME_MAX_LENGTH + 1)
    const bin = { 'dsh-a': '1', 'dsh-a2': '2', 'dsh-a3': '3', 'dsh-a4': '4', [long]: '5', '  ': '6', 'dsh-b': '7' }
    expect(binNamesOf({ bin }, 'p')).toEqual(['dsh-a', 'dsh-a2', 'dsh-a3'])
    expect(binNamesOf({ bin }, 'p')).toHaveLength(BIN_MAX_COUNT)
    expect(binNamesOf({ bin: { 'dsh-a': '1', 'dsh-a  ': '2' } }, 'p')).toEqual(['dsh-a', 'dsh-a  '])
  })

  it('is absent for no bin and for a malformed one', () => {
    for (const bin of [undefined, null, 3, [], '', '   ']) {
      expect(binNamesOf({ bin }, 'p'), JSON.stringify(bin)).toBeUndefined()
    }
  })
})

describe('declaresInstallScripts', () => {
  // The npm twin of the github channel's `requires-build`: pnpm 10+ refuses to
  // run one of these unless the profile allows it, so the sheet says the
  // package asks to run code at install time (design 2026-11-04-borrowings-round-4 §2).

  it('is true for any of the three install-time scripts', () => {
    for (const name of ['preinstall', 'install', 'postinstall']) {
      expect(declaresInstallScripts({ scripts: { [name]: 'node-gyp rebuild' } }), name).toBe(true)
    }
    expect(declaresInstallScripts({ scripts: { build: 'tsc' } })).toBe(false)
  })

  it('counts a non-string value: npm would try to run whatever is there', () => {
    expect(declaresInstallScripts({ scripts: { postinstall: 1 } })).toBe(true)
  })

  it('is false for no scripts, a malformed one, or only non-install scripts', () => {
    for (const scripts of [undefined, null, 'x', [], {}, { test: 'vitest' }, { prepublishOnly: 'x' }]) {
      expect(declaresInstallScripts({ scripts }), JSON.stringify(scripts)).toBe(false)
    }
  })

  it('does not read an inherited key as a declared script', () => {
    const inherited = Object.create({ postinstall: 'x' }) as Record<string, unknown>
    expect(declaresInstallScripts({ scripts: inherited })).toBe(false)
  })
})

describe('the prepurchase facts reach the candidate', () => {
  it('writes engines, dependencies and bin, and omits each when undeclared', () => {
    const doc = {
      name: 'dsh-facts',
      'dist-tags': { latest: '1.0.0' },
      time: { '1.0.0': '2026-11-02T00:00:00.000Z' },
      versions: {
        '1.0.0': {
          dist: { integrity: 'sha512-x' },
          engines: { dsh: '>=0.2.0' },
          dependencies: { a: '1' },
          bin: { 'dsh-facts': './cli.js' },
          scripts: { postinstall: 'node ./build.js' },
        },
      },
    }
    expect(toCandidate(doc)).toMatchObject({
      engines: '>=0.2.0',
      dependencies: 1,
      bin: ['dsh-facts'],
    })
    const bare = { ...doc, versions: { '1.0.0': { dist: { integrity: 'sha512-x' } } } }
    const candidate = toCandidate(bare)
    expect(candidate !== null && 'engines' in candidate).toBe(false)
    expect(candidate !== null && 'dependencies' in candidate).toBe(false)
    expect(candidate !== null && 'bin' in candidate).toBe(false)
    expect(candidate !== null && 'installScripts' in candidate).toBe(false)
    expect(toCandidate(doc)?.installScripts).toBe(true)
  })
})

describe('the dsh peer bounds', () => {
  // Measured against the published catalog built 2026-09-26T09:28Z, 12,236
  // entries: the most harness peers any entry REQUIRES is 62
  // (@mstar-harness/dsh), and 2,239 entries require at least one. Optional
  // ones are not in that catalog, so the true maximum can only be higher.
  const LIVE_MAX_DSH_PEER_COUNT = 62

  it('states the range bound as a literal and admits every real list', () => {
    expect(DSH_PEER_RANGE_MAX_LENGTH).toBe(256)
    expect(PEERS_MAX_COUNT).toBeGreaterThan(LIVE_MAX_DSH_PEER_COUNT * 2)
  })

  it('keeps the heaviest real list well inside the per-entry budget', () => {
    // That entry's 62 harness peer names total 1,819 characters (29.3 each on
    // average, 43 at most) and the whole entry emits 2,697 bytes today. Here:
    // 62 names of 29 characters, each with a typical range, beside the same
    // names in `peers` — both blocks together, which is what the new field
    // adds to what the budget already measured. Under half of it, so no entry
    // listed today is anywhere near being delisted by this field.
    const names = Array.from({ length: LIVE_MAX_DSH_PEER_COUNT }, (_, i) => `@deepseek-ai/dsh-ui-${String(i).padStart(9, 'x')}`)
    expect(names[0]).toHaveLength(29)
    const dshPeers = Object.fromEntries(names.map(name => [name, '^0.1.1-rc.2']))
    expect(entryPayloadBytes({ name: 'x', peers: names, dshPeers })).toBeLessThan(ENTRY_PAYLOAD_MAX_BYTES / 2)
  })
})

describe('PARTITION_KEYWORDS', () => {
  it('names each refinement once, so no intersection is probed and paged twice', () => {
    // On the partitioned branch every entry costs a size=1 probe and, if it
    // answers non-zero, a paged cell of up to 21 requests. A duplicate entry
    // buys no names at all and pays for both twice.
    expect(new Set(PARTITION_KEYWORDS).size).toBe(PARTITION_KEYWORDS.length)
  })

  it('ships every keyword its own coverage note credits with closing the gap', () => {
    // This constant's note has now been wrong twice about the same thing and
    // in the same direction — it described as covering a partition that was
    // not. Round 2 summed four MARGINAL contributions across four overlapping
    // sets (20+10+10+7 = 47 against a 44-name gap) and concluded from the sum
    // that the four additions closed all of it; paged the next day, the 13
    // cells reached 5,117 of keywords:deepseek-harness's 5,132. Prose cannot
    // be tested, but the one mechanical part of it — WHICH keywords the note
    // says it added — can be, and a note naming a keyword the constant below
    // it does not ship is the exact shape of both failures.
    const source = readFileSync(join(srcDir, 'npm-client.ts'), 'utf8')
    const note = source.slice(0, source.indexOf('export const PARTITION_KEYWORDS'))
    const credited = [...note.matchAll(/^\s*\*\s{3}(\S+) -> \S/gm)]
      .map(match => match[1])
      .filter((keyword): keyword is string => keyword !== undefined)
    // The scan's own positive control: with no claims found it would pass by
    // checking nothing. Deliberately an exact count and not a lower bound, so
    // growing the note is a decision somebody makes rather than something that
    // slides. 12 for the 2026-09-04 round, `deepwatch` for the 2026-09-07
    // window crossing, nine for the 2026-09-25 crossing of the cell the two
    // harvest keywords share, and twelve for the 2026-09-29 crossing of
    // `keywords:dsh-plugin,dsh`, each measured against a recorded run rather
    // than read off a tag list.
    expect(credited).toHaveLength(34)
    for (const keyword of credited) {
      expect(
        PARTITION_KEYWORDS,
        `the coverage note credits \`${keyword}\` with closing part of the measured gap, but the constant below it does not ship that keyword`,
      ).toContain(keyword)
    }
  })
})

describe('cellQuery', () => {
  it('renders a keyword-only cell exactly as keywordQuery did', () => {
    // The published behaviour must not move: this is the query string the
    // harvest has always sent, and every fixture assumes it.
    expect(cellQuery({ keywords: ['dsh-plugin'] })).toBe('keywords:dsh-plugin')
    expect(cellQuery({ keywords: ['deepseek-harness', 'dsh'] })).toBe('keywords:deepseek-harness,dsh')
    expect(cellQuery({ keywords: ['dsh-plugin'] })).toBe(keywordQuery(['dsh-plugin']))
  })

  it('renders a publisher cell as the keyword ANDed with the maintainer', () => {
    expect(cellQuery({ keywords: ['deepseek-harness'], maintainer: 'sayedev' }))
      .toBe('keywords:deepseek-harness maintainer:sayedev')
  })

  it('refuses a maintainer outside the grammar instead of sending it', () => {
    // `text=` is a query LANGUAGE, not a value. encodeURIComponent makes this
    // a valid URL and npm then reads THREE qualifiers where the caller wrote
    // two, so the cell enumerates a set its probed total never measured and
    // the deficit lands on the residual cap instead of being reported. Every
    // producer validates, so arriving here unvalidated is our own plumbing
    // losing the invariant -- hence a throw rather than a drop.
    expect(() => cellQuery({ keywords: ['dsh-plugin'], maintainer: 'x keywords:evil' }))
      .toThrow(/maintainer outside the username grammar/)
    expect(() => cellQuery({ keywords: ['dsh-plugin'], maintainer: '' }))
      .toThrow(/maintainer outside the username grammar/)
    // The cell is named, the offending bytes are not: the value is unbounded
    // and registry-shaped, and what a reader needs is which cell broke.
    expect(() => cellQuery({ keywords: ['dsh-plugin'], maintainer: 'a b' }))
      .toThrow(/cell for keywords:dsh-plugin/)
  })

  it('cannot describe a cell with no keywords at all', () => {
    // A bare `keywords:` is answered with the whole registry, and beside a
    // maintainer the keyword scope does not narrow but VANISHES -- `Cell`'s
    // own docblock owns those measurements. The type is the guard, so this
    // assertion is checked by tsc rather than at runtime: if the empty literal
    // ever becomes assignable the expected error disappears and typecheck
    // fails.
    // @ts-expect-error a cell must carry at least one keyword
    const empty: Cell = { keywords: [] }
    expect(cellQuery(empty)).toBe('keywords:')
  })
})

describe('cellKey', () => {
  it('is order-insensitive, because `keywords:` is an intersection', () => {
    // `keywords:a,b` and `keywords:b,a` are one cell behind two `text` values,
    // so two parents reaching the same intersection from different directions
    // must share one memo entry. cellQuery cannot serve as this key for
    // exactly that reason: it preserves query order, and keying on it pages
    // the same intersection twice.
    expect(cellKey({ keywords: ['b', 'a'] })).toBe(cellKey({ keywords: ['a', 'b'] }))
    expect(cellKey({ keywords: ['a', 'b'] })).not.toBe(cellKey({ keywords: ['a', 'c'] }))
  })

  it('reads the maintainer too, so two cells cannot collide on their keywords', () => {
    // A Cell is a two-field descriptor. A key that reads one field lets
    // `keywords:X maintainer:alice` and `keywords:X maintainer:bob` collide,
    // and the cost is not the probe the memo exists to save: `split` is
    // credited from the other cell's measurement while the push is skipped, so
    // one parent's tail is never paged and nothing throws.
    const alice = cellKey({ keywords: ['dsh-plugin'], maintainer: 'alice' })
    const bob = cellKey({ keywords: ['dsh-plugin'], maintainer: 'bob' })
    expect(alice).not.toBe(bob)
    expect(alice).not.toBe(cellKey({ keywords: ['dsh-plugin'] }))
  })
})

describe('partitionKeyword', () => {
  it('never ANDs a harvest keyword onto itself', async () => {
    // PARTITION_KEYWORDS names `deepseek-harness`, which is also a harvest
    // keyword. `keywords:X,X` is X, so as a cell it partitions nothing — and
    // above the window, the only place this code runs, it lands in `oversized`
    // and can throw "no refinement keyword splits it" for a keyword every
    // other cell splits fine. The skip had no test of its own: deleting it
    // left the whole suite green, because every fixture reaching this function
    // drives it through searchByKeywords with static totals that hide the
    // extra cell.
    //
    // It is also the arithmetic in PARTITION_KEYWORDS' own comment: the list
    // yields one cell fewer than it has entries against this keyword, because
    // one of them IS this keyword. Counted, not restated: the assertion below
    // derives it. This comment has carried the count twice and both went
    // stale, "ten entries yield NINE cells" beside an assertion computing 26,
    // then "27 entries yield 26" when the 2026-09-25 entries landed.
    const probed: string[] = []
    // `cellQuery`, not `keywordQuery(cell.keywords)`: the stub renders through
    // the same function the harvest does, so the byte-identical strings
    // asserted below are evidence that a keyword-only cell still sends what it
    // always sent, rather than an assumption restated.
    const probe = async (cell: Cell): Promise<number> => {
      const query = cellQuery(cell)
      probed.push(query)
      return query === 'keywords:deepseek-harness' ? SEARCH_WINDOW + 1 : 10
    }

    const { cells, partitioned } = await partitionKeyword('deepseek-harness', probe)
    expect(partitioned).toBe(true)
    expect(probed).not.toContain('keywords:deepseek-harness,deepseek-harness')
    expect(cells).toHaveLength(PARTITION_KEYWORDS.filter(k => k !== 'deepseek-harness').length)
    expect(cells.every(cell => cell.keywords.filter(k => k === 'deepseek-harness').length === 1)).toBe(true)
  })

  it('keeps a refinement that merely resembles the keyword', async () => {
    // The skip is an equality, not a prefix or a substring test: `harness`
    // and `deepseek-harness` are different queries, and dropping either as
    // "close enough" would silently delete a cell from the partition.
    const probe = async (cell: Cell): Promise<number> =>
      cell.keywords.length === 1 ? SEARCH_WINDOW + 1 : 10
    const { cells } = await partitionKeyword('harness', probe)
    // The cell's REPRESENTATION moved to a descriptor; the query it renders to
    // did not. `cellQuery` pins that separately.
    expect(cells).toContainEqual({ keywords: ['harness', 'deepseek-harness'] })
    expect(cells).toHaveLength(PARTITION_KEYWORDS.length)
  })

  it('pages a deeper intersection once, however many oversized cells reach it', async () => {
    // When both `[k,'dsh']` and `[k,'plugin']` are over the window, each is
    // split by the other's refinement — and `keywords:k,dsh,plugin` and
    // `keywords:k,plugin,dsh` are the SAME intersection behind two different
    // `text` values. Names deduplicate downstream, so the cost is purely the
    // paging: one wasted probe and up to 21 wasted page fetches for a set of
    // names already enumerated.
    const probed: string[] = []
    const probe = async (cell: Cell): Promise<number> => {
      probed.push(cellQuery(cell))
      if (cell.keywords.length === 1) return SEARCH_WINDOW + 1
      if (cell.keywords.length === 2) {
        return cell.keywords[1] === 'dsh' || cell.keywords[1] === 'plugin' ? SEARCH_WINDOW + 1 : 0
      }
      return 10
    }

    const { cells } = await partitionKeyword('deepseek-harness', probe)
    const intersections = cells.map(cell => [...cell.keywords].sort().join(','))
    expect(new Set(intersections).size).toBe(intersections.length)
    // Deduplicated on the SET and BEFORE the probe, so the second spelling
    // costs no request either.
    expect(probed).toContain('keywords:deepseek-harness,dsh,plugin')
    expect(probed).not.toContain('keywords:deepseek-harness,plugin,dsh')
  })
})

describe('describeShortfall', () => {
  /** A record whose two terms sum to the deficit, as the harvest emits them. */
  const record = (over: Partial<KeywordShortfall> = {}): KeywordShortfall => ({
    keyword: 'deepseek-harness',
    enumerated: 5400,
    required: 5407,
    unreachable: 157,
    recovered: 150,
    windowShortfall: 0,
    tailShortfall: 7,
    ...over,
  })

  it('names the tail term with the counts that bound it', () => {
    expect(describeShortfall(record())).toBe(
      'keywords:deepseek-harness enumerated 5400 of 5407, missing 7 of the 157 names'
      + ' the reported total puts beyond that window, of which the combined searches recovered 150',
    )
  })

  it('names the window term against the window it could have addressed', () => {
    expect(describeShortfall(record({
      enumerated: 5248, required: 5251, unreachable: 0, recovered: 0, windowShortfall: 3, tailShortfall: 0,
    }))).toBe(
      `keywords:deepseek-harness enumerated 5248 of 5251, missing 3 inside the ${SEARCH_WINDOW}-name`
      + ' query window, where every rank is addressable',
    )
  })

  it('separates the two terms so neither reads as a clause of the other', () => {
    // Both terms end in a subordinate clause ("where every rank is
    // addressable", "of which the combined searches recovered 0"), so joining
    // them with a bare `and` makes the second read as a continuation of the
    // first's clause rather than as a second count. This shape is live:
    // `emits one shortfall record per keyword` pins a [2, 1] split.
    const both = describeShortfall(record({
      enumerated: 5248, required: 5251, unreachable: 1, recovered: 0, windowShortfall: 2, tailShortfall: 1,
    }))
    expect(both).toBe(
      `keywords:deepseek-harness enumerated 5248 of 5251, missing 2 inside the ${SEARCH_WINDOW}-name`
      + ' query window, where every rank is addressable; 1 of the 1 names the reported total puts'
      + ' beyond that window, of which the combined searches recovered 0',
    )
    expect(both).not.toContain('addressable and')
  })
})

describe('parseKeywordShortfall', () => {
  const handoff = {
    keyword: 'deepseek-harness',
    enumerated: 5400,
    required: 5407,
    unreachable: 157,
    recovered: 150,
    windowShortfall: 0,
    tailShortfall: 7,
  }

  it('round-trips the record the harvest writes', () => {
    expect(parseKeywordShortfall(handoff, 'handoff.json')).toEqual(handoff)
  })

  it('refuses a record missing any count, naming the field and the remedy', () => {
    for (const field of ['enumerated', 'required', 'unreachable', 'recovered', 'windowShortfall', 'tailShortfall']) {
      const { [field]: _dropped, ...rest } = handoff as Record<string, unknown>
      expect(() => parseKeywordShortfall(rest, 'handoff.json'))
        .toThrow(new RegExp(`no integer \\\`${field}\\\`; re-run the harvest`))
    }
    expect(() => parseKeywordShortfall({ ...handoff, keyword: 7 }, 'handoff.json'))
      .toThrow(/no `keyword`/)
  })

  it('refuses a record whose terms do not sum to its own deficit', () => {
    // The identity {@link KeywordShortfall} documents. Without it a handoff
    // can carry two terms that describe a different gap than the
    // enumerated/required pair printed beside them in the same sentence.
    expect(() => parseKeywordShortfall({ ...handoff, tailShortfall: 6 }, 'handoff.json'))
      .toThrow(/window and tail terms sum to 6, not the 7 names/)
  })

  it('refuses a record that describes no shortfall at all', () => {
    // Both terms zero renders a sentence ending in a dangling "missing ".
    // `onShortfall` cannot emit one, so only a hand-written or truncated
    // handoff reaches here — which is the case this parser exists for.
    expect(() => parseKeywordShortfall(
      { ...handoff, enumerated: 10, required: 10, unreachable: 0, recovered: 0, windowShortfall: 0, tailShortfall: 0 },
      'handoff.json',
    )).toThrow(/enumerated 10 of 10, so it records no shortfall to describe/)
  })
})

describe('parsePublisherAxisReport', () => {
  const record = {
    keyword: 'dsh-plugin', partitioned: true, seedingComplete: false, vocabulary: 3775, pinnedSet: 38,
    pinnedProbed: 38, pinnedSupplied: 0, cursor: 1305, rotatedProbed: 462,
    rotatedSupplied: 7, stepped: 462, seeded: [], evicted: [], judged: [], overLimit: [], atRiskNames: 81,
  }

  it('accepts a record the production path can actually emit', () => {
    expect(parsePublisherAxisReport(record, 'handoff.json').keyword).toBe('dsh-plugin')
  })

  it('reads the over-limit cells the run skipped, and refuses a malformed list', () => {
    // Strict like `seeded` and `judged`: the handoff's report is what build.ts
    // publishes as the publisher-axis line, so a field dropped or garbled on
    // the way must not silently read as a run that skipped nothing.
    expect(parsePublisherAxisReport({ ...record, overLimit: ['long-owner'] }, 'handoff.json').overLimit)
      .toEqual(['long-owner'])
    const { overLimit: _omitted, ...without } = record
    expect(() => parsePublisherAxisReport(without, 'handoff.json'))
      .toThrow(/has no `overLimit` array of maintainer usernames/)
    expect(() => parsePublisherAxisReport({ ...record, overLimit: ['Not A Name'] }, 'handoff.json'))
      .toThrow(/has no `overLimit` array of maintainer usernames/)
  })

  it('reads the pins the run judged, which build.ts releases when seeding does not name them', () => {
    expect(parsePublisherAxisReport({ ...record, judged: ['alice', 'bob'] }, 'handoff.json').judged)
      .toEqual(['alice', 'bob'])
  })

  it('refuses a record with no judged array, or one naming something that is not a username', () => {
    // Strict like `seeded` and `evicted`: `judged` licenses a release, which
    // writes the committed file. Read as empty, a malformed one would keep
    // every pin while looking like a run that judged nothing.
    const { judged: _omitted, ...without } = record
    expect(() => parsePublisherAxisReport(without, 'handoff.json'))
      .toThrow(/has no `judged` array of maintainer usernames/)
    expect(() => parsePublisherAxisReport({ ...record, judged: ['Not A Name'] }, 'handoff.json'))
      .toThrow(/has no `judged` array of maintainer usernames/)
  })

  it('refuses a record judging more pins than it probed', () => {
    // A pin is judged only by its own probe, so a record naming more judged
    // pins than it probed describes two different runs -- and, unlike a
    // counter, this list removes pins: wherever seeding is not complete, it
    // and a confirmed zero-total eviction are the only ways a pin leaves.
    expect(() => parsePublisherAxisReport({ ...record, pinnedProbed: 1, judged: ['alice', 'bob'] }, 'handoff.json'))
      .toThrow(/judged 2 pin\(s\) but probed 1/)
  })

  it('refuses a walk shorter than the rotation it claims to have produced', () => {
    // `stepped` is positions walked and `rotatedProbed` publishers returned;
    // the walk SKIPS a candidate already pinned, so it can only ever consume
    // at least as many positions as it yielded. A handoff is the one path into
    // these fields that does not come from the producer, and `advanceCursor`
    // spends `stepped` against the committed file.
    expect(() => parsePublisherAxisReport({ ...record, stepped: 3 }, 'handoff.json'))
      .toThrow(/walked 3 vocabulary position\(s\) but reports 462 rotated/)
  })

  it('refuses a record that claims probing without a partition', () => {
    // Nothing is probed at all for a keyword inside its window, so a record
    // asserting both describes two different runs -- and
    // `describePublisherAxis` would publish both halves in one sentence, the
    // failure `parseKeywordShortfall`'s own identity check exists to prevent.
    expect(() => parsePublisherAxisReport({ ...record, partitioned: false }, 'handoff.json'))
      .toThrow(/reports probing but no partition/)
  })

  it('refuses a record with no partitioned flag, which decides whether a pin may be removed', () => {
    const { partitioned: _omitted, ...without } = record
    expect(() => parsePublisherAxisReport(without, 'handoff.json')).toThrow(/no boolean `partitioned`/)
  })

  it('refuses a record claiming both complete seeding and a partition', () => {
    // Complete seeding means the keyword enumerated whole INSIDE its window,
    // and it is what licenses `applyAxisReport` to REMOVE a pin no probe
    // judged. A record asserting both describes two different runs, and the
    // write it would license is the expensive direction: design doc §3, a
    // stale pin costs one probe per run and a wrong eviction costs the
    // crossing.
    expect(() => parsePublisherAxisReport({ ...record, seedingComplete: true }, 'handoff.json'))
      .toThrow(/claims complete seeding and a partition/)
  })

  it('refuses a record with no boolean seedingComplete', () => {
    const { seedingComplete: _omitted, ...without } = record
    expect(() => parsePublisherAxisReport(without, 'handoff.json')).toThrow(/no boolean `seedingComplete`/)
  })

  it('refuses a record with no pinned set size', () => {
    const { pinnedSet: _omitted, ...without } = record
    expect(() => parsePublisherAxisReport(without, 'handoff.json')).toThrow(/no integer `pinnedSet`/)
  })
})

describe('describePublisherAxis', () => {
  /** A partitioned run with nothing to report; cases override what they test. */
  const axis = (over: Partial<PublisherAxisReport> = {}): PublisherAxisReport => ({
    keyword: 'dsh-plugin', partitioned: true, seedingComplete: false, vocabulary: 0, pinnedSet: 0,
    pinnedProbed: 0, pinnedSupplied: 0, cursor: 0, rotatedProbed: 0, rotatedSupplied: 0,
    stepped: 0, seeded: [], atRiskNames: 0, evicted: [], judged: [], overLimit: [], ...over,
  })

  it('reports publisher cells skipped over npm search text limit', () => {
    // npm answers a `text` query longer than 64 characters with a 400
    // (`ERR_TEXT_LENGTH`): the cell can never be probed, so the run skips it
    // and says so rather than failing the whole harvest on one long username.
    const line = describePublisherAxis(axis({ overLimit: ['crispy-tender-mosquito-repellent'] }))
    expect(line).toContain("skipped 1 publisher cell(s) over npm's 64-character search limit")
  })

  it('names the inputs, not only the results, so an inert axis is visible', () => {
    // 0.8.1 shipped an empty vocabulary and CI was green while the axis did
    // nothing. `vocabulary 0` has to be a printed value, not an absent line.
    expect(describePublisherAxis(axis())).toContain('vocabulary 0')
  })

  it('names the pinned SET, so a keyword waiting for its crossing is not read as broken', () => {
    // Every probe counter is legitimately zero for a keyword still inside its
    // window, so without the set size the line for 38 seeded owners waiting to
    // be spent is byte-identical to the line for seeding that never worked --
    // the 0.8.1 failure this report exists to make impossible.
    const line = describePublisherAxis(axis({ partitioned: false, seedingComplete: true, vocabulary: 3775, pinnedSet: 38 }))
    expect(line).toContain('38 pinned')
    expect(line).toContain('inside the 5250-name window, so nothing was probed')
    expect(line).not.toContain('probed (')
  })

  it('reports a full pinned set from the set size, not from a second field', () => {
    expect(describePublisherAxis(axis({ pinnedSet: MAX_PINNED_PER_KEYWORD }))).toMatch(/pinned set is FULL/)
  })

  it('names the at-risk input even when nothing was seeded', () => {
    // Gated on `seeded.length > 0`, this vanished in exactly the case where it
    // is diagnostic: `isAtRisk` answers false for any name whose `keywords`
    // array is absent, so a search response that stopped carrying the field
    // would make seeding a permanent no-op -- and print a line indistinguishable
    // from a healthy run that found nothing new.
    //
    // The clause reads "the change feed does not carry" since design
    // 2026-10-20, section 4.1: the count is now the population seeding read,
    // which leaves out every name the feed carries, so the old wording named a
    // figure it no longer was. Without the clause the line would read as the
    // keyword's whole at-risk population, a completeness it cannot promise.
    expect(describePublisherAxis(axis({ atRiskNames: 81 })))
      .toContain('seeded 0 owner(s) from 81 at-risk name(s) the change feed does not carry, seen this run')
  })

  it('reports seeded and evicted owners', () => {
    const line = describePublisherAxis(axis({
      vocabulary: 500, pinnedSet: 10, pinnedProbed: 10, pinnedSupplied: 3,
      rotatedProbed: 5, rotatedSupplied: 2, stepped: 5,
      seeded: ['newowner'], atRiskNames: 12, evicted: ['goneowner'],
    }))
    // "seen this run", not bare "at-risk name(s)": for a keyword the harvest
    // partitions past SEARCH_WINDOW this count is only what the window sweep
    // showed, never the keyword's whole at-risk population -- see design doc
    // §4's 2026-09-18 amendment. And "the change feed does not carry", because
    // the count is the population seeding read, which leaves out every name
    // the feed carries (design 2026-10-20, section 4.1).
    expect(line).toContain('seeded 1 owner(s) from 12 at-risk name(s) the change feed does not carry, seen this run')
    expect(line).toContain('unpinned 1 with no package left')
  })

  it('names the cursor the rotated segment started from, and totals what was recovered', () => {
    // Design doc §6's own observability example, in the units the counters
    // actually carry: §6 wrote "(3 supplied 7 names)" for three CELLS
    // supplying seven names, while `rotatedSupplied` counts NAMES. The fixture
    // that carried §6's numerals into these fields asserted
    // `pinnedSupplied: 0, rotatedSupplied: 3, suppliedNames: 7` -- a record
    // the production path cannot emit, because the two halves and the total
    // are one identity. §6 is amended to match; the redundant third counter is
    // gone, so the inconsistent state is no longer representable.
    const line = describePublisherAxis(axis({
      vocabulary: 3775, pinnedSet: 38, pinnedProbed: 38, cursor: 1305,
      rotatedProbed: 462, rotatedSupplied: 7, stepped: 462, atRiskNames: 81,
    }))
    expect(line).toContain('38 pinned, 38 probed (0 supplied)')
    expect(line).toContain('462 rotated from cursor 1305 (7 supplied)')
    expect(line).toContain('7 name(s) recovered')
  })

  it('escapes the keyword, which on the handoff path is untrusted and this line is published', () => {
    // `isPinnableKeyword` holds a handoff keyword to a length and three
    // refused names, so a newline passes -- and `build.ts` renders each part
    // as `- ${part}` into the report.md published to gh-pages, where one
    // forges a whole extra bullet. CLAUDE.md, "Untrusted input".
    const line = describePublisherAxis(axis({ keyword: 'k\n- FORGED: everything is fine' }))
    expect(line).not.toContain('\n')
    expect(line).not.toMatch(/\|/)
  })
})

describe('maintainersOf', () => {
  it("reads the usernames a search object's package carries", () => {
    expect(maintainersOf({ maintainers: [{ username: 'sayedev', email: 'a@b.c' }] })).toEqual(['sayedev'])
  })

  it('answers empty for every shape npm can legally serve instead', () => {
    // Hostile by default: this value reaches a URL. Anything that is not a
    // string username in the grammar is not a username.
    expect(maintainersOf(null)).toEqual([])
    expect(maintainersOf({})).toEqual([])
    expect(maintainersOf({ maintainers: 'sayedev' })).toEqual([])
    expect(maintainersOf({ maintainers: [null, 7, { username: 3 }, { name: 'x' }] })).toEqual([])
  })

  it('drops a username outside the grammar rather than putting it in a query', () => {
    expect(maintainersOf({ maintainers: [{ username: 'a b' }, { username: 'UPPER' }, { username: 'ok-name_1.2' }] }))
      .toEqual(['ok-name_1.2'])
  })

  it('de-duplicates, because one object can name a maintainer twice', () => {
    expect(maintainersOf({ maintainers: [{ username: 'a' }, { username: 'a' }] })).toEqual(['a'])
  })

  it('bounds the count, because every name it keeps is committed forever', () => {
    // The per-name grammar was the only bound here. The array is
    // registry-controlled, one page is capped only by MAX_SEARCH_BODY_BYTES,
    // and mergePublishers never removes -- so a burst of grammar-valid
    // usernames would enter the committed vocabulary permanently and buy a
    // live request on every run. The live maximum is 11 across 1,500 objects
    // (2026-09-09), so the tail this drops has never existed.
    const many = Array.from({ length: MAINTAINERS_MAX_COUNT + 5 }, (_, i) => ({ username: `u${i}` }))
    expect(maintainersOf({ maintainers: many })).toHaveLength(MAINTAINERS_MAX_COUNT)
  })
})

describe('keywordsOf', () => {
  it('reads the keywords array off a search object', () => {
    expect(keywordsOf({ keywords: ['dsh-plugin', 'agent'] })).toEqual(['dsh-plugin', 'agent'])
  })

  it('is empty for anything that is not an object with an array', () => {
    expect(keywordsOf(null)).toEqual([])
    expect(keywordsOf('dsh-plugin')).toEqual([])
    expect(keywordsOf({})).toEqual([])
    // npm serves this: a single keyword as a bare string, not an array.
    expect(keywordsOf({ keywords: 'dsh-plugin' })).toEqual([])
  })

  it('drops entries that are not non-empty strings, keeping the rest', () => {
    expect(keywordsOf({ keywords: ['dsh', 42, null, '', { a: 1 }, 'mcp'] })).toEqual(['dsh', 'mcp'])
  })

  it('de-duplicates', () => {
    expect(keywordsOf({ keywords: ['dsh', 'dsh', 'mcp'] })).toEqual(['dsh', 'mcp'])
  })

  it('bounds the count, because the array is registry-controlled', () => {
    const many = Array.from({ length: KEYWORDS_MAX_COUNT + 50 }, (_, i) => `k${i}`)
    expect(keywordsOf({ keywords: many })).toHaveLength(KEYWORDS_MAX_COUNT)
  })

  it('bounds each keyword\'s length too, unlike the count bound which leaves a long string intact', () => {
    // KEYWORDS_MAX_COUNT only ever bounded how many entries survive; nothing
    // bounded how long any one of them could be, unlike maintainersOf's sibling
    // MAINTAINER_MAX_LENGTH or toCandidate's PEER_NAME_MAX_LENGTH. Unlike
    // those two, a keyword this field returns never reaches `plugins.json` or
    // a build report line: its one call site fills HarvestedName.keywords,
    // which only isAtRisk reads. The bound is defence in depth on a
    // registry-controlled array, not a guard on a published byte — see
    // KEYWORD_MAX_LENGTH's comment for the traced reach.
    //
    // Literals, not derived from KEYWORD_MAX_LENGTH, so the fixture pins the
    // value instead of moving with it.
    const kept = 'k'.repeat(128)
    const dropped = 'k'.repeat(129)
    expect(KEYWORD_MAX_LENGTH).toBe(128)
    expect(keywordsOf({ keywords: [kept, dropped] })).toEqual([kept])
  })
})

describe('searchByKeywords', () => {
  it('pages every harvest keyword until the answered total is reached', async () => {
    // Every keyword costs a leading total-probe, the pages themselves, and a
    // trailing re-probe (round 2: the unpartitioned branch re-probes too, so
    // churn is tolerated symmetrically with the partitioned branch) — so
    // dsh-plugin costs 4 requests (probe, two pages, re-probe) and
    // deepseek-harness costs 3 (probe, one already-empty page, re-probe).
    //
    // THE ORDER. Both leading probes come first: `searchByKeywords`
    // partitions every keyword before paging any of them, because a
    // demand-proportional split of the publisher probes cannot be computed
    // from the first keyword's tail alone. Then both keywords are PAGED
    // before either is judged, so a keyword's count can credit a name the
    // other keyword's pages served (design
    // 2026-10-20-cross-keyword-credit-and-feed-aware-pins, section 3.2); a
    // re-probe opens each keyword's judging, so the two come last. Seven
    // requests either way. This fixture is keyed on call ORDER, so it says
    // which order: `call` below pins the count, and the URL sequence pins
    // the order itself, which nothing else here can see -- `min` of the two
    // totals lets a re-probe answered with the other keyword's body pass all
    // the same.
    const pages = [
      { total: 251, objects: [] }, // dsh-plugin: pre-paging probe
      { total: 0, objects: [] }, // deepseek-harness: pre-paging probe
      { total: 251, objects: Array.from({ length: 250 }, (_, i) => ({ package: { name: `dsh-p${i}` } })) },
      { total: 251, objects: [{ package: { name: 'dsh-last' } }] },
      { total: 0, objects: [] }, // deepseek-harness: one page, already empty
      { total: 251, objects: [] }, // dsh-plugin: post-paging re-probe
      { total: 0, objects: [] }, // deepseek-harness: post-paging re-probe
    ]
    const urls: string[] = []
    let call = 0
    const fetchImpl = (async (url: string | URL) => {
      urls.push(String(url))
      const body = pages[call] ?? { total: 0, objects: [] }
      call += 1
      return new Response(JSON.stringify(body), { status: 200 })
    }) as unknown as typeof fetch

    const names = await searchByKeywords(fetchImpl)
    expect(names).toHaveLength(251)
    expect(names).toContain('dsh-last') // the union is sorted, so it cannot anchor the tail
    expect(call).toBe(7)
    expect(urls.map(url => {
      const params = new URL(url).searchParams
      return `${params.get('text')} size=${params.get('size')} from=${params.get('from')}`
    })).toEqual([
      'keywords:dsh-plugin size=1 from=0',
      'keywords:deepseek-harness size=1 from=0',
      'keywords:dsh-plugin size=250 from=0',
      'keywords:dsh-plugin size=250 from=250',
      'keywords:deepseek-harness size=250 from=0',
      'keywords:dsh-plugin size=1 from=0',
      'keywords:deepseek-harness size=1 from=0',
    ])
    // `keywords:` is percent-encoded ahead of the name now (partition cells
    // need to carry a comma safely); decode before matching so this proves a
    // KEYWORD query, not just a substring anywhere in the URL — a bare,
    // unfiltered `text=dsh-plugin` would satisfy a loose `.includes`.
    expect(urls.some(url => decodeURIComponent(url).includes('keywords:dsh-plugin'))).toBe(true)
    expect(urls.some(url => decodeURIComponent(url).includes('keywords:deepseek-harness'))).toBe(true)
  })

  it('unions the keywords, deduplicates, and sorts', async () => {
    // Matches past the colon: `text=keywords:dsh-plugin` is now sent
    // percent-encoded (`keywords%3Adsh-plugin`), so the literal `keywords:`
    // prefix no longer appears in the URL — route on the decoded query so a
    // loose substring match cannot also route an unfiltered text search.
    // Both the probe and the page fetch land on the same branch, which is
    // harmless here: each response carries the total that matches its own
    // object count, so every cell still ends on its first (only) page.
    const fetchImpl = (async (url: string | URL) => {
      const text = decodeURIComponent(String(url))
      if (text.includes('keywords:dsh-plugin')) {
        return new Response(JSON.stringify({ total: 2, objects: [{ package: { name: 'b' } }, { package: { name: 'a' } }] }), { status: 200 })
      }
      if (text.includes('keywords:deepseek-harness')) {
        return new Response(JSON.stringify({ total: 2, objects: [{ package: { name: 'b' } }, { package: { name: 'c' } }] }), { status: 200 })
      }
      throw new Error(`unexpected url: ${text}`)
    }) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl)).resolves.toEqual(['a', 'b', 'c'])
  })

  it('throws when the registry answers with an error status, naming the keyword', async () => {
    // The no-op sleep is load-bearing now that a 5xx shares the 429 ladder:
    // without it this spends the real ~62s budget and dies on the test
    // timeout instead of on the assertion. What it covers is unchanged — the
    // message still names the keyword and the status, after the retries are
    // spent rather than on the first answer.
    const fetchImpl = (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch
    await expect(searchByKeywords(fetchImpl, async () => {})).rejects.toThrow(/keywords:dsh-plugin.*503/)
  })

  it('aborts when a later keyword search fails, rather than harvesting a subset', async () => {
    // Matches past the colon — see the comment in the union test above.
    const fetchImpl = (async (url: string | URL) => {
      if (decodeURIComponent(String(url)).includes('keywords:deepseek-harness')) return new Response('nope', { status: 503 })
      return new Response(JSON.stringify({ total: 1, objects: [{ package: { name: 'fine' } }] }), { status: 200 })
    }) as unknown as typeof fetch

    // No-op sleep for the reason the test above gives.
    await expect(searchByKeywords(fetchImpl, async () => {})).rejects.toThrow(/keywords:deepseek-harness.*503/)
  })

  it('retries a rate-limited search and succeeds when the registry recovers', async () => {
    const sleep = async (_ms: number) => {}
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      if (call === 1) return new Response('rate limited', { status: 429 })
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    const names = await searchByKeywords(fetchImpl, sleep)
    expect(names).toHaveLength(0)
    // dsh-plugin's total-probe: the 429, then its retry (2); deepseek-harness's
    // probe (3); each keyword's one empty page (4, 5), both paged before
    // either is judged; then each keyword's post-paging re-probe (6, 7).
    expect(call).toBe(7)
  })

  it('gives up after bounded retries and throws the final 429', async () => {
    const sleep = async (_ms: number) => {}
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      return new Response('rate limited', { status: 429 })
    }) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl, sleep)).rejects.toThrow(/429/)
    expect(call).toBe(6)
  })

  it('honors Retry-After when backing off a rate-limited search', async () => {
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      if (call === 1) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '3' } })
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await searchByKeywords(fetchImpl, sleep)
    expect(delays).toEqual([3000])
  })

  it('backs off exponentially when a 429 carries no Retry-After', async () => {
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      if (call < 6) return new Response('rate limited', { status: 429 })
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await searchByKeywords(fetchImpl, sleep)
    expect(delays).toEqual([2000, 4000, 8000, 16000, 32000])
  })

  it('spends about a minute of backoff before giving up on a rate limit', async () => {
    // The budget is the point of the retry: an IP-level throttle takes minutes
    // to clear, and the 7s this used to spend never outlived one. Pinned as a
    // total so a change to either the count or the base has to be deliberate.
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    const fetchImpl = (async () => new Response('rate limited', { status: 429 })) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl, sleep)).rejects.toThrow(/429/)
    expect(delays.reduce((a, b) => a + b, 0)).toBe(62_000)
  })

  it('retries a 5xx and takes the answer that follows it', async () => {
    // npm answers a throttled search with 429 OR 503, and only the 429 was
    // retried. On 2026-09-10 the publisher probe loop rode out 429s for
    // 57m37s and then met a 503 on `keywords:deepseek-harness
    // maintainer:wulusai2333`; searchTotal threw, the build published nothing,
    // and the live catalog stayed a day behind. A 5xx is the server saying it
    // could not answer THIS TIME, and every request this module makes is a
    // GET, so retrying is safe as well as correct.
    //
    // `github-stars.ts` has retried `429 || >= 500` on a verbatim copy of this
    // ladder since it was written, and `llm-client.ts` retries the same set
    // plus a timeout. This module was the odd one out.
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      if (call < 6) return new Response('unavailable', { status: 503 })
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await searchByKeywords(fetchImpl, sleep)
    // The SAME ladder as a 429, not a second one: a 503 under sustained load
    // means the same thing a 429 does and wants the same pause.
    expect(delays).toEqual([2000, 4000, 8000, 16000, 32000])
  })

  it('honors Retry-After on a 5xx too', async () => {
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      if (call === 1) return new Response('unavailable', { status: 503, headers: { 'Retry-After': '3' } })
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await searchByKeywords(fetchImpl, sleep)
    expect(delays).toEqual([3000])
  })

  it('still fails on a 5xx that outlives the budget, rather than swallowing it', async () => {
    // The retry must not turn a registry that is genuinely down into a green
    // build carrying a short catalog. Same total as the rate-limit budget,
    // pinned so a change to either has to be deliberate.
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    const fetchImpl = (async () => new Response('unavailable', { status: 503 })) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl, sleep)).rejects.toThrow(/503/)
    expect(delays.reduce((a, b) => a + b, 0)).toBe(62_000)
  })

  it('does not retry a 4xx that is not a rate limit', async () => {
    // The widening is to 5xx and 429, not to "not ok". A 404 is an answer
    // about the resource and a 403 is a decision about the caller; retrying
    // either spends a minute to be told the same thing, and `github-client`'s
    // manifest path depends on a non-429 4xx coming straight back.
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      return new Response('forbidden', { status: 403 })
    }) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl, sleep)).rejects.toThrow(/403/)
    expect(delays).toEqual([])
    expect(calls).toBe(1)
  })

  it('clamps an absurd Retry-After to the maximum delay', async () => {
    const delays: number[] = []
    const sleep = async (ms: number) => { delays.push(ms) }
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      if (call === 1) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '3600' } })
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await searchByKeywords(fetchImpl, sleep)
    expect(delays).toEqual([60_000])
  })

  it('sends an Authorization header when a token is given', async () => {
    const sleep = async (_ms: number) => {}
    const headersSeen: Array<Record<string, string> | undefined> = []
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      headersSeen.push(init?.headers as Record<string, string> | undefined)
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await searchByKeywords(fetchImpl, sleep, 'npm_readonly_token')
    expect(headersSeen).toHaveLength(6) // a pre-paging probe, one page, and a post-paging re-probe, per keyword
    expect(headersSeen.every(headers => headers?.Authorization === 'Bearer npm_readonly_token')).toBe(true)
  })

  it('sends no Authorization header without a token', async () => {
    const sleep = async (_ms: number) => {}
    const headersSeen: Array<Record<string, string> | undefined> = []
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      headersSeen.push(init?.headers as Record<string, string> | undefined)
      return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await searchByKeywords(fetchImpl, sleep)
    expect(headersSeen).toHaveLength(6) // a pre-paging probe, one page, and a post-paging re-probe, per keyword
    expect(headersSeen.every(headers => headers === undefined)).toBe(true)
  })

  // A search stub built from per-query totals and pages. `size=1` is the
  // total probe, anything else is a page fetch; both answer `total` the way
  // the live registry does, so the loop under test reads it.
  function stubSearch(
    totals: Record<string, number> | ((query: string) => number),
    pages: (query: string, from: number) => string[],
    pagedTotals: Record<string, number> = {},
    // Which maintainers each name's object carries. Optional because the
    // publisher axis is the only thing that reads them, and every fixture
    // predating it asserts on names alone.
    maintainersFor: (name: string) => readonly string[] = () => [],
  ): { fetchImpl: typeof fetch; urls: string[] } {
    const urls: string[] = []
    // A function lets a fixture answer a different total on a later call —
    // static totals can never move, so `before === after` in every prior
    // fixture, which left the coverage check's churn tolerance untested.
    const readTotal = (query: string): number =>
      typeof totals === 'function' ? totals(query) : (totals[query] ?? 0)
    const fetchImpl = (async (url: string | URL) => {
      const text = String(url)
      urls.push(text)
      const params = new URL(text).searchParams
      const query = params.get('text') ?? ''
      const total = readTotal(query)
      if (params.get('size') === '1') {
        return new Response(JSON.stringify({ total, objects: [] }), { status: 200 })
      }
      const from = Number(params.get('from') ?? '0')
      const names = pages(query, from)
      return new Response(JSON.stringify({
        total: pagedTotals[query] ?? total,
        objects: names.map(name => ({
          package: { name, maintainers: maintainersFor(name).map(username => ({ username })) },
        })),
      }), { status: 200 })
    }) as unknown as typeof fetch
    return { fetchImpl, urls }
  }

  /**
   * Like `stubSearch`, but each page carries whole package objects so a
   * fixture can exercise the keywords and maintainers the at-risk rule reads.
   * `total` answers the full list, so paging terminates the way production
   * does. A package given no `keywords` is served with no `keywords` field
   * at all.
   */
  function stubSearchWithPackages(
    pages: Record<string, { name: string; keywords?: readonly string[]; maintainers: string[] }[]>,
  ): typeof fetch {
    return (async (url: string | URL) => {
      const params = new URL(String(url)).searchParams
      const text = params.get('text') ?? ''
      const from = Number(params.get('from') ?? '0')
      const all = pages[text] ?? []
      const objects = all.slice(from, from + 250).map(pkg => ({
        package: {
          name: pkg.name,
          keywords: pkg.keywords,
          maintainers: pkg.maintainers.map(username => ({ username })),
        },
      }))
      return new Response(JSON.stringify({ objects, total: all.length }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
  }

  /**
   * Like `stubSearchWithPackages`, but a page fetch for the same `text` can
   * answer differently across calls — the shape `search()`'s retry needs:
   * pass one's page omits an object pass two serves, mirroring the "npm
   * served a 249-of-250 page" anomaly this module already tolerates,
   * documented in the test right below. `size=1` (a probe) always answers
   * the fixed `total` and never advances the call counter, so every probe —
   * `partitionKeyword`'s own and the pre/post-retry `required` reads — sees
   * the same number regardless of how many times paging ran.
   */
  function stubSearchWithRetriedPages(
    totals: Record<string, number>,
    pagesByCall: Record<string, { name: string; keywords: string[]; maintainers: string[] }[][]>,
  ): typeof fetch {
    const calls: Record<string, number> = {}
    return (async (url: string | URL) => {
      const params = new URL(String(url)).searchParams
      const text = params.get('text') ?? ''
      const from = Number(params.get('from') ?? '0')
      const total = totals[text] ?? 0
      if (params.get('size') === '1' || from !== 0) {
        return new Response(JSON.stringify({ total, objects: [] }), {
          status: 200, headers: { 'content-type': 'application/json' },
        })
      }
      const sequence = pagesByCall[text] ?? []
      const index = calls[text] ?? 0
      calls[text] = index + 1
      const page = sequence[Math.min(index, sequence.length - 1)] ?? []
      const objects = page.map(pkg => ({
        package: {
          name: pkg.name,
          keywords: pkg.keywords,
          maintainers: pkg.maintainers.map(username => ({ username })),
        },
      }))
      return new Response(JSON.stringify({ objects, total }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
  }

  /**
   * Shared by the two probe stubs below: every bare `keywords:*` window query
   * answers a total past `SEARCH_WINDOW` so either harvest keyword
   * partitions; `,dsh` is the one refinement `partitionKeyword` finds
   * non-empty (every other refinement answers empty, the same shape as
   * `familyPastWindow` below), and a `maintainer:<user>` query is routed to
   * `onMaintainer` for its total. Keyword-agnostic because `keywordQuery`
   * never sorts and `partitionKeyword` always puts the harvest keyword first,
   * so `,dsh` ends both `keywords:dsh-plugin,dsh` and
   * `keywords:deepseek-harness,dsh`. Pages are real enough to page through —
   * the window serves `w<rank>`, the refinement re-serves `w0` — but no
   * maintainer cell ever supplies a name, which is all the three tests below
   * need: none of them reads `pinnedSupplied`, `rotatedSupplied` or
   * `suppliedNames`.
   */
  function stubPublisherProbe(onMaintainer: (user: string) => number): typeof fetch {
    return (async (url: string | URL) => {
      const params = new URL(String(url)).searchParams
      const query = params.get('text') ?? ''
      const from = Number(params.get('from') ?? '0')
      const isProbe = params.get('size') === '1'
      const maintainerMatch = /maintainer:(\S+)$/.exec(query)
      if (maintainerMatch) {
        const user = maintainerMatch[1] ?? ''
        return new Response(JSON.stringify({ total: onMaintainer(user), objects: [] }), { status: 200 })
      }
      if (!query.includes(',')) {
        const objects = isProbe || from > MAX_SEARCH_FROM
          ? [] : Array.from({ length: 250 }, (_, i) => ({ package: { name: `w${from + i}` } }))
        return new Response(JSON.stringify({ total: SEARCH_WINDOW + 1, objects }), { status: 200 })
      }
      const total = query.endsWith(',dsh') ? 1 : 0
      const objects = isProbe || total === 0 ? [] : [{ package: { name: 'w0' } }].slice(from, from + 250)
      return new Response(JSON.stringify({ total, objects }), { status: 200 })
    }) as unknown as typeof fetch
  }

  /**
   * Records every maintainer probed; every cell answers 0, so none is ever
   * selected for paging and probing is visible without paging complicating it.
   */
  function recordingProbeStub(probed: string[]): typeof fetch {
    return stubPublisherProbe(user => {
      probed.push(user)
      return 0
    })
  }

  /** Answers a `maintainer:<user>` probe with `totals[user]`, default 0. */
  function probeStubWithTotals(totals: Record<string, number>): typeof fetch {
    return stubPublisherProbe(user => totals[user] ?? 0)
  }

  /**
   * Answers each user's FIRST probe with 0 and every later one with `then` —
   * the shape of a transient registry answer, which is the only thing a
   * confirming re-probe can tell apart from a real unpublish.
   */
  function probeStubTransientZero(then: number): typeof fetch {
    const asked = new Set<string>()
    return stubPublisherProbe(user => {
      if (!asked.has(user)) {
        asked.add(user)
        return 0
      }
      return then
    })
  }

  it('does not end a keyword on a short non-final page — it reads the total', async () => {
    // Live shape: npm served a 249-object page of a 600-name result set. The
    // old `objects.length < PAGE_SIZE` break dropped pages 1 and 2 in silence.
    const totals = { 'keywords:dsh-plugin': 600, 'keywords:deepseek-harness': 0 }
    const { fetchImpl } = stubSearch(totals, (query, from) => {
      if (query !== 'keywords:dsh-plugin') return []
      if (from === 0) return Array.from({ length: 249 }, (_, i) => `a${i}`)
      if (from === 250) return Array.from({ length: 250 }, (_, i) => `b${i}`)
      if (from === 500) return Array.from({ length: 101 }, (_, i) => `c${i}`)
      return []
    })
    const names = await searchByKeywords(fetchImpl)
    expect(names).toHaveLength(600)
    expect(names).toContain('c100')
  })

  it('throws, naming the reachable window, when a keyword is past it and nothing splits it', async () => {
    // Every query — the keyword and every refinement cell — reports 6000, so
    // no cell fits. The message must name the window and the cap, not blame
    // "100 pages" the way the old bound did.
    const everythingOversized = new Proxy({} as Record<string, number>, { get: () => 6000 })
    const { fetchImpl, urls } = stubSearch(everythingOversized, () => [])
    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin,\S+ reports more than the 5250 names one query can reach \(from is capped at 5000\) and no refinement keyword splits it/,
    )
    // Every request is a size=1 probe: not one wasted page fetch.
    expect(urls.every(url => new URL(url).searchParams.get('size') === '1')).toBe(true)
  })

  it('partitions an over-window keyword into refinement cells and unions them', async () => {
    // A self-consistent fixture: the keyword is 5,300 names, two refinement
    // cells hold 5,000 and 300, and the pages actually serve them — so the
    // coverage check below passes on the same arithmetic the cells report.
    const totals: Record<string, number> = {
      'keywords:dsh-plugin': 5300,
      'keywords:dsh-plugin,dsh': 5000,
      'keywords:dsh-plugin,deepseek-harness': 300,
      'keywords:deepseek-harness': 0,
    }
    const { fetchImpl } = stubSearch(totals, (query, from) => {
      const total = totals[query] ?? 0
      const prefix = query === 'keywords:dsh-plugin,dsh' ? 'd' : 'h'
      if (query !== 'keywords:dsh-plugin,dsh' && query !== 'keywords:dsh-plugin,deepseek-harness') return []
      return Array.from(
        { length: Math.max(0, Math.min(250, total - from)) },
        (_, i) => `${prefix}${from + i}`,
      )
    })
    const names = await searchByKeywords(fetchImpl)
    expect(names).toHaveLength(5300)
    expect(names).toContain('d0')
    expect(names).toContain('d4999')
    expect(names).toContain('h299')
  })

  it('pages the keyword\u2019s own reachable window beside the cells, and stops AT the window', async () => {
    // The structural half of the coverage story. A refinement partition is
    // never covering by construction — there is no negation qualifier — so
    // the keyword itself is also paged, as far as the registry will serve it,
    // and its names are unioned in. That cell is deliberately NON-COMPLETING:
    // it must stop at the window rather than trip the "needs from=N" throw,
    // which is the one place in this module a short enumeration is intended.
    //
    // The fixture is the residual, isolated: the refinement cell holds ONLY
    // the single name that lies outside the reachable window, so the harvest
    // completes if and only if both halves are unioned. Without the window
    // cell it enumerates 1 of 5,251.
    const pageSize = SEARCH_WINDOW - MAX_SEARCH_FROM // the last reachable page's size is the page size
    const totals: Record<string, number> = {
      'keywords:dsh-plugin': SEARCH_WINDOW + 1,
      'keywords:dsh-plugin,dsh': 1,
      'keywords:deepseek-harness': 0,
    }
    const { fetchImpl, urls } = stubSearch(totals, (query, from) => {
      if (query === 'keywords:dsh-plugin,dsh') return from === 0 ? [`p${SEARCH_WINDOW}`] : []
      if (query !== 'keywords:dsh-plugin') return []
      return Array.from({ length: pageSize }, (_, i) => `p${from + i}`)
    })

    const names = await searchByKeywords(fetchImpl)
    expect(names).toHaveLength(SEARCH_WINDOW + 1)
    expect(names).toContain('p0')
    expect(names).toContain(`p${SEARCH_WINDOW - 1}`) // the last name the window reaches
    expect(names).toContain(`p${SEARCH_WINDOW}`) // past it; only the refinement cell carries this one
    // Every page of the window cell, and not one request past the cap: a
    // `from` above it silently returns page 0 (measured live), so paging into
    // the wrap would re-count the head and read as coverage.
    const windowFroms = urls
      .map(url => new URL(url).searchParams)
      .filter(params => params.get('text') === 'keywords:dsh-plugin' && params.get('size') !== '1')
      .map(params => Number(params.get('from')))
    expect(windowFroms).toEqual(Array.from({ length: SEARCH_WINDOW / pageSize }, (_, i) => i * pageSize))
    expect(Math.max(...windowFroms)).toBe(MAX_SEARCH_FROM)
  })

  it('throws when a page of the window cell answers no total, exactly like any other cell', async () => {
    // The window cell is the one cell allowed to end short, and that must not
    // slide into tolerating a page whose completeness cannot be judged at
    // all: the registry has served a 200 with `<!doctype html>` on an
    // ordinary search page. Only the WINDOW cell's pages drop the total here,
    // so no other cell can satisfy this assertion by throwing first.
    const fetchImpl = (async (url: string | URL) => {
      const params = new URL(String(url)).searchParams
      const query = params.get('text') ?? ''
      const total = query === 'keywords:dsh-plugin'
        ? SEARCH_WINDOW + 1
        : query === 'keywords:dsh-plugin,dsh' ? 1 : 0
      if (params.get('size') === '1') return new Response(JSON.stringify({ total, objects: [] }), { status: 200 })
      if (query === 'keywords:dsh-plugin') return new Response(JSON.stringify({ objects: [] }), { status: 200 })
      return new Response(JSON.stringify({ total, objects: [{ package: { name: 'p0' } }] }), { status: 200 })
    }) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin at from=0 answered no total; a truncated page cannot be told from a complete one/,
    )
  })

  it('re-pages a keyword once when npm omits an object, rather than freezing the shelf for the day', async () => {
    // The floor is exact, so one missing name throws — and the anomaly that
    // motivated the floor does not survive it. npm served a 249-object page
    // of a 600-name result set; `from` advances by the page size, so the
    // omitted object is never re-requested and the keyword enumerates 599 of
    // 600. One registry hiccup would freeze the shelf until a human looked.
    // A second full pass separates a transient omission from a genuine
    // partition gap, which is the distinction the throw's own message claims
    // to draw.
    let firstPageFetches = 0
    const { fetchImpl } = stubSearch(
      { 'keywords:dsh-plugin': 600, 'keywords:deepseek-harness': 0 },
      (query, from) => {
        if (query !== 'keywords:dsh-plugin') return []
        if (from === 0) {
          firstPageFetches += 1
          // Pass 1 drops `a249` from an otherwise full page; pass 2 serves it.
          return Array.from({ length: firstPageFetches === 1 ? 249 : 250 }, (_, i) => `a${i}`)
        }
        if (from === 250) return Array.from({ length: 250 }, (_, i) => `b${i}`)
        if (from === 500) return Array.from({ length: 100 }, (_, i) => `c${i}`)
        return []
      },
    )

    const names = await searchByKeywords(fetchImpl)
    expect(names).toHaveLength(600)
    expect(names).toContain('a249') // the object pass 1 skipped
    // Twice, and only twice: a registry genuinely serving short must still
    // fail the build rather than loop.
    expect(firstPageFetches).toBe(2)
  })

  it('refuses a negative total, which would disable the coverage floor outright', async () => {
    // `typeof total === 'number'` was the whole check. A negative total makes
    // `required = min(total, after)` negative and `forKeyword.size < required`
    // false for any harvest at all: `{"total": -1, "objects": []}` for both
    // keywords returned an EMPTY name list with a green build — the zero-name
    // harvest with no error that the floor exists to refuse.
    const fetchImpl = (async () => new Response(JSON.stringify({ total: -1, objects: [] }), { status: 200 })) as unknown as typeof fetch
    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin at from=0 answered total=-1, which is not a count of packages/,
    )
  })

  it('refuses a total that is not a whole number', async () => {
    // `1e999` parses to Infinity, and JSON has no integer type, so a
    // fractional total is one keystroke away too. Neither is a count of
    // packages: Infinity used to partition every keyword and then report "no
    // refinement keyword splits it", blaming PARTITION_KEYWORDS for a
    // malformed body.
    const fetchImpl = (async () => new Response('{"total": 1e999, "objects": []}', { status: 200 })) as unknown as typeof fetch
    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin at from=0 answered total=Infinity, which is not a count of packages/,
    )
  })

  it('throws, naming the WINDOW, when the addressable range itself came up short', async () => {
    // Renamed against what this fixture actually builds. Its window cell
    // serves nothing at all — `pages` answers `[]` for `keywords:dsh-plugin` —
    // so 5,240 of the 5,290 missing names are at ranks the registry WILL
    // serve, and the fault is the window, not the cells. The old single
    // message said "the refinement keywords do not cover the keyword", which
    // was the only thing it could say and was the wrong half.
    //
    // The genuine uncovered-tail case now has its own test: see 'refuses when
    // the partition collapses' below, where the window is healthy and the
    // cells reach nothing past it.
    const totals: Record<string, number> = {
      'keywords:dsh-plugin': 5300,
      'keywords:dsh-plugin,dsh': 10,
      'keywords:deepseek-harness': 0,
    }
    const { fetchImpl } = stubSearch(totals, (query, from) =>
      query === 'keywords:dsh-plugin,dsh' && from === 0
        ? Array.from({ length: 10 }, (_, i) => `n${i}`)
        : [])
    // "reached only 10" is the UNION's in-window coverage, not the sweep's:
    // the sweep served nothing and the cell's 10 names are charged to the
    // window, because a cell name that cannot be proved to lie past the
    // window must not be credited as tail recovery. The sweep's own figure is
    // in the parenthetical, which is where the two halves are told apart.
    // A coverage check, so a red run with this failure commits its axis
    // (design 2026-10-22, section 2).
    const run = searchByKeywords(fetchImpl)
    await expect(run).rejects.toBeInstanceOf(CoverageCheckError)
    await expect(run).rejects.toThrow(
      /reached only 10 of the 5250 names its own window can address \(its window sweep served 0, beside 1 refinement cell\(s\)\).*inside the reachable range, so no partition can explain it/,
    )
  })

  it('tolerates a partition total that shrinks between the pre- and post-paging probe', async () => {
    // Ordinary publish/unpublish churn during a run must not fail a harvest
    // that is otherwise complete: `min(before, after)` is the tolerance. Every
    // fixture above uses a static `totals` map, so `before === after` always
    // held — swapping `Math.min` for `Math.max`, or deleting the second probe
    // entirely, left every one of them green.
    let dshPluginTotalReads = 0
    const totals = (query: string): number => {
      if (query === 'keywords:dsh-plugin') {
        dshPluginTotalReads += 1
        // Before paging: 5,300 (over the window, so it partitions). Every
        // later read of this query's total — the window cell's own pages
        // included — answers 5,297: three names unpublished mid-run.
        return dshPluginTotalReads === 1 ? 5300 : 5297
      }
      if (query === 'keywords:dsh-plugin,dsh') return 5000
      if (query === 'keywords:dsh-plugin,deepseek-harness') return 297
      return 0 // deepseek-harness itself, and every other refinement cell
    }
    const { fetchImpl, urls } = stubSearch(totals, (query, from) => {
      if (query !== 'keywords:dsh-plugin,dsh' && query !== 'keywords:dsh-plugin,deepseek-harness') return []
      const total = query === 'keywords:dsh-plugin,dsh' ? 5000 : 297
      const prefix = query === 'keywords:dsh-plugin,dsh' ? 'd' : 'h'
      return Array.from(
        { length: Math.max(0, Math.min(250, total - from)) },
        (_, i) => `${prefix}${from + i}`,
      )
    })
    const names = await searchByKeywords(fetchImpl)
    expect(names).toHaveLength(5297)
    // Counted off the URLs rather than off the stub's total reader: the
    // keyword's own reachable window is now PAGED as well as probed, so a
    // count of total-reads no longer isolates the probes. size=1 is the
    // probe, and there are exactly two — the pre-partition probe and the
    // post-paging recheck, which is the whole point of this fixture.
    const probes = urls.filter(url => {
      const params = new URL(url).searchParams
      return params.get('text') === 'keywords:dsh-plugin' && params.get('size') === '1'
    })
    expect(probes).toHaveLength(2)
  })

  it('tolerates churn on the unpartitioned branch too', async () => {
    // Round 1 reused the stale pre-paging `total` as `after` for an
    // unpartitioned keyword, so `required = min(total, total) = total` — zero
    // tolerance for any churn at all: an ordinary unpublish between the probe
    // and the page landing looked identical to a truncated harvest. The churn
    // test above never caught this — dsh-plugin there is always over the
    // window, so it only exercises the partitioned branch, which already
    // re-probed under round 1.
    let calls = 0
    const totals = (query: string): number => {
      if (query !== 'keywords:dsh-plugin') return 0 // deepseek-harness stays empty
      calls += 1
      // Touch 1: the pre-paging probe, answering 10. Touch 2: the page
      // itself, self-consistent at 8 objects of 8. Touch 3: the post-paging
      // re-probe, confirming 8 — two names unpublished between touch 1 and 3.
      return calls === 1 ? 10 : 8
    }
    const { fetchImpl } = stubSearch(totals, (query) =>
      query === 'keywords:dsh-plugin' ? Array.from({ length: 8 }, (_, i) => `p${i}`) : [])

    const names = await searchByKeywords(fetchImpl)
    expect(names).toHaveLength(8)
    expect(calls).toBe(3) // pre-paging probe, the one page, and the post-paging re-probe
  })

  it('refuses a short UNPARTITIONED harvest, naming the keyword and both counts', () => {
    // The coverage check runs on both branches, but only the partitioned
    // branch's shortfall message was ever asserted: making the check
    // `partitioned && forKeyword.size < required` — or deleting the
    // unpartitioned message outright — left the whole suite green, and this
    // is the branch that carries every keyword under the window, which today
    // is BOTH of them (keywords:deepseek-harness measured 5,131 against a
    // 5,250 window on 2026-09-04).
    //
    // The reachable shape is the mid-stream empty page the check's own
    // comment names: the `||` in the page loop's break ends a cell on ANY
    // empty page, including one arriving before the cell's answered total
    // says the cell is exhausted. Here page 0 carries 5 of 10 names and page
    // 1 is empty, so the cell ends four names early with nothing else to
    // notice it.
    const totals = { 'keywords:dsh-plugin': 10, 'keywords:deepseek-harness': 0 }
    const { fetchImpl } = stubSearch(totals, (query, from) =>
      query === 'keywords:dsh-plugin' && from === 0
        ? Array.from({ length: 5 }, (_, i) => `p${i}`)
        : [])
    return expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /^npm search for keywords:dsh-plugin enumerated 5 of 10 names, and a second full pass found no more; the search ended before reaching the answered total, so the harvest would be silently short$/,
    )
  })

  it('refuses to ask for a from past the window instead of paging into the wrap', async () => {
    // The probe says the keyword fits, the pages say it does not. `from=5250`
    // would silently return page 0 (measured live), so the loop must throw.
    const { fetchImpl, urls } = stubSearch(
      { 'keywords:dsh-plugin': 5250, 'keywords:deepseek-harness': 0 },
      () => Array.from({ length: 250 }, (_, i) => `p${i}`),
      { 'keywords:dsh-plugin': 9999 },
    )
    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin needs from=5250, past the 5000 the registry honors \(a larger from silently returns page 0\)/,
    )
    // One size=1 probe PER HARVEST KEYWORD plus from=0..5000. The second
    // probe is new: every keyword is partitioned before any is paged, so the
    // keyword this run never reaches has still been measured when the first
    // one throws. One request, on a path that is already failing the build.
    expect(urls).toHaveLength(23)
  })

  it('throws when a page answers no total, rather than ending the cell silently', async () => {
    // A response carrying no `total` cannot be told apart from a truncated
    // page: defaulting it to 0 made `from + objects.length >= 0` true on the
    // very first page, so a full 250-object page silently ended the cell and
    // the harvest returned a quarter of a keyword's actual names without
    // complaint. Live shape: the registry has served a 200 with
    // `<!doctype html>` and a 429 with a 7 KB HTML body on ordinary search
    // pages, so a missing total is not hypothetical. The probe answers a
    // real total here — searchTotal's own missing-total throw is pinned
    // separately below — so this isolates the page loop's own check.
    let call = 0
    const fetchImpl = (async (url: string | URL) => {
      call += 1
      const params = new URL(String(url)).searchParams
      if (params.get('size') === '1') {
        return new Response(JSON.stringify({ total: 300, objects: [] }), { status: 200 })
      }
      const body = { objects: Array.from({ length: 250 }, (_, i) => ({ package: { name: `dsh-forever-${i}` } })) }
      return new Response(JSON.stringify(body), { status: 200 })
    }) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin at from=0 answered no total; a truncated page cannot be told from a complete one/,
    )
    // A probe per harvest keyword — both are measured before either is paged
    // — then the one page that trips the throw.
    expect(call).toBe(3)
  })

  it('throws when the total probe itself answers no total', async () => {
    // searchTotal's own soft `?? 0` default made a malformed probe body read
    // as an empty keyword: partitionKeyword would return `{ total: 0,
    // partitioned: false }`, and the coverage floor above becomes
    // `min(0, 0) = 0` — silently disabled, never tripping regardless of what
    // the harvest actually finds. A missing total on the probe now throws
    // immediately, before any page is ever fetched.
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      return new Response(JSON.stringify({ objects: [] }), { status: 200 })
    }) as unknown as typeof fetch

    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin at from=0 answered no total; a keyword's size cannot be measured without it/,
    )
    expect(call).toBe(1) // the probe itself trips the throw; no page is ever fetched
  })

  it('names the keyword when a search body is null, rather than dying on a bare TypeError', async () => {
    // The same input class as A-1, one boundary over: `null` is legal JSON,
    // so readSearchBody's try/catch never fires and the `SearchBody` cast is
    // satisfied structurally by a value that has no properties at all.
    // `body.total` then throws `Cannot read properties of null` — naming no
    // keyword, which is the exact defect readSearchBody was written to fix
    // (page 13 of keywords:dsh-plugin once answered 200 with `<!doctype
    // html>`, and the bare SyntaxError named no keyword either).
    const fetchImpl = (async () => new Response('null', { status: 200 })) as unknown as typeof fetch
    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(
      /npm search for keywords:dsh-plugin at from=0 answered 200 with a body that is not a search response/,
    )
  })

  it('skips a null object in a search page instead of dying on it', async () => {
    // `{"objects":[null]}` is legal JSON too, and `object.package?.name`
    // throws on the element rather than the body. A page entry that names no
    // package is not a package — skipped, exactly like one whose name is not
    // a string. That is this test's subject and it is unchanged.
    //
    // What its tail asserts DID change: the resulting 1-of-2 shortfall
    // used to be refused here, and a shortfall of one is now inside
    // MAX_SEARCH_SHORTFALL, so it is reported and the harvest publishes.
    // The refusal has not gone anywhere — the 5-of-10 case above and the
    // one-past-the-bound case in the shortfall describe below both keep
    // it covered.
    const fetchImpl = (async (url: string | URL) => {
      const params = new URL(String(url)).searchParams
      const query = params.get('text') ?? ''
      if (!query.includes('dsh-plugin')) return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
      if (params.get('size') === '1') return new Response(JSON.stringify({ total: 2, objects: [] }), { status: 200 })
      return new Response(JSON.stringify({
        total: 2,
        objects: [null, { package: { name: 'dsh-real' } }, { package: null }, 'not an object'],
      }), { status: 200 })
    }) as unknown as typeof fetch
    const seen: KeywordShortfall[] = []
    const names = await searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined, s => seen.push(s))
    expect(names).toEqual(['dsh-real'])
    expect(seen).toEqual([{ keyword: 'dsh-plugin', enumerated: 1, required: 2, unreachable: 0, recovered: 0, windowShortfall: 1, tailShortfall: 0 }])
  })

  it('does not blame a partition for a short final page at exactly the window', async () => {
    // Pre-existing, and the mirror of the overstated total this harvest
    // already tolerates: a keyword whose total is EXACTLY SEARCH_WINDOW is
    // not partitioned at all (partitionKeyword returns one
    // `{ keywords: [keyword] }` cell for any total that fits), so its one cell
    // is paged with pastWindow: 'throw'.
    // Let the last page serve 249 of 250 — the registry anomaly this module
    // cites twice — and `from` advances to 5250, past the cap, and the build
    // died with "the partition is wrong" naming a partition that does not
    // exist. A cell whose own answered total fits the window can never need
    // a page past the cap, so reaching there is count/paging noise for the
    // shortfall bounds to measure.
    const { fetchImpl } = stubSearch(
      { 'keywords:dsh-plugin': SEARCH_WINDOW, 'keywords:deepseek-harness': 0 },
      (query, from) => {
        if (query !== 'keywords:dsh-plugin') return []
        // 250 per page except the last, which is one object short.
        const size = from === MAX_SEARCH_FROM ? 249 : 250
        return Array.from({ length: size }, (_, i) => `p${from + i}`)
      },
    )
    const seen: KeywordShortfall[] = []
    await expect(searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined, s => seen.push(s)))
      .resolves.toHaveLength(SEARCH_WINDOW - 1)
    expect(seen).toEqual([{
      keyword: 'dsh-plugin', enumerated: SEARCH_WINDOW - 1, required: SEARCH_WINDOW,
      unreachable: 0, recovered: 0, windowShortfall: 1, tailShortfall: 0,
    }])
  })

  describe('a shortfall small enough to be registry noise', () => {
    // Live on 2026-09-04, `main`'s daily build died here:
    //   npm search for keywords:dsh-plugin enumerated 3746 of 3747 names,
    //   and a second full pass found no more
    // One name out of 3747. The two churn tolerances above cannot help with
    // it: `Math.min(total, after)` needs the two probes to DISAGREE, and both
    // answered 3747, while the second full pass re-pages the same cells and
    // finds the same 3746. This module's own comment names the mechanism —
    // "Same for a `total` npm overstates by one" — so it is a shortfall no
    // amount of re-reading can close, and the build simply stopped.
    //
    // The scheduled run at 07:58 had passed and the push run at 08:39 failed,
    // so it is a coin flip per run, and a lost flip freezes the shelf for the
    // day. A bounded tolerance is the trade: at most MAX_SEARCH_SHORTFALL
    // names may be missing from one keyword, reported rather than silent,
    // against a build that publishes.

    /** total 10, page 0 serves `served`, page 1 is empty — the mid-stream
     * empty page that ends a cell early, which is the reachable shape. */
    const shortBy = (served: number) => stubSearch(
      { 'keywords:dsh-plugin': 10, 'keywords:deepseek-harness': 0 },
      (query, from) => (query === 'keywords:dsh-plugin' && from === 0
        ? Array.from({ length: served }, (_, i) => `p${i}`)
        : []),
    ).fetchImpl

    it('publishes, and reports the shortfall instead of swallowing it', async () => {
      const seen: KeywordShortfall[] = []
      const names = await searchByKeywords(shortBy(9), undefined, undefined, undefined, undefined, (s: KeywordShortfall) => seen.push(s))
      expect(names).toHaveLength(9)
      // Not silent: the caller gets the numbers so the build report can carry
      // them. Nothing else can name the missing package — that is the whole
      // difficulty — so the count is the honest thing to publish.
      // `unreachable: 0` is the point: this keyword fits the window, so its
      // shortfall is registry noise and not the API's ceiling. The two are
      // now distinguishable in the build report.
      expect(seen).toEqual([{
        keyword: 'dsh-plugin', enumerated: 9, required: 10,
        unreachable: 0, recovered: 0, windowShortfall: 1, tailShortfall: 0,
      }])
    })

    it('tolerates a shortfall exactly at the bound and refuses one past it', async () => {
      await expect(searchByKeywords(shortBy(10 - MAX_SEARCH_SHORTFALL))).resolves.toHaveLength(10 - MAX_SEARCH_SHORTFALL)
      await expect(searchByKeywords(shortBy(10 - MAX_SEARCH_SHORTFALL - 1)))
        .rejects.toThrow(/enumerated \d+ of 10 names/)
    })

    it('reports nothing when the keyword enumerated whole', async () => {
      const seen: unknown[] = []
      await searchByKeywords(shortBy(10), undefined, undefined, undefined, undefined, (s: KeywordShortfall) => seen.push(s))
      expect(seen).toEqual([])
    })

    it('stays well under the smallest coverage gap this repo has actually seen', () => {
      // The bound is not a round number picked for comfort. Two magnitudes are
      // recorded in npm-client.ts itself: a genuine partition gap is "hundreds
      // of names", and PARTITION_KEYWORDS was measured FIFTEEN names short the
      // day after it was documented as complete. A tolerance at or above 15
      // would have absorbed that real gap silently.
      expect(MAX_SEARCH_SHORTFALL).toBeLessThan(15)
      // And large enough for the mechanisms it exists for: npm overstating a
      // total by one, plus a page or two serving 249 objects of 250.
      expect(MAX_SEARCH_SHORTFALL).toBeGreaterThanOrEqual(1)
    })
  })

  describe('a shortfall beyond one search window', () => {
    // The two quantities MAX_SEARCH_SHORTFALL used to carry alone. They have
    // opposite properties and one bound cannot hold both:
    //
    //   race / overstatement   1-3, no growth, a re-page may close it
    //   unreachable            total - SEARCH_WINDOW, grows with the keyword,
    //                          reported tail beyond ONE search window
    //
    // Live on 2026-09-07 the second was 151 names against a bound of 3, so the
    // daily build went red on every tree. Sizing the bound for that would put
    // it far above the FIFTEEN-name partition gap this repo has actually seen,
    // which is exactly what MAX_SEARCH_SHORTFALL's own comment refuses.
    //
    // Counts can still be noisy above the window, and rankings can change
    // between passes. Both regressions are exercised below.

    /** A keyword past the window: `total` names exist, the window serves the
     * first SEARCH_WINDOW of them, and one refinement cell serves `recovered`
     * of the rest. Mirrors the live shape — a window cell that stops at the
     * window, plus cells that reach past it. */
    const pastWindow = (total: number, recovered: number, movedOnRetry = 0) => {
      const beyond = Array.from({ length: total - SEARCH_WINDOW }, (_, i) => `beyond${i}`)
      const window = Array.from({ length: SEARCH_WINDOW }, (_, i) => `w${i}`)
      let windowPass = 0
      // The cell always carries one IN-window name on top of what it recovers.
      // A cell whose total is 0 is dropped by `partitionKeyword` before the
      // coverage check ever sees it, so `recovered: 0` has to mean "a live
      // cell that reaches nothing new", not "no cell".
      const cell = ['w0', ...beyond.slice(0, recovered)]
      return stubSearch(
        query => (query === 'keywords:deepseek-harness' ? total
          : query === 'keywords:deepseek-harness,dsh' ? cell.length
          : 0),
        (query, from) => {
          if (query === 'keywords:deepseek-harness') {
            if (from === 0) windowPass += 1
            // Ranking can change without the total changing. The retry moves
            // already recovered tail names into a still-full window.
            const ranked = windowPass > 1 && movedOnRetry > 0
              ? [...window.slice(0, -movedOnRetry), ...beyond.slice(0, movedOnRetry)]
              : window
            return from > MAX_SEARCH_FROM ? [] : ranked.slice(from, from + 250)
          }
          if (query === 'keywords:deepseek-harness,dsh') return cell.slice(from, from + 250)
          return []
        },
      ).fetchImpl
    }

    it('publishes when the partition recovers nearly all of what is out of reach', async () => {
      // 5407 names, 157 past the window, cells recover 150 of them. The
      // residual of 7 is far past MAX_SEARCH_SHORTFALL and is NOT a defect:
      // it is the API's own limit, measured. This is the case that was red.
      const seen: KeywordShortfall[] = []
      await expect(
        searchByKeywords(pastWindow(5407, 150), undefined, undefined, undefined, undefined, s => seen.push(s)),
      ).resolves.toHaveLength(SEARCH_WINDOW + 150)
      expect(seen).toHaveLength(1)
      expect(seen[0]).toMatchObject({ keyword: 'deepseek-harness', unreachable: 157, recovered: 150 })
    })

    it.each([0, 20])('keeps coverage when %i recovered names move into the retry window', async (moved) => {
      // The union is 5400 in both runs. Moving 20 names merely grows the
      // two-window union to 5270; it must not change recovery from 150/157
      // to 130/157. Seven missing names keeps this outside the noise branch,
      // so restoring the noise allowance alone cannot make this test pass.
      const seen: KeywordShortfall[] = []
      const names = await searchByKeywords(
        pastWindow(5407, 150, moved), undefined, undefined, undefined, undefined, s => seen.push(s),
      )
      expect(names).toHaveLength(5400)
      expect(names).toContain('w5249') // displaced in the retry, retained from pass one
      expect(names).toContain('beyond149')
      expect(names).not.toContain('beyond150')
      expect(seen).toEqual([{
        keyword: 'deepseek-harness', enumerated: 5400, required: 5407, unreachable: 157, recovered: 150,
        // The whole shortfall is charged to the tail: the window served every
        // rank it can address in both runs, so moving 20 names between passes
        // must not book itself as an in-window miss.
        windowShortfall: 0, tailShortfall: 7,
      }])
    })

    it.each([1, 3])('tolerates a total overstated by %i across the window boundary', async (overstatement) => {
      // Exactly 5250 real names: both the window and its refinement serve
      // all of them. Only the parent query's reported total is inflated.
      const { fetchImpl } = stubSearch(
        { 'keywords:deepseek-harness': 5250 + overstatement, 'keywords:deepseek-harness,dsh': 5250 },
        (query, from) => query === 'keywords:deepseek-harness' || query === 'keywords:deepseek-harness,dsh'
          ? Array.from({ length: Math.max(0, Math.min(250, 5250 - from)) }, (_, i) => `real${from + i}`)
          : [],
      )
      const seen: KeywordShortfall[] = []
      const names = await searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined, s => seen.push(s))
      expect(names).toHaveLength(5250)
      expect(seen).toEqual([{
        keyword: 'deepseek-harness', enumerated: 5250, required: 5250 + overstatement,
        unreachable: overstatement, recovered: 0,
        // An overstated total invents names PAST the window, so the phantom
        // lands on the tail term — and the tail carries the same bounded
        // noise allowance as the window, which is why it publishes.
        windowShortfall: 0, tailShortfall: overstatement,
      }])
    })

    it('still requires recovery for a four-name tail, past the noise allowance', async () => {
      await expect(searchByKeywords(pastWindow(5254, 0))).rejects.toThrow(/recovered 0 of 4/)
    })

    it('accepts the recovery floor and rejects a single name below it', async () => {
      // 45/50 = 90%; 44/50 < 90%. The tail is deliberately SMALL: it has to
      // leave the rate as the only thing deciding, and a 150-name tail at the
      // floor leaves 15 missing, which the 2026-11-23 stopgap of 60 absorbs.
      // Both residuals here (5 and 6) are inside that cap too.
      await expect(searchByKeywords(pastWindow(5300, 45))).resolves.toHaveLength(5295)
      const run = searchByKeywords(pastWindow(5300, 44))
      await expect(run).rejects.toThrow(/under the 0\.9 floor/)
      await expect(run).rejects.toBeInstanceOf(CoverageCheckError)
    })

    it('accepts the residual cap exactly', async () => {
      // 750 out of reach, recovering all but exactly MAX_UNREACHABLE_RESIDUAL:
      // above the rate floor at any cap up to 75, so only the cap decides.
      await expect(searchByKeywords(pastWindow(6000, 750 - MAX_UNREACHABLE_RESIDUAL)))
        .resolves.toHaveLength(SEARCH_WINDOW + 750 - MAX_UNREACHABLE_RESIDUAL)
    })

    it('refuses when the partition collapses, however small the keyword', async () => {
      // Same 157 out of reach, cells recover NOTHING. An absolute-residual
      // bound loose enough to pass the case above would pass this one too;
      // a recovery RATE cannot, which is the whole point of the split.
      await expect(searchByKeywords(pastWindow(5407, 0)))
        .rejects.toThrow(/recovered 0 of 157/)
    })

    it('publishes the fifteen-name partition gap the 2026-11-23 stopgap absorbs', async () => {
      // THE case the cap was sized for, as behaviour rather than as a bound
      // on a constant. 157 out of reach, cells recover 142 -- the shape
      // PARTITION_KEYWORDS took the day after it was documented as complete.
      // The rate floor passes it (142/157 = 0.9045, above 0.9), so the cap
      // alone decides.
      //
      // SURRENDERED 2026-11-23. The cap is 60, above the gap it was built to
      // refuse, so this gap now publishes. Recorded as behaviour so that
      // lowering the cap again has to flip this test deliberately, as the
      // 2026-09-18 and 2026-10-03 stopgaps did before the change feed
      // restored it. The measured reason is in MAX_UNREACHABLE_RESIDUAL's
      // comment: a `keywords:dsh-plugin` tail of 11,646 names was 31 short on
      // 2026-11-23 at a 99.7% recovery rate, and the 14 cap refused two
      // consecutive builds.
      //
      // The cap is interpolated, not spelled: a future value below 15 flips
      // this back to rejecting this gap without editing the fixture.
      await expect(searchByKeywords(pastWindow(5407, 142)))
        .resolves.toHaveLength(SEARCH_WINDOW + 142)
      // The family event it must still absorb is `publishes when the
      // partition recovers nearly all of what is out of reach`, which runs
      // the same tail and additionally asserts the shortfall record.
    })

    it('refuses when the residual outgrows what may be published short', async () => {
      // A high rate is not sufficient on its own: at 15% window coverage the
      // same rate leaves thousands missing. The absolute cap is what says how
      // many names the catalog may knowingly omit, and crossing it is the
      // signal that the partition has to get better — not that the bound
      // should get looser.
      const beyond = 6000 - SEARCH_WINDOW
      await expect(searchByKeywords(pastWindow(6000, beyond - MAX_UNREACHABLE_RESIDUAL - 1)))
        .rejects.toThrow(/past the .* names a build may publish short/)
    })

    it('keeps the race bound exactly as it was for a keyword inside the window', async () => {
      // Nothing is unreachable here, so a shortfall is registry noise and the
      // old bound governs unchanged — the split must not loosen this half.
      const inWindow = (served: number) => stubSearch(
        { 'keywords:dsh-plugin': 10, 'keywords:deepseek-harness': 0 },
        (query, from) => (query === 'keywords:dsh-plugin' && from === 0
          ? Array.from({ length: served }, (_, i) => `p${i}`)
          : []),
      ).fetchImpl
      await expect(searchByKeywords(inWindow(10 - MAX_SEARCH_SHORTFALL)))
        .resolves.toHaveLength(10 - MAX_SEARCH_SHORTFALL)
      await expect(searchByKeywords(inWindow(10 - MAX_SEARCH_SHORTFALL - 1)))
        .rejects.toThrow(/enumerated \d+ of 10 names/)
    })

    it('bounds each constant by the magnitudes this repo has measured', () => {
      // The rate floor has to catch a single cell dying. `dsh` alone recovers
      // 123 of a 157-name tail live, so losing it takes the rate far below
      // the floor. A floor under 0.5 could not do that.
      expect(MIN_UNREACHABLE_RECOVERY).toBeGreaterThanOrEqual(0.75)
      expect(MIN_UNREACHABLE_RECOVERY).toBeLessThan(1)
      // The cap is bracketed by two magnitudes this repo has actually
      // measured, and both bounds are load-bearing:
      //   >= 9   the `sayedev` family must be absorbed rather than redden the
      //          build. Its residual read 7 on the day, but that 7 was SIX
      //          family names past the window plus one name of the total
      //          climbing mid-run; past the window `windowShortfall` is 0, so
      //          that noise is charged to this cap. The same family on a full
      //          MAX_SEARCH_SHORTFALL allowance is 6 + 3.
      //   < 15   PARTITION_KEYWORDS was measured FIFTEEN names short, and
      //          MAX_SEARCH_SHORTFALL's comment refuses any bound at or above
      //          that because it absorbs a real partition gap silently.
      // An earlier 25 sat outside the upper bound, on the reasoning that the
      // family needed 20-plus of headroom — it needed 9.
      expect(MAX_UNREACHABLE_RESIDUAL).toBeGreaterThanOrEqual(6 + MAX_SEARCH_SHORTFALL)
      // THE UPPER BOUND, ABANDONED AGAIN 2026-11-23. It was restored to 14
      // on 2026-10-06 after the change feed's first `main` run read both
      // keywords whole, and that held for seven weeks. It no longer does:
      // `keywords:dsh-plugin` measured an 11,646-name tail with 31 missing
      // on 2026-11-23 at a 99.7% recovery rate, and 14 refused two
      // consecutive builds. While the cap is outside the bracket this line
      // pins the exact value, so a raise has to edit the line that says what
      // it surrendered -- the shape the 2026-09-18 and 2026-10-03 stopgaps
      // used. Lowering it back under 15 restores the bracket assertion, and
      // the prose guard below flips with it.
      expect(MAX_UNREACHABLE_RESIDUAL).toBe(60)
    })

    it('keeps the prose copies of the cap in step with the constant', () => {
      // Hand-maintained copies of this bracket live in CLAUDE.md and in the
      // spec, and nothing pinned either to the code: the value, the floor and
      // the ceiling were all prose. That is how one cap value went stale in
      // two documents at once and had to be corrected by hand. The repo
      // already couples a doc to a decision this way — readme-pins.test.ts
      // pins the README versions to package.json, and repo-guards.test.ts
      // pins CLAUDE.md's release command to the workspace specifier.
      const root = join(srcDir, '..', '..', '..')
      const claude = readFileSync(join(root, 'CLAUDE.md'), 'utf8')
      const spec = readFileSync(join(root, 'docs', 'design', '2026-08-18-dsh-plugin-shop-design.md'), 'utf8')
      // Positive controls first, so a renamed heading or a moved paragraph
      // cannot let this pass by scanning text that no longer discusses the cap.
      expect(claude, 'CLAUDE.md no longer names the cap').toContain('MAX_UNREACHABLE_RESIDUAL')
      expect(spec, 'the spec no longer states the residual bound').toMatch(/a residual of at most \d+ names/)
      expect(claude).toContain(`\`MAX_UNREACHABLE_RESIDUAL\` (${MAX_UNREACHABLE_RESIDUAL})`)
      expect(spec).toContain(`a residual of at most ${MAX_UNREACHABLE_RESIDUAL} names`)
      // The BRACKET, not just the value. A copy that keeps the number while
      // losing the magnitudes that bound it is how 25 passed review once.
      for (const [name, doc] of [['CLAUDE.md', claude], ['the spec', spec]] as const) {
        expect(doc, `${name} lost the bracket floor`).toMatch(new RegExp(`at least \\*{0,2}${6 + MAX_SEARCH_SHORTFALL}\\b`))
        // The ceiling is abandoned again (2026-11-23), and `under 15`
        // proves nothing on its own: both docs kept it as history all the
        // while the ceiling was in force. While the stopgap is outside it,
        // what a reader has to learn is the SURRENDER -- that a fifteen-name
        // gap is absorbed again, which is the measurement this raise cost.
        // Lowering the cap back under 15 flips this back to `refuses`.
        expect(doc, `${name} does not say the 15-name gap is absorbed`).toMatch(/absorbs (a|that) \*{0,2}15-name/)
      }
    })

    it('divides the labour: the rate cannot catch a partition gap, the cap can', () => {
      // A rate floor's strictness DECAYS with the tail — 0.9 permits 10% of
      // it — so above this crossover every rate violation is already a cap
      // violation and the rate decides nothing but which message prints.
      const crossover = MAX_UNREACHABLE_RESIDUAL / (1 - MIN_UNREACHABLE_RECOVERY)
      // The smallest gap the cap refuses, and the tail from which it first
      // clears the floor, both derived rather than dated: at 60 the gap is
      // 61, and a 0.9 floor permits a tenth of the tail, so 610.
      // `Math.round` and not `Math.ceil` — `1 - 0.9` is 0.09999999999999998,
      // which puts the quotient a hair above 610 and would make a ceiling
      // answer 611.
      const gap = MAX_UNREACHABLE_RESIDUAL + 1
      const clearsFloorFrom = Math.round(gap / (1 - MIN_UNREACHABLE_RECOVERY))
      expect(clearsFloorFrom).toBe(610)
      // THE DIVISION OF LABOUR: that tail is past the crossover, so by the
      // time a gap this size can satisfy the rate, the rate was already
      // inert and the cap is the only bound left holding it. Asserted as a
      // relation and not as `crossover === 600`; the relation holds for any
      // cap the bracket allows and for the stopgap outside it. It inverted
      // on 2026-09-18, when the cap rose above the measured gap and left a
      // band of tails where NEITHER bound refused one, and it holds again
      // since the 2026-11-23 stopgap — at 60 the cap refuses 61, not the
      // measured 15, and 61 still only clears the rate floor past 610.
      expect(clearsFloorFrom).toBeGreaterThan(crossover)
      // Stated as behaviour too: at a live tail the gap clears the rate
      // floor and only the cap refuses it. `deepseek-harness` measured 1,921
      // past the window on 2026-09-18, an order of magnitude beyond
      // `clearsFloorFrom`.
      const liveTail = 1921
      expect(gap).toBeGreaterThan(MAX_UNREACHABLE_RESIDUAL)
      expect((liveTail - gap) / liveTail).not.toBeLessThan(MIN_UNREACHABLE_RECOVERY)
      // And the rate really does wave it through there. Written the way
      // production writes it, `rate < floor`, because the complementary form
      // `missing / tail < 1 - floor` disagrees at EVERY exact-90% tail:
      // `1 - 0.9` is strictly below a tenth, so it reports a refusal where
      // searchByKeywords accepts. Which bound then refuses the gap is the
      // sibling test's exact-value pin; the behaviour is `publishes the
      // fifteen-name partition gap the 2026-11-23 stopgap absorbs`.
      expect((clearsFloorFrom - gap) / clearsFloorFrom).not.toBeLessThan(MIN_UNREACHABLE_RECOVERY)
    })

    /** A partitioned keyword whose WINDOW comes up short while its cell
     * carries some of the very names the window missed. `inWindowFromCell`
     * names are ranked inside the window but served only by the cell. */
    const shortWindow = (total: number, served: number, inWindowFromCell: number, tailFromCell: number) => {
      const beyond = Array.from({ length: total - SEARCH_WINDOW }, (_, i) => `beyond${i}`)
      const window = Array.from({ length: SEARCH_WINDOW }, (_, i) => `w${i}`)
      // The sweep serves the first `served` ranks; the cell carries the next
      // `inWindowFromCell` of them plus `tailFromCell` names past the window.
      // `w0` rides along so a cell that adds nothing is still LIVE — a cell
      // whose total is 0 is dropped by partitionKeyword before the coverage
      // check sees it, and the sweep already served w0, so the union is
      // unchanged by it.
      const cell = [
        'w0',
        ...window.slice(served, served + inWindowFromCell),
        ...beyond.slice(0, tailFromCell),
      ]
      return stubSearch(
        query => (query === 'keywords:deepseek-harness' ? total
          : query === 'keywords:deepseek-harness,dsh' ? cell.length
          : 0),
        (query, from) => {
          if (query === 'keywords:deepseek-harness') {
            return from > MAX_SEARCH_FROM ? [] : window.slice(0, served).slice(from, from + 250)
          }
          if (query === 'keywords:deepseek-harness,dsh') return cell.slice(from, from + 250)
          return []
        },
      ).fetchImpl
    }

    it('never credits an in-window name a cell supplied as tail recovery', async () => {
      // The defect this pins. Tail of 30, the cells genuinely reach 26 of it
      // (86.7%, under the floor), and the window sweep is 3 names short —
      // inside its own allowance, so nothing else refuses this build.
      // Measuring recovery against the sweep's CONTRIBUTION books those 3
      // window misses as tail finds, reports 29 of 30 (96.7%) and publishes.
      // Measuring against what the window can ADDRESS reports 26 and throws.
      await expect(searchByKeywords(shortWindow(5280, 5247, 3, 26)))
        .rejects.toThrow(/recovered 26 of 30 .* under the 0\.9 floor/)
      // Control, holding true tail coverage fixed and healing the window: the
      // verdict must not depend on which half produced an in-window name.
      await expect(searchByKeywords(shortWindow(5280, 5250, 0, 26)))
        .rejects.toThrow(/recovered 26 of 30 .* under the 0\.9 floor/)
    })

    it('charges a window miss the cells covered to the tail, and says so', async () => {
      // The documented COST of charging every ambiguous name to the window.
      // A cell answers with names and no ranks, so this run — sweep 4 short,
      // cells returning 157 names — is byte-identical to one where the sweep
      // was whole and the cells missed 4 tail names. The arithmetic cannot
      // separate them, so it picks the reading that cannot be used to pay for
      // a partition gap, and the 4 names land on the tail term under the
      // tail's larger allowance rather than throwing at the window's 3.
      //
      // Pinned because it looks like a bug and is not: the alternative is
      // measuring recovery against the sweep, which is what let a 26-of-30
      // tail publish as 29 of 30 in the test above.
      const seen: KeywordShortfall[] = []
      await expect(
        searchByKeywords(shortWindow(5407, 5246, 0, 157), undefined, undefined, undefined, undefined, s => seen.push(s)),
      ).resolves.toHaveLength(5403)
      expect(seen).toEqual([{
        keyword: 'deepseek-harness', enumerated: 5403, required: 5407,
        unreachable: 157, recovered: 153, windowShortfall: 0, tailShortfall: 4,
      }])
      // And the same four names with a tail too small to absorb them still
      // fail loudly — the tolerance comes from the tail's size, not from the
      // ambiguity.
      await expect(searchByKeywords(shortWindow(5280, 5246, 0, 30)))
        .rejects.toThrow(/recovered 26 of 30 .* under the 0\.9 floor/)
    })

    it('names the window when it alone exceeds the noise allowance', async () => {
      // The old boundary assertion accepted three window misses plus one
      // tail miss. That spent the per-keyword noise allowance twice. A
      // window term above the bound still names the window in its error.
      await expect(searchByKeywords(shortWindow(5251, SEARCH_WINDOW - MAX_SEARCH_SHORTFALL - 1, 0, 0)))
        .rejects.toThrow(/names its own window can address .* no partition can explain it/)
    })

    it.each([1, 2, 3])('requires recovery when three window misses accompany %i tail miss(es)', async (tailMissing) => {
      // Four to six names are missing in total, with no tail recovered. Each
      // term separately fits the three-name allowance, but their sum does
      // not: these must take the recovery check, not publish as count noise.
      const seen: KeywordShortfall[] = []
      await expect(searchByKeywords(
        shortWindow(5250 + tailMissing, 5247, 0, 0),
        undefined, undefined, undefined, undefined, s => seen.push(s),
      )).rejects.toThrow(new RegExp(`recovered 0 of ${tailMissing} .* under the 0\\.9 floor`))
      expect(seen).toEqual([])
    })

    it.each([1, 2])('shares the three-name noise allowance with %i tail miss(es)', async (tailMissing) => {
      const windowMissing = 3 - tailMissing
      const seen: KeywordShortfall[] = []
      const names = await searchByKeywords(
        shortWindow(5250 + tailMissing, 5250 - windowMissing, 0, 0),
        undefined, undefined, undefined, undefined, s => seen.push(s),
      )
      expect(names).toHaveLength(5250 - windowMissing)
      expect(seen).toEqual([{
        keyword: 'deepseek-harness', enumerated: 5250 - windowMissing,
        required: 5250 + tailMissing, unreachable: tailMissing, recovered: 0,
        windowShortfall: windowMissing, tailShortfall: tailMissing,
      }])
    })

    it('names the window AND the cells when a partitioned keyword re-probes back inside', async () => {
      // `partitioned` is decided on the FIRST probe and `required` on the
      // last, so a keyword hovering at the boundary partitions and then
      // re-probes to a total that fits. Branching the message on `unreachable`
      // instead of `partitioned` sent this case to the text written for a
      // keyword that never partitioned — naming neither half, which is the
      // fault the split exists to remove.
      let probes = 0
      const { fetchImpl } = stubSearch(
        query => (query === 'keywords:deepseek-harness'
          // 5300 on the first probe, 5240 on every later one.
          ? (probes++ === 0 ? 5300 : 5240)
          : query === 'keywords:deepseek-harness,dsh' ? 10 : 0),
        (query, from) => (query === 'keywords:deepseek-harness,dsh' && from === 0
          ? Array.from({ length: 10 }, (_, i) => `n${i}`)
          : []),
      )
      await expect(searchByKeywords(fetchImpl))
        .rejects.toThrow(/its own window can address \(its window sweep served 0, beside 1 refinement cell\(s\)\)/)
    })

    it('keeps the two terms summing to the shortfall on every reported record', async () => {
      // The identity the split rests on. If it ever fails, one of the two
      // bounds is being applied to a quantity that is not what it names, and
      // the report's arithmetic stops adding up for a reader.
      const seen: KeywordShortfall[] = []
      const push = (s: KeywordShortfall) => seen.push(s)
      // A tail-only miss, a tail miss inside the noise allowance, a window
      // and tail miss sharing the noise allowance, and an in-window keyword.
      await searchByKeywords(pastWindow(5407, 150), undefined, undefined, undefined, undefined, push)
      await searchByKeywords(pastWindow(5253, 0), undefined, undefined, undefined, undefined, push)
      await searchByKeywords(shortWindow(5251, 5248, 0, 0), undefined, undefined, undefined, undefined, push)
      await searchByKeywords(
        stubSearch({ 'keywords:dsh-plugin': 10, 'keywords:deepseek-harness': 0 },
          (query, from) => (query === 'keywords:dsh-plugin' && from === 0
            ? Array.from({ length: 9 }, (_, i) => `p${i}`)
            : [])).fetchImpl,
        undefined, undefined, undefined, undefined, push,
      )
      expect(seen).toHaveLength(4)
      expect(seen.map(s => [s.windowShortfall, s.tailShortfall])).toEqual([
        [0, 7], [0, 3], [2, 1], [1, 0],
      ])
      for (const s of seen) {
        expect(s.windowShortfall + s.tailShortfall).toBe(s.required - s.enumerated)
        expect(s.recovered + s.tailShortfall).toBe(s.unreachable)
      }
    })
  })

  it('reports the maintainers every page carried, so the vocabulary can grow', async () => {
    const fetchImpl = (async (url: string | URL) => {
      const params = new URL(String(url)).searchParams
      const query = params.get('text') ?? ''
      if (!query.includes('dsh-plugin')) return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
      if (params.get('size') === '1') return new Response(JSON.stringify({ total: 2, objects: [] }), { status: 200 })
      return new Response(JSON.stringify({
        total: 2,
        objects: [
          { package: { name: 'dsh-a', maintainers: [{ username: 'alice' }] } },
          { package: { name: 'dsh-b', maintainers: [{ username: 'alice' }, { username: 'bob' }] } },
        ],
      }), { status: 200 })
    }) as unknown as typeof fetch
    const seen: string[] = []
    const names = await searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined, () => {},
      users => seen.push(...users))
    expect(names).toEqual(['dsh-a', 'dsh-b'])
    // Reported as observed, duplicates and all: de-duplication is
    // mergePublishers' job, and doing it here would make a page that carried
    // nothing indistinguishable from one that repeated a name.
    expect([...new Set(seen)].sort()).toEqual(['alice', 'bob'])
  })

  it('pages an oversized refinement cell itself, because its intersections cannot cover it', async () => {
    // `partitionKeyword` answers an over-window refinement cell by replacing it
    // with the deeper intersections `[keyword, over, other]`. That is correct
    // when `other` is ALSO over the window — the case it was reasoned about —
    // and it is EMPTY in the case that arrives first: `over ∩ other ⊆ other`,
    // and an `other` inside the window is already paged in full, so every
    // intersection the split produces is a subset of a set this same run has
    // already enumerated. The oversized cell's own names — the ones carrying
    // `over` and no other refinement — are then reachable by nothing.
    //
    // Live on 2026-09-11: `keywords:deepseek-harness,dsh` crossed the window,
    // the split replaced it with intersections of cells the run was already
    // paging, and 24 packages carrying `dsh` and no second refinement fell out
    // of the catalog. Reproduced against the registry on 2026-09-14: paging the
    // oversized cell instead of splitting it moved the union from 6,407 to
    // 6,431 of an answered 6,441, and the split's union was a STRICT SUBSET of
    // it — the intersections contributed not one name.
    //
    // `x0`..`x149` are that set here: served only by the oversized cell, at
    // ranks its own window can still address. They are what the assertion is
    // for; a fixture that let the plain window serve them would pass against
    // the defect.
    const totals: Record<string, number> = {
      'keywords:dsh-plugin': 0,
      'keywords:deepseek-harness': SEARCH_WINDOW + 150,
      // Over the window, so `partitionKeyword` sends it to `oversized`.
      'keywords:deepseek-harness,dsh': SEARCH_WINDOW + 20,
      // Inside the window, so it is paged in full — which is exactly what
      // makes the intersection below redundant rather than useful.
      'keywords:deepseek-harness,plugin': 5,
      // The split's product. It must be usable, or `partitionKeyword` throws
      // "no refinement keyword splits it" before the coverage check is reached
      // and the test would pass for the wrong reason.
      'keywords:deepseek-harness,dsh,plugin': 5,
    }
    const { fetchImpl } = stubSearch(totals, (query, from) => {
      if (query === 'keywords:deepseek-harness') {
        return from > MAX_SEARCH_FROM ? [] : Array.from({ length: 250 }, (_, i) => `w${from + i}`)
      }
      if (query === 'keywords:deepseek-harness,dsh') {
        // Its own window reaches 5,250 of the 5,270 it answers: the first
        // 5,000 are names the plain window also serves, and the last page is
        // the 150 only this cell can reach.
        if (from < MAX_SEARCH_FROM) return Array.from({ length: 250 }, (_, i) => `w${from + i}`)
        if (from === MAX_SEARCH_FROM) return Array.from({ length: 150 }, (_, i) => `x${i}`)
        return []
      }
      if (query === 'keywords:deepseek-harness,plugin' || query === 'keywords:deepseek-harness,dsh,plugin') {
        return Array.from({ length: 5 }, (_, i) => `w${i}`).slice(from, from + 250)
      }
      return []
    })

    const names = await searchByKeywords(fetchImpl)
    expect(names).toContain('x0')
    expect(names).toContain('x149')
    expect(names).toHaveLength(SEARCH_WINDOW + 150)
  })

  it('counts the oversized cell among the cells it names in a coverage failure', async () => {
    // The message exists to tell a maintainer WHERE the coverage went, and an
    // oversized cell is now paged like any other — so a count that omits it
    // understates the partition and points the reader at the wrong half. This
    // repo has already lost hours to a diagnostic that misattributed a cause;
    // the count is part of the diagnosis, not decoration.
    //
    // The fixture recovers nothing past the window on purpose, so the floor
    // fires and the message prints. Three cells are paged — `plugin`,
    // `dsh,plugin` and the oversized `dsh` itself.
    const totals: Record<string, number> = {
      'keywords:dsh-plugin': 0,
      'keywords:deepseek-harness': SEARCH_WINDOW + 150,
      'keywords:deepseek-harness,dsh': SEARCH_WINDOW + 20,
      'keywords:deepseek-harness,plugin': 5,
      'keywords:deepseek-harness,dsh,plugin': 5,
    }
    const { fetchImpl } = stubSearch(totals, (query, from) => {
      if (query === 'keywords:deepseek-harness') {
        return from > MAX_SEARCH_FROM ? [] : Array.from({ length: 250 }, (_, i) => `w${from + i}`)
      }
      // Re-serves names the window already holds and reaches nothing past it,
      // so `recovered` stays 0 and the floor decides.
      if (query === 'keywords:deepseek-harness,dsh') {
        return from < MAX_SEARCH_FROM ? Array.from({ length: 250 }, (_, i) => `w${from + i}`) : []
      }
      if (query === 'keywords:deepseek-harness,plugin' || query === 'keywords:deepseek-harness,dsh,plugin') {
        return Array.from({ length: 5 }, (_, i) => `w${i}`).slice(from, from + 250)
      }
      return []
    })

    await expect(searchByKeywords(fetchImpl)).rejects.toThrow(/across 3 cell\(s\)/)
  })

  describe('publisher cells', () => {
    /** A keyword past the window whose tail is one publisher's family, which no
     * refinement cell reaches — the shape of the sayedev event. */
    const familyPastWindow = (total: number, family: number) => stubSearch(
      query => (query === 'keywords:deepseek-harness' ? total
        : query === 'keywords:deepseek-harness maintainer:sayedev' ? family
        : query === 'keywords:deepseek-harness,dsh' ? 1
        : 0),
      (query, from) => {
        const beyond = Array.from({ length: total - SEARCH_WINDOW }, (_, i) => `beyond${i}`)
        if (query === 'keywords:deepseek-harness') {
          return from > MAX_SEARCH_FROM ? [] : Array.from({ length: 250 }, (_, i) => `w${from + i}`)
        }
        if (query === 'keywords:deepseek-harness maintainer:sayedev') {
          return beyond.slice(0, family).slice(from, from + 250)
        }
        // A live refinement cell that reaches nothing past the window.
        if (query === 'keywords:deepseek-harness,dsh') return ['w0'].slice(from, from + 250)
        return []
      },
    ).fetchImpl

    it('recovers a publisher family the refinement cells cannot reach', async () => {
      // 5410 names, 160 past the window, all of them one publisher's. The
      // refinement cell reaches none of them; maintainer:sayedev reaches all.
      const names = await searchByKeywords(
        familyPastWindow(5410, 160), undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: ['sayedev'] })
      expect(names).toHaveLength(5410)
    })

    it('fails exactly as before when the vocabulary is empty', async () => {
      // The axis is a supplement. With no publishers known the shipped
      // behaviour is unchanged, which is what makes this safe to land.
      await expect(searchByKeywords(familyPastWindow(5410, 160)))
        .rejects.toThrow(/under the 0\.9 floor/)
    })

    it('spends no probes on a keyword that fits the window', async () => {
      // Thousands of probes is a real cost. A keyword inside the window needs
      // no partition at all, so it must buy none.
      const { fetchImpl, urls } = stubSearch(
        { 'keywords:dsh-plugin': 10, 'keywords:deepseek-harness': 0 },
        (query, from) => (query === 'keywords:dsh-plugin' && from === 0
          ? Array.from({ length: 10 }, (_, i) => `p${i}`) : []),
      )
      await searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: ['alice', 'bob'] })
      expect(urls.filter(u => u.includes('maintainer'))).toEqual([])
    })

    it('stops probing at the budget rather than spending the whole vocabulary', async () => {
      // The vocabulary grows monotonically and forever; the per-run probe cost
      // must not. Same posture as REPO_BACKFILL_BUDGET on the GitHub half.
      const { fetchImpl, urls } = stubSearch(
        // The refinement cell is here so `partitionKeyword` finds a split and
        // the run reaches the publisher pass at all; it recovers nothing.
        query => (query === 'keywords:deepseek-harness' ? 5410
          : query === 'keywords:deepseek-harness,dsh' ? 1 : 0),
        (query, from) => {
          if (query === 'keywords:deepseek-harness,dsh') return ['w0'].slice(from, from + 250)
          return query === 'keywords:deepseek-harness' && from <= MAX_SEARCH_FROM
            ? Array.from({ length: 250 }, (_, i) => `w${from + i}`) : []
        },
      )
      const many = Array.from({ length: 50 }, (_, i) => `u${i}`)
      await expect(searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: many }, 10)).rejects.toThrow()
      expect(urls.filter(u => u.includes('maintainer')).length).toBe(10)
      // Probed ten times, not twenty: the retry re-PAGES the partition but must
      // not re-PROBE the vocabulary, or the axis costs double on every keyword
      // whose residual sends it round again — which is the steady state.
    })

    it('splits the run\u2019s probes by tail rather than handing each keyword the same', async () => {
      // The 2026-09-19 published report is what a flat split bought: 500
      // probes to `dsh-plugin`, whose residual was 1, recovering nothing; 500
      // to `deepseek-harness`, whose residual was 15. Worse than even, in
      // fact — `probeOrder` caps the pinned half at floor(budget/2) and gives
      // the rest to the rotation, so the keyword with 45 pins took a 455-probe
      // rotation while the one with 228 took 272.
      //
      // Here both keywords cross the window with tails of 150 and 750. The
      // exact shares are `allocateProbeBudgets`'s and pinned there; what this
      // test owns is that `searchByKeywords` SPENDS them — the wiring, not
      // the policy. Before it, both counts were 300.
      // Both keywords cover their own tail through the refinement cell, so
      // the run COMPLETES. A run that throws on the first keyword never
      // reaches the second one's probes at all, which is what an earlier
      // draft of this fixture measured instead of the split.
      const tail = (prefix: string, length: number): string[] =>
        Array.from({ length }, (_, i) => `${prefix}${5250 + i}`)
      const { fetchImpl, urls } = stubSearch(
        query => (query === 'keywords:dsh-plugin' ? 5400
          : query === 'keywords:deepseek-harness' ? 6000
            : query === 'keywords:dsh-plugin,dsh' ? 150
              : query === 'keywords:deepseek-harness,dsh' ? 750 : 0),
        (query, from) => {
          if (query === 'keywords:dsh-plugin,dsh') return tail('p', 150).slice(from, from + 250)
          if (query === 'keywords:deepseek-harness,dsh') return tail('h', 750).slice(from, from + 250)
          if (from > MAX_SEARCH_FROM) return []
          if (query === 'keywords:dsh-plugin') return Array.from({ length: 250 }, (_, i) => `p${from + i}`)
          if (query === 'keywords:deepseek-harness') return Array.from({ length: 250 }, (_, i) => `h${from + i}`)
          return []
        },
      )
      const many = Array.from({ length: 600 }, (_, i) => `u${i}`)
      const names = await searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: many }, 300)
      expect(names).toHaveLength(11_400)
      const probed = urls.filter(url => url.includes('maintainer'))
      const forKeyword = (keyword: string): number =>
        probed.filter(url => decodeURIComponent(url).includes(`keywords:${keyword} maintainer:`)).length
      expect(forKeyword('dsh-plugin')).toBe(167)
      expect(forKeyword('deepseek-harness')).toBe(433)
      // ZERO COST, and this is the assertion that makes it one: the pool is
      // the per-keyword budget times the keywords that partitioned, so the
      // run spends exactly what the flat rule spent and merely spends it
      // where the tail is.
      expect(probed).toHaveLength(600)
    })

    it('starts the budget at the offset, so the tail past it is not starved forever', async () => {
      // The budget is a PREFIX of a sorted list, so without an offset the same
      // first N are probed on every run and everything after them is probed on
      // NO run — deterministic starvation, and silent, because a publisher who
      // is never probed cannot be reported missing. `nextCursor` advances this
      // across runs; here it just has to be honoured.
      const { fetchImpl, urls } = stubSearch(
        query => (query === 'keywords:deepseek-harness' ? 5410
          : query === 'keywords:deepseek-harness,dsh' ? 1 : 0),
        (query, from) => {
          if (query === 'keywords:deepseek-harness,dsh') return ['w0'].slice(from, from + 250)
          return query === 'keywords:deepseek-harness' && from <= MAX_SEARCH_FROM
            ? Array.from({ length: 250 }, (_, i) => `w${from + i}`) : []
        },
      )
      const many = Array.from({ length: 10 }, (_, i) => `u${i}`)
      await expect(searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: many, cursor: 8 }, 4)).rejects.toThrow()
      const probed = urls.filter(u => u.includes('maintainer'))
        .map(u => (/maintainer%3A(u\d+)/.exec(u) ?? [])[1])
      // Offset 8, budget 4, ten publishers: it wraps rather than stopping at
      // the end of the array, or the last run of every cycle would be short.
      expect(probed).toEqual(['u8', 'u9', 'u0', 'u1'])
    })

    it('pages only the publisher cells the window did not already serve whole', async () => {
      // The probe is the cheap half; PAGING every non-zero cell is what would
      // triple a run, because every maintainer in the vocabulary was read off a
      // `keywords:<harvest>` result and so answers non-zero for it. `alice` is
      // that common case — the window already served all three of her packages,
      // so her cell can only re-supply names the union holds. `sayedev` is the
      // family: twenty packages, fourteen in the window and six past it, so her
      // cell is the only thing that reaches those six.
      const aliceNames = new Set(['w0', 'w1', 'w2'])
      const sayedevNames = new Set([
        ...Array.from({ length: 14 }, (_, i) => `w${10 + i}`),
        ...Array.from({ length: 6 }, (_, i) => `beyond${i}`),
      ])
      const { fetchImpl, urls } = stubSearch(
        query => (query === 'keywords:deepseek-harness' ? 5256
          : query === 'keywords:deepseek-harness maintainer:alice' ? 3
          : query === 'keywords:deepseek-harness maintainer:sayedev' ? 20
          // A live refinement cell. It exists so `partitionKeyword` finds a
          // split — the publisher axis runs after it and cannot rescue a
          // keyword no refinement reaches at all — and it re-serves six names
          // the window already served and `sayedev` owns. That is what makes
          // this fixture distinguish a tally of DISTINCT NAMES from one of
          // occurrences: counting occurrences scores her 14 + 6 = 20 against a
          // cell total of 20, skips the cell, and loses the six names past the
          // window; counting distinct names scores her 14, and 20 > 14 pages
          // it. Both readings agree about `alice`, so she cannot show this.
          : query === 'keywords:deepseek-harness,dsh' ? 6
          : 0),
        (query, from) => {
          if (query === 'keywords:deepseek-harness') {
            return from > MAX_SEARCH_FROM ? [] : Array.from({ length: 250 }, (_, i) => `w${from + i}`)
          }
          if (query === 'keywords:deepseek-harness,dsh') {
            return Array.from({ length: 6 }, (_, i) => `w${10 + i}`).slice(from, from + 250)
          }
          if (query === 'keywords:deepseek-harness maintainer:alice') return [...aliceNames].slice(from, from + 250)
          if (query === 'keywords:deepseek-harness maintainer:sayedev') return [...sayedevNames].slice(from, from + 250)
          return []
        },
        {},
        name => (aliceNames.has(name) ? ['alice'] : sayedevNames.has(name) ? ['sayedev'] : []),
      )
      const names = await searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: ['alice', 'sayedev'] })
      // The six past the window are recovered, so the run publishes whole.
      expect(names).toHaveLength(5256)
      const probes = (user: string) => urls.filter(u => u.includes(`maintainer%3A${user}`) && u.includes('size=1'))
      const pages = (user: string) => urls.filter(u => u.includes(`maintainer%3A${user}`) && !u.includes('size=1'))
      // Both are probed — the filter cannot know a cell is redundant until it
      // has the total to compare against what the window served.
      expect(probes('alice')).toHaveLength(1)
      expect(probes('sayedev')).toHaveLength(1)
      // Only the one carrying names the union lacks is paged.
      expect(pages('alice')).toEqual([])
      expect(pages('sayedev').length).toBeGreaterThan(0)
    })
  })

  describe('the publisher axis seeds at-risk owners while a keyword is enumerable', () => {
    it('reports the owners of names carrying only the harvest keyword', async () => {
      const reports: PublisherAxisReport[] = []
      // Under the window, so no partition and no probing: seeding is the only
      // thing the axis does here, which is the state dsh-plugin is in today.
      const fetchImpl = stubSearchWithPackages({
        'keywords:dsh-plugin': [
          { name: 'bare', keywords: ['dsh-plugin'], maintainers: ['huanlin'] },
          { name: 'covered', keywords: ['dsh-plugin', 'agent'], maintainers: ['other'] },
        ],
        'keywords:deepseek-harness': [],
      })
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: [] }, PUBLISHER_PROBE_BUDGET_DEFAULT,
        r => reports.push(r),
      )
      const dshPlugin = reports.find(r => r.keyword === 'dsh-plugin')
      expect(dshPlugin?.seeded).toEqual(['huanlin'])
      expect(dshPlugin?.atRiskNames).toBe(1)
    })

    it('does not overcount a name the retry path re-pages', async () => {
      const reports: PublisherAxisReport[] = []
      // The registry answers a total of 2 for deepseek-harness, but the first
      // pass's only page omits `another` — the documented "npm served a
      // 249-of-250 page" anomaly this module already tolerates by re-running
      // search() once. The retry re-pages `atrisk`, which an
      // un-deduplicated `harvested` array counts a second time even though
      // only two distinct at-risk names were ever observed.
      const fetchImpl = stubSearchWithRetriedPages(
        { 'keywords:dsh-plugin': 0, 'keywords:deepseek-harness': 2 },
        {
          'keywords:deepseek-harness': [
            [{ name: 'atrisk', keywords: ['deepseek-harness'], maintainers: ['pubowner'] }],
            [
              { name: 'atrisk', keywords: ['deepseek-harness'], maintainers: ['pubowner'] },
              { name: 'another', keywords: ['deepseek-harness'], maintainers: ['pubowner'] },
            ],
          ],
        },
      )
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: [] }, PUBLISHER_PROBE_BUDGET_DEFAULT,
        r => reports.push(r),
      )
      const deepseekHarness = reports.find(r => r.keyword === 'deepseek-harness')
      // atRiskOwners accumulates into a Set, so the retry's re-observation of
      // `pubowner` leaves it untouched; atRiskNames is the raw count the bug
      // inflates.
      expect(deepseekHarness?.seeded).toEqual(['pubowner'])
      expect(deepseekHarness?.atRiskNames).toBe(2)
    })

    // Design 2026-10-20, sections 1.3 and 4.1: the change feed credits a
    // carrier whenever no search cell serves it, so a pin for its owner buys
    // nothing the feed does not already give. The pins had gone to those owners
    // instead, and a full set refused the ones only a pin can reach. Both names
    // below list only the harvest keyword, so both are at risk under the rule
    // in `isAtRisk`; what differs is that the feed holds one of them.
    const carrierAndPlain = (): typeof fetch => stubSearchWithPackages({
      'keywords:dsh-plugin': [
        { name: 'dsh-carried', keywords: ['dsh-plugin'], maintainers: ['alice'] },
        { name: 'plain', keywords: ['dsh-plugin'], maintainers: ['bob'] },
      ],
      'keywords:deepseek-harness': [],
    })
    const seedFrom = async (feed: FeedInput): Promise<PublisherAxisReport | undefined> => {
      const reports: PublisherAxisReport[] = []
      await searchByKeywords(
        carrierAndPlain(), undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: [] }, PUBLISHER_PROBE_BUDGET_DEFAULT,
        r => reports.push(r), feed,
      )
      return reports.find(r => r.keyword === 'dsh-plugin')
    }

    it('seeds no owner for an at-risk name the change feed carries', async () => {
      const dshPlugin = await seedFrom({ carriers: new Map([['dsh-plugin', new Map([['dsh-carried', 'alice']])]]), seed: 0 })
      expect(dshPlugin?.seeded).toEqual(['bob'])
      // The report's figure is the population seeding read, so the carrier
      // leaves the count as well as the owners.
      expect(dshPlugin?.atRiskNames).toBe(1)
    })

    it('an unavailable feed seeds as before', async () => {
      // `NO_FEED` is what a run whose feed cannot be read passes: no carrier,
      // so both rules read every harvested name, as they did before the feed
      // existed (design section 4.1, "No feed").
      const dshPlugin = await seedFrom(NO_FEED)
      expect(dshPlugin?.seeded).toEqual(['alice', 'bob'])
      expect(dshPlugin?.atRiskNames).toBe(2)
    })
  })

  it('scores a name at risk when its only refinement cell is itself past the window', async () => {
    // Reachability is measured, not assumed from PARTITION_KEYWORDS
    // membership. An `oversized` refinement cell is paged with 'stop' --
    // truncated at SEARCH_WINDOW exactly as the bare keyword is -- so a name
    // whose only refinement is that one is reachable by NOTHING past its rank.
    // Naming it covered because the refinement is "in the list" hides
    // precisely the population this axis exists for, and it is not
    // hypothetical: `partitionKeyword`'s comment records
    // `keywords:deepseek-harness,dsh` crossing its own window and costing the
    // catalog 24 packages between 2026-09-11 and 2026-09-14.
    const atRisk = { name: 'w0', keywords: ['deepseek-harness', 'dsh'], maintainers: ['residueowner'] }
    const plain = (name: string) => ({ name, keywords: ['deepseek-harness', 'plugin'], maintainers: ['covered'] })
    const totals: Record<string, number> = {
      'keywords:dsh-plugin': 0,
      'keywords:deepseek-harness': SEARCH_WINDOW + 150,
      // Over its OWN window, so it lands in `oversized` and is truncated.
      'keywords:deepseek-harness,dsh': SEARCH_WINDOW + 20,
      // Fits, so `dsh`'s overflow has a split and `partitionKeyword` does not
      // throw; `w0` does not carry `plugin`, so this cell cannot reach it.
      'keywords:deepseek-harness,plugin': 5,
      'keywords:deepseek-harness,dsh,plugin': 5,
    }
    const fetchImpl = (async (url: string | URL) => {
      const params = new URL(String(url)).searchParams
      const text = params.get('text') ?? ''
      const from = Number(params.get('from') ?? '0')
      const total = totals[text] ?? 0
      const objects = params.get('size') === '1' || from > MAX_SEARCH_FROM ? [] : (() => {
        if (text === 'keywords:deepseek-harness') {
          return [from === 0 ? atRisk : plain(`w${from}`), ...Array.from({ length: 249 }, (_, i) => plain(`w${from + i + 1}`))]
        }
        if (text === 'keywords:deepseek-harness,dsh') {
          return from < MAX_SEARCH_FROM
            ? Array.from({ length: 250 }, (_, i) => plain(`w${from + i}`))
            : Array.from({ length: 150 }, (_, i) => plain(`x${i}`))
        }
        return Array.from({ length: 5 }, (_, i) => plain(`w${i}`)).slice(from, from + 250)
      })()
      return new Response(JSON.stringify({
        total,
        objects: objects.map(pkg => ({
          package: { name: pkg.name, keywords: pkg.keywords, maintainers: pkg.maintainers.map(username => ({ username })) },
        })),
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch
    const reports: PublisherAxisReport[] = []
    await searchByKeywords(fetchImpl, undefined, undefined, undefined, undefined,
      () => {}, () => {}, { publishers: [] }, PUBLISHER_PROBE_BUDGET_DEFAULT, r => reports.push(r))
    const report = reports.find(r => r.keyword === 'deepseek-harness')
    expect(report?.seeded).toContain('residueowner')
    expect(report?.seeded).not.toContain('covered')
  })

  describe('publisher cells whose query exceeds npm search text limit', () => {
    const longOwner = 'crispy-tender-mosquito-repellent'
    /** Answers like npm's search API: any `text` over 64 characters is a 400
     * `ERR_TEXT_LENGTH` before the registry ever sees the query. */
    const rejectingFetch = (inner: typeof fetch, queries: string[]): typeof fetch =>
      (async (url: string | URL, init?: RequestInit) => {
        const query = new URL(String(url)).searchParams.get('text') ?? ''
        queries.push(query)
        if (query.length > 64) {
          return new Response(JSON.stringify({
            error: "The 'text' parameter must be between 2 and 64 characters",
            code: 'ERR_TEXT_LENGTH',
          }), { status: 400, headers: { 'content-type': 'application/json' } })
        }
        return inner(url, init)
      }) as unknown as typeof fetch

    it('skips a rotated publisher cell over the limit and reports it instead of failing', async () => {
      const queries: string[] = []
      const probed: string[] = []
      const reports: PublisherAxisReport[] = []
      const fetchImpl = rejectingFetch(recordingProbeStub(probed), queries)
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: ['normal-owner', longOwner] }, 4,
        r => reports.push(r),
      )
      const report = reports.find(r => r.keyword === 'deepseek-harness')
      expect(queries.some(query => query.length > 64)).toBe(false)
      expect(queries).toContain('keywords:deepseek-harness maintainer:normal-owner')
      expect(queries).not.toContain(`keywords:deepseek-harness maintainer:${longOwner}`)
      expect(report?.overLimit).toEqual([longOwner])
      expect(report?.rotatedProbed).toBe(1)
      // The skipped rotated cell still consumes its rotation position, so the
      // cursor advances past it instead of re-meeting it forever.
      expect(report?.stepped).toBe(2)
      expect(describePublisherAxis(report as PublisherAxisReport))
        .toContain("skipped 1 publisher cell(s) over npm's 64-character search limit")
    })

    it('skips a pinned cell over the limit without probing, evicting or judging it', async () => {
      const queries: string[] = []
      const probed: string[] = []
      const reports: PublisherAxisReport[] = []
      const fetchImpl = rejectingFetch(recordingProbeStub(probed), queries)
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: [], pinned: { 'deepseek-harness': [longOwner] } }, 4,
        r => reports.push(r),
      )
      const report = reports.find(r => r.keyword === 'deepseek-harness')
      expect(queries.some(query => query.length > 64)).toBe(false)
      expect(report?.overLimit).toEqual([longOwner])
      expect(report?.pinnedProbed).toBe(0)
      expect(report?.judged).toEqual([])
      expect(report?.evicted).toEqual([])
    })

    it('sends a cell at exactly 64 characters and skips one at 65', async () => {
      const fits = 'a'.repeat(27)
      const over = 'b'.repeat(28)
      const queries: string[] = []
      const probed: string[] = []
      const reports: PublisherAxisReport[] = []
      const fetchImpl = rejectingFetch(recordingProbeStub(probed), queries)
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: [], pinned: { 'deepseek-harness': [fits, over] } }, 4,
        r => reports.push(r),
      )
      const report = reports.find(r => r.keyword === 'deepseek-harness')
      expect(`keywords:deepseek-harness maintainer:${fits}`).toHaveLength(64)
      expect(queries).toContain(`keywords:deepseek-harness maintainer:${fits}`)
      expect(queries).not.toContain(`keywords:deepseek-harness maintainer:${over}`)
      expect(report?.overLimit).toEqual([over])
    })
  })

  describe('the publisher axis probes its pinned set first', () => {
    it('probes a pinned publisher the rotation would not have reached', async () => {
      const probed: string[] = []
      const reports: PublisherAxisReport[] = []
      const vocabulary = Array.from({ length: 100 }, (_, i) => `u${String(i).padStart(3, '0')}`)
      const fetchImpl = recordingProbeStub(probed)
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: vocabulary, pinned: { 'deepseek-harness': ['u099'] } }, 3,
        r => reports.push(r),
      )
      // Cursor 0 and a budget of 3 reaches u000..u001 by rotation; u099 is
      // reached only because it is pinned.
      expect(probed).toContain('u099')
      const report = reports.find(r => r.keyword === 'deepseek-harness')
      expect(report?.pinnedProbed).toBe(1)
      expect(report?.rotatedProbed).toBe(2)
    })

    it('evicts a pinned publisher whose cell total is zero, and only that one', async () => {
      const reports: PublisherAxisReport[] = []
      const fetchImpl = probeStubWithTotals({ 'u001': 0, 'u002': 4 })
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: ['u001', 'u002'], pinned: { 'deepseek-harness': ['u001', 'u002'] } }, 4,
        r => reports.push(r),
      )
      expect(reports.find(r => r.keyword === 'deepseek-harness')?.evicted).toEqual(['u001'])
    })

    it('does not evict on a zero the next probe contradicts', async () => {
      // A zero total is not an error and this module says so elsewhere:
      // `{"objects":[],"total":0}` is a real answer, and the same search has
      // served a 249-of-250 page and a 200 carrying `<!doctype html>`. Acting
      // on one sample is the trade design doc §3 refuses, because the loss is
      // ONE-WAY: a pinned owner's names sit past SEARCH_WINDOW, so the window
      // sweep can never put them back into the harvest and seeding can never
      // name that owner again.
      const reports: PublisherAxisReport[] = []
      await searchByKeywords(
        probeStubTransientZero(4), undefined, undefined, undefined, undefined,
        // EMPTY vocabulary, so `u001` is reached only as a pin. With it in the
        // vocabulary the earlier harvest keyword's rotation probes `u001`
        // first and consumes the transient answer, leaving this keyword's
        // pinned probe to see the settled one -- and the case would then pass
        // with or without the confirming probe.
        () => {}, () => {}, { publishers: [], pinned: { 'deepseek-harness': ['u001'] } }, 2,
        r => reports.push(r),
      )
      expect(reports.find(r => r.keyword === 'deepseek-harness')?.evicted).toEqual([])
    })

    it('removes nothing at all when more pins answer zero than one run may remove', async () => {
      // A correlated zero is a registry fault, not simultaneous unpublishes:
      // pinned owners go one at a time and the set grows by about one a day.
      // The confirming probe cannot tell that case apart -- a degraded index
      // answers zero twice as readily as once -- but the COUNT can.
      const many = Array.from({ length: MAX_EVICTIONS_PER_RUN + 1 }, (_, i) => `u${String(i).padStart(3, '0')}`)
      const state: PublisherState = { publishers: many, pinned: { 'deepseek-harness': many } }
      const reports: PublisherAxisReport[] = []
      await searchByKeywords(
        probeStubWithTotals({}), undefined, undefined, undefined, undefined,
        () => {}, () => {}, state, 2 * many.length,
        r => reports.push(r),
      )
      const report = reports.find(r => r.keyword === 'deepseek-harness')
      expect(report?.evicted).toHaveLength(MAX_EVICTIONS_PER_RUN + 1)
      // The report still NAMES them; refusing to act on them is the pure
      // module's call, so that the untrusted handoff path is covered too.
      const applied = applyAxisReport(state, report as PublisherAxisReport)
      expect(applied.evictionsRefused).toBe(MAX_EVICTIONS_PER_RUN + 1)
      expect(applied.state.pinned?.['deepseek-harness']).toHaveLength(many.length)
    })

    it('does not evict a pinned publisher that merely supplied nothing', async () => {
      // The seeded set supplies nothing on every run until the crossing. A rule
      // that evicted on "supplied nothing" would empty the pinned set during
      // exactly the days it exists to prepare for.
      const reports: PublisherAxisReport[] = []
      const fetchImpl = probeStubWithTotals({ 'u001': 4 })
      await searchByKeywords(
        fetchImpl, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: ['u001'], pinned: { 'deepseek-harness': ['u001'] } }, 2,
        r => reports.push(r),
      )
      expect(reports.find(r => r.keyword === 'deepseek-harness')?.evicted).toEqual([])
    })

    /**
     * `deepseek-harness` partitions on `,dsh` alone and every name — window
     * and cell alike — carries `['deepseek-harness', 'dsh']`, so none of them
     * is at-risk (design doc §2's R is `{dsh}`, not empty): a maintainer that
     * reaches `seeded` in the two fixtures below can only have arrived through
     * the outcome path (§3), never through seeding. `dsh-plugin` answers 0
     * throughout, so it neither partitions nor runs the axis, keeping every
     * assertion to the one keyword under test.
     *
     * `shortFirstPage` reproduces the "npm served a short non-final page"
     * anomaly at the window's own `from=0`, and only there, to drive
     * `search()` around the retry path without changing what the publisher
     * cell itself answers — which is what the second test needs, to tell
     * "measured twice" from "measured once and stayed put".
     */
    function outcomeStub(
      maintainer: string,
      maintainerTotal: number,
      maintainerNames: readonly string[],
      shortFirstPage: boolean,
      /** Omit the publisher cell's last name on its FIRST page only — the
       * documented 249-of-250 anomaly, aimed at a publisher cell. */
      shortMaintainerPage = false,
    ): typeof fetch {
      let firstPageCalls = 0
      let maintainerPageCalls = 0
      const tag = (name: string) => ({
        package: { name, keywords: ['deepseek-harness', 'dsh'], maintainers: [] as { username: string }[] },
      })
      return (async (url: string | URL) => {
        const params = new URL(String(url)).searchParams
        const query = params.get('text') ?? ''
        const from = Number(params.get('from') ?? '0')
        const isProbe = params.get('size') === '1'
        if (query === 'keywords:dsh-plugin') {
          return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
        }
        const maintainerMatch = /maintainer:(\S+)$/.exec(query)
        if (maintainerMatch) {
          const short = shortMaintainerPage && !isProbe && maintainerPageCalls++ === 0
          const served = short ? maintainerNames.slice(0, -1) : maintainerNames
          const objects = isProbe ? [] : served.map(name => ({
            package: { name, keywords: ['deepseek-harness', 'dsh'], maintainers: [{ username: maintainer }] },
          })).slice(from, from + 250)
          return new Response(JSON.stringify({ total: maintainerTotal, objects }), { status: 200 })
        }
        if (query === 'keywords:deepseek-harness,dsh') {
          return new Response(JSON.stringify({ total: 1, objects: isProbe ? [] : [tag('w0')] }), { status: 200 })
        }
        if (query === 'keywords:deepseek-harness') {
          if (isProbe) return new Response(JSON.stringify({ total: SEARCH_WINDOW + 1, objects: [] }), { status: 200 })
          if (from > MAX_SEARCH_FROM) return new Response(JSON.stringify({ total: SEARCH_WINDOW + 1, objects: [] }), { status: 200 })
          if (from === 0 && shortFirstPage && firstPageCalls === 0) {
            firstPageCalls++
            const objects = Array.from({ length: 245 }, (_, i) => tag(`w${i}`))
            return new Response(JSON.stringify({ total: SEARCH_WINDOW + 1, objects }), { status: 200 })
          }
          if (from === 0) firstPageCalls++
          const objects = Array.from({ length: 250 }, (_, i) => tag(`w${from + i}`))
          return new Response(JSON.stringify({ total: SEARCH_WINDOW + 1, objects }), { status: 200 })
        }
        return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
      }) as unknown as typeof fetch
    }

    describe('the publisher axis pins by outcome', () => {
      it('credits a rotated cell that supplies a new name, and pins the maintainer for next time', async () => {
        const reports: PublisherAxisReport[] = []
        const fetchImpl = outcomeStub('newowner', 3, ['beyond0', 'beyond1', 'beyond2'], false)
        await searchByKeywords(
          fetchImpl, undefined, undefined, undefined, undefined,
          () => {}, () => {}, { publishers: ['newowner'] }, 5,
          r => reports.push(r),
        )
        const report = reports.find(r => r.keyword === 'deepseek-harness')
        expect(report?.rotatedSupplied).toBe(3)
        expect((report?.pinnedSupplied ?? 0) + (report?.rotatedSupplied ?? 0)).toBe(3)
        // Correction: an outcome-pinned maintainer is carried into `seeded`,
        // the same field seeding uses, so the caller has one list to persist
        // per keyword regardless of which entry path (design doc §3) produced
        // a given owner.
        expect(report?.seeded).toEqual(['newowner'])
      })

      it('does not double-count a publisher cell across the retry path', async () => {
        // The window's first page is short by five on the first call and whole
        // on the second, so `forKeyword.size < required` after pass one and
        // `search()` runs again. The publisher cell answers identically both
        // times: if the paging loop credited it on every pass rather than on
        // its own before/after delta against the union, this would read 6
        // supplied, not 3.
        const reports: PublisherAxisReport[] = []
        const fetchImpl = outcomeStub('newowner', 3, ['beyond0', 'beyond1', 'beyond2'], true)
        await searchByKeywords(
          fetchImpl, undefined, undefined, undefined, undefined,
          () => {}, () => {}, { publishers: ['newowner'] }, 5,
          r => reports.push(r),
        )
        const report = reports.find(r => r.keyword === 'deepseek-harness')
        expect(report?.rotatedSupplied).toBe(3)
        expect((report?.pinnedSupplied ?? 0) + (report?.rotatedSupplied ?? 0)).toBe(3)
      })

      it('RE-pages a publisher cell when the retry runs, recovering a name its first page omitted', async () => {
        // Skipping the second page of a publisher cell to save the request was
        // tried and reverted on 2026-09-18. The saving is real -- for
        // `deepseek-harness` the retry runs every run -- and the argument was
        // that the second pass's delta is 0. That describes the expected case,
        // and the retry exists for the other one: pass two may serve an object
        // pass one omitted, and for a publisher cell that object is a
        // past-window name nothing else can reach. This fixture is that case,
        // aimed at the publisher cell rather than at the window.
        const fetchImpl = outcomeStub('newowner', 3, ['beyond0', 'beyond1', 'beyond2'], true, true)
        const names = await searchByKeywords(
          fetchImpl, undefined, undefined, undefined, undefined,
          () => {}, () => {}, { publishers: ['newowner'] }, 5,
        )
        // `beyond2` exists only on the publisher cell's SECOND page request.
        expect(names).toContain('beyond2')
      })

      it('earns no pin for a rotated cell that only re-serves a name an earlier cell supplied', async () => {
        // `fay` and `gus` co-maintain `shared`, past the window, where only
        // their own cells reach it. `fay`'s cell is paged first and supplies
        // it, so she earns a pin. `gus`'s cell serves the same name again and
        // adds nothing to the union: a pin is earned by what a cell SUPPLIED
        // (design doc §3's outcome entry), and a name it merely served again
        // is no reason to probe it every run.
        const pkg = (name: string, maintainers: string[] = []) =>
          ({ name, keywords: ['deepseek-harness', 'dsh'], maintainers })
        const shared = pkg('shared', ['fay', 'gus'])
        const reports: PublisherAxisReport[] = []
        await searchByKeywords(
          stubSearchWithPackages({
            'keywords:deepseek-harness': [...Array.from({ length: SEARCH_WINDOW }, (_, i) => pkg(`w${i}`)), shared],
            'keywords:deepseek-harness,dsh': [pkg('w0')],
            'keywords:deepseek-harness maintainer:fay': [shared],
            'keywords:deepseek-harness maintainer:gus': [shared],
          }), undefined, undefined, undefined, undefined,
          () => {}, () => {}, { publishers: ['fay', 'gus'] }, 5,
          r => reports.push(r),
        )
        const report = reports.find(r => r.keyword === 'deepseek-harness')
        // Both cells were probed and paged; one name between them was new.
        expect(report?.rotatedProbed).toBe(2)
        expect(report?.rotatedSupplied).toBe(1)
        expect(report?.seeded).toEqual(['fay'])
      })

      describe('a rotated cell and the names the change feed carries', () => {
        /**
         * `deepseek-harness` past its window by every name `cells` lists, each
         * reached only by its owner's cell: the result set is in rank order,
         * so the window sweep stops at rank SEARCH_WINDOW before the first of
         * them. Every object lists `dsh`, a live refinement cell, so no name is
         * at risk (design 2026-09-17, section 2) and a maintainer reaching
         * `seeded` arrived by earning alone, never by seeding.
         */
        const ownersPastTheWindow = (cells: Record<string, readonly string[]>): typeof fetch => {
          const pkg = (name: string, owner?: string) => ({
            name, keywords: ['deepseek-harness', 'dsh'], maintainers: owner === undefined ? [] : [owner],
          })
          const beyond = Object.entries(cells).flatMap(([owner, names]) => names.map(name => pkg(name, owner)))
          return stubSearchWithPackages({
            'keywords:deepseek-harness': [...Array.from({ length: SEARCH_WINDOW }, (_, i) => pkg(`w${i}`)), ...beyond],
            'keywords:deepseek-harness,dsh': [pkg('w0')],
            ...Object.fromEntries(Object.entries(cells).map(([owner, names]) =>
              [`keywords:deepseek-harness maintainer:${owner}`, names.map(name => pkg(name, owner))])),
          })
        }
        /** The run, with the vocabulary the fixture's owners make and a budget
         * that reaches all of them by rotation alone. */
        const rotate = async (cells: Record<string, readonly string[]>, feed: FeedInput): Promise<PublisherAxisReport | undefined> => {
          const reports: PublisherAxisReport[] = []
          await searchByKeywords(
            ownersPastTheWindow(cells), undefined, undefined, undefined, undefined,
            () => {}, () => {}, { publishers: Object.keys(cells) }, 5,
            r => reports.push(r), feed,
          )
          return reports.find(r => r.keyword === 'deepseek-harness')
        }
        const carrying = (...names: string[]): FeedInput =>
          ({ carriers: new Map([['deepseek-harness', new Map(names.map(name => [name, 'owner'] as const))]]), seed: 0 })

        it('a rotated cell whose new names the feed carries earns no pin', async () => {
          // `carol`'s cell supplies only `dsh-c`, which the feed carries, so a
          // pin for her buys nothing the feed does not already give (design
          // 2026-10-20, section 4.1). `dave`'s supplies `plain-d`, which only
          // a cell can reach.
          const report = await rotate({ carol: ['dsh-c'], dave: ['plain-d'] }, carrying('dsh-c'))
          expect(report?.seeded).toEqual(['dave'])
          // Supply is measured as before: both cells were paged and both
          // names are new to the union, the carried one included.
          expect(report?.rotatedProbed).toBe(2)
          expect(report?.rotatedSupplied).toBe(2)
          // Both cells were paged in full, and neither is judged: a rotated
          // cell is no pin, and only a pin's own probe can judge it (design
          // 2026-10-20, section 4.2). The handoff parser refuses a record
          // judging more pins than it probed, and this run probed none.
          expect(report?.pinnedProbed).toBe(0)
          expect(report?.judged).toEqual([])
        })

        it('earns both pins when the feed is unavailable', async () => {
          // The control for the case above: the same cells, with no carrier,
          // earn as they always did. Only the feed tells them apart.
          const report = await rotate({ carol: ['dsh-c'], dave: ['plain-d'] }, NO_FEED)
          expect(report?.seeded).toEqual(['carol', 'dave'])
          expect(report?.rotatedSupplied).toBe(2)
          // Paged in full and unjudged, as above: earning is the rotation's
          // only outcome.
          expect(report?.judged).toEqual([])
        })

        it('a rotated cell that supplies a carried name and one the feed does not hold still earns', async () => {
          // A pin earns when SOME new name is beyond the feed, not only when
          // every one is: `plain-e` is reachable by `erin`'s cell and by
          // nothing else, whatever else the cell happens to serve.
          const report = await rotate({ erin: ['dsh-e', 'plain-e'] }, carrying('dsh-e'))
          expect(report?.seeded).toEqual(['erin'])
          expect(report?.rotatedSupplied).toBe(2)
        })
      })
    })

    // Design 2026-10-20, section 4.2: a pin leaves when this run JUDGED it and
    // seeding did not name it. Judged means the run was served as many of the
    // owner's names under the keyword as the pin's own cell answered, so
    // seeding's silence about its owner is an answer rather than a gap in what
    // was paged. The shell measures the counts that rests on; `judgedPins` in
    // publisher-state.ts decides, and its fixtures own each rule. These cases
    // check the run end to end: that it measures what those rules read.
    describe('which probed pins the run judged', () => {
      /** The run's `deepseek-harness` report, with `pinned` its pinned set and
       * an empty vocabulary, so every cell probed is a pin's. A budget of 4
       * gives the pinned half two probes, enough for every case below. */
      const judge = async (fetchImpl: typeof fetch, pinned: readonly string[]): Promise<PublisherAxisReport | undefined> => {
        const reports: PublisherAxisReport[] = []
        await searchByKeywords(
          fetchImpl, undefined, undefined, undefined, undefined,
          () => {}, () => {}, { publishers: [], pinned: { 'deepseek-harness': [...pinned] } }, 4,
          r => reports.push(r),
        )
        return reports.find(r => r.keyword === 'deepseek-harness')
      }
      /** `inner`, recording every URL it answers, decoded. */
      const recording = (inner: typeof fetch, urls: string[]): typeof fetch =>
        (async (url: string | URL, init?: RequestInit) => {
          urls.push(decodeURIComponent(String(url)))
          return inner(url, init)
        }) as unknown as typeof fetch
      /** How many passes paged `user`'s cell: each opens with a `from=0` page. */
      const passesPaging = (urls: readonly string[], user: string): number =>
        urls.filter(url => url.includes(`maintainer:${user}&size=250&from=0`)).length
      /**
       * `deepseek-harness` past its window, with `pinowner` pinned. Her first
       * `inWindow` packages head the window and `beyond` more sit past it,
       * where only her own cell reaches them; her cell answers the first
       * `cellTotal` of hers, all of them by default. `dsh0`, past the window
       * too, is reached by the `,dsh` refinement, which is what gives the
       * keyword a partition at all, and the union reads whole on one pass.
       * Every object lists `keywords` unless it is `null`: by default the
       * harvest keyword and `dsh`, a live refinement, so no name is at risk and
       * seeding names nobody.
       */
      const hers = (
        { inWindow = 0, beyond = 0, cellTotal, keywords = ['deepseek-harness', 'dsh'] }:
          { inWindow?: number; beyond?: number; cellTotal?: number; keywords?: readonly string[] | null },
      ): typeof fetch => {
        const pkg = (name: string, owner?: string) =>
          ({ name, ...(keywords === null ? {} : { keywords }), maintainers: owner === undefined ? [] : [owner] })
        const head = Array.from({ length: inWindow }, (_, i) => pkg(`head${i}`, 'pinowner'))
        const tail = Array.from({ length: beyond }, (_, i) => pkg(`tail${i}`, 'pinowner'))
        return stubSearchWithPackages({
          'keywords:deepseek-harness': [
            ...head, ...Array.from({ length: SEARCH_WINDOW - inWindow }, (_, i) => pkg(`w${i}`)), pkg('dsh0'), ...tail,
          ],
          'keywords:deepseek-harness,dsh': [pkg('dsh0')],
          'keywords:deepseek-harness maintainer:pinowner': [...head, ...tail].slice(0, cellTotal),
        })
      }

      it('judges a pinned cell paged in full, and the report releases it when seeding does not name it', async () => {
        // Her cell answered three and served three. Every name lists `dsh`, so
        // none is at risk and seeding names nobody: applied, the report
        // releases the pin, the one exit past the window for a pin whose cell
        // still answers.
        const report = await judge(outcomeStub('pinowner', 3, ['beyond0', 'beyond1', 'beyond2'], false), ['pinowner'])
        expect(report?.pinnedProbed).toBe(1)
        expect(report?.pinnedSupplied).toBe(3)
        expect(report?.judged).toEqual(['pinowner'])
        expect(report?.seeded).toEqual([])
        const state: PublisherState = { publishers: [], pinned: { 'deepseek-harness': ['pinowner'] } }
        expect(applyAxisReport(state, report as PublisherAxisReport).released).toEqual(['pinowner'])
      })

      it('does not judge a pinned cell that served short of its total', async () => {
        // Four answered and three served, on the first pass and again on the
        // retry the window's short first page sends the keyword round for: a
        // name she holds under the keyword was never shown, so seeding's
        // silence about her proves nothing.
        const urls: string[] = []
        const report = await judge(recording(outcomeStub('pinowner', 4, ['beyond0', 'beyond1', 'beyond2'], true), urls), ['pinowner'])
        expect(passesPaging(urls, 'pinowner')).toBe(2)
        expect(report?.judged).toEqual([])
      })

      it('judges a pinned cell that only the retry pass paged in full', async () => {
        // SOME pass, not every one: her cell's first paging omits a name (the
        // documented 249-of-250 page, aimed at her cell) and the retry serves
        // all three, which shows every name her cell holds.
        const urls: string[] = []
        const report = await judge(recording(outcomeStub('pinowner', 3, ['beyond0', 'beyond1', 'beyond2'], true, true), urls), ['pinowner'])
        expect(passesPaging(urls, 'pinowner')).toBe(2)
        expect(report?.judged).toEqual(['pinowner'])
      })

      it('does not count a paging that answered zero as one that served its cell whole', async () => {
        // No names served is "at least" a total of zero, but a zero total is
        // no evidence: npm has answered an empty result for a real cell. Taken
        // as whole, this first pass would let the retry's short paging -- three
        // names of the four her cell answers -- be judged.
        const inner = outcomeStub('pinowner', 4, ['beyond0', 'beyond1', 'beyond2'], true)
        let answeredZero = false
        const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
          if (!answeredZero && decodeURIComponent(String(url)).includes('maintainer:pinowner&size=250')) {
            answeredZero = true
            return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
          }
          return inner(url, init)
        }) as unknown as typeof fetch
        const report = await judge(fetchImpl, ['pinowner'])
        expect(answeredZero).toBe(true)
        expect(report?.pinnedSupplied).toBe(3)
        expect(report?.judged).toEqual([])
      })

      it('judges a pinned cell the window had already covered', async () => {
        // Her cell answers two and the window already served two of hers, so
        // the cell is skipped unpaged: it holds nothing the run has not seen.
        const urls: string[] = []
        const report = await judge(recording(hers({ inWindow: 2 }), urls), ['pinowner'])
        expect(report?.pinnedProbed).toBe(1)
        expect(passesPaging(urls, 'pinowner')).toBe(0)
        expect(report?.judged).toEqual(['pinowner'])
      })

      it('does not judge a pinned cell answering fewer names than the window served its owner', async () => {
        // Skipped unpaged all the same, but her cell's count of one contradicts
        // the two the window served her, so it is no evidence that the run saw
        // every name her cell holds.
        const urls: string[] = []
        const report = await judge(recording(hers({ inWindow: 2, cellTotal: 1 }), urls), ['pinowner'])
        expect(passesPaging(urls, 'pinowner')).toBe(0)
        expect(report?.judged).toEqual([])
      })

      /**
       * `deepseek-harness` past its window by `dsh0`, which the `,dsh`
       * refinement reaches, with `pinowner`'s first `hersInWindow` names
       * heading the window. The FIRST pass's first window page omits
       * `omitted` -- the documented short page -- so the union reads one name
       * short and the keyword is paged again, and the retry serves it. Her
       * cell answers `cell`. Every name lists `dsh`, so seeding names nobody.
       */
      const retried = (
        { hersInWindow, omitted, cell }: { hersInWindow: number; omitted: string; cell: readonly string[] },
      ): typeof fetch => {
        const pkg = (name: string, owner?: string) => ({
          package: { name, keywords: ['deepseek-harness', 'dsh'], maintainers: owner === undefined ? [] : [{ username: owner }] },
        })
        const window = [
          ...Array.from({ length: hersInWindow }, (_, i) => pkg(`head${i}`, 'pinowner')),
          ...Array.from({ length: SEARCH_WINDOW - hersInWindow }, (_, i) => pkg(`w${i}`)),
        ]
        let windowPages = 0
        return (async (url: string | URL) => {
          const params = new URL(String(url)).searchParams
          const text = params.get('text') ?? ''
          const from = Number(params.get('from') ?? '0')
          const probe = params.get('size') === '1'
          const answer = (total: number, objects: readonly object[]): Response =>
            new Response(JSON.stringify({ total, objects: probe ? [] : objects }), { status: 200 })
          if (text === 'keywords:deepseek-harness') {
            const page = from > MAX_SEARCH_FROM ? [] : window.slice(from, from + 250)
            const short = !probe && from === 0 && windowPages++ === 0
            return answer(SEARCH_WINDOW + 1, short ? page.filter(o => o.package.name !== omitted) : page)
          }
          if (text === 'keywords:deepseek-harness,dsh') return answer(1, [pkg('dsh0')])
          if (text === 'keywords:deepseek-harness maintainer:pinowner') {
            return answer(cell.length, cell.map(name => pkg(name, 'pinowner')))
          }
          return answer(0, [])
        }) as unknown as typeof fetch
      }

      it('does not judge a covered cell once a retry pass serves its owner more names than it answered', async () => {
        // The window's first pass served her `head0` and `head1`, and her
        // cell answered two, so it was skipped as covered. The retry serves
        // `head2`, which that pass omitted: the window has now served her
        // three names against a cell answering two, the two counting
        // differently exactly as a cell answering fewer at the skip does
        // (design 2026-10-20, section 4.2). Her cell holds `y`, which nothing
        // served. Judged on the count the skip saw, she would be released.
        const urls: string[] = []
        const report = await judge(
          recording(retried({ hersInWindow: 3, omitted: 'head2', cell: ['head0', 'y'] }), urls), ['pinowner'])
        expect(urls.filter(url => url.includes('text=keywords:deepseek-harness&size=250&from=0'))).toHaveLength(2)
        expect(report?.pinnedProbed).toBe(1)
        expect(passesPaging(urls, 'pinowner')).toBe(0)
        expect(report?.seeded).toEqual([])
        expect(report?.judged).toEqual([])
      })

      it('still judges a covered cell when the retry pass serves its owner nothing new', async () => {
        // The control: the same retry, but the name the first pass omitted is
        // another owner's, so the window served her as many names as her
        // cell answered before the retry and after it.
        const urls: string[] = []
        const report = await judge(
          recording(retried({ hersInWindow: 2, omitted: 'w0', cell: ['head0', 'head1'] }), urls), ['pinowner'])
        expect(urls.filter(url => url.includes('text=keywords:deepseek-harness&size=250&from=0'))).toHaveLength(2)
        expect(passesPaging(urls, 'pinowner')).toBe(0)
        expect(report?.judged).toEqual(['pinowner'])
      })

      it('keeps a pin whose owner co-maintains an at-risk name that only a rotated cell served', async () => {
        // Publisher cells do not write `servedFor`, so `servedAtEnd` never
        // counts a name a rotated cell served her. Here her own cell answers
        // the one name the window showed her and is skipped on it, while a
        // rotated cell serves a second name whose `maintainers` list her: the
        // `maintainer:` qualifier and that array disagree, the one case where
        // the count misses a name of hers (PR #108 review). The pin must not
        // be lost to it. `shared` carries no refinement keyword, so it is at
        // risk, and only a pin or the rotation can reach it.
        const pkg = (name: string, keywords: readonly string[], maintainers: string[]) => ({ name, keywords, maintainers })
        const reachable = ['deepseek-harness', 'dsh']
        const fetchImpl = stubSearchWithPackages({
          'keywords:deepseek-harness': [
            pkg('head0', reachable, ['pinowner']),
            ...Array.from({ length: SEARCH_WINDOW - 1 }, (_, i) => pkg(`w${i}`, reachable, [])),
            pkg('dsh0', reachable, []),
            pkg('shared', ['deepseek-harness'], ['coowner', 'pinowner']),
          ],
          'keywords:deepseek-harness,dsh': [pkg('dsh0', reachable, [])],
          'keywords:deepseek-harness maintainer:pinowner': [pkg('head0', reachable, ['pinowner'])],
          'keywords:deepseek-harness maintainer:coowner': [pkg('shared', ['deepseek-harness'], ['coowner', 'pinowner'])],
        })
        const urls: string[] = []
        const reports: PublisherAxisReport[] = []
        await searchByKeywords(
          recording(fetchImpl, urls), undefined, undefined, undefined, undefined,
          () => {}, () => {}, { publishers: ['coowner'], pinned: { 'deepseek-harness': ['pinowner'] } }, 4,
          r => reports.push(r),
        )
        const report = reports.find(r => r.keyword === 'deepseek-harness')
        // The scenario is the one claimed: her cell was probed and skipped
        // unpaged, and the rotated cell is what served `shared`.
        expect(report?.pinnedProbed).toBe(1)
        expect(passesPaging(urls, 'pinowner')).toBe(0)
        expect(report?.rotatedSupplied).toBe(1)
        const state: PublisherState = { publishers: ['coowner'], pinned: { 'deepseek-harness': ['pinowner'] } }
        const applied = applyAxisReport(state, report as PublisherAxisReport)
        expect(applied.released).toEqual([])
        expect(applied.state.pinned?.['deepseek-harness']).toContain('pinowner')
      })

      it('does not judge a zero-total pin, or one over the window', async () => {
        // Neither cell is paged. A zero total is the registry's answer, which
        // the eviction exit owns, confirmed or not; a cell past the window can
        // never be paged in full.
        const report = await judge(probeStubWithTotals({ zero: 0, huge: SEARCH_WINDOW + 1 }), ['huge', 'zero'])
        expect(report?.pinnedProbed).toBe(2)
        expect(report?.evicted).toEqual(['zero'])
        expect(report?.judged).toEqual([])
        // A zero the confirming probe contradicts: not evicted, not judged.
        const transient = await judge(probeStubTransientZero(4), ['flaky'])
        expect(transient?.pinnedProbed).toBe(1)
        expect(transient?.evicted).toEqual([])
        expect(transient?.judged).toEqual([])
      })

      it.each([
        ['paged in full', { beyond: 2 }],
        ['skipped as already covered', { inWindow: 2 }],
      ] as const)('a pin whose names arrived without keywords is not judged: %s', async (_label, shape) => {
        // `isAtRisk` reads a name with no keywords as not at risk, so a
        // response that stopped carrying the field would make seeding name
        // nobody and release every judged pin at once. The same cell with
        // keywords is the control: judged.
        expect((await judge(hers({ ...shape, keywords: null }), ['pinowner']))?.judged).toEqual([])
        expect((await judge(hers(shape), ['pinowner']))?.judged).toEqual(['pinowner'])
      })

      it.each([
        ['paged in full', false],
        ['skipped as already covered', true],
      ] as const)('a pin past the pinned half that the rotation probes is not judged: %s', async (_label, cInWindow) => {
        // `probeOrder` probes at most half the budget from the pinned set, so
        // with a budget of 4 `a` and `b` are the pinned half and `c`, pinned
        // too, is left to the rotation, which reaches it through the
        // vocabulary. Its cell is then probed and dealt with exactly as `a`'s
        // and `b`'s are, but a rotated cell is no pin's own probe, so it
        // judges nothing (design 2026-10-20, section 4.2): `a` and `b` are
        // judged and `c` is not. Were it judged, the record would name three
        // judged pins against two probed, and the handoff parser refuses
        // that, so every build would stop there.
        const pkg = (name: string, owner?: string) =>
          ({ name, keywords: ['deepseek-harness', 'dsh'], maintainers: owner === undefined ? [] : [owner] })
        const own = (owner: string, inWindow: boolean) => pkg(`${inWindow ? 'head' : 'tail'}-${owner}`, owner)
        const c = own('c', cInWindow)
        const head = cInWindow ? [c] : []
        const fetchImpl = stubSearchWithPackages({
          'keywords:deepseek-harness': [
            ...head, ...Array.from({ length: SEARCH_WINDOW - head.length }, (_, i) => pkg(`w${i}`)),
            pkg('dsh0'), own('a', false), own('b', false), ...(cInWindow ? [] : [c]),
          ],
          'keywords:deepseek-harness,dsh': [pkg('dsh0')],
          'keywords:deepseek-harness maintainer:a': [own('a', false)],
          'keywords:deepseek-harness maintainer:b': [own('b', false)],
          'keywords:deepseek-harness maintainer:c': [c],
        })
        const urls: string[] = []
        const reports: PublisherAxisReport[] = []
        await searchByKeywords(
          recording(fetchImpl, urls), undefined, undefined, undefined, undefined,
          () => {}, () => {}, { publishers: ['c'], pinned: { 'deepseek-harness': ['a', 'b', 'c'] } }, 4,
          r => reports.push(r),
        )
        const report = reports.find(r => r.keyword === 'deepseek-harness')
        expect(report?.pinnedProbed).toBe(2)
        expect(report?.rotatedProbed).toBe(1)
        // `c`'s cell was paged in full, or skipped because the window had
        // already served its one name: either way the evidence a pin's own
        // probe would have given.
        expect(passesPaging(urls, 'c')).toBe(cInWindow ? 0 : 1)
        expect(report?.judged).toEqual(['a', 'b'])
        expect(report?.judged.length).toBeLessThanOrEqual(report?.pinnedProbed ?? 0)
        expect(() => parsePublisherAxisReport(report, 'handoff.json')).not.toThrow()
      })
    })
  })

  describe('the crossing', () => {
    it('keeps a seeded owner pinned and probed after the keyword crosses the window', async () => {
      // Seeds a real owner through the unstubbed atRiskOwners path while
      // `dsh-plugin` is still inside the window, then chains that call's
      // actual `seeded` output into a second, past-window call's pinned
      // argument -- the chaining is what makes this a regression lock rather
      // than a fixture. It locks in two things: atRiskOwners seeds
      // immediately, under the window (confirmed by reverting a mutation
      // that dropped it from the seed line and watching this assertion
      // fail); and probeOrder (publisher-state.ts) sources the pinned-probe
      // list unconditionally from the persisted map -- no re-derivation of
      // at-risk status, no window-crossed check -- so a name earned under
      // the window is still probed on a later, past-window run even when it
      // is absent from that run's own rotation vocabulary.
      //
      // It does NOT discriminate the eviction predicate's wording: an
      // immediate `cellTotal === 0` rule and an N-miss-streak rule would
      // produce the same `probed` array on this one past-window call, since
      // probing always precedes any eviction decision and this test never
      // reads `evicted`. That predicate is covered separately, by 'evicts a
      // pinned publisher whose cell total is zero, and only that one'
      // (line 2588: immediate, not after a streak) and 'does not evict a
      // pinned publisher that merely supplied nothing' (line 2600: keyed on
      // `cellTotal`, not on supplied-delta). A cross-run PERSISTED miss
      // counter is untested because none exists -- parsePublisherState drops
      // unknown top-level keys, so one cannot appear by accident, but no
      // test here models multi-run persisted state, so a badly-implemented
      // counter would not be caught either.
      const under = stubSearchWithPackages({
        'keywords:dsh-plugin': [{ name: 'bare', keywords: ['dsh-plugin'], maintainers: ['huanlin'] }],
        'keywords:deepseek-harness': [],
      })
      const seedReports: PublisherAxisReport[] = []
      await searchByKeywords(under, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: [] }, 500, r => seedReports.push(r))
      const seeded = seedReports.find(r => r.keyword === 'dsh-plugin')?.seeded ?? []
      expect(seeded).toEqual(['huanlin'])

      // Same owner, now past the window: it must still be probed.
      const probed: string[] = []
      const over = recordingProbeStub(probed)
      await searchByKeywords(over, undefined, undefined, undefined, undefined,
        () => {}, () => {}, { publishers: ['zzz-unrelated'], pinned: { 'dsh-plugin': [...seeded] } }, 2)
      expect(probed).toContain('huanlin')
    })
  })

  describe('the change-feed step', () => {
    const ownerQuery = 'keywords:deepseek-harness maintainer:alice'
    /** `total` names under deepseek-harness: the window serves the first
     * SEARCH_WINDOW, the `,dsh` refinement `recovered` of the rest, and
     * alice's cell `ownerServes`, answering `ownerTotal` (default: what it
     * serves). `ownerFails` answers alice's cell with a 503. */
    const feedFixture = (
      total: number, recovered: number, ownerServes: readonly string[] = [], ownerFails = false, ownerTotal?: number,
    ) => {
      const beyond = Array.from({ length: Math.max(0, total - SEARCH_WINDOW) }, (_, i) => `beyond${i}`)
      const window = Array.from({ length: Math.min(total, SEARCH_WINDOW) }, (_, i) => `w${i}`)
      const cell = ['w0', ...beyond.slice(0, recovered)]
      const stub = stubSearch(
        query => (query === 'keywords:deepseek-harness' ? total
          : query === 'keywords:deepseek-harness,dsh' ? cell.length
          : query === ownerQuery ? (ownerTotal ?? ownerServes.length)
          : 0),
        (query, from) => {
          if (query === 'keywords:deepseek-harness') return from > MAX_SEARCH_FROM ? [] : window.slice(from, from + 250)
          if (query === 'keywords:deepseek-harness,dsh') return cell.slice(from, from + 250)
          if (query === ownerQuery) return ownerServes.slice(from, from + 250)
          return []
        },
      )
      const fetchImpl = ownerFails
        ? (async (url: string | URL, init?: RequestInit) => (new URL(String(url)).searchParams.get('text') === ownerQuery
          ? new Response('{}', { status: 503 })
          : stub.fetchImpl(url, init))) as unknown as typeof fetch
        : stub.fetchImpl
      return { fetchImpl, urls: stub.urls, beyond }
    }
    const feedOf = (names: readonly string[], owner: string | null = 'alice', coverage?: FeedCoverage[]): FeedInput => ({
      carriers: new Map([['deepseek-harness', new Map(names.map(name => [name, owner] as const))]]),
      seed: 0,
      ...(coverage === undefined ? {} : { onCoverage: (c: FeedCoverage) => { coverage.push(c) } }),
    })
    const run = (fetchImpl: typeof fetch, feed?: FeedInput, onShortfall?: (s: KeywordShortfall) => void) =>
      searchByKeywords(fetchImpl, async () => {}, undefined, undefined, undefined, onShortfall, undefined, undefined, undefined, undefined, feed)
    const forHarness = (coverage: readonly FeedCoverage[]) => coverage.find(c => c.keyword === 'deepseek-harness')
    // The 2026-10-04 shape at today's cap, derived from it: at 14, 201
    // names past the window and the cells recover 186, so 15 are missing.
    // 186 / 201 = 0.925 clears the recovery floor, so the cap is what
    // refuses it. (At the stopgap of 60 this read 661, 600 and 61.)
    const overCap = MAX_UNREACHABLE_RESIDUAL + 1
    const tail = Math.ceil(overCap / (1 - MIN_UNREACHABLE_RECOVERY)) + 50
    const total = SEARCH_WINDOW + tail
    const recovered = tail - overCap
    const missing = Array.from({ length: overCap }, (_, i) => `beyond${recovered + i}`)

    it('closes a residual the cap refuses, crediting the names their owner cell serves', async () => {
      expect((tail - overCap) / tail).toBeGreaterThan(MIN_UNREACHABLE_RECOVERY)
      await expect(run(feedFixture(total, recovered, missing).fetchImpl))
        .rejects.toThrow(new RegExp(`a tail shortfall of ${overCap}`))
      const coverage: FeedCoverage[] = []
      const names = await run(feedFixture(total, recovered, missing).fetchImpl, feedOf(missing, 'alice', coverage))
      expect(names).toHaveLength(total)
      expect(names).toContain(missing[0])
      // `acrossKeywords: 0` joined the record with cross-keyword credit
      // (design 2026-10-20, section 3.3): this fixture's objects list no
      // keywords, so no other keyword's page can credit a name here.
      expect(forHarness(coverage)).toEqual({
        keyword: 'deepseek-harness', feedOnly: overCap, supplied: overCap,
        ownersVerified: 1, ownersTotal: 1, verified: overCap, unverified: 0, withdrawn: 0, unconfirmed: 0, disagreed: [],
        acrossKeywords: 0, enumerated: total, required: total,
      })
    })

    it('asks a stalled verification cell once, and credits its names unverified', async () => {
      // A verification cell's failure is swallowed: its names are credited
      // unverified and the run goes on. Asking it again would add two more
      // deadlines for every owner the step verifies, up to
      // FEED_VERIFY_OWNERS a keyword, to change nothing but that verdict, so
      // it keeps the one attempt it always had (PR-1 review).
      const inner = feedFixture(total, recovered, missing).fetchImpl
      let ownerRequests = 0
      const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
        if (new URL(String(url)).searchParams.get('text') === ownerQuery) {
          ownerRequests += 1
          return await new Promise<Response>(() => {})
        }
        return inner(url, init)
      }) as unknown as typeof fetch
      const coverage: FeedCoverage[] = []
      const names = await searchByKeywords(
        fetchImpl, async () => {}, undefined, undefined, 50, undefined, undefined, undefined, undefined, undefined,
        feedOf(missing, 'alice', coverage),
      )
      expect(ownerRequests).toBe(1)
      expect(forHarness(coverage)).toMatchObject({ verified: 0, unverified: overCap })
      expect(names).toHaveLength(total)
    })

    it('says when credits take the count past the total npm promised', async () => {
      // PR #74 review: a keyword reads whole when credits close it, so the
      // line says what it was enumerated against on every run. Two ownerless
      // carriers npm does not count are credited unverified: 5,252 of 5,250.
      const coverage: FeedCoverage[] = []
      await run(feedFixture(SEARCH_WINDOW, 0).fetchImpl, feedOf(['dsh-ghost-a', 'dsh-ghost-b'], null, coverage))
      expect(forHarness(coverage)).toMatchObject({ unverified: 2, enumerated: 5252, required: 5250 })
    })

    it('measures the count against the total read after the retry pass, as the shortfall line does', async () => {
      // 5,407 names, the cells recover 150 past the window and the feed
      // three more: 5,403, short, so the keyword enumerates again. The
      // retry adds no name, so the count reads 5,403 either way; the total
      // is what a line written before the retry would get wrong. The probe
      // after the retry answers 5,406 -- one unpublished mid-run -- where
      // the one before it answered 5,407.
      const held = ['beyond150', 'beyond151', 'beyond152']
      const fixture = feedFixture(5407, 150, held)
      let probes = 0
      const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
        const params = new URL(String(url)).searchParams
        if (params.get('text') === 'keywords:deepseek-harness' && params.get('size') === '1') {
          probes += 1
          if (probes === 3) return new Response(JSON.stringify({ total: 5406, objects: [] }), { status: 200 })
        }
        return fixture.fetchImpl(url, init)
      }) as unknown as typeof fetch
      const coverage: FeedCoverage[] = []
      const shortfalls: KeywordShortfall[] = []
      await run(fetchImpl, feedOf(held, 'alice', coverage), s => shortfalls.push(s))
      expect(probes).toBe(3)
      expect(forHarness(coverage)).toMatchObject({ verified: 3, enumerated: 5403, required: 5406 })
      expect(shortfalls).toEqual([expect.objectContaining({ keyword: 'deepseek-harness', enumerated: 5403, required: 5406 })])
    })

    it('neither lists nor credits a name its owner cell does not serve, and names it', async () => {
      const coverage: FeedCoverage[] = []
      const names = await run(feedFixture(total, recovered, missing).fetchImpl, feedOf([...missing, 'dsh-phantom'], 'alice', coverage))
      expect(names).not.toContain('dsh-phantom')
      expect(forHarness(coverage)).toMatchObject({ feedOnly: overCap + 1, verified: overCap, disagreed: ['dsh-phantom'] })
    })

    it('throws when more names disagree than one run may absorb, after reporting them', async () => {
      const phantoms = Array.from({ length: FEED_MAX_DISAGREEMENTS + 1 }, (_, i) => `dsh-phantom${i}`)
      const coverage: FeedCoverage[] = []
      const error = await run(feedFixture(SEARCH_WINDOW, 0).fetchImpl, feedOf(phantoms, 'alice', coverage))
        .then(() => undefined, (thrown: unknown) => thrown)
      expect((error as Error).message).toMatch(/membership rule no longer describes npm search/)
      // Not a coverage check: past this bound the carriers seeding read no
      // longer describe npm search, so the axis they fed is not committed
      // (design 2026-10-22, section 2).
      expect(error).not.toBeInstanceOf(CoverageCheckError)
      // The line waits for the keyword's count and the throw waits for the
      // line, so the run that throws still logs both: nothing disagreeing
      // was credited, so the count is the window's 5,250 of 5,250.
      expect(forHarness(coverage)).toMatchObject({ disagreed: phantoms, enumerated: 5250, required: 5250 })
    })

    /** `count` names past the window, each owned by its own owner, whose
     * `keywords:deepseek-harness maintainer:oNN` cell serves it and nothing
     * else does. Two-digit owners, so code-unit order is numeric order. */
    const ownedApart = (count: number) => {
      const pad = (i: number) => String(i).padStart(2, '0')
      const names = Array.from({ length: count }, (_, i) => `beyond-${pad(i)}`)
      const servedBy = new Map<string, readonly string[]>(names.map((name, i) => [`keywords:deepseek-harness maintainer:o${pad(i)}`, [name]]))
      const window = Array.from({ length: SEARCH_WINDOW }, (_, i) => `w${i}`)
      const stub = stubSearch(
        query => (query === 'keywords:deepseek-harness' ? SEARCH_WINDOW + count
          : query === 'keywords:deepseek-harness,dsh' ? 1
          : servedBy.get(query)?.length ?? 0),
        (query, from) => {
          if (query === 'keywords:deepseek-harness') return from > MAX_SEARCH_FROM ? [] : window.slice(from, from + 250)
          if (query === 'keywords:deepseek-harness,dsh') return from === 0 ? ['w0'] : []
          return (servedBy.get(query) ?? []).slice(from, from + 250)
        },
      )
      const feed: FeedInput = {
        carriers: new Map([['deepseek-harness', new Map(names.map((name, i) => [name, `o${pad(i)}`] as const))]]),
        seed: 0,
      }
      const asked = (owner: string) => stub.urls.some(url => new URL(url).searchParams.get('text') === `keywords:deepseek-harness maintainer:${owner}`)
      return { fetchImpl: stub.fetchImpl, feed, asked }
    }

    it('verifies every owner of a residue the size of the first main run\'s', async () => {
      // Branch review: the first `main` run held feed-only names under 29
      // and 30 owners and checked 16 of them, crediting the other owners'
      // names unverified -- and the cap came down to 14 on that run's
      // reading. Thirty owners, each with one name only its own cell
      // serves: every one is checked, so nothing is credited blind.
      const { fetchImpl, feed } = ownedApart(30)
      const coverage: FeedCoverage[] = []
      await run(fetchImpl, { ...feed, onCoverage: c => { coverage.push(c) } })
      expect(forHarness(coverage)).toMatchObject({ feedOnly: 30, ownersVerified: 30, ownersTotal: 30, verified: 30, unverified: 0 })
    })

    it('rotates the owners it verifies by the feed\'s seq when there are more than the budget', async () => {
      // One owner past FEED_VERIFY_OWNERS and seed 1: the rotation starts
      // at o01 and leaves o00 for a later run. Passing 0 instead of the
      // feed's seq would check o00 and leave the last owner unasked.
      const count = FEED_VERIFY_OWNERS + 1
      const { fetchImpl, feed, asked } = ownedApart(count)
      const coverage: FeedCoverage[] = []
      await run(fetchImpl, { ...feed, seed: 1, onCoverage: c => { coverage.push(c) } })
      expect(asked('o00')).toBe(false)
      expect(asked(`o${count - 1}`)).toBe(true)
      expect(forHarness(coverage)).toMatchObject({ ownersVerified: FEED_VERIFY_OWNERS, ownersTotal: count, unverified: 1 })
    })

    it('still logs the line, with its count, on a run a shortfall then throws', async () => {
      // The line waits for the keyword's final count, and the shortfall
      // checks come after it. A feed holding nothing leaves the `overCap`
      // names missing -- 15 at a cap of 14 -- so the cap throws, and the
      // line is already out: 5,436 of 5,451.
      const coverage: FeedCoverage[] = []
      await expect(run(feedFixture(total, recovered, missing).fetchImpl, feedOf([], 'alice', coverage)))
        .rejects.toThrow(new RegExp(`a tail shortfall of ${overCap}`))
      expect(forHarness(coverage)).toMatchObject({ feedOnly: 0, enumerated: total - overCap, required: total })
    })

    it('counts the names of an owner whose cell fails as unverified, never as disagreeing', async () => {
      // Review Focus 5.
      const coverage: FeedCoverage[] = []
      const names = await run(feedFixture(total, recovered, missing, true).fetchImpl, feedOf(missing, 'alice', coverage))
      expect(names).toHaveLength(total)
      // An owner whose cell was asked but never answered in full was not
      // verified, and the report must not say it was.
      expect(forHarness(coverage)).toMatchObject({ ownersVerified: 0, ownersTotal: 1, verified: 0, unverified: overCap, disagreed: [] })
    })

    it('counts the names of an owner whose cell serves short of its total as unverified', async () => {
      // Review Focus 5: the cell answers all `overCap` names but serves one
      // fewer (15 and 14 at a cap of 14), so it was not paged in full and
      // proves nothing about the one it left out.
      const coverage: FeedCoverage[] = []
      await run(feedFixture(total, recovered, missing.slice(1), false, overCap).fetchImpl, feedOf(missing, 'alice', coverage))
      expect(forHarness(coverage)).toMatchObject({ ownersVerified: 0, verified: 0, unverified: overCap, disagreed: [] })
    })

    it('changes nothing when the feed holds nothing', async () => {
      const before: KeywordShortfall[] = []
      const after: KeywordShortfall[] = []
      const without = await run(feedFixture(5407, 150).fetchImpl, undefined, s => before.push(s))
      const fixture = feedFixture(5407, 150)
      const withEmpty = await run(fixture.fetchImpl, feedOf([]), s => after.push(s))
      expect(withEmpty).toEqual(without)
      expect(after).toEqual(before)
      expect(fixture.urls.some(url => decodeURIComponent(url).includes('maintainer:'))).toBe(false)
    })

    it('repeats no verification request on the retry pass', async () => {
      // 5407 names, 150 recovered: 7 missing. The feed holds 3 of them, so
      // the keyword is still short after the first pass and enumerates again.
      const held = ['beyond150', 'beyond151', 'beyond152']
      const fixture = feedFixture(5407, 150, held)
      const names = await run(fixture.fetchImpl, feedOf(held))
      expect(names).toContain('beyond152')
      expect(fixture.urls.filter(url => new URL(url).searchParams.get('text') === ownerQuery)).toHaveLength(1)
    })

    it('never counts a carrier an earlier cell already served', async () => {
      const coverage: FeedCoverage[] = []
      await run(feedFixture(5407, 150, ['beyond150']).fetchImpl, feedOf(['w0', 'beyond150'], 'alice', coverage))
      expect(forHarness(coverage)).toMatchObject({ feedOnly: 1, supplied: 1, verified: 1 })
    })

    it('credits a carrier with no owner as unverified, without a request', async () => {
      const fixture = feedFixture(5407, 150)
      const coverage: FeedCoverage[] = []
      const names = await run(fixture.fetchImpl, feedOf(['beyond150'], null, coverage))
      expect(names).toContain('beyond150')
      expect(forHarness(coverage)).toMatchObject({ unverified: 1, ownersTotal: 0 })
      expect(fixture.urls.some(url => decodeURIComponent(url).includes('maintainer:'))).toBe(false)
    })

    it('adds any other name a verification cell serves, counting it as supplied', async () => {
      const coverage: FeedCoverage[] = []
      const names = await run(feedFixture(5407, 150, ['beyond150', 'beyond151']).fetchImpl, feedOf(['beyond150'], 'alice', coverage))
      expect(names).toContain('beyond151')
      expect(forHarness(coverage)).toMatchObject({ feedOnly: 1, supplied: 2, verified: 1 })
    })

    describe('a twice-omitted name is confirmed against its current packument', () => {
      // `/latest` carries the maintainers recorded when the version was
      // published, not today's owners -- 9 of 50 long-lived packages differ,
      // `optimist` among them -- so a stored owner can be a former maintainer
      // whose cell rightly omits the package (PR #74 review). What the full
      // packument says decides whether a twice-omitted name disagrees.
      /** The over-cap shape, with two owner cells: alice's and bob's. */
      const twoOwners = (aliceServes: readonly string[], bobServes: readonly string[]) => {
        const beyond = Array.from({ length: tail }, (_, i) => `beyond${i}`)
        const window = Array.from({ length: SEARCH_WINDOW }, (_, i) => `w${i}`)
        const served: Record<string, readonly string[]> = {
          'keywords:deepseek-harness,dsh': ['w0', ...beyond.slice(0, recovered)],
          'keywords:deepseek-harness maintainer:alice': aliceServes,
          'keywords:deepseek-harness maintainer:bob': bobServes,
        }
        return stubSearch(
          query => (query === 'keywords:deepseek-harness' ? total : served[query]?.length ?? 0),
          (query, from) => query === 'keywords:deepseek-harness'
            ? (from > MAX_SEARCH_FROM ? [] : window.slice(from, from + 250))
            : (served[query] ?? []).slice(from, from + 250),
        ).fetchImpl
      }
      const confirmWith = (answer: (name: string) => FeedRead) => {
        const calls: string[][] = []
        const confirm = async (names: readonly string[]) => {
          calls.push([...names])
          return new Map(names.map(name => [name, answer(name)] as const))
        }
        return { confirm, calls }
      }
      const carrierOf = (owner: string | null, keywords: readonly string[] = ['deepseek-harness']) =>
        (name: string): FeedRead => ({ kind: 'carrier', name, carrier: { owner, keywords } })

      it('re-verifies with a current owner when the stored one is a former maintainer', async () => {
        // Four names moved to bob, the shape the sibling tests use: one past
        // FEED_MAX_DISAGREEMENTS, so a re-verified name counted as a
        // disagreement would throw. This test first moved every missing
        // name, which at a cap of 60 is more than FEED_MAX_CONFIRMATIONS
        // confirms in one run; the bound has its own test below.
        const moved = missing.slice(0, FEED_MAX_DISAGREEMENTS + 1)
        const { confirm, calls } = confirmWith(carrierOf('bob'))
        const coverage: FeedCoverage[] = []
        const names = await run(twoOwners(missing.slice(moved.length), moved), { ...feedOf(missing, 'alice', coverage), confirm })
        expect(calls).toEqual([moved])
        expect(names).toHaveLength(total)
        expect(forHarness(coverage)).toMatchObject({ ownersVerified: 1, verified: overCap, unverified: 0, withdrawn: 0, disagreed: [] })
      })

      it.each([
        ['is no longer a carrier at all', (name: string): FeedRead => ({ kind: 'not-carrier', name })],
        ['is gone', (name: string): FeedRead => ({ kind: 'gone', name })],
        ['no longer carries this keyword', carrierOf('alice', ['dsh-plugin'])],
      ])('withdraws a name whose current packument %s, neither crediting nor counting it', async (_what, answer) => {
        const moved = missing.slice(0, FEED_MAX_DISAGREEMENTS + 1)
        const { confirm } = confirmWith(answer)
        const coverage: FeedCoverage[] = []
        const names = await run(twoOwners(missing.slice(moved.length), []), { ...feedOf(missing, 'alice', coverage), confirm })
        for (const name of moved) expect(names).not.toContain(name)
        expect(forHarness(coverage)).toMatchObject({ verified: overCap - moved.length, withdrawn: moved.length, disagreed: [] })
      })

      it('still counts a disagreement when the current packument confirms both the owner and the keyword', async () => {
        const phantoms = missing.slice(0, FEED_MAX_DISAGREEMENTS + 1)
        const { confirm, calls } = confirmWith(carrierOf('alice'))
        await expect(run(twoOwners(missing.slice(phantoms.length), []), { ...feedOf(missing, 'alice'), confirm }))
          .rejects.toThrow(/membership rule no longer describes npm search/)
        expect(calls).toEqual([phantoms])
      })

      it('confirms at most FEED_MAX_CONFIRMATIONS names a run and leaves the rest unconfirmed, uncredited', async () => {
        // The bound the PR #74 Windows review asked for: each confirmation
        // is a serial packument read, and a changed owner adds two cell
        // pagings, so an owner holding hundreds of omitted names made one
        // run's cost unbounded. A name past the bound is NOT credited: two
        // complete pagings of its owner's cell already omitted it, so a
        // blind credit would go to the one name the run has evidence
        // against (branch review). It is counted apart, as unconfirmed, and
        // the rotation reaches it on a later run. Seed 0 and zero-padded
        // names, so the names read are the first FEED_MAX_CONFIRMATIONS in
        // code-unit order and the five after them are the overflow.
        const held = Array.from({ length: FEED_MAX_CONFIRMATIONS + 5 }, (_, i) => `dsh-held-${String(i).padStart(2, '0')}`)
        const { confirm, calls } = confirmWith(name => ({ kind: 'not-carrier', name }))
        const coverage: FeedCoverage[] = []
        const names = await run(feedFixture(SEARCH_WINDOW, 0).fetchImpl, { ...feedOf(held, 'alice', coverage), confirm })
        expect(calls).toEqual([held.slice(0, FEED_MAX_CONFIRMATIONS)])
        for (const name of held.slice(FEED_MAX_CONFIRMATIONS)) expect(names).not.toContain(name)
        expect(forHarness(coverage)).toMatchObject({
          feedOnly: held.length, ownersVerified: 0, verified: 0, withdrawn: FEED_MAX_CONFIRMATIONS, unverified: 0, unconfirmed: 5, disagreed: [],
        })
      })

      it('rotates the names it confirms by the feed\'s seq', async () => {
        // Seed 5 over the bound test's 37 names: the rotation starts at the
        // sixth, so the five before it are the ones left unconfirmed this
        // run. Passing 0 instead of the feed's seq would leave the last five.
        const held = Array.from({ length: FEED_MAX_CONFIRMATIONS + 5 }, (_, i) => `dsh-held-${String(i).padStart(2, '0')}`)
        const { confirm, calls } = confirmWith(name => ({ kind: 'not-carrier', name }))
        await run(feedFixture(SEARCH_WINDOW, 0).fetchImpl, { ...feedOf(held), seed: 5, confirm })
        expect(calls).toEqual([held.slice(5)])
      })

      it('leaves a name unverified when its packument cannot be read', async () => {
        const unread = missing.slice(0, FEED_MAX_DISAGREEMENTS + 1)
        const { confirm } = confirmWith(name => ({ kind: 'failed', name, reason: 'the registry answered 503' }))
        const coverage: FeedCoverage[] = []
        const names = await run(twoOwners(missing.slice(unread.length), []), { ...feedOf(missing, 'alice', coverage), confirm })
        expect(names).toHaveLength(total)
        expect(forHarness(coverage)).toMatchObject({ ownersVerified: 0, verified: overCap - unread.length, unverified: unread.length, disagreed: [] })
      })
    })

    it('confirms a disagreement by paging the owner once more, so one empty answer disagrees with nothing', async () => {
      // Ruling P1 (ledger): npm has answered an empty result for a real cell
      // before -- `probeStubTransientZero` above, and the publisher axis
      // re-probes a zero before it evicts. Alice's cell answers empty once,
      // then serves all `overCap` names (15 at a cap of 14): they are
      // verified and nothing throws.
      const fixture = feedFixture(total, recovered, missing)
      let ownerPages = 0
      const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
        const params = new URL(String(url)).searchParams
        if (params.get('text') === ownerQuery && params.get('size') !== '1') {
          ownerPages += 1
          if (ownerPages === 1) return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
        }
        return fixture.fetchImpl(url, init)
      }) as unknown as typeof fetch
      const coverage: FeedCoverage[] = []
      const names = await run(fetchImpl, feedOf(missing, 'alice', coverage))
      expect(ownerPages).toBe(2)
      expect(names).toHaveLength(total)
      expect(forHarness(coverage)).toMatchObject({ ownersVerified: 1, verified: overCap, unverified: 0, disagreed: [] })
    })

    it('leaves names unverified when the confirming paging fails, never counting them as disagreeing', async () => {
      // The empty answer again, and then a 503 where the confirmation
      // should be: nothing confirms the disagreement, so it is not one.
      const fixture = feedFixture(total, recovered, missing)
      let ownerPages = 0
      const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
        const params = new URL(String(url)).searchParams
        if (params.get('text') === ownerQuery && params.get('size') !== '1') {
          ownerPages += 1
          return ownerPages === 1
            ? new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
            : new Response('{}', { status: 503 })
        }
        return fixture.fetchImpl(url, init)
      }) as unknown as typeof fetch
      const coverage: FeedCoverage[] = []
      const names = await run(fetchImpl, feedOf(missing, 'alice', coverage))
      expect(names).toHaveLength(total)
      expect(forHarness(coverage)).toMatchObject({ ownersVerified: 0, verified: 0, unverified: overCap, disagreed: [] })
    })
  })

  describe('cross-keyword credit', () => {
    // Design 2026-10-20-cross-keyword-credit-and-feed-aware-pins, section 3:
    // a name counts toward a harvest keyword when any search page of the run
    // served it and that page's object lists the keyword exactly. The shape
    // is the change-feed step's: `overCap` names missing past the window,
    // under a tail large enough that the recovery rate clears the floor, so
    // the residual cap alone refuses the keyword.
    const overCap = MAX_UNREACHABLE_RESIDUAL + 1
    const tail = Math.ceil(overCap / (1 - MIN_UNREACHABLE_RECOVERY)) + 50
    const recovered = tail - overCap
    const pkg = (name: string, keywords?: readonly string[]) => ({ name, keywords, maintainers: [] })
    /** `keyword` holds SEARCH_WINDOW + tail names: its window serves the
     * first SEARCH_WINDOW, `keywords:<keyword>,dsh` the next `recovered`, and
     * none of its own cells serves the last `overCap`, `missing`. Every other
     * refinement answers 0, the other harvest keyword's included: section 1's
     * 35 misses were out of reach of every cell of their own keyword, because
     * the two refinements they carried were both oversized. */
    const shortOnItsOwn = (keyword: string) => {
      const ranked = Array.from({ length: SEARCH_WINDOW + tail }, (_, i) => `${keyword}-${i}`)
      return {
        pages: {
          [`keywords:${keyword}`]: ranked.map(name => pkg(name, [keyword])),
          [`keywords:${keyword},dsh`]: ranked.slice(SEARCH_WINDOW, SEARCH_WINDOW + recovered).map(name => pkg(name, [keyword, 'dsh'])),
        },
        missing: ranked.slice(SEARCH_WINDOW + recovered),
        required: ranked.length,
      }
    }
    const run = (fetchImpl: typeof fetch, feed?: FeedInput, onShortfall?: (s: KeywordShortfall) => void) =>
      searchByKeywords(fetchImpl, async () => {}, undefined, undefined, undefined, onShortfall, undefined, undefined, undefined, undefined, feed)
    /** Holds no carrier, so the feed step credits nothing; collects every
     * keyword's coverage record. */
    const collecting = (coverage: FeedCoverage[]): FeedInput => ({ carriers: new Map(), seed: 0, onCoverage: c => { coverage.push(c) } })

    it('credits a name another keyword served when its search object lists this keyword exactly', async () => {
      const harness = shortOnItsOwn('deepseek-harness')
      // `keywords:dsh-plugin` fits its window and holds exactly the names
      // deepseek-harness's own cells miss.
      const servedUnderPlugin = (listed: readonly string[]) => stubSearchWithPackages({
        ...harness.pages,
        'keywords:dsh-plugin': harness.missing.map(name => pkg(name, listed)),
      })
      const coverage: FeedCoverage[] = []
      const names = await run(servedUnderPlugin(['dsh-plugin', 'deepseek-harness']), collecting(coverage))
      expect(names).toHaveLength(harness.required)
      expect(coverage.find(c => c.keyword === 'deepseek-harness')).toMatchObject({
        acrossKeywords: overCap, enumerated: harness.required, required: harness.required,
      })
      // No object deepseek-harness served lists dsh-plugin, so nothing flows
      // the other way.
      expect(coverage.find(c => c.keyword === 'dsh-plugin')).toMatchObject({ acrossKeywords: 0, enumerated: overCap, required: overCap })
      // The control: the same names, served by the same query, their objects
      // not listing deepseek-harness.
      await expect(run(servedUnderPlugin(['dsh-plugin'])))
        .rejects.toThrow(new RegExp(`a tail shortfall of ${overCap}`))
    })

    it('does not credit a keyword listed in another case or with spaces', async () => {
      // Exact equality, code unit for code unit (section 3.1). npm may match
      // a variant the rule ignores, so the rule can under-credit; it must not
      // credit a name on a keyword the object does not list exactly. Each
      // object lists both variants, so case folding alone or trimming alone
      // would credit all of them and let the run pass.
      const harness = shortOnItsOwn('deepseek-harness')
      const fetchImpl = stubSearchWithPackages({
        ...harness.pages,
        'keywords:dsh-plugin': harness.missing.map(name => pkg(name, ['dsh-plugin', 'DeepSeek-Harness', ' deepseek-harness'])),
      })
      await expect(run(fetchImpl)).rejects.toThrow(new RegExp(`a tail shortfall of ${overCap}`))
    })

    it('no keywords, no credit', async () => {
      // An object carrying no `keywords` field lists nothing, so it credits
      // nothing to any keyword: not the one whose query served it, and not
      // another.
      const harness = shortOnItsOwn('deepseek-harness')
      const fetchImpl = stubSearchWithPackages({
        ...harness.pages,
        'keywords:dsh-plugin': harness.missing.map(name => pkg(name)),
      })
      await expect(run(fetchImpl)).rejects.toThrow(new RegExp(`a tail shortfall of ${overCap}`))
    })

    it('credits the keyword the harvest pages first, from the keyword it pages second', async () => {
      // The mirror of the first case. While each keyword was paged and judged
      // before the next was paged, `dsh-plugin` -- HARVEST_KEYWORDS' first
      // entry -- was judged before `deepseek-harness` served a single page,
      // so no name only the second keyword's pages held could count for it
      // (section 3.2).
      expect(HARVEST_KEYWORDS[0]).toBe('dsh-plugin')
      const plugin = shortOnItsOwn('dsh-plugin')
      const fetchImpl = stubSearchWithPackages({
        ...plugin.pages,
        'keywords:deepseek-harness': plugin.missing.map(name => pkg(name, ['deepseek-harness', 'dsh-plugin'])),
      })
      const coverage: FeedCoverage[] = []
      await expect(run(fetchImpl, collecting(coverage))).resolves.toHaveLength(plugin.required)
      expect(coverage.find(c => c.keyword === 'dsh-plugin')).toMatchObject({
        acrossKeywords: overCap, enumerated: plugin.required, required: plugin.required,
      })
    })

    it('credits a name the earlier keyword\'s retry pass served', async () => {
      // `dsh-plugin` is judged first. Its first paging serves one of its two
      // names, so it pages again, and the second paging also serves `extra`:
      // a name deepseek-harness's own cells miss, listing deepseek-harness.
      // deepseek-harness, judged after it, is otherwise
      // MAX_UNREACHABLE_RESIDUAL + 1 short; `extra` brings it to the cap,
      // which passes. A credit read only from what phase one paged would
      // miss it.
      const harness = shortOnItsOwn('deepseek-harness')
      const extra = `deepseek-harness-${SEARCH_WINDOW + recovered}`
      expect(harness.missing).toContain(extra)
      const own = { name: 'plugin-own', keywords: ['dsh-plugin'], maintainers: [] }
      const plugin = stubSearchWithRetriedPages({ 'keywords:dsh-plugin': 2 }, {
        'keywords:dsh-plugin': [
          [own],
          [own, { name: extra, keywords: ['dsh-plugin', 'deepseek-harness'], maintainers: [] }],
        ],
      })
      const rest = stubSearchWithPackages(harness.pages)
      const fetchImpl = (async (url: string | URL, init?: RequestInit) =>
        (new URL(String(url)).searchParams.get('text') === 'keywords:dsh-plugin' ? plugin : rest)(url, init)) as unknown as typeof fetch
      const coverage: FeedCoverage[] = []
      const shortfalls: KeywordShortfall[] = []
      const names = await run(fetchImpl, collecting(coverage), s => shortfalls.push(s))
      expect(names).toContain(extra)
      expect(coverage.find(c => c.keyword === 'deepseek-harness')).toMatchObject({ acrossKeywords: 1 })
      expect(shortfalls).toEqual([expect.objectContaining({ keyword: 'deepseek-harness', tailShortfall: MAX_UNREACHABLE_RESIDUAL })])
    })

    it('a cross-credited carrier is not feed-only', async () => {
      // The feed step runs after the cross credit (section 3.2), so a carrier
      // another keyword's page already served is neither verified -- no
      // owner cell is paged for it -- nor counted in `feed supplied`.
      const harness = shortOnItsOwn('deepseek-harness')
      const carrier = `deepseek-harness-${SEARCH_WINDOW + recovered}`
      expect(harness.missing).toContain(carrier)
      const stub = stubSearchWithPackages({
        ...harness.pages,
        'keywords:dsh-plugin': harness.missing.map(name => pkg(name, ['dsh-plugin', 'deepseek-harness'])),
      })
      const texts: string[] = []
      const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
        texts.push(new URL(String(url)).searchParams.get('text') ?? '')
        return stub(url, init)
      }) as unknown as typeof fetch
      const coverage: FeedCoverage[] = []
      await run(fetchImpl, {
        carriers: new Map([['deepseek-harness', new Map([[carrier, 'alice']])]]),
        seed: 0,
        onCoverage: c => { coverage.push(c) },
      })
      expect(coverage.find(c => c.keyword === 'deepseek-harness')).toMatchObject({ feedOnly: 0, supplied: 0, acrossKeywords: overCap })
      expect(texts.filter(text => text.includes('maintainer:'))).toEqual([])
    })

    it('a credit npm does not count shows as over', async () => {
      // deepseek-harness is whole on its own, and dsh-plugin also serves two
      // names listing deepseek-harness that deepseek-harness's own query never
      // counts. The credits take the count past npm's total, and the line says
      // by how much, beside the clause that explains it: coverage is still
      // measured against npm's own total (section 6).
      const fetchImpl = stubSearchWithPackages({
        'keywords:deepseek-harness': ['h0', 'h1', 'h2'].map(name => pkg(name, ['deepseek-harness'])),
        'keywords:dsh-plugin': [
          pkg('p0', ['dsh-plugin']),
          ...['uncounted0', 'uncounted1'].map(name => pkg(name, ['dsh-plugin', 'deepseek-harness'])),
        ],
      })
      const coverage: FeedCoverage[] = []
      await run(fetchImpl, collecting(coverage))
      expect(coverage.filter(c => c.keyword === 'deepseek-harness').map(describeFeedCoverage)).toEqual([
        'keywords:deepseek-harness feed supplied 0 (owners verified 0 of 0); 2 served under another harvest keyword; enumerated 5 of 3 (2 over)',
      ])
    })
  })
})

describe('fetchCandidate', () => {
  const packument = {
    name: 'dsh-hello-plugin',
    'dist-tags': { latest: '1.2.0' },
    time: { '1.2.0': '2026-08-01T12:00:00.000Z' },
    versions: {
      '1.2.0': {
        dist: { integrity: 'sha512-hello' },
        license: 'MIT',
        repository: { url: 'git+https://github.com/you/hello-plugin.git' },
        dsh: {
          bundle: { patch: './cordis.patch.yml' },
          catalog: { category: 'tool', summary: { en: 'x', zh: 'y' }, capabilities: [] },
        },
      },
    },
  }

  it('returns the candidate for a readable packument', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify(packument), { status: 200 })) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-hello-plugin', fetchImpl)
    expect(result.ok).toBe(true)
    expect(result.ok && result.candidate.name).toBe('dsh-hello-plugin')
  })

  it('retries a rate-limited packument fetch and succeeds when the registry recovers', async () => {
    const sleep = async (_ms: number) => {}
    let call = 0
    const fetchImpl = (async () => {
      call += 1
      if (call === 1) return new Response('rate limited', { status: 429 })
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch

    const result = await fetchCandidate('dsh-hello-plugin', fetchImpl, sleep)
    expect(result.ok).toBe(true)
    expect(call).toBe(2)
  })

  it('sends an Authorization header when a token is given', async () => {
    const sleep = async (_ms: number) => {}
    const headersSeen: Array<Record<string, string> | undefined> = []
    const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
      headersSeen.push(init?.headers as Record<string, string> | undefined)
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch

    const result = await fetchCandidate('dsh-hello-plugin', fetchImpl, sleep, 'npm_readonly_token')
    expect(result.ok).toBe(true)
    expect(headersSeen[0]?.Authorization).toBe('Bearer npm_readonly_token')
  })

  it('reports the HTTP status when the registry answers with a non-OK status', async () => {
    // The 429 is retried a bounded number of times; when the registry never
    // recovers, the last response's status still reaches the rejection detail.
    const sleep = async (_ms: number) => {}
    const fetchImpl = (async () => new Response('nope', { status: 429 })) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-rate-limited', fetchImpl, sleep)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toContain('429')
  })

  it('reports an unusable packument distinctly from an HTTP failure', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ 'dist-tags': { latest: '1.0.0' } }), { status: 200 })) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-no-name', fetchImpl)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).not.toContain('200')
  })

  it('reports a body that cannot be parsed as JSON as a rejection, not a thrown error', async () => {
    const fetchImpl = (async () => new Response('not valid json{{{', { status: 200 })) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-malformed-body', fetchImpl)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toContain('unreadable')
  })

  it('reports a deadline that lands MID-BODY as the stall it is, not as an unreadable body', async () => {
    // withTimeout leaves its timer armed past the headers precisely so a
    // stalled body aborts, and the abort reason is the FetchTimeoutError
    // itself — so this catch can tell "our 30s deadline fired" from "npm sent
    // something malformed". The header-phase catch immediately above already
    // does; readSearchBody in the same module already does, with a comment
    // saying a deadline is not a malformed body; this site was the one missed,
    // and it publishes the wrong half of that pair to the author.
    const expiry = new FetchTimeoutError('registry request exceeded 50ms')
    const result = await fetchCandidate('dsh-stalled-body', headersThenBodyError(expiry), async (_ms: number) => {}, undefined, undefined, 50)
    expect(result.ok).toBe(false)
    // The same sentence the HEADER phase produces for the same deadline.
    expect(!result.ok && result.detail).toBe('dsh-stalled-body: the npm registry did not answer within 50ms')
  })

  it('refuses a packument that names a package other than the one requested', async () => {
    // Nothing compared the answered `doc.name` with the name we asked for,
    // and `name`, `version`, `integrity`, `publishedAt` and `publisher` are
    // then taken verbatim into plugins.json, manifest.lock, the committed
    // first-seen.yml and the published report. The integrity hash pins the
    // tarball a reader installs; it says nothing about which package that
    // tarball is filed under.
    const fetchImpl = (async () => new Response(JSON.stringify(packument), { status: 200 })) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-hello-plugln', fetchImpl)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('dsh-hello-plugln: the registry answered with the packument for dsh-hello-plugin')
  })
})

describe('registry failover', () => {
  const noSleep = async (_ms: number) => {}
  const packument = { name: 'dsh-failover', 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { dist: { integrity: 'sha512-x' }, license: 'MIT' } } }

  it('falls back to the backup registry when the primary throws, and uses the backup answer', async () => {
    const urls: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      urls.push(String(url))
      if (String(url).startsWith('https://registry.npmjs.org')) throw new Error('UND_ERR_HEADERS_TIMEOUT')
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.candidate.name).toBe('dsh-failover')
    expect(urls[0]).toContain('registry.npmjs.org')
    expect(urls[1]).toContain('registry.npmmirror.com')
  })

  it('falls back on a primary 5xx, after the primary has spent its own retries', async () => {
    // Counted per host rather than in total, because the interesting fact is
    // the ORDER. `fetchWithRetry` retries a 5xx on the same ladder as a 429,
    // so the primary is asked its full budget of six times before the backup
    // is asked at all; this used to be one primary call and one backup call.
    //
    // That order is deliberate and not merely what fell out: a 503 means
    // "slow down", so pausing and asking the primary again is what it
    // requests, while switching mirrors on the first one abandons the
    // authoritative registry over a blip. The failover it delays still
    // happens, which is what this test exists to prove.
    let primaryCalls = 0
    let backupCalls = 0
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) {
        primaryCalls += 1
        return new Response('bad gateway', { status: 502 })
      }
      backupCalls += 1
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(true)
    expect(primaryCalls).toBe(6)
    expect(backupCalls).toBe(1)
  })

  it('falls back on a stalled primary — the timeout bounds the hang', async () => {
    let backupCalled = false
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) return new Promise<Response>(() => {})
      backupCalled = true
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com', 50)
    expect(result.ok).toBe(true)
    expect(backupCalled).toBe(true)
  })

  it('never falls back on a 404 — the primary answer is authoritative', async () => {
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) return new Response('not found', { status: 404 })
      throw new Error('backup must not be consulted for a 404')
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-missing', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toContain('404')
  })

  it('does not fall back on an exhausted 429', async () => {
    let backupCalls = 0
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) return new Response('throttled', { status: 429 })
      backupCalls += 1
      return new Response('unexpected', { status: 500 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-throttled', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toContain('429')
    expect(backupCalls).toBe(0)
  })

  it('reports the primary failure in the detail when the backup also fails', async () => {
    // Changed with D-2: this asserted a THROW, which is what took the whole
    // harvest down on one dead packument. The primary's failure is still what
    // is reported — a mirror's opinion must never masquerade as npm's — but it
    // now arrives as the row CLAUDE.md requires instead of as an abort.
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) throw new Error('primary down')
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('dsh-failover: could not reach the npm registry (primary down)')
  })

  it('reports the primary cause, not the backup\'s own error, when the backup also throws', async () => {
    // The backup call inside fetchWithFailover used to be unwrapped: a
    // throwing backup escaped in place of primaryError, so a caller heard
    // the mirror's own failure instead of npm's — exactly what the function's
    // own doc comment forbids ("a mirror's opinion must never masquerade as
    // npm's"). A primary throw plus a throwing (or stalled) backup used to
    // surface the backup's own message; it must still surface the primary's.
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) throw new Error('primary down')
      throw new Error('mirror down')
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('dsh-failover: could not reach the npm registry (primary down)')
  })

  it('reports the primary status, not a wrapped message, when a primary 5xx survives a failed backup', async () => {
    // The same 500 produced two different, self-contradicting details
    // depending on whether a backup was configured and also failed: no
    // backup (or a healthy backup) reports "npm registry returned 500
    // fetching x"; a backup that ALSO failed used to wrap that same fact as
    // "could not reach the npm registry (npm registry returned 500)" — a
    // second, invented-sounding cause for the identical failure.
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) return new Response('bad gateway', { status: 500 })
      return new Response('also down', { status: 500 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('npm registry returned 500 fetching dsh-failover')
  })

  it('reports the throw as a rejection when no backup registry is configured', async () => {
    // Same change of shape, same reason: a rejection with a truthful cause,
    // not an abort. searchByKeywords still THROWS on a failed search — a
    // partial keyword list is indistinguishable from a shrunken ecosystem.
    const fetchImpl = (async () => { throw new Error('primary down') }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('dsh-failover: could not reach the npm registry (primary down)')
  })

  it('searches through the failover too — an API the production callers must not use', async () => {
    // The parameter works, and this pins that it does. It is nonetheless
    // withheld at BOTH production call sites, and the scan lower in this file
    // is what enforces that: registry.npmmirror.com does not implement the
    // `keywords:` qualifier — measured 2026-09-03, it answers
    // `{"objects":[],"total":0}` for both harvest keywords — so failing the
    // search over to it publishes a zero-name harvest that the coverage floor
    // waves through at min(0, 0). Nothing about THIS test is wrong; a reader
    // reaching for the fourth argument because a test blesses it is, so the
    // reason lives here beside it rather than only at the call sites.
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) throw new Error('primary down')
      return new Response(JSON.stringify({ total: 1, objects: [{ package: { name: 'dsh-from-backup' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const names = await searchByKeywords(fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(names).toContain('dsh-from-backup')
  })

  it('never takes a candidate the BACKUP registry renamed', async () => {
    // This is the threat the cross-check exists for. The backup answers
    // whenever the primary throws, stalls or 5xxs, and NPM_BACKUP_REGISTRY is
    // any URL an operator sets — registry.npmmirror.com by default. A mirror
    // answering `/dsh-failover` with another package's document publishes
    // that package's version, integrity, publisher and publish date under the
    // name we asked for, into artifacts that are committed and pushed. The
    // integrity hash — the stated reason a mirror answer is interchangeable —
    // pins the tarball, not the name it is filed under.
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).startsWith('https://registry.npmjs.org')) throw new Error('primary down')
      return new Response(JSON.stringify({ ...packument, name: 'dsh-something-else' }), { status: 200 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('dsh-failover: the registry answered with the packument for dsh-something-else')
  })

  it('never sends the npm token to the backup registry', async () => {
    // The token is an npmjs.org credential. Forwarding it to a third-party
    // mirror hands that mirror a Bearer token it was never issued; the fixture
    // recorded `registry.npmmirror.com auth=Bearer npm_...` going out.
    const seen: { url: string; auth: string | null }[] = []
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      seen.push({ url: String(url), auth: headers.get('authorization') })
      if (String(url).startsWith('https://registry.npmjs.org')) throw new Error('primary down')
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch
    const result = await fetchCandidate(
      'dsh-failover', fetchImpl, noSleep, 'npm_readonly_token', 'https://registry.npmmirror.com',
    )
    expect(result.ok).toBe(true)
    expect(seen[0]?.auth).toBe('Bearer npm_readonly_token') // the primary gets it
    expect(seen[1]?.url).toContain('registry.npmmirror.com')
    expect(seen[1]?.auth).toBe(null) // the backup does not
  })

  it('treats an empty backup registry as disabled rather than building /name', async () => {
    // The documented disable value is an empty string, but the guard tested
    // for `undefined`: registryUrl('', 'x') is '/x', and the first primary
    // failure died with `Failed to parse URL` instead of reporting the
    // primary's own failure.
    const urls: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      urls.push(String(url))
      throw new Error('primary down')
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, '')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('dsh-failover: could not reach the npm registry (primary down)')
    expect(urls).toEqual(['https://registry.npmjs.org/dsh-failover'])
  })

  it('treats a whitespace-only backup registry as disabled too', async () => {
    // Same guard, the other shape an operator might actually type: a stray
    // space left behind by NPM_BACKUP_REGISTRY='' under a shell that quotes
    // it loosely. `backupRegistry.trim() === ''` catches '   ' exactly like
    // the empty string above — neither builds a backup URL.
    const urls: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      urls.push(String(url))
      throw new Error('primary down')
    }) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-failover', fetchImpl, noSleep, undefined, '   ')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toBe('dsh-failover: could not reach the npm registry (primary down)')
    expect(urls).toEqual(['https://registry.npmjs.org/dsh-failover'])
  })
})

describe('fetchCandidates', () => {
  const noSleep = async (_ms: number) => {}
  const packument = {
    name: 'good',
    'dist-tags': { latest: '1.0.0' },
    time: { '1.0.0': '2026-08-01T12:00:00.000Z' },
    versions: { '1.0.0': { dist: { integrity: 'sha512-x' }, license: 'MIT' } },
  }

  it('records a 500 as a fetch-failed row and still returns the other candidates', async () => {
    // H-2: no test ever called fetchCandidates, so mislabelling the code and
    // dropping the rejection entirely both survived the suite. The list is
    // longer than HARVEST_CONCURRENCY and the bad name sits in the MIDDLE of
    // it, so good names are in flight both before and after the failure — the
    // claim round 3's comment made about a fixture that ended on the bad name
    // and could not support it. A worker that stops claiming after a
    // rejection, or an index claimed twice, shows up here as a short or
    // duplicated candidate list.
    const goodNames = Array.from({ length: HARVEST_CONCURRENCY }, (_, i) => `good-${i}`)
    const names = [...goodNames.slice(0, 4), 'bad', ...goodNames.slice(4)]
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).endsWith('/bad')) return new Response('server error', { status: 500 })
      const name = decodeURIComponent(String(url).split('/').pop() ?? '')
      return new Response(JSON.stringify({ ...packument, name }), { status: 200 })
    }) as unknown as typeof fetch
    const { candidates, rejections } = await fetchCandidates(names, fetchImpl, undefined, undefined, noSleep)
    // Unsorted: the pool completes in whatever order the network answers, and
    // the result is collected by INPUT index so that harvest.json does not
    // churn on a reordering nobody chose.
    expect(candidates.map(c => c.name)).toEqual(goodNames)
    expect(rejections).toEqual([
      { name: 'bad', code: 'fetch-failed', detail: 'npm registry returned 500 fetching bad' },
    ])
  })

  it('records a network throw as a fetch-failed row naming the cause', async () => {
    // D-2: Promise.all over a throwing fetchCandidate rejected the whole
    // harvest of ~5,600 packuments on one ECONNRESET.
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).endsWith('/bad')) throw new Error('read ECONNRESET')
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch
    const { candidates, rejections } = await fetchCandidates(['good', 'bad'], fetchImpl, undefined, undefined, noSleep)
    expect(candidates.map(c => c.name)).toEqual(['good'])
    expect(rejections).toHaveLength(1)
    expect(rejections[0]?.code).toBe('fetch-failed')
    expect(rejections[0]?.detail).toBe('bad: could not reach the npm registry (read ECONNRESET)')
  })

  it('records a stalled connection as a fetch-failed row naming the timeout', async () => {
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).endsWith('/bad')) return new Promise<Response>(() => {})
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch
    const { candidates, rejections } = await fetchCandidates(['good', 'bad'], fetchImpl, undefined, undefined, noSleep, 50)
    expect(candidates.map(c => c.name)).toEqual(['good'])
    expect(rejections).toHaveLength(1)
    expect(rejections[0]?.detail).toBe('bad: the npm registry did not answer within 50ms')
  })

  it('fetches through the backup registry when one is configured', async () => {
    const urls: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      urls.push(String(url))
      if (String(url).startsWith('https://registry.npmjs.org')) throw new Error('primary down')
      return new Response(JSON.stringify(packument), { status: 200 })
    }) as unknown as typeof fetch
    const { candidates, rejections } = await fetchCandidates(
      ['good'], fetchImpl, undefined, 'https://registry.npmmirror.com', noSleep,
    )
    expect(candidates.map(c => c.name)).toEqual(['good'])
    expect(rejections).toEqual([])
    expect(urls[1]).toContain('registry.npmmirror.com')
  })

  it('records a null packument body as a fetch-failed row and still returns the rest of the batch', async () => {
    // A-1: `null` is legal JSON, response.json() returns it without throwing,
    // and toCandidate then read `doc.name` off it. The TypeError escaped
    // fetchCandidate entirely, rejected this Promise.all, and — with no outer
    // catch in build.ts or classify.ts — ended the daily catalog on one
    // packument. The list is longer than HARVEST_CONCURRENCY and the bad name
    // sits in the middle of it, so the good names really are on both sides of
    // it while the pool is running.
    const goodNames = Array.from({ length: HARVEST_CONCURRENCY }, (_, i) => `good-${i}`)
    const names = [...goodNames.slice(0, 4), 'bad', ...goodNames.slice(4)]
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).endsWith('/bad')) return new Response('null', { status: 200 })
      const name = decodeURIComponent(String(url).split('/').pop() ?? '')
      return new Response(JSON.stringify({ ...packument, name }), { status: 200 })
    }) as unknown as typeof fetch
    const { candidates, rejections } = await fetchCandidates(names, fetchImpl, undefined, undefined, noSleep)
    expect(candidates.map(c => c.name)).toEqual(goodNames)
    expect(rejections).toEqual([
      { name: 'bad', code: 'fetch-failed', detail: 'bad: packument names no usable latest version' },
    ])
  })

  it('keeps every slot working while one name stalls, instead of idling behind a batch barrier', async () => {
    // Round 3 awaited Promise.all over each slice of HARVEST_CONCURRENCY, so
    // every batch cost its SLOWEST member: one packument stalling for the
    // full 30s deadline idled the other seven slots for those 30 seconds,
    // ~5,650 names deep. Here `n0` never answers until this test releases it,
    // and every other name must still have been requested — under a batch
    // barrier exactly HARVEST_CONCURRENCY of them ever start.
    const names = Array.from({ length: HARVEST_CONCURRENCY * 2 }, (_, i) => `n${i}`)
    let release = (): void => {}
    const stall = new Promise<void>(resolve => { release = resolve })
    const started: string[] = []
    const fetchImpl = (async (url: string | URL) => {
      const name = decodeURIComponent(String(url).split('/').pop() ?? '')
      started.push(name)
      if (name === 'n0') await stall
      return new Response(JSON.stringify({ ...packument, name }), { status: 200 })
    }) as unknown as typeof fetch

    const running = fetchCandidates(names, fetchImpl, undefined, undefined, noSleep)
    // Let the pool run itself dry against the one name that never answers.
    for (let turn = 0; turn < 100; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
    expect(started.sort()).toEqual([...names].sort())

    release()
    const { candidates, rejections } = await running
    expect(rejections).toEqual([])
    // n0 finishes LAST and is still first in the output: the results are
    // collected by input index, not by completion.
    expect(candidates.map(c => c.name)).toEqual(names)
  })
})

describe('withTimeout', () => {
  /** A socket that accepts and never writes: the shape neither undici's
   * defaults nor any retry ladder bounds usefully. */
  const stalled = (async () => new Promise<Response>(() => {})) as unknown as typeof fetch

  it('rejects a request that outlives the deadline, naming the stalled counterpart', async () => {
    await expect(withTimeout(stalled, 20, 'github')('https://example.invalid/x'))
      .rejects.toBeInstanceOf(FetchTimeoutError)
    await expect(withTimeout(stalled, 20, 'github')('https://example.invalid/x'))
      .rejects.toThrow('github request exceeded 20ms')
  })

  it('defaults the subject to the registry, so every existing call site keeps its message', async () => {
    // fetchCandidate turns this rejection into "the npm registry did not
    // answer within Nms"; a subject that changed under it would republish a
    // wrong reason on an author's package.
    await expect(withTimeout(stalled, 20)('https://example.invalid/x'))
      .rejects.toThrow('registry request exceeded 20ms')
  })

  it('does not fire early: a response that arrives inside the deadline is returned untouched', async () => {
    // The other side of the bound. A wrapper that aborts too eagerly — a zero,
    // a seconds/milliseconds mix-up, a timer started before the deadline is
    // read — passes every stall test above and then kills every slow but
    // healthy request in production, which is the failure this whole task is
    // meant to prevent, inverted.
    //
    // Both numbers are literals rather than fractions of the deadline: a
    // fixture computed from the constant it tests can never detect that
    // constant moving.
    // The margin is deliberately UNDER 10x. At the 50x it started with, the
    // test could not see the very unit error it is named after: `ms / 10`
    // survived green across the whole suite, and in production that is GitHub
    // at 3s and the gateway at 12s. 8x still fails deterministically under
    // `ms / 10` (a 50ms deadline against a 50ms body) because both are timers
    // and the shorter one is queued first — it is timer ordering, not a
    // wall-clock race, so load delays both equally.
    const SLOW_MS = 50
    const DEADLINE_MS = 400
    const slow = (async () => {
      await new Promise(resolve => setTimeout(resolve, SLOW_MS))
      return new Response('a slow but healthy answer', { status: 200 })
    }) as unknown as typeof fetch
    const response = await withTimeout(slow, DEADLINE_MS, 'registry')('https://example.invalid/x')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('a slow but healthy answer')
  })

  it('bounds the BODY, not only the headers', async () => {
    // `fetch` resolves when the HEADERS arrive. A deadline cleared at that
    // moment bounds nothing that follows, and this module newly routes the
    // largest body read in the repo — a 32 MB release tarball — through here.
    // Measured against a real localhost socket that answered 200 and then
    // stalled its body: armed, the read threw at 153ms; cleared, the same read
    // was still hanging at 1206ms. undici's bodyTimeout is inactivity-based,
    // so a slow trickle never trips it either.
    const started = Date.now()
    const response = await withTimeout(headersThenStalledBody(), 60, 'github')('https://example.invalid/x')
    expect(response.status).toBe(200)
    await expect(response.text()).rejects.toBeInstanceOf(FetchTimeoutError)
    await expect(withTimeout(headersThenStalledBody(), 60, 'github')('https://example.invalid/x')
      .then(async r => r.text())).rejects.toThrow('github request exceeded 60ms')
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('does not fire early on a body that arrives, slowly, inside the deadline', async () => {
    // The other side of the body bound, and the reason the tarball path needs
    // a deadline of its own: a large body is slow by nature, and killing a
    // healthy one is the same defect as never bounding a stalled one.
    const CHUNKS = 5
    const GAP_MS = 10
    const DEADLINE_MS = 400
    const response = await withTimeout(headersThenSlowBody(CHUNKS, GAP_MS), DEADLINE_MS, 'github')('https://example.invalid/x')
    const body = new Uint8Array(await response.arrayBuffer())
    expect(body.byteLength).toBe(CHUNKS * 1024)
  })

  it('passes an abort signal through to the implementation', async () => {
    // The rejection alone would satisfy the tests above while leaving the real
    // socket open for undici's 300s default; the signal is what actually ends
    // the request.
    let signal: AbortSignal | undefined
    const capture = (async (_input: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined
      return new Response('ok', { status: 200 })
    }) as unknown as typeof fetch
    await withTimeout(capture, 2000, 'registry')('https://example.invalid/x')
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal?.aborted).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// The deadline is a property of EVERY network module, not of this one.
//
// npm-client was for a long time the only module that passed an AbortSignal.
// Against a socket that accepts and never writes it rejected after 2s while
// github-client was still pending at 8s: the only bound anywhere else was
// undici's 300s headers timeout, multiplied by each client's own retry ladder.
// The fix wraps three more clients — and the third one added is exactly the
// one a future change forgets, so this reads the sources instead of trusting
// a list somebody has to remember to extend.
//
// Three separate ways past this scan have already been identified and closed:
// a module that types its seam structurally rather than as `typeof fetch`; a
// module whose only mention of `withTimeout(` is the comment explaining it;
// and — the realistic one — a module that builds the wrapper, keeps it in a
// const, and then calls the RAW seam anyway, which satisfies a
// does-it-mention-withTimeout check, compiles clean (there is no
// `noUnusedLocals`), and is bounded by nothing at all.
// ---------------------------------------------------------------------------

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

interface SourceLine {
  readonly text: string
  readonly lineNumber: number
}

/** The lines of a module that are CODE. A line whose trimmed form opens with a
 * comment marker is prose, and prose about a deadline is not a deadline. */
function codeLines(source: string): SourceLine[] {
  return source.split('\n')
    .map((line, index) => ({ text: line.trim(), lineNumber: index + 1 }))
    .filter(({ text }) => !(text.startsWith('*') || text.startsWith('//') || text.startsWith('/*')))
}

/**
 * The marks an injectable fetch seam leaves, any one of which makes a module a
 * network module. `typeof fetch` alone was too narrow: a module declaring
 * `type FetchLike = (input: string, init?: RequestInit) => Promise<Response>`
 * never entered the scan, though it is every bit as injectable, as testable,
 * and as able to hang the build for six hours.
 */
const SEAM_MARKERS: readonly RegExp[] = [
  /typeof fetch/,
  /Promise<\s*Response\s*>/,
  /\bRequestInit\b/,
  /(?<![.\w])fetch\s*\(/,
]

function networkModules(): { file: string; source: string }[] {
  return readdirSync(srcDir)
    .filter(file => file.endsWith('.ts'))
    .sort()
    .map(file => ({ file, source: readFileSync(join(srcDir, file), 'utf8') }))
    .filter(({ source }) => codeLines(source).some(line => SEAM_MARKERS.some(marker => marker.test(line.text))))
}

/** Where the raw, unwrapped seam is invoked. Only npm-client may: it owns
 * `withTimeout` and `fetchWithRetry`, the two primitives that necessarily call
 * the impl they were handed. Everywhere else the wrapped value is the only
 * thing that may be called, which is what makes this detectable at all. */
function rawSeamInvocations(source: string): SourceLine[] {
  return codeLines(source).filter(line =>
    /\bfetchImpl\s*\(/.test(line.text) || /(?<![.\w])fetch\s*\(/.test(line.text))
}

describe('every network module bounds its requests with withTimeout', () => {
  it('finds the network modules at all, so the scan cannot pass by matching nothing', () => {
    const files = networkModules().map(m => m.file)
    expect(files).toContain('npm-client.ts')
    expect(files).toContain('github-client.ts')
    expect(files).toContain('llm-client.ts')
    expect(files).toContain('github-stars.ts')
    expect(files).toContain('npm-feed.ts')
    expect(files).toContain('icon-fetch.ts')
  })

  it('detects a raw invocation at all, so the prohibition below cannot pass by matching nothing', () => {
    // npm-client is the one module that legitimately invokes the impl handed
    // to it, so it doubles as the detector's own positive control: if this
    // stops finding anything, the check below is guarding an empty list.
    const npmClient = networkModules().find(m => m.file === 'npm-client.ts')
    expect(npmClient?.source).toBeDefined()
    expect(rawSeamInvocations(npmClient?.source ?? '').length).toBeGreaterThan(0)
  })

  it('routes each of them through this module’s withTimeout, in code and not in a comment', () => {
    for (const { file, source } of networkModules()) {
      if (file === 'npm-client.ts') {
        expect(
          codeLines(source).some(line => /export function withTimeout\(/.test(line.text)),
          'npm-client.ts owns withTimeout and must keep exporting it: the other network '
            + 'modules import their deadline from here rather than each growing a copy.',
        ).toBe(true)
        continue
      }
      expect(
        codeLines(source).some(line => /withTimeout\s*\(/.test(line.text)) && source.includes("'./npm-client.ts'"),
        `${file} accepts an injected fetch — it reaches the network — but never calls `
          + "npm-client's withTimeout in code. An unwrapped client falls back on undici's 300s "
          + 'headers timeout, multiplied by its own retry ladder, and a stalled counterpart then '
          + "runs to the build job's outer kill with no report and no state commit.",
      ).toBe(true)
    }
  })

  it('never invokes the raw seam, so a wrapper that is built and then bypassed cannot pass', () => {
    for (const { file, source } of networkModules()) {
      if (file === 'npm-client.ts') continue
      for (const line of rawSeamInvocations(source)) {
        expect(
          false,
          `${file}:${line.lineNumber} calls the RAW injected fetch. Only the value returned by `
            + 'withTimeout may be invoked — building the wrapper and then calling `fetchImpl` '
            + 'anyway leaves the request bounded by nothing, and passes every other check in '
            + `this file. Line: ${line.text}`,
        ).toBe(true)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// The backup registry reaches the PACKUMENT fetch and NEVER the paged search.
//
// registry.npmmirror.com does not implement the `keywords:` qualifier the
// harvest depends on: measured 2026-09-03, it answers
// `{"objects":[],"total":0}` for both harvest keywords while answering
// `total=10000` for `text=react`. A numeric zero is not an error, so nothing
// upstream refuses it — `searchTotal` returns 0, the keyword reports
// unpartitioned, the empty first page breaks the cell, and the coverage floor
// becomes `min(0, 0) = 0`, which passes. A stalled or 5xx npmjs search would
// therefore publish a ZERO-NAME npm harvest with a green build, and
// classify.ts:155 prunes categories.yml by the live names — roughly nine
// thousand deleted category rows, committed and pushed by the classifier
// step.
//
// Both production callers withhold the argument, each with a long comment
// saying why. A comment is not a guard: adding the argument back to either
// call site compiles, typechecks, and passed all 500 tests in this repo.
// npm-client.test.ts also has a module-level test asserting that the search
// DOES fail over, because the API still supports it — so the rule cannot live
// in the module's own behaviour and has to be read off the call sites.
// ---------------------------------------------------------------------------

/** `source` with every comment-only line blanked and the line numbering
 * preserved, so a call site can be located but prose ABOUT a call site cannot
 * be mistaken for one. Same definition of prose as {@link codeLines}. */
function withoutCommentLines(source: string): string {
  return source.split('\n')
    .map(line => (/^\s*(?:\/\/|\/\*|\*)/.test(line) ? '' : line))
    .join('\n')
}

interface SearchCall {
  readonly args: string[]
  readonly lineNumber: number
}

/** Every `searchByKeywords(…)` call in `source`, with its arguments split at
 * top-level commas. Hand-scanned rather than matched: the argument list is
 * variable-length and may nest parentheses or carry a string, and a regex
 * capture group keeps only its last repetition. */
function searchCalls(source: string): SearchCall[] {
  const scanned = withoutCommentLines(source)
  const needle = 'searchByKeywords('
  const calls: SearchCall[] = []
  let searchFrom = 0
  for (;;) {
    const start = scanned.indexOf(needle, searchFrom)
    if (start === -1) break
    searchFrom = start + needle.length
    // The declaration is not a call site: `export async function
    // searchByKeywords(` opens the same parenthesis, and its parameter list
    // names `backupRegistry` by definition. Skipping it here rather than
    // excluding npm-client.ts by name keeps the caller set derived — if the
    // search ever moves to another module, that module is still scanned.
    if (/\bfunction\s+$/.test(scanned.slice(Math.max(0, start - 32), start))) continue
    const args: string[] = []
    let current = ''
    let depth = 1
    let quote = ''
    let cursor = searchFrom
    while (cursor < scanned.length && depth > 0) {
      const ch = scanned.charAt(cursor)
      if (quote !== '') {
        if (ch === '\\') { current += scanned.slice(cursor, cursor + 2); cursor += 2; continue }
        if (ch === quote) quote = ''
        current += ch
        cursor += 1
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') { quote = ch }
      else if (ch === '(' || ch === '[' || ch === '{') { depth += 1 }
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1
        if (depth === 0) { cursor += 1; break }
      }
      else if (ch === ',' && depth === 1) { args.push(current.trim()); current = ''; cursor += 1; continue }
      current += ch
      cursor += 1
    }
    if (current.trim() !== '') args.push(current.trim())
    calls.push({ args, lineNumber: scanned.slice(0, start).split('\n').length })
  }
  return calls
}

/** The zero-based position of `backupRegistry` in `searchByKeywords`'s
 * parameter list — `(fetchImpl, sleep, token, backupRegistry, timeoutMs)`.
 * The slot, not the arity, is what the rule is about: a call overriding
 * `timeoutMs` must still be able to pass this one as `undefined`. */
const BACKUP_ARGUMENT_INDEX = 3

/** The modules that call the paged search in production. Derived from the
 * sources, so a THIRD caller added later is checked without anyone
 * remembering to extend a list. */
function searchCallers(): { file: string; calls: SearchCall[] }[] {
  return readdirSync(srcDir)
    .filter(file => file.endsWith('.ts'))
    .sort()
    .map(file => ({ file, calls: searchCalls(readFileSync(join(srcDir, file), 'utf8')) }))
    .filter(({ calls }) => calls.length > 0)
}

describe('no production caller hands the paged search a backup registry', () => {
  it('finds the callers at all, so the rule below cannot pass by matching nothing', () => {
    const files = searchCallers().map(c => c.file)
    expect(files).toContain('build.ts')
    expect(files).toContain('classify.ts')
  })

  it('reads the argument list far enough to see a fourth argument, so the rule cannot pass by parsing nothing', () => {
    // The realistic way past a scan like this is a parser that stops early
    // and reports three arguments for a five-argument call. This is the
    // detector's own positive control: the exact mutation the rule exists to
    // catch, in a synthetic source, must be visible as argument 4.
    const mutated = 'const names = await searchByKeywords(fetch, undefined, npmToken, npmBackupRegistry)\n'
    const [call] = searchCalls(mutated)
    expect(call?.args).toEqual(['fetch', 'undefined', 'npmToken', 'npmBackupRegistry'])
    expect(call?.args[BACKUP_ARGUMENT_INDEX]).not.toBe('undefined')
    // …and prose about a call site is not a call site.
    expect(searchCalls('// searchByKeywords(fetch, undefined, npmToken, npmBackupRegistry)\n')).toEqual([])
    // …nor is the declaration, whose parameter list names backupRegistry by
    // definition. This skip is the one that could swallow a real call, so it
    // is pinned in both directions: the declaration is dropped, and a call on
    // the very next line of the same source is still found.
    const declared = 'export async function searchByKeywords(\n  backupRegistry: string | undefined = undefined,\n) {}\n'
    expect(searchCalls(declared)).toEqual([])
    expect(searchCalls(`${declared}await searchByKeywords(fetch)\n`).map(c => c.args)).toEqual([['fetch']])
  })

  it('withholds the backup argument at every production call site', () => {
    for (const { file, calls } of searchCallers()) {
      for (const call of calls) {
        const passed = call.args[BACKUP_ARGUMENT_INDEX]
        expect(
          passed === undefined || passed === 'undefined',
          `${file}:${call.lineNumber} passes \`${passed}\` as searchByKeywords' backup registry. `
            + 'registry.npmmirror.com does not implement the `keywords:` qualifier this search '
            + 'depends on — it answers {"objects":[],"total":0} for both harvest keywords — and a '
            + 'numeric zero total is not an error: the coverage floor becomes min(0, 0) = 0 and '
            + 'passes, so a stalled or 5xx npmjs search publishes a ZERO-NAME harvest with a green '
            + 'build, and the classifier then prunes ~9,000 category rows against that empty name '
            + 'list. The backup belongs on the PACKUMENT fetch (fetchCandidates), where a mirror '
            + 'answer is interchangeable because the integrity hash pins it.',
        ).toBe(true)
      }
    }
  })
})

describe('a deadline is never relabelled as a malformed body', () => {
  it('says the npm search stalled, not that npm sent something that is not JSON', async () => {
    // The twin of github-client's search reader, and the same fix: this module
    // is where the deadline is built, so a wrong reason here is the one an
    // operator is least likely to doubt.
    const expiry = new FetchTimeoutError('registry request exceeded 30000ms')
    const fetchImpl = headersThenBodyError(expiry)
    await expect(searchByKeywords(fetchImpl, async (_ms: number) => {}, undefined, undefined, 50))
      .rejects.toThrow('exceeded 30000ms')
    await expect(searchByKeywords(fetchImpl, async (_ms: number) => {}, undefined, undefined, 50))
      .rejects.not.toThrow('not JSON')
  })
})

describe('a search request that fails in transport is tried again, then named', () => {
  // The search has no backup registry to fail over to (registry.npmmirror.com
  // answers `keywords:` with zero), so before this a single stalled request
  // ended the run, as one did in Classify on 2026-10-21 with an error that
  // named no query. Each keyword here holds one name inside the window, so it
  // costs a total probe, one page and a re-probe.
  const holdings: Record<string, string> = { 'keywords:dsh-plugin': 'dsh-a', 'keywords:deepseek-harness': 'dsh-b' }
  const answer = (url: string): Response => {
    const params = new URL(url).searchParams
    const name = holdings[params.get('text') ?? '']
    const objects = name === undefined || params.get('size') === '1'
      ? []
      : [{ package: { name, keywords: ['dsh-plugin', 'deepseek-harness'], maintainers: [{ username: 'someone' }] } }]
    return new Response(JSON.stringify({ total: name === undefined ? 0 : 1, objects }), { status: 200 })
  }
  type Failure = (url: string, init?: RequestInit) => Promise<Response>
  /** The registry above, except that the first `times` requests `when`
   * selects meet `fail` instead of an answer. */
  const failing = (when: (params: URLSearchParams) => boolean, times: number, fail: Failure) => {
    const urls: string[] = []
    let failed = 0
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      urls.push(url)
      if (failed < times && when(new URL(url).searchParams)) {
        failed += 1
        return await fail(url, init)
      }
      return answer(url)
    }) as unknown as typeof fetch
    return { fetchImpl, urls }
  }
  const page = (keyword: string) => (params: URLSearchParams) =>
    params.get('text') === `keywords:${keyword}` && params.get('size') !== '1'
  const probe = (keyword: string) => (params: URLSearchParams) =>
    params.get('text') === `keywords:${keyword}` && params.get('size') === '1'
  const requestsFor = (urls: readonly string[], when: (params: URLSearchParams) => boolean) =>
    urls.filter(url => when(new URL(url).searchParams)).length
  /** Never answers: the deadline fires before the headers arrive. */
  const stall: Failure = () => new Promise<Response>(() => {})
  /** Answers the headers, then never sends the body. */
  const stallBody: Failure = (url, init) => headersThenStalledBody()(url, init)
  /** What undici throws for a connection the network dropped. */
  const reset: Failure = () => Promise.reject(new TypeError('fetch failed'))
  const noSleep = async (_ms: number) => {}

  it('pages on when a page request stalls once before its headers', async () => {
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, stall)
    const names = await searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)
    expect([...names].sort()).toEqual(['dsh-a', 'dsh-b'])
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(2)
  })

  it('reads a total when the keyword\'s own size=1 probe stalls once', async () => {
    // The probes whose failure STOPS the run keep three attempts: a few dozen
    // requests a run, and the two extra deadlines are only spent when one has
    // already failed — which is the #107 symptom. The one-attempt carve-out is
    // for the PUBLISHER cells, of which a run makes up to ~1,600 (PR-1
    // review's second round found the carve-out had been applied to both).
    const { fetchImpl } = failing(probe('deepseek-harness'), 1, stall)
    const names = await searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)
    expect([...names].sort()).toEqual(['dsh-a', 'dsh-b'])
  })

  it('does not call a keyword counted whole when the registry answers a zero total', async () => {
    // `required` is the minimum of the keyword's total and its re-probe, so an
    // answer of zero makes the shortfall zero too. Without the positive-total
    // term every pin seeding did not name would be released through the
    // unbounded complete-seeding exit (PR-1 review, round two).
    const reports: PublisherAxisReport[] = []
    const zero = (async () => new Response(JSON.stringify({ objects: [], total: 0 }), { status: 200 })) as unknown as typeof fetch
    await searchByKeywords(zero, noSleep, undefined, undefined, 50, () => {}, () => {}, { publishers: [] }, 0, (report) => reports.push(report))
    expect(reports).toHaveLength(2)
    expect(reports.every(report => !report.seedingComplete)).toBe(true)
  })

  it('does not ask again for a non-ok status, which is the registry\'s answer', async () => {
    // A 403 is no transport failure and no ladder input; it leaves on its
    // first reading, before the text match could ever see it (it is a
    // `SearchAnswerError`, whose message quotes the query).
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, async () => new Response('no', { status: 403 }))
    await expect(searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)).rejects.toThrow('failed: 403')
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(1)
  })

  it('asks again when a page stalls after its headers, mid-body', async () => {
    const { fetchImpl, urls } = failing(page('deepseek-harness'), 1, stallBody)
    const names = await searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)
    expect([...names].sort()).toEqual(['dsh-a', 'dsh-b'])
    expect(requestsFor(urls, page('deepseek-harness'))).toBe(2)
  })

  it('asks again when the network drops the connection', async () => {
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, reset)
    const names = await searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)
    expect([...names].sort()).toEqual(['dsh-a', 'dsh-b'])
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(2)
  })

  it('asks again when a proxied fetch rejects with the connection\'s own error text', async () => {
    // `Error('read ECONNRESET')` is what a proxied host reports, and it is not
    // a TypeError: classified by class alone, it got no retry and named no
    // query, which is exactly the #107 failure again (PR-1 review).
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, () => Promise.reject(new Error('read ECONNRESET')))
    const names = await searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)
    expect([...names].sort()).toEqual(['dsh-a', 'dsh-b'])
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(2)
  })

  it('does not ask again for an error that names no connection failure', async () => {
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, () => Promise.reject(new Error('a bug of ours')))
    await expect(searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)).rejects.toThrow('a bug of ours')
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(1)
  })

  it('asks again when a page answers 200 with a body that is not JSON', async () => {
    // An edge answering in npm's place: page 13 of keywords:dsh-plugin once
    // came back as `<!doctype html>` with a 200. The change feed asks again
    // for the same answer from the same registry (npm-feed.ts, getJson).
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, async () => new Response('<!doctype html>', { status: 200 }))
    const names = await searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)
    expect([...names].sort()).toEqual(['dsh-a', 'dsh-b'])
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(2)
  })

  it('names the page that failed, not the first one', async () => {
    // keywords:dsh-plugin holds 300 names: the first page answers, and the
    // second, at from=250, never does.
    const urls: string[] = []
    const fetchImpl = (async (input: string | URL) => {
      const url = String(input)
      urls.push(url)
      const params = new URL(url).searchParams
      if (params.get('text') !== 'keywords:dsh-plugin') return new Response(JSON.stringify({ total: 0, objects: [] }), { status: 200 })
      if (params.get('size') === '1') return new Response(JSON.stringify({ total: 300, objects: [] }), { status: 200 })
      if (params.get('from') === '250') return await new Promise<Response>(() => {})
      return new Response(JSON.stringify({
        total: 300, objects: Array.from({ length: 250 }, (_, i) => ({ package: { name: `dsh-p${i}` } })),
      }), { status: 200 })
    }) as unknown as typeof fetch
    await expect(searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50))
      .rejects.toThrow('npm search for keywords:dsh-plugin at from=250 got no usable answer in 3 attempts')
    expect(urls.filter(url => url.includes('from=250'))).toHaveLength(3)
  })

  it('stops after three attempts, waiting nothing after a deadline, and names the query and the page', async () => {
    const { fetchImpl, urls } = failing(page('dsh-plugin'), Number.POSITIVE_INFINITY, stall)
    const delays: number[] = []
    const error = await searchByKeywords(fetchImpl, async (ms: number) => { delays.push(ms) }, undefined, undefined, 50)
      .then(() => undefined, (thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('npm search for keywords:dsh-plugin at from=0 got no usable answer in 3 attempts')
    expect((error as Error).message).toContain('exceeded 50ms')
    expect((error as Error).cause).toBeInstanceOf(FetchTimeoutError)
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(3)
    // A deadline IS the wait: charging the backoff after it would add two
    // seconds to every stalled request for no rate-limit signal to honour.
    expect(delays).toHaveLength(0)
  })

  it('waits longer before each attempt when the failure is a dropped connection, not a deadline', async () => {
    const { fetchImpl, urls } = failing(page('dsh-plugin'), Number.POSITIVE_INFINITY, reset)
    const delays: number[] = []
    await searchByKeywords(fetchImpl, async (ms: number) => { delays.push(ms) }, undefined, undefined, 50)
      .then(() => undefined, () => undefined)
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(3)
    expect(delays).toHaveLength(2)
    expect(delays[0]).toBeGreaterThan(0)
    expect(delays[1]).toBeGreaterThan(delays[0] ?? 0)
  })

  it('never asks again for an answer: a page that is JSON but no search response throws on its first reading', async () => {
    // A guard on the retry's reach: an answer is not a transport failure,
    // and asking again for one only spends time to hear it twice. `null` is
    // valid JSON that no search page is.
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, async () => new Response('null', { status: 200 }))
    await expect(searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)).rejects.toThrow('not a search response')
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(1)
  })

  it('never asks again for a page over its byte cap', async () => {
    // The body itself is the answer, and asking again would download it
    // again: the change feed's reads draw the same line.
    const overCap = async () => new Response('{}', {
      status: 200, headers: { 'content-length': String(MAX_SEARCH_BODY_BYTES + 1) },
    })
    const { fetchImpl, urls } = failing(page('dsh-plugin'), 1, overCap)
    await expect(searchByKeywords(fetchImpl, noSleep, undefined, undefined, 50)).rejects.toThrow('larger than')
    expect(requestsFor(urls, page('dsh-plugin'))).toBe(1)
  })
})

describe('a coverage check waits for every keyword to report', () => {
  // A run that fails a coverage check commits its publisher axis (design
  // 2026-10-22), which needs every keyword's axis record. A keyword reports
  // its axis in `finish`, before its own checks, so a coverage failure in
  // the first keyword must not stop the second from finishing.
  const noSleep = async (_ms: number) => {}
  /** Each harvest keyword answers its `total` and serves `served` on its
   * first page. `noTotal`, when given, makes one keyword's size=1 probes
   * answer with no total from its `fromProbe`-th probe on: the first is the
   * partition's, the second the re-probe `finish` makes. */
  const registry = (
    keywords: Record<string, { total: number; served: readonly string[] }>,
    noTotal?: { keyword: string; fromProbe: number },
  ): typeof fetch => {
    const probes = new Map<string, number>()
    return (async (input: string | URL) => {
      const params = new URL(String(input)).searchParams
      const text = params.get('text') ?? ''
      const keyword = text.replace(/^keywords:/, '')
      const entry = keywords[keyword]
      if (params.get('size') === '1') {
        const n = (probes.get(text) ?? 0) + 1
        probes.set(text, n)
        if (noTotal !== undefined && keyword === noTotal.keyword && n >= noTotal.fromProbe) {
          return new Response(JSON.stringify({ objects: [] }), { status: 200 })
        }
        return new Response(JSON.stringify({ total: entry?.total ?? 0, objects: [] }), { status: 200 })
      }
      const names = Number(params.get('from') ?? '0') === 0 ? entry?.served ?? [] : []
      return new Response(JSON.stringify({
        total: entry?.total ?? 0,
        objects: names.map(name => ({ package: { name, keywords: [keyword], maintainers: [{ username: 'someone' }] } })),
      }), { status: 200 })
    }) as unknown as typeof fetch
  }
  /** The run's error, and every keyword that reported its publisher axis. */
  const harvest = async (fetchImpl: typeof fetch): Promise<{ error: unknown; reported: string[] }> => {
    const reported: string[] = []
    const error = await searchByKeywords(
      fetchImpl, noSleep, undefined, undefined, 50, () => {}, () => {}, { publishers: [] },
      PUBLISHER_PROBE_BUDGET_DEFAULT, report => { reported.push(report.keyword) },
    ).then(() => undefined, (thrown: unknown) => thrown)
    return { error, reported }
  }
  const short = { total: 10, served: ['dsh-a1', 'dsh-a2'] }
  const whole = { total: 1, served: ['dsh-b'] }

  it('lets the second keyword report its axis when the first fails its coverage check', async () => {
    const { error, reported } = await harvest(registry({ 'dsh-plugin': short, 'deepseek-harness': whole }))
    expect(error).toBeInstanceOf(CoverageCheckError)
    expect((error as Error).message).toContain('keywords:dsh-plugin')
    expect(reported).toEqual(['dsh-plugin', 'deepseek-harness'])
  })

  it('names every keyword that failed, in harvest order', async () => {
    const { error, reported } = await harvest(registry({ 'dsh-plugin': short, 'deepseek-harness': { total: 10, served: ['dsh-b'] } }))
    expect(error).toBeInstanceOf(CoverageCheckError)
    const message = (error as Error).message
    expect(message.indexOf('keywords:dsh-plugin')).toBeGreaterThanOrEqual(0)
    expect(message.indexOf('keywords:deepseek-harness')).toBeGreaterThan(message.indexOf('keywords:dsh-plugin'))
    expect(reported).toEqual(['dsh-plugin', 'deepseek-harness'])
  })

  it('throws at once on a failure that is no coverage check, and the later keyword does not report', async () => {
    const { error, reported } = await harvest(registry(
      { 'dsh-plugin': { total: 2, served: ['dsh-a1', 'dsh-a2'] }, 'deepseek-harness': whole },
      { keyword: 'dsh-plugin', fromProbe: 2 },
    ))
    expect((error as Error).message).toContain('answered no total')
    expect(error).not.toBeInstanceOf(CoverageCheckError)
    expect(reported).not.toContain('deepseek-harness')
  })

  it('throws a later keyword\'s failure that is no coverage check, not the coverage failure it held', async () => {
    // The held coverage failure would hand the axis over for a commit, and
    // this run never finished measuring deepseek-harness: what reaches the
    // caller must be the failure that says so.
    const { error, reported } = await harvest(registry(
      { 'dsh-plugin': short, 'deepseek-harness': whole },
      { keyword: 'deepseek-harness', fromProbe: 2 },
    ))
    expect((error as Error).message).toContain('keywords:deepseek-harness')
    expect((error as Error).message).toContain('answered no total')
    expect(error).not.toBeInstanceOf(CoverageCheckError)
    expect(reported).toEqual(['dsh-plugin'])
    // And the coverage failure it held is still said: before the hold, this
    // run stopped on dsh-plugin's check and the log named it (final review).
    expect((error as Error).message).toContain('keywords:dsh-plugin enumerated 2 of 10')
  })
})

describe('body bounds', () => {
  const sleep = async (_ms: number) => {}
  // The github half caps every body it reads (MAX_TARBALL_BYTES,
  // MAX_MANIFEST_BYTES); the npm half capped nothing. `response.json()`
  // buffers whatever the origin sends before any of our code sees a byte, and
  // the origin is not always npm: fetchWithFailover serves a
  // NPM_BACKUP_REGISTRY answer — registry.npmmirror.com by default — whenever
  // the primary throws, stalls or 5xxs, and a run fetches one packument per
  // harvested name.
  const packument = {
    name: 'dsh-hello-plugin',
    'dist-tags': { latest: '1.2.0' },
    time: { '1.2.0': '2026-08-01T12:00:00.000Z' },
    versions: { '1.2.0': { dist: { integrity: 'sha512-hello' }, license: 'MIT', repository: 'https://github.com/o/r', dsh: { bundle: {} } } },
  }

  it('refuses a search page whose content-length exceeds the cap, before reading the body', async () => {
    let requested = false
    const fetchImpl = (async () => {
      requested = true
      return new Response('{"objects":[],"total":0}', {
        status: 200,
        headers: { 'content-length': String(MAX_SEARCH_BODY_BYTES + 1) },
      })
    }) as unknown as typeof fetch
    await expect(searchByKeywords(fetchImpl, sleep)).rejects.toThrow(new RegExp(String(MAX_SEARCH_BODY_BYTES)))
    expect(requested).toBe(true) // the request happened; the BODY did not
  })

  it('refuses a streamed search page that exceeds the cap mid-download', async () => {
    // No content-length, so only the count taken off the bytes as they arrive
    // can stop it — the same reason github's reader measures the stream rather
    // than trusting the header. The stream never ends on its own: without the
    // cap this test hangs instead of failing.
    const chunk = new Uint8Array(1024 * 1024)
    const fetchImpl = (async () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(chunk) },
    }), { status: 200 })) as unknown as typeof fetch
    await expect(searchByKeywords(fetchImpl, sleep)).rejects.toThrow(new RegExp(String(MAX_SEARCH_BODY_BYTES)))
  })

  it('turns an over-cap packument into a rejection naming the package, not a crash', async () => {
    // Asymmetric with the search on purpose: a packument the build cannot read
    // is one package, and nothing disappears without a reason attached to its
    // name. A search page that cannot be read is the whole candidate set.
    const fetchImpl = (async () => new Response(JSON.stringify(packument), {
      status: 200,
      headers: { 'content-length': String(MAX_PACKUMENT_BYTES + 1) },
    })) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-enormous', fetchImpl, sleep)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.detail).toContain('dsh-enormous')
    expect(!result.ok && result.detail).toContain(String(MAX_PACKUMENT_BYTES))
  })

  it('still reads a packument under the cap', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify(packument), { status: 200 })) as unknown as typeof fetch
    const result = await fetchCandidate('dsh-hello-plugin', fetchImpl, sleep)
    expect(result.ok).toBe(true)
    expect(result.ok && result.candidate.version).toBe('1.2.0')
  })

  it('caps a search page below a packument, and a packument below a tarball', () => {
    // The relationship is the justification: a search page carries size=250
    // objects of registry metadata (~500 KB live), a packument may legitimately
    // be large, and neither may approach the 32 MB a tarball is allowed.
    expect(MAX_SEARCH_BODY_BYTES).toBeLessThan(MAX_PACKUMENT_BYTES)
    expect(MAX_SEARCH_BODY_BYTES).toBe(8 * 1024 * 1024)
    expect(MAX_PACKUMENT_BYTES).toBe(16 * 1024 * 1024)
    expect(MAX_PACKUMENT_BYTES).toBeLessThan(MAX_TARBALL_BYTES)
  })
})

describe('toCandidate reads the deprecation message', () => {
  const packumentWith = (deprecated: unknown): unknown => ({
    name: 'dsh-old',
    'dist-tags': { latest: '1.0.0' },
    versions: { '1.0.0': { name: 'dsh-old', version: '1.0.0', deprecated, dsh: { bundle: { patch: './cordis.patch.yml' } } } },
  })

  it('carries the bounded message beside the flag', () => {
    const candidate = toCandidate(packumentWith('  Renamed to dsh-new.  '))
    expect(candidate?.deprecated).toBe(true)
    expect(candidate?.deprecationMessage).toBe('Renamed to dsh-new.')
  })

  it('carries no message for a bare true, and nothing at all for npm\'s blank un-deprecate', () => {
    const bare = toCandidate(packumentWith(true))
    expect(bare?.deprecated).toBe(true)
    expect(bare && 'deprecationMessage' in bare).toBe(false)
    const blank = toCandidate(packumentWith('   '))
    expect(blank?.deprecated).toBe(false)
    expect(blank && 'deprecationMessage' in blank).toBe(false)
  })
})

describe('readDeparture (design 2026-09-26-market-borrowings §8.2)', () => {
  const noSleep = async (_ms: number) => {}

  it('hands back the packument npm answered', async () => {
    const body = { name: 'dsh-x', 'dist-tags': { latest: '1.0.0' }, versions: {} }
    const fetchImpl = (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch
    expect(await readDeparture('dsh-x', fetchImpl, noSleep)).toEqual({ kind: 'packument', body })
  })

  it('reads a 404 as npm\'s answer, not a failure', async () => {
    const fetchImpl = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch
    expect(await readDeparture('dsh-x', fetchImpl, noSleep)).toEqual({ kind: 'missing' })
  })

  it('reads a 5xx with no backup as a failure naming the status', async () => {
    const fetchImpl = (async () => new Response('down', { status: 503 })) as unknown as typeof fetch
    expect(await readDeparture('dsh-x', fetchImpl, noSleep)).toEqual({ kind: 'failed', reason: 'npm registry returned 503' })
  })

  it('reads a thrown transport error as a failure, and never throws', async () => {
    const fetchImpl = (async () => { throw new Error('ECONNRESET') }) as unknown as typeof fetch
    const answer = await readDeparture('dsh-x', fetchImpl, noSleep)
    expect(answer.kind).toBe('failed')
    expect(answer.kind === 'failed' && answer.reason).toContain('could not reach the npm registry')
  })

  it('reads a primary 5xx as the failure even when the backup answers 404, so a mirror never says npm lost it', async () => {
    // A 404 is the one answer that becomes "npm no longer has a package of
    // this name" in the published report, and only npm may give it.
    const fetchImpl = (async (url: string | URL) => String(url).startsWith('https://registry.npmjs.org/')
      ? new Response('down', { status: 503 })
      : new Response('{}', { status: 404 })) as unknown as typeof fetch
    expect(await readDeparture('dsh-x', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com'))
      .toEqual({ kind: 'failed', reason: 'npm registry returned 503' })
  })

  it('takes the packument from the backup registry when the primary is down', async () => {
    const body = { name: 'dsh-x', 'dist-tags': { latest: '1.0.0' }, versions: {} }
    const fetchImpl = (async (url: string | URL) => String(url).startsWith('https://registry.npmjs.org/')
      ? new Response('down', { status: 503 })
      : new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch
    expect(await readDeparture('dsh-x', fetchImpl, noSleep, undefined, 'https://registry.npmmirror.com'))
      .toEqual({ kind: 'packument', body })
  })

  it('reads a deadline that fires before the headers as a failure naming the deadline', async () => {
    const fetchImpl = (async () => new Promise<Response>(() => {})) as unknown as typeof fetch
    expect(await readDeparture('dsh-x', fetchImpl, noSleep, undefined, undefined, 50))
      .toEqual({ kind: 'failed', reason: 'the npm registry did not answer within 50ms' })
  })

  it('reads a deadline that lands mid-body as the same failure, not as an unreadable body', async () => {
    expect(await readDeparture('dsh-x', headersThenStalledBody(), noSleep, undefined, undefined, 50))
      .toEqual({ kind: 'failed', reason: 'the npm registry did not answer within 50ms' })
  })
})

describe('accountForDepartures (design 2026-09-26-market-borrowings §8.2)', () => {
  const noSleep = async (_ms: number) => {}
  const harvested = (name: string): Candidate => ({
    name, version: '1.0.0', integrity: `sha512-${name}`, publishedAt: '2026-09-01T00:00:00.000Z',
    repository: `https://github.com/someone/${name}`, license: 'MIT', deprecated: false, hasBundle: true,
    catalog: null, description: 'x', keywords: ['dsh-plugin'], peers: [],
  })
  const carrier = (name: string): unknown => ({
    name,
    'dist-tags': { latest: '1.0.0' },
    time: { '1.0.0': '2026-09-01T00:00:00.000Z' },
    versions: {
      '1.0.0': {
        name, version: '1.0.0', keywords: ['dsh-plugin'], license: 'MIT', description: 'Still a plugin.',
        repository: { url: `git+https://github.com/someone/${name}.git` },
        dist: { integrity: `sha512-${name}` }, dsh: { bundle: { patch: './cordis.patch.yml' } },
      },
    },
  })
  /** Routes a packument URL by the encoded name it ends with. */
  const registry = (bodies: Record<string, { status: number; body: unknown }>): typeof fetch =>
    (async (url: string | URL) => {
      const name = decodeURIComponent(String(url).split('/').pop() ?? '')
      const answer = bodies[name]
      if (answer === undefined) throw new Error(`unrouted ${String(url)}`)
      return new Response(JSON.stringify(answer.body), { status: answer.status })
    }) as unknown as typeof fetch

  it('carries a still-keyworded package, rows the rest, and leaves harvested names alone', async () => {
    const lock = 'dsh-a 1.0.0 sha512-a\ndsh-gone 1.0.0 sha512-g\ndsh-kept 1.0.0 sha512-k\nowner/repo dsh-r abc\n'
    const run = await accountForDepartures(lock, { candidates: [harvested('dsh-a')], rejections: [] }, {
      sleep: noSleep,
      fetchImpl: registry({
        'dsh-gone': { status: 404, body: {} },
        'dsh-kept': { status: 200, body: carrier('dsh-kept') },
      }),
    })
    expect(run.candidates.map(c => c.name)).toEqual(['dsh-a', 'dsh-kept'])
    expect(run.rejections).toEqual([
      { name: 'dsh-gone', code: 'npm-gone', detail: 'npm no longer has a package of this name: the registry answers 404.' },
    ])
    expect(run.summary).toEqual({ departed: 2, carried: ['dsh-kept'], deprecated: 0, npmGone: 1 })
  })

  it('treats a name the harvest rowed as fetch-failed as harvested, not departed', async () => {
    const run = await accountForDepartures('dsh-a 1.0.0 sha512-a\n', {
      candidates: [], rejections: [{ name: 'dsh-a', code: 'fetch-failed', detail: 'x' }],
    }, { sleep: noSleep, fetchImpl: registry({}) })
    expect(run.summary).toEqual({ departed: 0, carried: [], deprecated: 0, npmGone: 0 })
  })

  it('departs nothing when there is no lock', async () => {
    const run = await accountForDepartures(null, { candidates: [harvested('dsh-a')], rejections: [] }, { sleep: noSleep, fetchImpl: registry({}) })
    expect(run.candidates.map(c => c.name)).toEqual(['dsh-a'])
    expect(run.summary.departed).toBe(0)
  })

  it('rows a departed name whose read failed, quoting the failure', async () => {
    const run = await accountForDepartures('dsh-down 1.0.0 sha512-d\n', { candidates: [], rejections: [] }, {
      sleep: noSleep, fetchImpl: registry({ 'dsh-down': { status: 503, body: {} } }),
    })
    expect(run.rejections).toEqual([{
      name: 'dsh-down', code: 'npm-gone',
      detail: 'It left the keyword harvest, and npm did not answer when asked why: npm registry returned 503.',
    }])
  })

  it('rows a name npm answers with its unpublish stub, dated, though the stub projects to no candidate', async () => {
    // The stub is a 200 with no `dist-tags` and no `versions`: what reaches
    // the classifier is the body itself, never a candidate projection of it.
    const stub = { name: 'dsh-unpublished', time: { unpublished: { time: '2026-09-30T08:00:00.000Z', versions: ['1.0.0'] } } }
    const run = await accountForDepartures('dsh-unpublished 1.0.0 sha512-u\n', { candidates: [], rejections: [] }, {
      sleep: noSleep, fetchImpl: registry({ 'dsh-unpublished': { status: 200, body: stub } }),
    })
    expect(run.rejections).toEqual([{
      name: 'dsh-unpublished', code: 'npm-gone',
      detail: 'Unpublished from npm on 2026-09-30, so no version is left to install.',
    }])
    expect(run.candidates).toEqual([])
    expect(run.summary).toEqual({ departed: 1, carried: [], deprecated: 0, npmGone: 1 })
  })

  it('sorts a carried candidate in among the harvested ones by name', async () => {
    const run = await accountForDepartures('dsh-kept 1.0.0 sha512-k\ndsh-z 1.0.0 sha512-z\n', { candidates: [harvested('dsh-z')], rejections: [] }, {
      sleep: noSleep, fetchImpl: registry({ 'dsh-kept': { status: 200, body: carrier('dsh-kept') } }),
    })
    expect(run.candidates.map(c => c.name)).toEqual(['dsh-kept', 'dsh-z'])
  })

  it('keeps the harvest\'s own rows first and appends the departure rows after them', async () => {
    // Named so that a sort by name would put the departure row first.
    const run = await accountForDepartures('dsh-gone 1.0.0 sha512-g\ndsh-z 1.0.0 sha512-z\n', {
      candidates: [], rejections: [{ name: 'dsh-z', code: 'fetch-failed', detail: 'dsh-z: could not reach the npm registry (read ECONNRESET)' }],
    }, { sleep: noSleep, fetchImpl: registry({ 'dsh-gone': { status: 404, body: {} } }) })
    expect(run.rejections).toEqual([
      { name: 'dsh-z', code: 'fetch-failed', detail: 'dsh-z: could not reach the npm registry (read ECONNRESET)' },
      { name: 'dsh-gone', code: 'npm-gone', detail: 'npm no longer has a package of this name: the registry answers 404.' },
    ])
  })

  it('hands the token, the backup registry and the deadline it is given to every read', async () => {
    const seen: { url: string; auth: string | null }[] = []
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
      const at = String(url)
      seen.push({ url: at, auth: new Headers(init?.headers).get('authorization') })
      if (at === 'https://registry.npmjs.org/dsh-kept') return new Response('down', { status: 503 })
      if (at === 'https://mirror.example/dsh-kept') return new Response(JSON.stringify(carrier('dsh-kept')), { status: 200 })
      // dsh-stalled, on either host: a 404, but a second after the 50ms
      // deadline under test. Under the 30s default the 404 lands instead, so a
      // lost deadline fails the row below rather than this test's own timeout.
      return new Promise<Response>(resolve => {
        setTimeout(() => resolve(new Response('{}', { status: 404 })), 1000).unref()
      })
    }) as unknown as typeof fetch
    const run = await accountForDepartures('dsh-kept 1.0.0 sha512-k\ndsh-stalled 1.0.0 sha512-s\n', { candidates: [], rejections: [] }, {
      fetchImpl, sleep: noSleep, token: 'npm_readonly_token', backupRegistry: 'https://mirror.example', timeoutMs: 50,
    })
    // The backup registry: npm's 503 fails over to the mirror, whose carrier is carried.
    expect(run.summary.carried).toEqual(['dsh-kept'])
    // The deadline: the row names the one it was given, not the 30s default.
    expect(run.rejections).toEqual([{
      name: 'dsh-stalled', code: 'npm-gone',
      detail: 'It left the keyword harvest, and npm did not answer when asked why: the npm registry did not answer within 50ms.',
    }])
    // The token: every request to npm carries it as fetchWithRetry sends it,
    // and the mirror, which was never issued it, never does.
    expect([...new Set(seen.filter(r => r.url.startsWith('https://registry.npmjs.org/')).map(r => r.auth))]).toEqual(['Bearer npm_readonly_token'])
    expect([...new Set(seen.filter(r => r.url.startsWith('https://mirror.example/')).map(r => r.auth))]).toEqual([null])
  })

  it('judges a departed package by the harvest keywords it is given', async () => {
    const body = {
      name: 'dsh-custom',
      'dist-tags': { latest: '1.0.0' },
      time: { '1.0.0': '2026-09-01T00:00:00.000Z' },
      versions: {
        '1.0.0': {
          name: 'dsh-custom', version: '1.0.0', keywords: ['custom-kw'], license: 'MIT',
          dist: { integrity: 'sha512-dsh-custom' }, dsh: { bundle: { patch: './cordis.patch.yml' } },
        },
      },
    }
    const fetchImpl = registry({ 'dsh-custom': { status: 200, body } })
    const lock = 'dsh-custom 1.0.0 sha512-c\n'
    const given = await accountForDepartures(lock, { candidates: [], rejections: [] }, { sleep: noSleep, fetchImpl, harvestKeywords: ['custom-kw'] })
    expect(given.summary).toEqual({ departed: 1, carried: ['dsh-custom'], deprecated: 0, npmGone: 0 })
    expect(given.rejections).toEqual([])
    // The same packument under the default keywords leaves with the keyword-dropped row.
    const defaults = await accountForDepartures(lock, { candidates: [], rejections: [] }, { sleep: noSleep, fetchImpl })
    expect(defaults.summary).toEqual({ departed: 1, carried: [], deprecated: 0, npmGone: 1 })
    expect(defaults.rejections).toEqual([{
      name: 'dsh-custom', code: 'npm-gone',
      detail: 'Its latest version, 1.0.0, no longer lists the dsh-plugin or deepseek-harness keyword, so the harvest does not select it. Add one back and the next build lists it again.',
    }])
  })
})
