/**
 * In-memory stand-in for a Cosmos SDK LCD, for tests only. Serves the endpoints the cosmos adapter reads:
 * blocks/latest, bank supply/by_denom and denom_owners (key paged, never count_total), staking validators,
 * delegations and unbonding_delegations; with `blockSeconds` it serves blocks/{height} (header time counts back from the
 * head), and `txs` serves /cosmos/tx/v1beta1/txs for the `query` or repeated `events` conditions the flow scan sends (`txForms` says which a node accepts; the other answers 400 like an SDK 0.47 node). Like the public nodes it echoes the height it served in the
 * Grpc-Metadata-X-Cosmos-Block-Height reply header, and it can ignore or refuse the x-cosmos-block-height request header.
 * `fetch(url, init)` is the injected fetch; `calls` records every request.
 */
const keyOf = (offset) => Buffer.from(`k${offset}`).toString("base64");
const offsetOf = (key) => (key ? Number(Buffer.from(key, "base64").toString().slice(1)) : 0);

function reply(status, body, headers = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: { get: (name) => headers[name.toLowerCase()] ?? null }, text: async () => text };
}

const page = (items, params, field) => {
  const limit = Number(params.get("pagination.limit") ?? 100);
  const start = offsetOf(params.get("pagination.key"));
  const end = Math.min(start + limit, items.length);
  return { [field]: items.slice(start, end), pagination: { next_key: end < items.length ? keyOf(end) : null, total: "0" } };
};

export function createMockLcd({
  denom = "ubase",
  owners = [], // { address, amount }
  supply = null, // default: the sum of every balance
  height = 1000,
  blockTime = "2026-12-13T00:00:00Z",
  validators = [], // { operator, status?, tokens?, delegations: [{ delegator, amount }], unbonding: [{ delegator, entries: [amount] }] }
  honorsHeight = true, // false, or (root, callIndex) => boolean: the header is ignored and the node serves its head
  minHeight = 1, // a pinned height below this answers 500 "height is not available"
  fail = () => null, // (path, callIndex, root) => status | "network" | null
  blocked = [], // URL roots that answer 403 to every request (a Cloudflare block)
  ownersTamper = null, // (items, params) => items; edits a denom_owners page
  blockSeconds = null, // seconds between blocks; serves blocks/{height} with a time that counts back from the head
  lowestBlock = 1, // blocks/{height} below this answers 500 "height H is not available, lowest height is N"
  txs = [], // { hash, height, code?, events: [{ type, attributes: [{ key, value }] }] } served by the tx search
  txPageCap = 100, // the largest page the tx search returns whatever limit is asked
  txForms = ["query", "events"], // tx search forms the node accepts; any other answers 400 "must declare at least one event to search"
} = {}) {
  const calls = [];
  const sorted = [...owners].sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  const supplyText = supply ?? String(sorted.reduce((s, o) => s + BigInt(o.amount), 0n));
  const pageOf = (url) => ({ path: url.pathname, params: url.searchParams });

  async function fetch(urlText, init = {}) {
    const url = new URL(urlText);
    const root = `${url.protocol}//${url.host}`;
    const index = calls.length;
    const requestedHeight = init.headers?.["x-cosmos-block-height"];
    calls.push({ url: urlText, root, path: url.pathname, query: url.search, height: requestedHeight ?? null });
    if (blocked.includes(root)) return reply(403, "<html>Attention Required! Cloudflare</html>");
    const failure = fail(url.pathname, index, root);
    if (failure === "network") throw new Error("socket hang up");
    if (failure) return reply(failure, "upstream error", failure === 429 ? { "retry-after": "1" } : {});
    let served = height;
    if (requestedHeight !== undefined && (typeof honorsHeight === "function" ? honorsHeight(root, index) : honorsHeight)) {
      if (Number(requestedHeight) < minHeight) return reply(500, `height ${requestedHeight} is not available, lowest height is ${minHeight}`);
      served = Number(requestedHeight);
    }
    const headers = { "grpc-metadata-x-cosmos-block-height": String(served) };
    const { path, params } = pageOf(url);
    const byHeight = /^\/cosmos\/base\/tendermint\/v1beta1\/blocks\/(\d+)$/.exec(path);
    if (byHeight && blockSeconds !== null) {
      const h = Number(byHeight[1]);
      if (h > height) return reply(404, "block not found");
      if (h < lowestBlock) return reply(500, { code: 2, message: `height ${h} is not available, lowest height is ${lowestBlock}`, details: [] });
      const time = new Date(Date.parse(blockTime) - (height - h) * blockSeconds * 1000).toISOString();
      return reply(200, { block_id: { hash: `HASH${h}` }, block: { header: { height: String(h), time } } }, headers);
    }
    if (path === "/cosmos/tx/v1beta1/txs") {
      if (!txForms.includes(params.has("events") ? "events" : "query")) return reply(400, { code: 3, message: "must declare at least one event to search", details: [] });
      return reply(200, searchTxs(params), headers);
    }
    if (path === "/cosmos/base/tendermint/v1beta1/blocks/latest") {
      return reply(200, { block_id: { hash: `HASH${height}` }, block: { header: { height: String(height), time: blockTime } } }, headers);
    }
    if (path === "/cosmos/bank/v1beta1/supply/by_denom") {
      return reply(200, { amount: { denom: params.get("denom"), amount: supplyText } }, headers);
    }
    if (path === `/cosmos/bank/v1beta1/denom_owners/${denom}`) {
      if (params.has("pagination.count_total")) return reply(500, "count_total is not supported");
      const items = sorted.map((o) => ({ address: o.address, balance: { denom, amount: String(o.amount) } }));
      const body = page(items, params, "denom_owners");
      if (ownersTamper) body.denom_owners = ownersTamper(body.denom_owners, params);
      return reply(200, body, headers);
    }
    if (path === "/cosmos/staking/v1beta1/validators") {
      const items = validators.map((v) => ({ operator_address: v.operator, status: v.status ?? "BOND_STATUS_BONDED", tokens: String(v.tokens ?? 0) }));
      return reply(200, page(items, params, "validators"), headers);
    }
    const stake = /^\/cosmos\/staking\/v1beta1\/validators\/([^/]+)\/(delegations|unbonding_delegations)$/.exec(path);
    if (stake) {
      const v = validators.find((x) => x.operator === stake[1]);
      if (!v) return reply(404, "validator not found");
      if (stake[2] === "delegations") {
        const items = (v.delegations ?? []).map((d) => ({ delegation: { delegator_address: d.delegator, validator_address: v.operator, shares: String(d.amount) }, balance: { denom, amount: String(d.amount) } }));
        return reply(200, page(items, params, "delegation_responses"), headers);
      }
      const items = (v.unbonding ?? []).map((u) => ({ delegator_address: u.delegator, validator_address: v.operator, entries: u.entries.map((amount) => ({ balance: String(amount), initial_balance: String(amount) })) }));
      return reply(200, page(items, params, "unbonding_responses"), headers);
    }
    return reply(404, `no mock for ${path}`);
  }

  // The tx search: conditions (joined by " AND " in `query`, one per `events` parameter): transfer.recipient='a', transfer.sender='a', tx.height>=N, tx.height<=N.
  function searchTxs(params) {
    const query = params.has("events") ? params.getAll("events").join(" AND ") : (params.get("query") ?? "");
    if (query === "") return { code: 13, message: "query cannot be empty", details: [] };
    const conditions = query.split(" AND ").map((c) => /^([\w.]+)(>=|<=|=)(.+)$/.exec(c.trim()));
    if (conditions.some((m) => m === null)) return { code: 3, message: `unreadable query ${query}`, details: [] };
    const hasTransfer = (tx, attr, value) => tx.events.some((e) => e.type === "transfer" && e.attributes.some((a) => a.key === attr && a.value === value));
    const matches = (tx) =>
      conditions.every(([, key, op, raw]) => {
        const value = raw.replace(/^'|'$/g, "");
        if (key === "tx.height") return op === ">=" ? tx.height >= Number(value) : op === "<=" ? tx.height <= Number(value) : tx.height === Number(value);
        if (key === "transfer.recipient") return hasTransfer(tx, "recipient", value);
        if (key === "transfer.sender") return hasTransfer(tx, "sender", value);
        return false;
      });
    const all = txs.filter(matches).sort((a, b) => a.height - b.height);
    const limit = Math.min(Number(params.get("limit") ?? 100), txPageCap);
    const page = Math.max(1, Number(params.get("page") ?? 1));
    const slice = all.slice((page - 1) * limit, page * limit).map((t) => ({ txhash: t.hash, height: String(t.height), code: t.code ?? 0, events: t.events }));
    return { txs: [], tx_responses: slice, pagination: null, total: String(all.length) };
  }

  return { fetch, calls, sortedOwners: sorted };
}

