// A minimal logical DOM that Blazor render batches are applied to, following
// blazor.web.js BrowserRenderer. Component and markup frames become
// container nodes (like Blazor's logical containers), so sibling indexes in
// edits line up with Blazor's logical children.
import { EditType, FrameType, type Frame, type RenderBatch } from "./render-batch";

export interface DomNode {
  tag?: string;
  text?: string;
  attrs: Record<string, string>;
  /** event name (without "on") → event handler id */
  handlers: Record<string, number>;
  children: DomNode[];
  /** set on a component's container node */
  component?: number;
  /** raw HTML of a markup frame; `children` holds its parsed nodes */
  markup?: string;
  /** id of the component that rendered this node (Blazor's renderingComponentId) */
  owner?: number;
  parent?: DomNode;
}

export function node(init: Partial<DomNode> = {}): DomNode {
  return { attrs: {}, handlers: {}, children: [], ...init };
}

function insertChild(parent: DomNode, child: DomNode, index: number): void {
  child.parent = parent;
  parent.children.splice(index, 0, child);
}

function childAt(parent: DomNode, index: number): DomNode {
  const c = parent.children[index];
  if (!c) throw new Error(`no logical child ${index}`);
  return c;
}

export class BlazorDom {
  readonly root = node({ tag: "#root" });
  private components = new Map<number, DomNode>();

  /** JS.AttachComponent: a root component gets a fresh container under the root. */
  attachRootComponent(componentId: number): DomNode {
    const container = node({ component: componentId });
    insertChild(this.root, container, this.root.children.length);
    this.components.set(componentId, container);
    return container;
  }

  applyBatch(batch: RenderBatch): void {
    for (const diff of batch.updatedComponents) {
      const container = this.components.get(diff.componentId);
      if (!container) throw new Error(`no container for component ${diff.componentId}`);
      this.applyEdits(batch, diff.componentId, container, diff.edits);
    }
    for (const id of batch.disposedComponentIds) this.components.delete(id);
  }

  private applyEdits(batch: RenderBatch, componentId: number, container: DomNode, edits: RenderBatch["updatedComponents"][number]["edits"]): void {
    const frames = batch.referenceFrames;
    let parent = container;
    let depth = 0;
    let perm: { from: number; to: number }[] = [];
    for (const edit of edits) {
      switch (edit.type) {
        case EditType.prependFrame:
          this.insertFrame(frames, componentId, parent, edit.siblingIndex, edit.referenceFrameIndex);
          break;
        case EditType.removeFrame:
          childAt(parent, edit.siblingIndex);
          parent.children.splice(edit.siblingIndex, 1);
          break;
        case EditType.setAttribute:
          applyAttribute(childAt(parent, edit.siblingIndex), frames[edit.referenceFrameIndex]!);
          break;
        case EditType.removeAttribute: {
          const el = childAt(parent, edit.siblingIndex);
          const name = edit.removedAttributeName ?? "";
          delete el.attrs[name];
          if (name.startsWith("on")) delete el.handlers[name.slice(2)];
          break;
        }
        case EditType.updateText:
          childAt(parent, edit.siblingIndex).text = frames[edit.referenceFrameIndex]!.textContent ?? "";
          break;
        case EditType.updateMarkup:
          parent.children.splice(edit.siblingIndex, 1);
          insertChild(parent, markupNode(frames[edit.referenceFrameIndex]!.markupContent ?? "", componentId), edit.siblingIndex);
          break;
        case EditType.stepIn:
          parent = childAt(parent, edit.siblingIndex);
          depth++;
          break;
        case EditType.stepOut:
          if (depth === 0 || !parent.parent) throw new Error("stepOut above component root");
          parent = parent.parent;
          depth--;
          break;
        case EditType.permutationListEntry:
          perm.push({ from: edit.siblingIndex, to: edit.referenceFrameIndex });
          break;
        case EditType.permutationListEnd: {
          const moved = perm.map((p) => ({ to: p.to, n: childAt(parent, p.from) }));
          for (const m of moved) parent.children[m.to] = m.n;
          perm = [];
          break;
        }
        default:
          throw new Error(`unknown edit type ${edit.type}`);
      }
    }
  }

