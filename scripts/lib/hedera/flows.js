/**
 * Everything a script needs for Hedera exchange flows, behind one lazy door: scripts reach it only
 * through `(await loadChainAdapter("hedera")).flows()` (chainAdapters.test.js allows no other import
 * of lib/hedera, so a project without a Hedera chain never loads any of it).
 */
export { canonicalOwner, classifyHederaTx, FLOW_CLASSIFIER_VERSION } from "./flowClassify.js";
export { countRequests, dateOfStamp, FLOW_PAGE_SIZE, nanosOf, readPage, scanHederaFlows, UNPAIRED_COUNTERPARTY } from "./flowScan.js";
export { buildHederaTierDays, flowSetHash, hederaFlowAccounts, hederaFlowAsOf, hederaFlowChains, planFlowResume, resolveDayEnds, UNATTRIBUTED_TIER } from "./flowConfig.js";

// The vm-neutral names shared scripts call on a flow kit (scripts/lib/chainAdapters.js projectFlowKit); the Cosmos kit exports the same ones.
import { buildHederaTierDays as tierDays, hederaFlowAccounts as accountsOf, hederaFlowAsOf as asOf, hederaFlowChains as chainsOf } from "./flowConfig.js";
export const flowChains = chainsOf;
export const flowAccounts = (project) => accountsOf(project);
export const flowAsOf = asOf;
export const buildTierDays = tierDays;
export const FLOW_STORE_FILE = "hedera-flow-days.json";
export const FLOW_BASIS_KIND = "hedera";
