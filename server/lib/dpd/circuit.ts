// Drives one Blazor Server circuit the way blazor.web.js does: start it, answer
// the server's JS interop calls, apply and ack render batches, and dispatch DOM
// events through the renderer's interop object (see the DPD protocol notes).
import { BlazorDom, find, findAll, type DomNode } from "./dom";
import { DPD_ORIGIN, DpdError } from "./http";
import { BlazorHub, HubError, type InvocationMessage } from "./msgpack-hub";
import { kmRow } from "./parse";
import { decodeRenderBatch } from "./render-batch";

/** How long the DOM must be quiet before we read it. */
const QUIET_MS = 250;
/** How long one step (a select appearing, an event being handled) may take. */
const STEP_MS = 15_000;

/** The exact fields blazor.web.js sends for a click; DPD rejects unknown ones. */
const CLICK_ARGS = {
  type: "click",
  detail: 1,
  screenX: 0,
  screenY: 0,
  clientX: 0,
  clientY: 0,
  offsetX: 0,
  offsetY: 0,
  pageX: 0,
  pageY: 0,
  movementX: 0,
  movementY: 0,
  button: 0,
  buttons: 0,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
};

/** A prerendered `<!--Blazor:{"type":"server",…}-->` marker. */
export type ComponentMarker = Record<string, unknown> & { sequence?: number };

/** The page's interactive server components and their persisted state. */
export function readComponents(html: string): { markers: ComponentMarker[]; state: string } {
  const markers: ComponentMarker[] = [];
  for (const m of html.matchAll(/<!--Blazor:(\{[^]*?\})-->/g)) {
    let marker: ComponentMarker;
    try {
      marker = JSON.parse(m[1]!) as ComponentMarker;
    } catch {
      throw new DpdError("changed", "start page: unreadable component marker");
    }
    if (marker.type === "server") markers.push(marker);
  }
  markers.sort((a, b) => Number(a.sequence) - Number(b.sequence));
  const state = /<!--Blazor-Server-Component-State:([A-Za-z0-9+/=]+)-->/.exec(html)?.[1];
  if (markers.length === 0 || !state) throw new DpdError("changed", "start page has no interactive server components");
  return { markers, state };
}

/** Our own fixed labels only; never DPD's text. */
const changed = (label: string) => new DpdError("changed", label);

const isSpinning = (root: DomNode) => !!find(root, (n) => /\bspinner-border\b/.test(n.attrs.class ?? ""));

export class Circuit {
  readonly dom = new BlazorDom();
  private dotNetObjectId: number | undefined;
  private nextCallId = 1;
  private callResults = new Map<string, { ok: boolean }>();
  private lastActivity = Date.now();
  private listeners = new Set<() => void>();
  private failed: Error | undefined;

  constructor(
    private hub: BlazorHub,
    signal: AbortSignal,
    private stepMs = STEP_MS,
  ) {
    hub.onInvocation((m) => this.handle(m));
    void hub.closed.then((reason) => this.fail(reason ?? new HubError("network", "connection closed")));
    signal.addEventListener("abort", () => this.fail(new HubError("network", "aborted")), { once: true });
  }

  private fail(e: Error): void {
    this.failed ??= e;
    for (const l of [...this.listeners]) l();
  }

  // ---- server → client ---------------------------------------------------------

  private handle(m: InvocationMessage): void {
    this.lastActivity = Date.now();
    const a = m.args;
    switch (m.target) {
      case "JS.AttachComponent":
        if (typeof a[0] !== "number") throw changed("AttachComponent without a component id");
        this.dom.attachRootComponent(a[0]);
        break;
      case "JS.BeginInvokeJS": {
        const [asyncHandle, identifier, argsJson] = a;
        if (identifier === "Blazor._internal.attachWebRendererInterop") this.dotNetObjectId = interopObjectId(argsJson);
        if (typeof asyncHandle === "number" && asyncHandle !== 0)
          this.hub.send("EndInvokeJSFromDotNet", asyncHandle, true, JSON.stringify([asyncHandle, true, null]));
        break;
      }
      case "JS.RenderBatch": {
        const [batchId, bytes] = a;
        if (typeof batchId !== "number" || !(bytes instanceof Uint8Array)) throw changed("malformed RenderBatch");
        try {
          this.dom.applyBatch(decodeRenderBatch(bytes));
        } catch {
          // Like blazor.web.js: report the failure; the server then ends the circuit.
          this.hub.send("OnRenderCompleted", batchId, "render batch could not be applied");
          throw new DpdError("changed", "render batch could not be applied");
        }
        this.hub.send("OnRenderCompleted", batchId, null);
        break;
      }
      case "JS.EndInvokeDotNet": {
        const [callId, ok] = a;
        if (typeof callId === "string") this.callResults.set(callId, { ok: ok === true });
        break;
      }
      default:
        break; // JS.EndUpdateRootComponents and friends need no reply
    }
    for (const l of [...this.listeners]) l();
  }

  // ---- waiting -------------------------------------------------------------------