  /** Returns how many logical children were inserted. */
  private insertFrame(frames: Frame[], componentId: number, parent: DomNode, index: number, frameIndex: number): number {
    const frame = frames[frameIndex];
    if (!frame) throw new Error(`no reference frame ${frameIndex}`);
    switch (frame.type) {
      case FrameType.element: {
        const el = node({ tag: frame.elementName ?? "", owner: componentId });
        insertChild(parent, el, index);
        const end = frameIndex + (frame.subtreeLength ?? 1);
        let i = frameIndex + 1;
        for (; i < end && frames[i]!.type === FrameType.attribute; i++) applyAttribute(el, frames[i]!);
        this.insertRange(frames, componentId, el, 0, i, end);
        return 1;
      }
      case FrameType.text:
        insertChild(parent, node({ text: frame.textContent ?? "", owner: componentId }), index);
        return 1;
      case FrameType.markup:
        insertChild(parent, markupNode(frame.markupContent ?? "", componentId), index);
        return 1;
      case FrameType.component: {
        const container = node({ component: frame.componentId, owner: componentId });
        insertChild(parent, container, index);
        this.components.set(frame.componentId!, container);
        return 1;
      }
      case FrameType.region:
        return this.insertRange(frames, componentId, parent, index, frameIndex + 1, frameIndex + (frame.subtreeLength ?? 1));
      case FrameType.elementReferenceCapture:
      case FrameType.namedEvent:
        return 0;
      case FrameType.attribute:
        throw new Error("attribute frame outside an element");
      default:
        throw new Error(`unknown frame type ${frame.type}`);
    }
  }

  private insertRange(frames: Frame[], componentId: number, parent: DomNode, index: number, start: number, end: number): number {
    const orig = index;
    for (let i = start; i < end; i++) {
      const f = frames[i]!;
      index += this.insertFrame(frames, componentId, parent, index, i);
      if (f.type === FrameType.element || f.type === FrameType.component || f.type === FrameType.region) i += (f.subtreeLength ?? 1) - 1;
    }
    return index - orig;
  }
}

function applyAttribute(el: DomNode, frame: Frame): void {
  const name = frame.attributeName ?? "";
  if (frame.attributeEventHandlerId) {
    el.handlers[name.startsWith("on") ? name.slice(2) : name] = frame.attributeEventHandlerId;
    return;
  }
  if (frame.attributeValue === null || frame.attributeValue === undefined) delete el.attrs[name];
  else el.attrs[name] = frame.attributeValue;
}

// ---- markup -----------------------------------------------------------------

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k === "amp") return "&";
    if (k === "lt") return "<";
    if (k === "gt") return ">";
    if (k === "quot") return '"';
    if (k === "apos") return "'";
    if (k === "nbsp") return " ";
    if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16));
    if (k.startsWith("#")) return String.fromCodePoint(parseInt(k.slice(1), 10));
    return m;
  });
}

/** Parses Blazor markup frames (static HTML the Razor compiler emits) into nodes. */
export function parseMarkup(html: string): DomNode[] {
  const top = node();
  let cur = top;
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s/>=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/g;
  for (let m; (m = re.exec(html)); ) {
    if (m[1]) {
      const tag = m[1].toLowerCase();
      let n: DomNode | undefined = cur;
      while (n && n !== top && n.tag !== tag) n = n.parent;
      if (n && n !== top) cur = n.parent!;
    } else if (m[2]) {
      const el = node({ tag: m[2].toLowerCase() });
      for (const a of (m[3] ?? "").matchAll(/([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        el.attrs[a[1]!] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? "");
      }
      insertChild(cur, el, cur.children.length);
      if (!m[4] && !VOID.has(el.tag!)) cur = el;
    } else if (m[5]) {
      insertChild(cur, node({ text: decodeEntities(m[5]) }), cur.children.length);
    }
  }
  return top.children;
}

function markupNode(html: string, owner: number): DomNode {
  const n = node({ markup: html, owner });
  for (const c of parseMarkup(html)) insertChild(n, c, n.children.length);
  return n;
}

// ---- queries ------------------------------------------------------------------

export function* walk(n: DomNode): Generator<DomNode> {
  yield n;
  for (const c of n.children) yield* walk(c);
}

export function findAll(n: DomNode, pred: (x: DomNode) => boolean): DomNode[] {
  return [...walk(n)].filter(pred);
}

export function find(n: DomNode, pred: (x: DomNode) => boolean): DomNode | undefined {
  for (const x of walk(n)) if (pred(x)) return x;
  return undefined;
}

export function byTag(n: DomNode, tag: string): DomNode[] {
  return findAll(n, (x) => x.tag === tag);
}

/** Like DOM textContent: all descendant text, in order. */
export function textOf(n: DomNode): string {
  if (n.text !== undefined) return n.text;
  return n.children.map(textOf).join("");
}

/** Text with whitespace collapsed and trimmed. */
export function cleanText(n: DomNode): string {
  return textOf(n).replace(/\s+/g, " ").trim();
}

/** Serialises the logical tree to HTML (for fixtures and debugging). */
export function toHtml(n: DomNode): string {
  if (n.text !== undefined) return n.text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const inner = n.children.map(toHtml).join("");
  if (!n.tag || n.tag === "#root") return inner;
  const attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`).join("");
  const handlers = Object.entries(n.handlers).map(([k, v]) => ` data-on${k}="${v}"`).join("");
  return VOID.has(n.tag) ? `<${n.tag}${attrs}${handlers}>` : `<${n.tag}${attrs}${handlers}>${inner}</${n.tag}>`;
}
