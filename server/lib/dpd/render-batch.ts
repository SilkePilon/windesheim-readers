// Decoder for Blazor's binary RenderBatch (ASP.NET Core RenderBatchWriter /
// blazor.web.js OutOfProcessRenderBatch). All ints are little-endian.
//
// Layout: [diffs...][diff table][reference frames][disposed component ids]
//         [disposed event handler ids][strings...][string table]
//         then 5 int32 offsets: updatedComponents, referenceFrames,
//         disposedComponentIds, disposedEventHandlerIds, stringTable.

export const FrameType = {
  element: 1,
  text: 2,
  attribute: 3,
  component: 4,
  region: 5,
  elementReferenceCapture: 6,
  markup: 8,
  namedEvent: 10,
} as const;

export const EditType = {
  prependFrame: 1,
  removeFrame: 2,
  setAttribute: 3,
  removeAttribute: 4,
  updateText: 5,
  stepIn: 6,
  stepOut: 7,
  updateMarkup: 8,
  permutationListEntry: 9,
  permutationListEnd: 10,
} as const;

export interface Frame {
  type: number;
  subtreeLength?: number;
  componentId?: number;
  elementName?: string | null;
  textContent?: string | null;
  markupContent?: string | null;
  attributeName?: string | null;
  attributeValue?: string | null;
  attributeEventHandlerId?: number;
  elementReferenceCaptureId?: string | null;
}

export interface Edit {
  type: number;
  siblingIndex: number;
  /** newTreeIndex for prepend/setAttribute/updateText/updateMarkup; moveToSiblingIndex for permutations. */
  referenceFrameIndex: number;
  removedAttributeName: string | null;
}

export interface RenderBatch {
  updatedComponents: { componentId: number; edits: Edit[] }[];
  referenceFrames: Frame[];
  disposedComponentIds: number[];
  disposedEventHandlerIds: number[];
}

const FRAME_LEN = 20;
const EDIT_LEN = 16;

export function decodeRenderBatch(bytes: Uint8Array): RenderBatch {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.byteLength;
  if (n < 20) throw new Error("render batch too short");
  const i32 = (pos: number) => {
    if (pos < 0 || pos + 4 > n) throw new Error(`render batch read out of range at ${pos}`);
    return view.getInt32(pos, true);
  };
  const u64 = (pos: number) => {
    if (pos < 0 || pos + 8 > n) throw new Error(`render batch read out of range at ${pos}`);
    return Number(view.getBigUint64(pos, true));
  };

  const updatedPos = i32(n - 20);
  const framesPos = i32(n - 16);
  const disposedCompPos = i32(n - 12);
  const disposedHandlerPos = i32(n - 8);
  const stringTablePos = i32(n - 4);

  const utf8 = new TextDecoder();
  const str = (index: number): string | null => {
    if (index === -1) return null;
    const at = i32(stringTablePos + index * 4);
    // .NET BinaryWriter: 7-bit encoded byte length, then UTF-8.
    let len = 0;
    let shift = 0;
    let p = at;
    for (;;) {
      if (p >= n) throw new Error("string length out of range");
      const b = bytes[p++]!;
      len |= (b & 0x7f) << shift;
      shift += 7;
      if ((b & 0x80) === 0) break;
    }
    if (p + len > n) throw new Error("string data out of range");
    return utf8.decode(bytes.subarray(p, p + len));
  };

  const readFrame = (pos: number): Frame => {
    const type = i32(pos);
    switch (type) {
      case FrameType.element:
        return { type, subtreeLength: i32(pos + 4), elementName: str(i32(pos + 8)) };
      case FrameType.text:
        return { type, textContent: str(i32(pos + 4)) };
      case FrameType.markup:
        return { type, markupContent: str(i32(pos + 4)) };
      case FrameType.attribute:
        return { type, attributeName: str(i32(pos + 4)), attributeValue: str(i32(pos + 8)), attributeEventHandlerId: u64(pos + 12) };
      case FrameType.component:
        return { type, subtreeLength: i32(pos + 4), componentId: i32(pos + 8) };
      case FrameType.region:
        return { type, subtreeLength: i32(pos + 4) };
      case FrameType.elementReferenceCapture:
        return { type, elementReferenceCaptureId: str(i32(pos + 4)) };
      default:
        return { type };
    }
  };

  const updatedCount = i32(updatedPos);
  const updatedComponents: RenderBatch["updatedComponents"] = [];
  for (let i = 0; i < updatedCount; i++) {
    const diffPos = i32(updatedPos + 4 + i * 4);
    const componentId = i32(diffPos);
    const editCount = i32(diffPos + 4);
    const edits: Edit[] = [];
    for (let e = 0; e < editCount; e++) {
      const ep = diffPos + 8 + e * EDIT_LEN;
      edits.push({
        type: i32(ep),
        siblingIndex: i32(ep + 4),
        referenceFrameIndex: i32(ep + 8),
        removedAttributeName: str(i32(ep + 12)),
      });
    }
    updatedComponents.push({ componentId, edits });
  }

  const frameCount = i32(framesPos);
  const referenceFrames: Frame[] = [];
  for (let i = 0; i < frameCount; i++) referenceFrames.push(readFrame(framesPos + 4 + i * FRAME_LEN));

  const disposedComponentIds: number[] = [];
  for (let i = 0, c = i32(disposedCompPos); i < c; i++) disposedComponentIds.push(i32(disposedCompPos + 4 + i * 4));

  const disposedEventHandlerIds: number[] = [];
  for (let i = 0, c = i32(disposedHandlerPos); i < c; i++) disposedEventHandlerIds.push(u64(disposedHandlerPos + 4 + i * 8));

  return { updatedComponents, referenceFrames, disposedComponentIds, disposedEventHandlerIds };
}
