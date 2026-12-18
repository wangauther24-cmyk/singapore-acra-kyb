import { run } from './runtime.js';
import { search } from './registry.js';
await run({ queries: ['SINGTEL'], maxItems: 5 }, search, 'entity-record', 'uen');
