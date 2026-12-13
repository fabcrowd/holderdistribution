/**
 * Cosmos exchange-flow scan: the `transfer` events of every transaction that touches a labelled account, read
 * from the LCD tx search (one query per account, direction and day):
 *
 *   /cosmos/tx/v1beta1/txs?query=transfer.recipient='<addr>' AND tx.height>=<a> AND tx.height<=<b>&limit=100&page=N
 *
 * Why this method (measured on cryptocom-api.polkachu.com, 2026-12-13): the node indexes transfer.sender and
 * transfer.recipient and holds every height; one account-day costs one count read plus ceil(txs/100) pages, and
 * the result is exact gross in and out per transaction with the counterparty, which the exchange-flow and tier
 * feeds need. A balance diff would give a net only; a block-by-block scan reads every transaction of the chain
 * to find a few accounts.
 *
 * What it does not see: balance moves with no transaction (a staking payout in an end block, a validator
 * commission credited by the chain). They are the Cosmos form of Hedera's balanceMovesWithoutRecord; an
 * exchange account does not stake, so they are not exchange flows.
 *
 * A day is the repo's block-cutoff day: heights [cutoff[D], cutoff[D+1]-1]. The scan walks day windows; an
 * account's cursor (`until`, a height) moves only after a whole window was read and delivered, so a failed page
 * leaves the cursor where it was and nothing is ever skipped.
 *
 * A transfer between two labelled accounts is processed once, by the lowest account of the pair
 * (canonicalOwner of the event), so it is counted once whatever order the accounts progress in. That choice
 * depends on the account set, so a stored scan is only valid for the set it was made with
 * (flowConfig.js planFlowResume).
 */

/** Bump when a change here alters what a transaction classifies to; a stored scan then rebuilds. */
export const FLOW_CLASSIFIER_VERSION = 1;
export const FLOW_PAGE_LIMIT = 100;
/** Accounts whose scan failed before the whole run gives up (the node is down, not one account). */
export const MAX_FAILED_ACCOUNTS = 3;
/** The most pages one query may take; a node that never ends a result stops the scan instead of looping. */
export const MAX_PAGES_PER_QUERY = 5_000;

const AMOUNT_RE = /^(\d+)(.+)$/;

/** Every transfer of `denom` in one tx response: [{ index, sender, recipient, raw }] (raw a BigInt), in event order. */
export function transfersOf(tx, denom) {
  const out = [];
  for (const event of tx?.events ?? []) {
    if (event.type !== "transfer") continue;
    // One event holds recipient, sender and amount; a multi-output event repeats the triplet, each starting at its recipient.
    let current = null;
    const close = () => {
      if (current?.recipient && current.sender && current.amount) {
        for (const part of current.amount.split(",")) {
          const m = AMOUNT_RE.exec(part.trim());
          if (m && m[2] === denom && BigInt(m[1]) > 0n) out.push({ index: out.length, sender: current.sender, recipient: current.recipient, raw: BigInt(m[1]) });
        }
      }
      current = null;
    };
    for (const { key, value } of event.attributes ?? []) {
      if (key === "recipient") {
        close();
        current = { recipient: value };
      } else if (current && (key === "sender" || key === "amount")) current[key] = value;
    }
    close();
  }
  return out;
}

/**
 * Classifies the transfers of one transaction for the scan of `owner`.
 * `roles.cex` maps a labelled account to its exchange; `modules` is the set of module accounts (fee collector,
 * distribution, staking pools, governance, mint): a transfer with one of them is a fee, reward, delegation or
 * deposit, never an exchange flow, and is counted in the audit.
 * Kinds: cexIn (a deposit to an exchange account), cexOut (a withdrawal), internal (between two accounts of one exchange).
 */
