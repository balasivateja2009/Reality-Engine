# Reality Debugger 10.7-review.1

## Run the review build

Extract the source archive. From the extracted reality-debugger directory, run the following with Node.js 24 or later. The build and local server use Node built-ins.

```sh
node tools/build.mjs
node tools/review-server.mjs
```

Open the loopback URL printed by the second command. Its temporary pairing code opens the shared review workspace. The local server uses an in-memory SQLite database. Closing the server discards its projects and evidence. Download reports you want to keep. Local analysis and manual structured replies require no API credentials.

## Review deployment

The ready-to-upload module is `dist/reality-debugger-review.mjs`. For an optional hosted review, create a separately named Cloudflare Worker and a new D1 database, bind the database as `DB`, and set a new random secret `RDBG_WORKSPACE_CODE` of 32–256 characters. Install the module as the Worker's module entry point. Open its HTTPS address and enter the review code. First pairing initializes the schema. No production route, database ID or secret is supplied.

The D1 schema and existing report envelope remain compatible with 10.6. No manual migration is required for this checkpoint. New reports may contain versioned dependency records. Previously saved reports remain historical and are not recomputed on read.

Optional cloud inference requires `RDBG_ENABLE_AUTHORIZED_CLOUD=1`, a provider API-key secret, and a configured model such as `RDBG_ANTHROPIC_MODEL`. Provider keys and optional vision flags are listed in `src/worker/providers.js`. Leave these unset for offline review. The optional browser-model mode requires network access to obtain its pinned runtime and model resources.

## Reproduce checks

```sh
npm test
node tests/legacy-compare.mjs "/path/to/exact-10.6-worker.txt"
```

The optional end-to-end script is `python tests/browser_smoke.py`. It requires Python Playwright and a working Chromium executable. Set `CHROMIUM_PATH` to select one. See DEVELOPMENT_STATE.md for its execution status.

Edit files under src, models and vendor. The build manifest defines route assembly and load order. Rebuild dist after editing. ENGINEERING_REPORT.md contains the audit and DEVELOPMENT_STATE.md records the continuation point.
