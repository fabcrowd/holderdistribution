/**
 * In-memory stand-in for a Cosmos SDK LCD, for tests only. Serves the endpoints the cosmos adapter reads:
 * blocks/latest, bank supply/by_denom and denom_owners (key paged, never count_total), staking validators,
 * delegations and unbonding_delegations. Like the public nodes it echoes the height it served in the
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