  /** pred()'s first truthy value, or undefined after maxMs. Rejects when the circuit fails. */
  private until<T>(pred: () => T | undefined | null | false, maxMs: number): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = () => {
        if (this.failed) return finish(() => reject(this.failed));
        const v = pred();
        if (v) finish(() => resolve(v));
      };
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        this.listeners.delete(check);
        settle();
      };
      timer = setTimeout(() => finish(() => resolve(undefined)), maxMs);
      this.listeners.add(check);
      check();
    });
  }

  /** Waits until no server message has arrived for `quietMs`. */
  private async settle(quietMs = QUIET_MS): Promise<void> {
    for (;;) {
      const idle = Date.now() - this.lastActivity;
      if (idle >= quietMs) return;
      await this.until(() => false, quietMs - idle);
    }
  }

  // ---- client → server -----------------------------------------------------------

  async start(pageUri: string, markers: ComponentMarker[], state: string): Promise<void> {
    const circuitId = await this.hub.invoke<unknown>("StartCircuit", `${DPD_ORIGIN}/`, pageUri, "[]", state);
    if (typeof circuitId !== "string" || !circuitId) throw changed("StartCircuit returned no circuit");
    const operations = markers.map((marker, i) => ({ type: "add", ssrComponentId: i + 1, marker: { ...marker, uniqueId: i } }));
    this.hub.send("UpdateRootComponents", JSON.stringify({ batchId: 1, operations }), state);
  }

  /** Dispatches a DOM event and waits until the server has handled it. */
  private async dispatch(el: DomNode, eventName: string, eventArgs: object, fieldValue?: string): Promise<void> {
    const eventHandlerId = el.handlers[eventName];
    if (!eventHandlerId) throw changed(`element has no ${eventName} handler`);
    if (this.dotNetObjectId === undefined) throw changed("renderer interop object missing");
    const callId = String(this.nextCallId++);
    const descriptor = { eventHandlerId, eventName, eventFieldInfo: fieldValue === undefined ? null : { componentId: el.owner, fieldValue } };
    this.hub.send("BeginInvokeDotNetFromJS", callId, null, "DispatchEventAsync", this.dotNetObjectId, JSON.stringify([descriptor, eventArgs]));
    const result = await this.until(() => this.callResults.get(callId), this.stepMs);
    if (!result) throw new DpdError("unavailable", `${eventName} event not answered in time`);
    if (!result.ok) throw changed(`${eventName} event was rejected`);
    await this.settle();
  }

  /** Waits for `pred` after the initial render or an event; distinguishes slow from changed. */
  private async expect<T>(pred: () => T | undefined, what: string): Promise<T> {
    const v = await this.until(pred, this.stepMs);
    if (v) return v;
    if (isSpinning(this.dom.root)) throw new DpdError("unavailable", `still loading, no ${what}`);
    throw changed(`no ${what}`);
  }

  /**
   * Fills in and submits the login page's form, like a browser does: the form lives in
   * an interactive component, so DPD only handles it over the circuit (a plain POST is
   * ignored). Resolves once DPD shows its confirmation ("Als het adres bij ons bekend is…").
   */
  async requestLoginLink(email: string): Promise<void> {
    const findForm = () => find(this.dom.root, (n) => n.tag === "form" && !!n.handlers.submit);
    const findEmail = () => find(this.dom.root, (n) => n.tag === "input" && n.attrs.name === "Model.Email" && !!n.handlers.change);
    await this.expect(() => findForm() && findEmail(), "login form");
    await this.settle();
    const input = findEmail();
    if (!input) throw changed("email field disappeared");
    await this.dispatch(input, "change", { value: email }, email);
    const form = findForm();
    if (!form) throw changed("login form disappeared");
    // blazor.web.js sends blank event args for submit.
    await this.dispatch(form, "submit", {});
    await this.expect(() => find(this.dom.root, (n) => /\balert-success\b/.test(n.attrs.class ?? "")), "login link confirmation");
  }

  /** Picks the newest semester in the select and waits for the results table. */
  async chooseNewestSemester(): Promise<void> {
    const findSelect = () => find(this.dom.root, (n) => n.tag === "select" && !!n.handlers.change);
    await this.expect(findSelect, "semester select");
    await this.settle();
    const select = findSelect();
    if (!select) throw changed("semester select disappeared");
    const newest = findAll(select, (n) => n.tag === "option")
      .map((o) => o.attrs.value ?? "")
      .filter((v) => /^\d+$/.test(v) && v !== "0")
      .sort((x, y) => Number(y) - Number(x))[0];
    if (!newest) throw changed("no semester to choose");
    // For change, DPD accepts exactly { value }.
    await this.dispatch(select, "change", { value: newest }, newest);
    await this.expect(() => find(this.dom.root, (n) => n.tag === "table"), "results table");
  }

  /** Clicks every collapsed (►) Kennismeting row so its subject rows render. */
  async expandKms(): Promise<void> {
    const done = new Set<number>();
    for (;;) {
      const row = findAll(this.dom.root, (n) => n.tag === "tr").find((tr) => {
        const km = kmRow(tr);
        return km?.collapsed && !done.has(km.km);
      });
      if (!row) return;
      const km = kmRow(row)!.km;
      done.add(km);
      const target = row.handlers.click ? row : find(row, (n) => !!n.handlers.click);
      if (!target) throw changed(`Kennismeting ${km} row has no click handler`);
      await this.dispatch(target, "click", CLICK_ARGS);
    }
  }
}

function interopObjectId(argsJson: unknown): number | undefined {
  if (typeof argsJson !== "string") return undefined;
  const parsed = JSON.parse(argsJson) as unknown[];
  const ref = parsed.find((x) => x !== null && typeof x === "object" && "__dotNetObject" in x) as { __dotNetObject?: unknown } | undefined;
  return typeof ref?.__dotNetObject === "number" ? ref.__dotNetObject : undefined;
}
