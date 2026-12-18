import test from 'node:test';
import assert from 'node:assert/strict';
import { exact, normalize, route, search } from '../dist/registry.js';
import { datasets } from '../dist/datasets.js';

test('27 unique ACRA IDs and non-alphabetic routing', () => {
    assert.equal(new Set(Object.values(datasets)).size,27);
    assert.equal(route('  singtel'),'S');
    assert.equal(route('3M'),'Others');
});
test('empty and malformed UEN input cannot trigger network lookups',async () => {
    assert.deepEqual(await Array.fromAsync(search({queries:[],uens:['','bad']})),[]);
});
test('no exact UEN hit completes 27 partitions with four workers',async () => {
    let active=0,peak=0,count=0;
    async function* lookup() {
        peak=Math.max(peak,++active); count++;
        await new Promise(resolve=>setImmediate(resolve)); active--;
        yield [{uen:'00000000X'}];
    }
    assert.equal(await exact('00000000Z',undefined,lookup),undefined);
    assert.equal(count,27); assert.equal(peak,4);
});
test('first exact UEN aborts the three outstanding requests', async () => {
    let cancelled=0;
    async function* lookup(letter,uen,signal) {
        if(letter==='A') {yield [{uen}];return;}
        await new Promise(resolve=>signal.addEventListener('abort',()=>{cancelled++;resolve();},{once:true}));
    }
    assert.equal((await exact('197501215D',undefined,lookup)).uen,'197501215D');
    assert.equal(cancelled,3);
});
test('address removes placeholders and preserves leading zeros', () => {
    const r=normalize({entity_status_description:'Live Company',level_no:'01',unit_no:'07',postal_code:'012345',block:'na'},'S');
    assert.equal(r.address,'#01-07, Singapore 012345'); assert.equal(r.isLive,true);
});
test('explicit all-partition search covers all 27 before the cap, with at most three in flight',async () => {
    const calls=[]; let active=0,peak=0;
    async function* lookup(letter) {
        calls.push(letter); peak=Math.max(peak,++active);
        await new Promise(resolve=>setImmediate(resolve)); active--;
        yield [normalize({uen:'197501215D',entity_name:'SINGTEL INTERACTIVE PTE. LTD.'},letter)];
    }
    const rows=await Array.fromAsync(search({queries:['SINGTEL'],searchAllDatasets:true,maxItems:1},lookup));
    assert.equal(new Set(calls).size,27); assert.equal(calls[0],'S'); assert.equal(peak,3);
    assert.equal(rows.length,1); assert.equal(rows[0].sourceDatasetId,datasets.S);
});
test('name search filters unrelated hits and deduplicates across fallback partitions',async () => {
    const calls=[];
    async function* lookup(letter) {
        calls.push(letter);
        yield [normalize({uen:'00024700J',entity_name:'SINGAPORE TRADERS'},letter),
            normalize({uen:'197501215D',entity_name:'SINGTEL INTERACTIVE PTE. LTD.'},letter)];
    }
    const rows=await Array.fromAsync(search({queries:['SINGTEL INTERACTIVE'],maxItems:2},lookup));
    assert.equal(calls[0],'S'); assert.equal(calls.length,27); assert.equal(rows.length,1);
});