export function classifyCosmosTx(tx, { denom, owner, roles, modules }) {
  const events = [];
  const audit = { transfers: 0, moduleTransfers: 0 };
  if (tx.code !== 0 && tx.code !== undefined) return { events, audit };
  for (const t of transfersOf(tx, denom)) {
    const from = roles.cex.get(t.sender);
    const to = roles.cex.get(t.recipient);
    if (from === undefined && to === undefined) continue;
    const parties = [from !== undefined ? t.sender : null, to !== undefined ? t.recipient : null].filter(Boolean).sort();
    if (parties[0] !== owner) continue; // another labelled account's scan counts this transfer
    audit.transfers += 1;
    const other = from !== undefined ? t.recipient : t.sender;
    if (modules.has(other)) {
      audit.moduleTransfers += 1;
      continue;
    }
    const signature = `${tx.txhash}:${t.index}`;
    const raw = t.raw.toString();
    if (from !== undefined && to !== undefined) {
      if (from === to) events.push({ kind: "internal", venue: from, counterparty: null, raw, signature });
      else {
        events.push({ kind: "cexOut", venue: from, counterparty: t.recipient, raw, signature: `${signature}:out` });
        events.push({ kind: "cexIn", venue: to, counterparty: t.sender, raw, signature: `${signature}:in` });
      }
    } else if (from !== undefined) events.push({ kind: "cexOut", venue: from, counterparty: t.recipient, raw, signature });
    else events.push({ kind: "cexIn", venue: to, counterparty: t.sender, raw, signature });
  }
  return { events, audit };
}

export const TX_SEARCH_FORMS = Object.freeze(["query", "events"]);
const OTHER_FORM = { query: "events", events: "query" };

/**
 * Path of one tx search page in one of the two forms an LCD accepts for the same search:
 *   "query"   ?query=<cond> AND tx.height>=a AND tx.height<=b       (the form every node took until Kava)
 *   "events"  ?events=<cond>&events=tx.height>=a&events=tx.height<=b (SDK 0.47 nodes: the `query` form fails there with
 *             "must declare at least one event" for a height range; measured on Kava 2026-12-13)
 */
export const txSearchPath = (condition, from, to, page, form = "query") => {
  const tail = `order_by=ORDER_BY_ASC&limit=${FLOW_PAGE_LIMIT}&page=${page}`;
  if (form === "events") {
    const events = [condition, `tx.height>=${from}`, `tx.height<=${to}`].map((e) => `events=${encodeURIComponent(e)}`).join("&");
    return `/cosmos/tx/v1beta1/txs?${events}&${tail}`;
  }
  return `/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(`${condition} AND tx.height>=${from} AND tx.height<=${to}`)}&${tail}`;
};

/**
 * A node refusing the search form, not a transient failure: the 400 an SDK 0.47 node answers for the `query` form
 * ("must declare at least one event"), or the 500 an SDK 0.46 node answers for the `events` form ("query cannot be empty";
 * measured on cryptocom-api.polkachu.com 2026-12-13, which takes `query` only).
 */
const refusesForm = (e) => e?.status === 400 || e?.status === 501 || /must declare at least one event|query cannot be empty/.test(String(e?.body ?? ""));

// What each client's nodes took, per URL. The client prefers the URL that answered last, so that URL's form goes first.
const learned = new WeakMap();

function firstForm(client, preset) {
  const memory = learned.get(client);
  return (memory?.last && memory.byUrl.get(memory.last)) || (TX_SEARCH_FORMS.includes(preset) ? preset : "query");
}

function remember(client, url, form) {
  const memory = learned.get(client) ?? { byUrl: new Map(), last: null };
  memory.byUrl.set(url, form);
  memory.last = url;
  learned.set(client, memory);
}

/** One page of a tx search: the preferred form first, the other once when every node refuses it; the one that worked is remembered per URL. */
async function searchPage(client, condition, from, to, page, preset) {
  const first = firstForm(client, preset);
  let refused;
  for (const form of [first, OTHER_FORM[first]]) {
    try {
      const { body, url } = await client.request(txSearchPath(condition, from, to, page, form));
      remember(client, url, form);
      return body;
    } catch (e) {
      if (!refusesForm(e)) throw e;
      refused ??= e;
    }
  }
  throw refused;
}

/**
 * Every tx response of one account that sent or received in heights [from, to], once each (a self transfer
 * matches both queries). Throws when the pages do not add up to the node's own total: a short read is never kept.
 */
