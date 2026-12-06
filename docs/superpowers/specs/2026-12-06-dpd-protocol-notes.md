# DPD Blazor Server protocol notes (Task 16 spike)

Recorded 2026-12-06 against https://dpd.hbo-ict.org. DPD runs a .NET 8+
"Blazor Web App": `blazor.web.js`, interactive server components prerendered into
static pages. The flow works without a browser. Plain `fetch` plus Bun's
`WebSocket` (with `Cookie`, `Origin` and `User-Agent` headers) got through
Cloudflare, and neither the negotiate call nor the WebSocket upgrade was
challenged.

Code: `server/lib/dpd/` (Task 17: `index.ts` exports the client; `circuit.ts` drives the
circuit; `msgpack-hub.ts`, `render-batch.ts`, `dom.ts`, `parse.ts`, `login.ts`, `link.ts`,
`http.ts`). `scripts/dpd/record.ts` re-records a session through `fetchDpdResults`.
Fixtures: `tests/fixtures/dpd/public-session.json` (login page, no login),
`tests/fixtures/dpd/session.json` (Silke's authenticated session, redacted),
`tests/fixtures/dpd/session-dom.html` (the decoded final DOM of that session).
Tests replay both recordings: `tests/dpd-protocol.test.ts`.

## Pages

- `GET /` without a session: `302` to `/auth/login?ReturnUrl=%2F`.
- `GET /auth/login?ReturnUrl=%2F` is **itself an interactive server component**
  (one `<!--Blazor:{"type":"server",...}-->` marker plus
  `<!--Blazor-Server-Component-State:…-->`). It sets an
  `.AspNetCore.Antiforgery.*` cookie.
- `GET /` with `ap-auth`: one server marker around "Overzicht resultaten" with a
  spinner ("Initializing..."). The data arrives only over the circuit.
- Marker JSON: `{type:"server", prerenderId, key:{locationHash, formattedComponentKey}, sequence, descriptor}`.
  The end marker is `<!--Blazor:{"prerenderId":"…"}-->`.
- `GET /auth/logout` gives a `302`.

## Connection and handshake

1. `POST /_blazor/negotiate?negotiateVersion=1`, sending the cookies,
   `X-Requested-With: XMLHttpRequest` and a normal UA. The JSON reply has
   `connectionToken`, and `availableTransports` includes `WebSockets`.
2. `wss://dpd.hbo-ict.org/_blazor?id=<connectionToken>`, sending `Cookie`,
   `Origin: https://dpd.hbo-ict.org` and `User-Agent`.
3. Client sends the text `{"protocol":"blazorpack","version":1}\x1e`. The server
   replies `{}\x1e`.
4. From then on every WebSocket message is binary. It holds one or more frames,
   each `varint(len) + MessagePack array`. The varint is 7-bit groups,
   low group first, with the high bit meaning "more".

Hub message shapes (SignalR MessagePack protocol):

| type | shape |
|---|---|
| 1 Invocation | `[1, {}, invocationId \| null, target, args[], streamIds[]]` |
| 3 Completion | `[3, {}, invocationId, resultKind (1 error, 2 void, 3 result), result?]` |
| 6 Ping | `[6]`. Server and client both ping about every 15 s; the client pings every 10 s. |
| 7 Close | `[7, error \| null, allowReconnect]` |

## Circuit start (blazor.web.js behaviour, reproduced)

```
→ Invocation id "0"  StartCircuit(baseUri "https://dpd.hbo-ict.org/", pageUri, "[]", persistedState)
← JS.BeginInvokeJS   [2, "Blazor._internal.attachWebRendererInterop", "[1,{\"__dotNetObject\":1},{},{}]", 3, 0]
→ EndInvokeJSFromDotNet(2, true, "[2,true,null]")
← Completion "0" → circuit id string (secret; redacted in fixtures)
→ UpdateRootComponents(
     '{"batchId":1,"operations":[{"type":"add","ssrComponentId":1,"marker":{…page marker…,"uniqueId":0}}]}',
     persistedState)
← JS.AttachComponent [0, "1"]        root component id 0 attaches to ssrComponentId "1"
← JS.RenderBatch    [2, <bytes>]     batch ids start at 2
→ OnRenderCompleted(2, null)
← JS.EndUpdateRootComponents [1]
```

- The component records argument of `StartCircuit` is `"[]"`. In a Blazor Web App
  the descriptors go in the first `UpdateRootComponents` instead.
- The persisted state (the base64 of `Blazor-Server-Component-State`) is sent
  twice: as `StartCircuit` arg 4 and as `UpdateRootComponents` arg 2. Later
  `UpdateRootComponents` calls would send `""`; we only ever send one.
- `marker` is the page's marker JSON plus `uniqueId`.
- `pageUri` must be the page the markers came from: `/` or the login URL.

## JS interop the server calls

`JS.BeginInvokeJS` args: `[asyncHandle, identifier, argsJson, resultType, targetInstanceId]`.
Reply with `EndInvokeJSFromDotNet(asyncHandle, true, JSON.stringify([asyncHandle, true, null]))`.
Seen:

- `Blazor._internal.attachWebRendererInterop`: `[rendererId 1, {__dotNetObject: 1}, {}, {}]`.
  **Keep `__dotNetObject`**, because events go through it (see below).
- `initializePopovers` (args `null`): after every render of the results table.

Other server → client targets: `JS.AttachComponent`, `JS.RenderBatch`,
`JS.EndUpdateRootComponents`, and `JS.EndInvokeDotNet` (reply to our event calls).

## Ack sequence

Every `JS.RenderBatch [batchId, bytes]` gets `OnRenderCompleted(batchId, null)`,
in order. On a decode failure the client sends `OnRenderCompleted(batchId, "<error>")`.
That mirrors blazor.web.js, and the server then ends the circuit.

## RenderBatch format (verified on real data)

Little-endian. The last 20 bytes hold five int32 offsets: updatedComponents,
referenceFrames, disposedComponentIds, disposedEventHandlerIds, stringTable.

- **updatedComponents:** `count` and then `count` int32 positions of diffs. Each diff
  is `componentId, editCount`, then 16-byte edits
  `(type, siblingIndex, referenceFrameIndex|moveToSiblingIndex, removedAttributeName string index)`.
- **referenceFrames:** `count`, then 20-byte frames `(type, 16 bytes)`:
  - element: `subtreeLength`, `name` string index;
  - text and markup: string index;
  - attribute: `name` string index, `value` string index, uint64 event handler id;
  - component: `subtreeLength`, `componentId`;
  - region: `subtreeLength`;
  - elementReferenceCapture: string index.
- **disposedComponentIds:** `count`, int32 ids. **disposedEventHandlerIds:** `count`, uint64 ids.
- **strings:** each is a .NET `BinaryWriter` string (7-bit length, UTF-8). The
  string table is int32 positions with no count. Index `-1` means null.
- Edit types: 1 prepend, 2 remove, 3 setAttribute, 4 removeAttribute, 5 updateText,
  6 stepIn, 7 stepOut, 8 updateMarkup, 9 permutationListEntry, 10 permutationListEnd.
- Frame types: 1 element, 2 text, 3 attribute, 4 component, 5 region,
  6 elementReferenceCapture, 8 markup, 10 namedEvent.

The edits are applied to a logical DOM, as in `BrowserRenderer`:

- Component and markup frames each become one logical container child.
- Regions flatten into their parent.
- An attribute with a non-zero handler id becomes `handlers[name minus "on"]`.

DPD renders static HTML (for example the `<thead>` cells) as markup frames;
`dom.ts` parses those into child nodes.

## Event dispatch (the shape that worked)

There is **no `DispatchBrowserEvent` hub method** in this Blazor version.
blazor.web.js dispatches events through the renderer interop object:

```
→ BeginInvokeDotNetFromJS(callId "1", assemblyName null, "DispatchEventAsync",
     dotNetObjectId (from attachWebRendererInterop), argsJson)
argsJson = JSON.stringify([
  { eventHandlerId, eventName: "change", eventFieldInfo: { componentId: <rendering component>, fieldValue: "21" } },
  { value: "21" }
])
← render batches (+ initializePopovers) …
← JS.EndInvokeDotNet ["1", true]                       on success
```

- For `click` the descriptor has `eventFieldInfo: null` and these args:
  `{type:"click", detail:1, screenX…pageY:0, movementX:0, movementY:0, button:0, buttons:0, ctrlKey…metaKey:false}`.
- **The event-args readers reject unknown properties.** The first attempt sent
  `{type:"change", value:"21"}` and got
  `JS.EndInvokeDotNet ["1", false, "There was an exception invoking 'DispatchEventAsync'…"]`.
  For `change`, send exactly `{value}`.
- `componentId` in `eventFieldInfo` is the id of the component whose diff
  created the element (`DomNode.owner`).

## The authenticated flow as recorded (spec §8 steps 2–9)

1. `GET /` with only `ap-auth` → 200, one server marker plus state.
2. Circuit start as above. The first three render batches (ids 2–4) show the
   header (the student's name and number, redacted in the fixture) and the
   semester `<select class="form-select">`, `change` handler id 1. The select
   has options `0` "-- Kies een semester --" and `21` "Basisconcepten 1 26-27
   Zwolle (2026 - 2027, semester 1)". No table yet.
3. `change` → `"21"` renders the table:
   - `<thead>`: "Datapunten / Leerdoelen", Analyseren, Adviseren, Ontwerpen,
     Realiseren, Manage & Control;
   - one `<tr style="cursor:pointer">` per Kennismeting with a `click` handler on
     the `<tr>`. Its first cell reads `►` / `▼` + `<strong>Kennismeting N</strong>`,
     and its cells `x (y)` have a background colour;
   - below that, the datapunt rows: "Persoonlijk leiderschap - DP0.1 …", not
     Kennismeting data.
4. `click` on each `► Kennismeting N` row (4 rows) adds the `↳ Subject` rows
   under it (11 in total) and flips the arrow to `▼`. Clicking a `▼` row would
   collapse it again, so only `►` rows are clicked.
5. The socket closes, then `GET /auth/logout` → 302.

KM4 → `↳ Gebruikersinteractie` → Analyseren reads `6 (9)`, as Task 17 expects.

## What was validated where

| Check | Public login page | Authenticated session |
|---|---|---|
| negotiate + WebSocket through Cloudflare | yes | yes |
| blazorpack handshake | yes | yes |
| StartCircuit + UpdateRootComponents | yes | yes |
| interop replies (attachWebRendererInterop, initializePopovers) | yes | yes |
| RenderBatch decode + ack | yes (1 batch, 3.3 kB) | yes (13 batches) |
| decoded DOM matches prerendered HTML | yes (`<h1>Datapuntendashboard`, `input#email` with `name="Model.Email"`) | yes (all 40 table rows equal the browser-rendered `km.html`) |
| event dispatch | sent, but with the bad `{type, value}` args, so it failed | **yes**: `change` on the select, `click` on 4 rows |
| clean close, logout | close yes | close + logout 302 |

The login form was never POSTed and no email was requested. In total there were
13 requests to DPD:

- 3 initial fetches (`/`, the login page, `blazor.web.js`);
- 3 for the public run;
- 3 for a first authenticated run, which hit the `change` args error;
- 4 for the final run (page, negotiate, WebSocket, logout).

## Requesting a login link (fixed after release)

The login form lives in an interactive server component. A plain form POST
(`_handler=LoginForm`, antiforgery token, `Model.Email`) didn't error but no
mail ever arrived (v1.3.0, reported by Silke). A browser submits it over the circuit:

1. GET `/auth/login?ReturnUrl=%2F` (sets the antiforgery cookie), start its circuit.
2. `change` on `input[name="Model.Email"]` with `{value}` and `eventFieldInfo`.
3. `submit` on the `<form>` with blank args `{}`.
4. DPD renders `div.alert.alert-success`: "Als het adres bij ons bekend is,
   sturen we een inloglink." The same text appears for unknown addresses.

`tests/fixtures/dpd/login-session.json` records this flow with the reserved
address `noreply@example.com` (`record.ts --login-email`), redacted as below.

## Kennismetingen not taken

DPD greys out a Kennismeting the student didn't take: every total cell of
its row has `background-color:lightgrey` (its subject rows have no colour),
and the cells read `0 (n)`. The parser reports this as `missed`.

## Redaction of the fixtures

The fixtures contain no cookies and no connection token (the WebSocket URL is
not recorded). After re-encoding, these values read `"REDACTED"`:

- the `StartCircuit` state;
- the `UpdateRootComponents` descriptors and state;
- the circuit id.

Inside render-batch bytes, the antiforgery token (public page) and the
student's name and number (authenticated page) were replaced by placeholders
of the same length (`REDACTED____…`, `Student X (0000000)`). That keeps every
offset valid. The scores are unchanged.

## Notes for Task 17

- The results table is in the DOM only after the semester `change`. Wait for a
  `<table>` and then for the batches to go quiet; there is no completion signal
  other than `JS.EndInvokeDotNet` for our call.
- Task 17's interface mentions `DispatchBrowserEvent`; use
  `BeginInvokeDotNetFromJS … DispatchEventAsync` (above).
- KM rows: the first `<td>` text matches `^[►▼] Kennismeting \d+$`. Subject rows:
  the first cell starts with `↳ `. Header cells sit inside a `<div>` within each `<th>`.
- The table also holds datapunt rows (`<strong>Persoonlijk leiderschap - …`)
  after an empty `<th>` row. The parser has to stop at, or skip, those.
- As built (Task 17): an event counts as handled when `JS.EndInvokeDotNet` for its call
  id arrives. In the recording every render batch of an event comes before that reply.
  The client then also waits for 250 ms without server messages before reading the DOM.
