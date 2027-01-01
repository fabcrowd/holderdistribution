# The live host

An optional, always-on companion to the site: `scripts/live/liveServer.js`, one file with no dependencies, run on a
server the owner already pays for. It does two jobs that Netlify's free plan makes costly.

| Address on the host | What it is | Refreshed |
|---|---|---|
| `/data/<slug>/<file>` | The feeds the browser reads (`scripts/lib/browserDataFiles.js`), copied from this repository | Every 3 minutes |
| `/live/<slug>.json` | Figures read now: the price, and what the exchange wallets of the last nightly run hold on chain | Every minute |
| `/healthz` | When each of the two was last refreshed | |

**What the site gains**

- **Fresher delivery.** A nightly commit reaches visitors within about five minutes. Through Netlify it can take an
  hour (`netlify/functions/live-data.mjs` caches each file that long).
- **Live figures.** The Price and Exchange Balance tiles get a second line, "Live 11:22 AM: …", while the page is open.
- **Less Netlify bandwidth.** The feeds are about 40% of a first visit's download, and almost all of a repeat visit's.

**What it costs.** Nothing beyond the server. Every source is public and keyless: this repository on GitHub, public RPC
nodes, CoinGecko. It refreshes on a timer, never per visitor, so traffic does not change what it asks of them.

**What it is not.** It does not run the nightly pipeline, it holds no secret, and it writes nothing to disk. The gated
ledger stays on Netlify (`netlify/functions/forensics-gate.cjs`).

## How the site uses it

Set `VITE_DATA_ORIGIN` at build time (Netlify, Site configuration, Environment variables) to the host's origin, for
example `https://data.holderdistribution.com`, then deploy. `netlify.toml` already allows that origin in the
Content-Security-Policy; a different name needs that line changed too.

- `src/lib/dataUrl.ts`: with the variable set, feeds are read from `<origin>/data/<slug>/<file>`.
- `src/lib/fetchJson.ts` (`fetchFeed`, which every feed hook uses): when the host fails in any way (down, no answer in
  8 seconds, not a 2xx), the same feed is read from the site's own `/live-data/` path, and the host is left alone for
  a minute. The page never depends on the host. A new hook that reads a feed must use `fetchFeed`, not `fetch`.
- `src/hooks/useLiveNumbers.ts`: reads `<origin>/live/<slug>.json` once a minute. A reading older than ten minutes is
  not shown, so a stopped host cannot show a stale "live" figure.

Without the variable nothing changes: the site behaves exactly as before.

## The live figures

- **Price**: CoinGecko's current price of `supply.coingeckoId`, one request a minute for all projects together.
- **Exchange balance**: the wallets that `supply-reconciliation.json` lists under `cex` (the same wallets the nightly
  figure counts) are read again with one Multicall3 call per chain, every token generation added up. A chain that
  cannot be read leaves the last good figure in place, with its own time. Nothing partial is published.
- Projects with a chain that is not EVM get the price only.

The live exchange figure and the nightly one count the same wallets at different times, so the difference between them
is what moved since the nightly run. A wallet an exchange started using today is in neither until the next run.

## Running it

It needs Node 22 and outbound https. `PORT` (8080), `HD_SITE_ORIGINS` (origins allowed to read it from a browser,
default `https://holderdistribution.com`), `HD_MIRROR_SECONDS` (180), `HD_LIVE_SECONDS` (60) and `HD_RPC_<CHAIN>` (extra
RPC URLs, tried first) are all optional.

```
node scripts/live/liveServer.js
curl -s localhost:8080/healthz
```

It uses about 150 MB of memory for six projects. Put a web server that handles TLS in front of it.

The owner's host is the server that runs TelcoinPoker: that repository's `infra/docker-compose.yml` has an `hd-live`
service behind the `hd` profile, and its `docs/LAUNCH.md` has the steps. The service runs this file at a commit named in
full and checked against its SHA-256, so a change here reaches the host only when the owner names the new commit there:

```
git rev-parse origin/main
git show origin/main:scripts/live/liveServer.js | sha256sum
```
