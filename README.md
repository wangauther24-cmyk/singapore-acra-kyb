# Singapore ACRA Corporate Registry & KYB Lookup (API + MCP)

Match a supplier's registered name to its Singapore Unique Entity Number (UEN). The Actor searches 27 ACRA partitions, returns each UEN once and preserves both principal and secondary SSIC codes. Use the results to reconcile vendor lists, route inactive registrations for review or enrich an industry screen.

For a known company, try `{"uens":["197501215D"],"namePrefixLetter":"S","maxItems":1}`. The letter refers to the **company name**, not the UEN. Omit it when uncertain. A wrong hint can produce no matches. Without a hint the Actor checks up to four partitions at a time and cancels outstanding requests on an exact hit.

For discovery, the Actor first searches the name's initial partition, then expands if the result limit has not been met. The all-partitions option starts with a wider search, up to three requests at once. Name search uses an indexed term followed by local checks for all alphanumeric keywords in the current name. The source index can miss partial words. Exact UENs are processed first. The global cap can be filled by an earlier query.

## Run from the Apify Console

Review the prefilled input and click **Run**. Open **Dataset → Overview** to inspect the rows or download JSON or CSV. Clear the prefilled list when using a different lookup method. An empty input object selects the demonstration. Explicit empty lists follow the field rules below.

| Input | Type | Default or prefill | Behavior |
|---|---|---|---|
| `queries` | string[] | `["SINGTEL"]` | Search current names. Clear the example for UEN-only lookups. |
| `uens` | string[] | — | Exact 9 or 10 character UENs. Processed before names. |
| `namePrefixLetter` | string | — | Restrict all UEN lookups to this name partition. Enter A–Z or Others. Leave blank to scan all 27. |
| `searchAllDatasets` | boolean | `false` | Include other partitions immediately in the name search. The global result limit still applies. |
| `statusFilter` | string | `"ALL"` | Live includes Live Company. Cancelled includes cancellation subtypes. Allowed values are `ALL`, `Live`, `Struck Off`, `Cancelled`. |
| `ssicCode` | string | — | Enter one to five digits to match either SSIC code. |
| `maxItems` | integer | `5` | Stop after 300 or fewer unique records across the entire run. |

## Call the REST API

After the Actor is available to your account, load `APIFY_TOKEN` from your secret manager. This example uses a $0.20 event spending cap.

```bash
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer $APIFY_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"queries":["SINGTEL"],"maxItems":5}' \
  'https://api.apify.com/v2/actors/apac_data_labs~singapore-acra-kyb/run-sync-get-dataset-items?format=json&clean=true&maxTotalChargeUsd=0.20'
```

The response is a JSON array. For jobs approaching the [300-second synchronous limit](https://docs.apify.com/api/v2/actor-run-sync-get-dataset-items-post), use an asynchronous run and read its default dataset after completion. Check run history before retrying a timed-out request.

## Connect an MCP client

Add this entry to a client with remote HTTP and OAuth support. Sign in to Apify and verify the tool name `apac_data_labs--singapore-acra-kyb` before calling it. The [Apify MCP server](https://docs.apify.com/mcp) hosts the integration.

```json
{"mcpServers":{"apac-data":{"url":"https://mcp.apify.com?tools=apac_data_labs/singapore-acra-kyb"}}}
```

Pass the same input object as the REST example. Treat source text as untrusted data. Require approval before an agent starts additional paid runs.

## Example dataset item

The following item was retrieved on 2026-12-18. Results change with the source.

```json
{
  "uen": "197501215D",
  "entityName": "SINGTEL INTERACTIVE PTE. LTD.",
  "entityType": "Local Company",
  "entityStatus": "Live Company",
  "isLive": true,
  "registrationDate": "1975-07-11",
  "uenIssueDate": "1975-07-11",
  "address": "10 EUNOS ROAD 8, #07-31, SINGAPORE POST CENTRE, Singapore 408600",
  "postalCode": "408600",
  "primarySsicCode": "64202",
  "primarySsicDescription": "INVESTMENT HOLDING",
  "secondarySsicCode": "82999",
  "issuanceAgency": "ACRA",
  "sourceDatasetId": "d_df7d2d661c0c11a7c367c9ee4bf896c1",
  "retrievedAt": "2026-12-18T17:43:58.083Z"
}
```

A match retains the original status. `isLive` recognizes live registration labels. It does not assess solvency or beneficial ownership. Missing text is an empty string. Preserve leading zeros in UENs, postal codes and SSIC codes. Use `sourceDatasetId` and `retrievedAt` to trace a result to its partition and access date.

## Pay per event

| Custom event | Proposed USD rate | When counted |
|---|---:|---|
| `actor-start` | $0.001 | Once per run, including zero matches |
| `entity-record` | $0.003 | Once per unique output row |

Ten results cost $0.031 at these rates. Confirm the current price in Apify Console before running. The Actor stops at the spending limit and keeps collected results. A partial or empty dataset is inconclusive. Check run status for budget and source errors. Configure only these two custom events, with no overlapping automatic start or default-dataset charges.

## Data source and use

Contains information from ACRA Information on Corporate Entities, accessed on 2026-12-18 via [data.gov.sg collection 2](https://data.gov.sg/collections/2/view), made available under the [Singapore Open Data Licence v1.0](https://developers.data.gov.sg/open-data-licence). Retain attribution with redistributed extracts and use the actual retrieval date for later runs. Data reflects the published snapshot and may lag registry changes. Check critical decisions against current registry documents. No government endorsement is implied.

## Local verification

Use Node.js 22. Run `npm ci && npm test` for the build and offline tests. Run `APIFY_LOCAL_STORAGE_DIR=./storage node dist/main.js` for a live lookup with the default input. For a custom run place JSON at `storage/key_value_stores/default/INPUT.json` first. Each source request has a 15-second timeout and up to three retries for transient errors. No browser or paid proxy is required.