export async function readAccountWindow(client, account, from, to, { txSearch } = {}) {
  const byHash = new Map();
  for (const direction of ["recipient", "sender"]) {
    const condition = `transfer.${direction}='${account}'`;
    let seen = 0;
    for (let page = 1; ; page += 1) {
      if (page > MAX_PAGES_PER_QUERY) throw new Error(`cosmos tx search: ${account} ${from}-${to} did not end after ${MAX_PAGES_PER_QUERY} pages`);
      const body = await searchPage(client, condition, from, to, page, txSearch);
      const rows = body?.tx_responses;
      const total = Number(body?.total);
      if (!Array.isArray(rows) || !Number.isSafeInteger(total) || total < 0) throw new Error(`cosmos tx search: unreadable reply for ${account} ${from}-${to}`);
      for (const tx of rows) {
        const height = Number(tx.height);
        if (!(height >= from && height <= to)) throw new Error(`cosmos tx search: tx ${tx.txhash} at height ${tx.height} is outside ${from}-${to}`);
        byHash.set(tx.txhash, tx);
      }
      seen += rows.length;
      if (seen >= total) break;
      if (rows.length === 0) throw new Error(`cosmos tx search: ${account} ${from}-${to} ended at ${seen} of ${total} transactions`);
    }
  }
  return [...byHash.values()];
}

/**
 * Scans every account from its cursor to the last day end.
 * @param {object} p
 * @param {{ getJson: Function }} p.client
 * @param {string} p.denom bank denom of the coin
 * @param {string} [p.txSearch] the chain's preferred tx search form ("query" | "events"); the other is tried when a node refuses it
 * @param {Array<{ id: string, exchange: string }>} p.accounts labelled accounts in config order (ids normalized)
 * @param {Record<string, { until: number }>} p.cursors previous cursors (missing = start at p.start)
 * @param {number} p.start height a new account starts after (end of the day before the floor)
 * @param {Array<{ date: string, block: number }>} p.dayEnds days, first to settled, with their last height
 * @param {Set<string>} p.modules module account addresses
 * @param {number} [p.deadlineMs] stop cleanly before the next window once passed
 * @param {(page: { newEvents: object[], cursors: object }) => Promise<void>} [p.onProgress] called after every window
 */
export async function scanCosmosFlows({ client, denom, txSearch, accounts, cursors, start, dayEnds, modules, deadlineMs = Infinity, onProgress = null, logger = console, now = Date.now }) {
  const roles = { cex: new Map(accounts.map((a) => [a.id, a.exchange])) };
  const through = dayEnds.at(-1)?.block ?? start;
  const next = Object.fromEntries(accounts.map((a) => [a.id, { until: cursors?.[a.id]?.until ?? start }]));
  const stats = { windows: 0, transactions: 0, transfers: 0, moduleTransfers: 0, failedTransactions: 0 };
  const events = [];
  const failed = [];
  let timedOut = false;

  for (const { id } of accounts) {
    if (timedOut || failed.length >= MAX_FAILED_ACCOUNTS) break;
    for (const day of dayEnds) {
      if (day.block <= next[id].until) continue;
      if (now() >= deadlineMs) {
        timedOut = true;
        break;
      }
      const from = next[id].until + 1;
      let fresh;
      try {
        const txs = await readAccountWindow(client, id, from, day.block, { txSearch });
        fresh = [];
        for (const tx of txs) {
          stats.transactions += 1;
          if (tx.code !== 0 && tx.code !== undefined) {
            stats.failedTransactions += 1;
            continue;
          }
          const { events: found, audit } = classifyCosmosTx(tx, { denom, owner: id, roles, modules });
          stats.transfers += audit.transfers;
          stats.moduleTransfers += audit.moduleTransfers;
          for (const e of found) fresh.push({ ...e, date: day.date });
        }
      } catch (e) {
        failed.push({ account: id, message: String(e?.message ?? e).slice(0, 200) });
        logger.warn?.(`  ${id}: ${failed.at(-1).message}; cursor kept at ${next[id].until}`);
        break;
      }
      stats.windows += 1;
      next[id] = { until: day.block };
      events.push(...fresh);
      if (onProgress) await onProgress({ newEvents: fresh, cursors: { ...next } });
    }
  }
  return { cursors: next, events, stats, timedOut, failed, through };
}
