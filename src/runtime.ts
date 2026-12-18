import { Actor, log } from 'apify';
import { setTimeout as delay } from 'node:timers/promises';

export type Input = Record<string, unknown>;
export type Row = Record<string, unknown>;
export function list(value: unknown): string[] {
    if (value == null) return [];
    if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) throw Error('Expected a list of strings.');
    return [...new Set(value.map(v => v.trim()).filter(Boolean))];
}
export function limit(value: unknown, fallback: number, max: number) {
    if (value === undefined) return fallback;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max)
        throw Error(`maxItems must be an integer from 1 to ${max}.`);
    return value;
}
export function dateISO(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

class HttpError extends Error {
    constructor(readonly status: number, readonly retryAfter: string | null) { super(`HTTP ${status}`); }
}
export async function request(url: string, signal?: AbortSignal, emptyArray = false,
    send = fetch, sleep = (ms: number) => delay(ms, undefined, { signal })): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        const timeout = AbortSignal.timeout(15_000);
        try {
            const response = await send(url, {
                signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
                headers: { 'User-Agent': 'APAC-Data-Labs/1.0 (Apify public data lookup)', Accept: 'application/json' },
            });
            if (!response.ok) {
                await response.body?.cancel();
                throw new HttpError(response.status, response.headers.get('retry-after'));
            }
            const body = (await response.text()).trim();
            return !body && emptyArray ? [] : JSON.parse(body);
        } catch (error) {
            signal?.throwIfAborted();
            const http = error instanceof HttpError ? error : null;
            if (attempt >= 3 || (http && http.status !== 429 && http.status < 500)) throw error;
            const hint = http?.retryAfter;
            const retryMs = hint && /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint ?? '') - Date.now();
            const wait = Math.max(600 * 2 ** attempt + Math.floor(Math.random() * 200), retryMs || 0);
            if (wait > 60_000) throw error;
            log.warning(`${new URL(url).hostname} retry ${attempt + 1}/3 after ${wait} ms`);
            await sleep(wait);
        }
    }
}

export const budgetMessage = 'Max spending limit reached; returning collected results.';
type Billing = {
    remaining: (name: string) => number;
    charge: (name: string, key: string) => Promise<{ chargedCount: number; eventChargeLimitReached: boolean }>;
    push: (row: Row) => Promise<unknown>;
    status: (message: string) => Promise<unknown>;
};
export async function deliver(rows: AsyncIterable<Row>, event: string, id: string, io: Billing) {
    let count = 0;
    const debit = async (name: string, key: string) => {
        if (io.remaining(name) < 1) return { chargedCount: 0, eventChargeLimitReached: true };
        return io.charge(name, key);
    };
    const start = await debit('actor-start', 'start');
    if (start.eventChargeLimitReached || !start.chargedCount || io.remaining(event) < 1)
        return io.status(budgetMessage);
    const seen = new Set<string>();
    for await (const row of rows) {
        const key = String(row[id] ?? '');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const chargeRes = await debit(event, key);
        // The final affordable item can be charged AND exhaust the event limit.
        if (chargeRes.chargedCount === 1) {
            await io.push(row);
            count++;
        }
        if (chargeRes.eventChargeLimitReached || !chargeRes.chargedCount || io.remaining(event) < 1)
            return io.status(budgetMessage);
    }
    return io.status(count ? `Returned ${count} unique records.` : 'No matching records. Check identifiers, filters or date range.');
}

export async function run(defaults: Input, search: (input: Input) => AsyncIterable<Row>, event: string, id: string) {
    if (process.env.APIFY_LOCAL_STORAGE_DIR) process.env.CRAWLEE_STORAGE_DIR = process.env.APIFY_LOCAL_STORAGE_DIR;
    await Actor.main(async () => {
        const input = await Actor.getInput<Input>();
        const manager = Actor.getChargingManager();
        const pricing = manager.getPricingInfo();
        const ppe = pricing.isPayPerEvent;
        if (ppe && (!('actor-start' in pricing.perEventPrices) || !(event in pricing.perEventPrices)
            || 'apify-actor-start' in pricing.perEventPrices || 'apify-default-dataset-item' in pricing.perEventPrices))
            throw Error('Configure only the two custom PPE events documented in README before running.');
        const hasSelector = input != null && ('queries' in input || 'uens' in input);
        const effectiveInput = input == null || Object.keys(input).length === 0
            ? defaults
            : (hasSelector ? input : { ...defaults, ...input });
        await deliver(search(effectiveInput), event, id, {
            remaining: name => ppe ? manager.calculateMaxEventChargeCountWithinLimit(name) : Infinity,
            charge: async (eventName, idempotencyKey) => {
                if (!ppe) return { chargedCount: 1, eventChargeLimitReached: false };
                const chargeRes = await Actor.charge({ eventName, idempotencyKey: `${Actor.getEnv().actorRunId}-${eventName}-${idempotencyKey}` });
                return chargeRes;
            },
            push: row => Actor.pushData(row),
            status: async message => { log.info(message); if (Actor.isAtHome()) await Actor.setStatusMessage(message); },
        });
    });
}
