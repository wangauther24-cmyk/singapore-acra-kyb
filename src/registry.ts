import { datasets } from './datasets.js';
import { list, limit, request, type Input } from './runtime.js';

type Raw = Record<string, string>;
const letters = Object.keys(datasets);
const clean = (s?: string) => !s || /^(na|n\/a|null|-)$/i.test(s.trim()) ? '' : s.trim();
const tokens = (s: string) => s.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
export const route = (s: string) => /^[a-z]/i.test(s.trim()) ? s.trim()[0].toUpperCase() : 'Others';

export function normalize(r: Raw, letter: string) {
    const field = (name: string) => clean(r[name]);
    const floor = field('level_no'), unit = field('unit_no'), postalCode = field('postal_code');
    const address = [
        [field('block'), field('street_name')].filter(Boolean).join(' '),
        floor || unit ? '#' + [floor, unit].filter(Boolean).join('-') : '',
        field('building_name'), field('other_address_line1'), field('other_address_line2'),
        postalCode ? 'Singapore ' + postalCode : '',
    ].filter(Boolean).join(', ');
    const entityStatus = field('entity_status_description');
    return {
        uen: field('uen').toUpperCase(), entityName: field('entity_name'), entityType: field('entity_type_description'),
        entityStatus, isLive: /^live\b/i.test(entityStatus), registrationDate: field('registration_incorporation_date'),
        uenIssueDate: field('uen_issue_date'), address, postalCode, primarySsicCode: field('primary_ssic_code'),
        primarySsicDescription: field('primary_ssic_description'), secondarySsicCode: field('secondary_ssic_code'),
        issuanceAgency: field('issuance_agency_id'), sourceDatasetId: datasets[letter], retrievedAt: new Date().toISOString(),
    };
}

async function* pages(letter: string, query: string, signal: AbortSignal) {
    for (let offset = 0; ; ) {
        const params = new URLSearchParams({ resource_id: datasets[letter], q: query, limit: '100', offset: String(offset) });
        const data = await request('https://data.gov.sg/api/action/datastore_search?' + params, signal) as {
            success: boolean; result: { records: Raw[]; total: number };
        };
        if (!data?.success || !Array.isArray(data.result?.records)) throw Error('Invalid ACRA response.');
        const { records, total } = data.result;
        yield records.map(row => normalize(row, letter));
        offset += records.length;
        if (!records.length || offset >= Number(total) || (!total && records.length < 100)) return;
    }
}

// A successful lookup cancels every in-flight fetch, including pending retry timers.
export async function exact(uen: string, prefix?: string, lookup = pages) {
    const pending = prefix ? [prefix] : [...letters];
    const stop = new AbortController();
    let match: ReturnType<typeof normalize> | undefined;
    let failure: unknown;
    async function worker() {
        while (!stop.signal.aborted && pending.length) {
            const letter = pending.shift()!;
            try {
                for await (const batch of lookup(letter, uen, stop.signal)) {
                    const row = batch.find(r => r.uen === uen);
                    if (row && !match) { match = row; stop.abort(); return; }
                }
            } catch (error) { if (!stop.signal.aborted) failure = error; }
        }
    }
    await Promise.all(Array.from({ length: 4 }, worker));
    if (!match && failure) throw failure;
    return match;
}

export async function* search(input: Input, lookup = pages) {
    const max = limit(input.maxItems, 5, 300);
    const uens = list(input.uens).map(v => v.toUpperCase());
    const queries = list(input.queries).map(v => v.toUpperCase());
    const prefix = String(input.namePrefixLetter ?? '').trim().toUpperCase().replace(/^OTHERS$/, 'Others');
    if (prefix && !letters.includes(prefix)) throw Error('Use A-Z or Others for namePrefixLetter.');
    const status = String(input.statusFilter ?? 'ALL').trim().toLowerCase();
    const ssic = String(input.ssicCode ?? '').trim();
    if (ssic && !/^\d{1,5}$/.test(ssic)) throw Error('SSIC requires 1–5 digits.');
    const seen = new Set<string>();
    const accept = (row: ReturnType<typeof normalize>) => {
        if (!row.uen || !row.entityName || seen.has(row.uen)) return false;
        if (status !== 'all' && !(status === 'live' ? row.isLive : row.entityStatus.toLowerCase().startsWith(status))) return false;
        if (ssic && ![row.primarySsicCode, row.secondarySsicCode].some(code => code.startsWith(ssic))) return false;
        seen.add(row.uen);
        return true;
    };
    for (const uen of new Set(uens)) {
        if (!/^[A-Z0-9]{9,10}$/.test(uen)) continue;
        const row = await exact(uen, prefix || undefined, lookup);
        if (row && accept(row)) yield row;
        if (seen.size >= max) return;
    }
    for (const query of new Set(queries)) {
        const words = tokens(query);
        if (!words.length) continue;
        // q searches across all columns with OR semantics. Select one distinctive
        // term and enforce all requested words against the current name locally.
        const term = [...words].sort((a, b) => b.length - a.length)
            .find(w => !['SINGAPORE', 'LIMITED', 'PRIVATE', 'PTE', 'LTD'].includes(w)) ?? words[0]!;
        const first = route(query);
        const remaining = letters.filter(letter => letter !== first);
        const controller = new AbortController();
        const matches = (row: ReturnType<typeof normalize>) =>
            words.every(word => row.entityName.toUpperCase().includes(word)) && accept(row);
        try {
            if (!input.searchAllDatasets) {
                for await (const batch of lookup(first, term, controller.signal)) {
                    for (const row of batch) {
                        if (matches(row)) yield row;
                        if (seen.size >= max) return;
                    }
                }
            } else remaining.unshift(first);
            const streams = remaining.map(letter => lookup(letter, term, controller.signal));
            // In explicit all-partitions mode finish the first sweep before
            // selecting rows, so an abundant first letter cannot mask the rest.
            let sweep = input.searchAllDatasets === true;
            while (streams.length) {
                const width = sweep ? streams.length : Math.min(3, streams.length);
                const batches: ReturnType<typeof normalize>[][] = [];
                for (let i = 0; i < width; i += 3) {
                    const group = streams.splice(0, Math.min(3, width - i));
                    const chunks = await Promise.all(group.map(stream => stream.next()));
                    for (const [index, chunk] of chunks.entries()) {
                        if (chunk.done) continue;
                        streams.push(group[index]);
                        batches.push(chunk.value);
                    }
                }
                sweep = false;
                const longest = Math.max(0, ...batches.map(batch => batch.length));
                for (let index = 0; index < longest; index++) {
                    for (const batch of batches) {
                        const row = batch[index];
                        if (row && matches(row)) yield row;
                        if (seen.size >= max) return;
                    }
                }
            }
        } finally { controller.abort(); }
    }
}
