# Night Watch

The real-time rule engine of Byte City Bank, built for **BYTE CITY AI Hackathon, RUET CSE Fest 2K27, Mission 01**.

One HTTP service plays many simulated banking nights at once. It puts each night's events back in order, keeps every
balance right, compiles fraud rules that arrive as spoken English, and answers each event with the one correct decision.

| | |
|---|---|
| Live URL | _add your URL_ |
| Endpoints | `GET /health`, `POST /decide` |
| Team | _add team name and members_ |

## Run it

Needs Node.js 20 or newer. There is nothing to install.

```bash
npm start                    # listens on $PORT, default 8080
npm test                     # unit, rule-language and HTTP tests
npm run replay               # plays Night 0 against http://localhost:8080
node scripts/replay.js https://your-url test/fixtures/night_0.json 20   # 20 nights at once
node scripts/fuzz-rules.mjs 5000    # random nested rules: say them, read them back, compare
```

With Docker: `docker build -t night-watch . && docker run -p 8080:8080 night-watch`.

Run **one instance** only: a night lives in the memory of one process. Settings are optional, see `.env.example`.

## How it works

```
POST /decide ─► validate.js ─► session.js ─► night.js ─► response
                400 errors      order, gaps,   ledger and pipeline
                                duplicates        │         │
                                              facts.js   rules/evaluate.js
                                                             ▲
            SESSION_START / RULES_UPDATE ─► rules/compile.js ┘
                                            normalize ► outcome ► structure ► leaves
```

**Order and delivery** (`src/session.js`). Every `seq` gets one slot. An event that is early waits, with its request left
open, until its turn comes. If the gap before it lasts `gap_timeout_ms`, the missing events are given up and answered with
`STALE_SEQ` if they ever arrive. A duplicate shares the slot's stored answer, so it is byte for byte the first one.
Events of a night are processed one at a time on Node's single thread, so a rush of requests cannot overdraw an account.

**Money** (`src/night.js`). The seven pipeline steps of the statement, plus holds, hourly analyst capacity, verdicts and
freezes.

**Facts** (`src/facts.js`). The keyword table written as data: what is measured, over which events, sharing which key, in
which window. Features are computed from the night's full history, so a rule that arrives mid-night sees everything before it.

**Spoken rules** (`src/rules/`). A hand-written parser, no model call needed:

1. `normalize.js` turns free wording into tokens, e.g. "60 minutes ago or less" becomes `‹c:lte:60:min› ago`. After this, the
   only "and", "or" and commas left are structure.
2. `outcome.js` finds the decision, reason, freeze and stop, wherever they are said, and cuts them out.
3. `parse.js` rebuilds the `all` / `any` / `not` tree.
4. `leaves.js` links each phrase to one keyword. A count over a window the table does not have becomes a missing fact.

The parser also reports whether it could place every phrase. If `LLM_API_KEY` is set, only the texts it is unsure about go to
a language model, whose answer must pass a schema check. Without a key the parser's own reading is used.

### A choice the statement leaves open

When several rules match, the strictest decision wins (`DECLINE` > `HOLD` > `APPROVE`), and `reason_codes` lists the distinct
reasons of the matched rules in evaluation order.

## Tests

`test/corpus*.js` holds more than 200 spoken rules with their exact meaning. `test/service.test.js` covers the HTTP contract:
Night 0, shuffled and lost events, duplicates, a 30-request rush, holds and verdicts, freezes and every error code.

## Stack and credits

- Node.js, standard library only. No third-party packages.
- AI coding assistant: Claude Code (Claude Opus 5.5) by Anthropic, used for design, code, tests and documentation.
