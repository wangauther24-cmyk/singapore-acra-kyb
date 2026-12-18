import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetMessage, deliver, limit, request } from '../dist/runtime.js';

test('429, 503, 502 use increasing delays and then succeed', async () => {
    const codes = [429, 503, 502, 200], waits = [];
    const body = await request('https://example.invalid', undefined, false,
        async (_, init) => {
            assert.ok(init.signal && init.headers['User-Agent']);
            return new Response('[]', { status: codes.shift() });
        }, async ms => waits.push(ms));
    assert.deepEqual(body, []);
    assert.equal(waits.length, 3);
    assert.ok(waits[0] >= 600 && waits[1] >= 1200 && waits[2] >= 2400);
});
test('at most three retries and no retries for a 404', async () => {
    for (const [status, expected] of [[429,4],[500,4],[404,1]]) {
        let calls = 0;
        await assert.rejects(request('https://example.invalid', undefined, false, async () => {
            calls++;
            return new Response(null, {status});
        }, async () => {}), new RegExp(String(status)));
        assert.equal(calls, expected);
    }
});
test('abort cancels before another attempt', async () => {
    const ctrl = new AbortController();
    let calls = 0;
    await assert.rejects(request('https://example.invalid', ctrl.signal, false, async () => {
        calls++; ctrl.abort(); throw Error();
    }), {name:'AbortError'});
    assert.equal(calls,1);
});
test('zero or oversized maxItems rejected', () => {
    for (const v of [0, -1, 1.1, '3', 301]) assert.throws(() => limit(v, 10, 300));
});
async function checkBudget(available, stopOn, charged = 1) {
    const events = [], rows = [], read = [];
    async function* stream() { for (const id of ['A','A','B','C']) { read.push(id); yield {id}; } }
    const status = await deliver(stream(), 'result', 'id', {
        remaining: () => available,
        charge: async (name,key) => {
            events.push([name,key]);
            return { chargedCount: key === stopOn ? charged : 1, eventChargeLimitReached: key === stopOn };
        },
        push: async row => rows.push(row.id), status: async message => message,
    });
    return {status,events,rows,read};
}
test('zero budget never requests data or a charge', async () => {
    assert.deepEqual(await checkBudget(0), {status:budgetMessage,events:[],rows:[],read:[]});
});
test('start limit stops before reading any rows', async () => {
    const run = await checkBudget(1,'start');
    assert.deepEqual(run.read, []);
    assert.equal(run.status,budgetMessage);
});
test('final paid record retained, duplicate skipped, generator closed', async () => {
    const run = await checkBudget(2,'B');
    assert.deepEqual(run.events,[['actor-start','start'],['result','A'],['result','B']]);
    assert.deepEqual(run.rows,['A','B']);
    assert.deepEqual(run.read,['A','A','B']);
    assert.equal(run.status,budgetMessage);
});
test('unpaid item never emitted', async () => {
    const run = await checkBudget(1,'A',0);
    assert.deepEqual(run.rows,[]);
    assert.equal(run.status,budgetMessage);
});