/**
 * A small staked chain for tests: liquid holders, delegators on a bonded and an unbonded validator, one unbonding
 * entry, and the two pool accounts holding exactly the staked coins plus `dust`. Returns the mock inputs and the
 * expected per-holder totals (liquid + bonded + unbonding), which is what a correct snapshot lists.
 */
export function stakedChainFixture({ encode, poolBonded, poolNotBonded, dust = 3n }) {
  const acct = (i) => encode(i);
  const liquid = [[acct(1), 1_000n], [acct(2), 250n], [acct(3), 7n]];
  const validators = [
    { operator: "valoper1", status: "BOND_STATUS_BONDED", delegations: [{ delegator: acct(1), amount: 400 }, { delegator: acct(4), amount: 600 }], unbonding: [{ delegator: acct(2), entries: [50, 25] }] },
    { operator: "valoper2", status: "BOND_STATUS_UNBONDED", delegations: [{ delegator: acct(4), amount: 90 }, { delegator: acct(5), amount: 10 }], unbonding: [] },
  ];
  const bondedTotal = 1_000n;
  const notBondedTotal = 100n + 75n;
  const owners = [...liquid.map(([address, amount]) => ({ address, amount })), { address: poolBonded, amount: bondedTotal + dust }, { address: poolNotBonded, amount: notBondedTotal + dust }];
  const expected = new Map([
    [acct(1), 1_400n],
    [acct(2), 250n + 75n],
    [acct(3), 7n],
    [acct(4), 690n],
    [acct(5), 10n],
    [poolBonded, dust],
    [poolNotBonded, dust],
  ]);
  return { owners, validators, expected, acct };
}
