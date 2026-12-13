import type { PdfJsPageLike, PdfJsViewport } from "./text-extraction";
import type { DetectedGraphicBlock, DetectedTextBlock } from "./types";

interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface VectorCluster extends RectBox {
  hasCurve: boolean;
  strokeCount: number;
  segmentCount: number;
}

// DrawOPS enum values used inside pdfjs-dist v5/v6 OPS.constructPath data buffers
const DRAW_OPS = {
  moveTo: 0,
  lineTo: 1,
  curveTo: 2,
  quadraticCurveTo: 3,
  closePath: 4,
} as const;

const VECTOR_MERGE_GAP_PT = 12;

function multiplyTransform(m1: number[], m2: number[]): number[] {
  return [
    m1[0]! * m2[0]! + m1[2]! * m2[1]!,
    m1[1]! * m2[0]! + m1[3]! * m2[1]!,
    m1[0]! * m2[2]! + m1[2]! * m2[3]!,
    m1[1]! * m2[2]! + m1[3]! * m2[3]!,
    m1[0]! * m2[4]! + m1[2]! * m2[5]! + m1[4]!,
    m1[1]! * m2[4]! + m1[3]! * m2[5]! + m1[5]!,
  ];
}

function applyTransform(m: number[], x: number, y: number): [number, number] {
  return [
    m[0]! * x + m[2]! * y + m[4]!,
    m[1]! * x + m[3]! * y + m[5]!,
  ];
}

function toViewportRect(
  ctm: number[],
  ux0: number,
  uy0: number,
  ux1: number,
  uy1: number,
  viewport: PdfJsViewport,
): RectBox | null {
  if (
    !Number.isFinite(ux0) ||
    !Number.isFinite(uy0) ||
    !Number.isFinite(ux1) ||
    !Number.isFinite(uy1)
  ) {
    return null;
  }

  const corners: Array<[number, number]> = [
    applyTransform(ctm, ux0, uy0),
    applyTransform(ctm, ux1, uy0),
    applyTransform(ctm, ux0, uy1),
    applyTransform(ctm, ux1, uy1),
  ];

  let minPdfX = Infinity;
  let minPdfY = Infinity;
  let maxPdfX = -Infinity;
  let maxPdfY = -Infinity;
  for (const [cx, cy] of corners) {
    if (cx < minPdfX) minPdfX = cx;
    if (cy < minPdfY) minPdfY = cy;
    if (cx > maxPdfX) maxPdfX = cx;
    if (cy > maxPdfY) maxPdfY = cy;
  }

  let vx0: number;
  let vy0: number;
  let vx1: number;
  let vy1: number;

  if (typeof viewport.convertToViewportRectangle === "function") {
    const r = viewport.convertToViewportRectangle([minPdfX, minPdfY, maxPdfX, maxPdfY]);
    vx0 = Math.min(r[0]!, r[2]!);
    vy0 = Math.min(r[1]!, r[3]!);
    vx1 = Math.max(r[0]!, r[2]!);
    vy1 = Math.max(r[1]!, r[3]!);
  } else {
    const t = viewport.transform;
    const vc: Array<[number, number]> = [
      applyTransform(t, minPdfX, minPdfY),
      applyTransform(t, maxPdfX, minPdfY),
      applyTransform(t, minPdfX, maxPdfY),
      applyTransform(t, maxPdfX, maxPdfY),
    ];
    vx0 = Math.min(vc[0]![0], vc[1]![0], vc[2]![0], vc[3]![0]);
    vy0 = Math.min(vc[0]![1], vc[1]![1], vc[2]![1], vc[3]![1]);
    vx1 = Math.max(vc[0]![0], vc[1]![0], vc[2]![0], vc[3]![0]);
    vy1 = Math.max(vc[0]![1], vc[1]![1], vc[2]![1], vc[3]![1]);
  }

  // Clamp to visible CropBox bounds
  const x = Math.max(0, Math.min(viewport.width, vx0));
  const y = Math.max(0, Math.min(viewport.height, vy0));
  const right = Math.max(0, Math.min(viewport.width, vx1));
  const bottom = Math.max(0, Math.min(viewport.height, vy1));
  const width = right - x;
  const height = bottom - y;

  if (width <= 0.5 || height <= 0.5) return null;
  return { x, y, width, height };
}

function intersectionArea(a: RectBox, b: RectBox): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
}

function boxesWithinGap(a: RectBox, b: RectBox, gap: number): boolean {
  return (
    a.x - gap <= b.x + b.width &&
    a.x + a.width + gap >= b.x &&
    a.y - gap <= b.y + b.height &&
    a.y + a.height + gap >= b.y
  );
}

function isNearlySameBox(a: RectBox, b: RectBox): boolean {
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  if (areaA <= 0 || areaB <= 0) return false;
  const inter = intersectionArea(a, b);
  const iou = inter / (areaA + areaB - inter);
  return iou > 0.85;
}

function isDiagonalSegment(
  ctm: number[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  const [px0, py0] = applyTransform(ctm, x0, y0);
  const [px1, py1] = applyTransform(ctm, x1, y1);
  return Math.abs(px1 - px0) > 1.2 && Math.abs(py1 - py0) > 1.2;
}

function parseV6ConstructPathData(
  drawData: ArrayLike<number> | undefined,
  ctm: number[],
): {
  hasCurve: boolean;
  hasDiagonal: boolean;
  segmentCount: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let hasCurve = false;
  let hasDiagonal = false;
  let segmentCount = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const trackPt = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  if (!drawData || drawData.length === 0) {
    return { hasCurve, hasDiagonal, segmentCount, minX, minY, maxX, maxY };
  }

  let curX = 0;
  let curY = 0;
  let hasCur = false;

  for (let i = 0, len = drawData.length; i < len; ) {
    const cmd = drawData[i++];
    if (cmd === DRAW_OPS.moveTo) {
      const x = drawData[i++] ?? 0;
      const y = drawData[i++] ?? 0;
      trackPt(x, y);
      curX = x;
      curY = y;
      hasCur = true;
    } else if (cmd === DRAW_OPS.lineTo) {
      const x = drawData[i++] ?? 0;
      const y = drawData[i++] ?? 0;
      trackPt(x, y);
      if (hasCur && isDiagonalSegment(ctm, curX, curY, x, y)) {
        hasDiagonal = true;
      }
      curX = x;
      curY = y;
      hasCur = true;
      segmentCount += 1;
    } else if (cmd === DRAW_OPS.curveTo) {
      const x1 = drawData[i++] ?? 0;
      const y1 = drawData[i++] ?? 0;
      const x2 = drawData[i++] ?? 0;
      const y2 = drawData[i++] ?? 0;
      const x3 = drawData[i++] ?? 0;
      const y3 = drawData[i++] ?? 0;
      trackPt(x1, y1);
      trackPt(x2, y2);
      trackPt(x3, y3);
      curX = x3;
      curY = y3;
      hasCur = true;
      hasCurve = true;
      segmentCount += 1;
    } else if (cmd === DRAW_OPS.quadraticCurveTo) {
      const x1 = drawData[i++] ?? 0;
      const y1 = drawData[i++] ?? 0;
      const x2 = drawData[i++] ?? 0;
      const y2 = drawData[i++] ?? 0;
      trackPt(x1, y1);
      trackPt(x2, y2);
      curX = x2;
      curY = y2;
      hasCur = true;
      hasCurve = true;
      segmentCount += 1;
    } else if (cmd === DRAW_OPS.closePath) {
      // no args
    } else {
      break;
    }
  }

  return { hasCurve, hasDiagonal, segmentCount, minX, minY, maxX, maxY };
}

function mergeVectorClusters(candidates: VectorCluster[]): VectorCluster[] {
  const clusters = candidates.map((c) => ({ ...c }));
  let mergedAny = true;

  while (mergedAny) {
    mergedAny = false;
    for (let i = 0; i < clusters.length; i++) {
      const a = clusters[i];
      if (!a) continue;
      for (let j = i + 1; j < clusters.length; j++) {
        const b = clusters[j];
        if (!b) continue;
        if (boxesWithinGap(a, b, VECTOR_MERGE_GAP_PT)) {
          const x0 = Math.min(a.x, b.x);
          const y0 = Math.min(a.y, b.y);
          const x1 = Math.max(a.x + a.width, b.x + b.width);
          const y1 = Math.max(a.y + a.height, b.y + b.height);
          a.x = x0;
          a.y = y0;
          a.width = x1 - x0;
          a.height = y1 - y0;
          a.hasCurve = a.hasCurve || b.hasCurve;
          a.strokeCount += b.strokeCount;
          a.segmentCount += b.segmentCount;
          clusters.splice(j, 1);
          j--;
          mergedAny = true;
        }
      }
    }
  }

  return clusters;
}

/**
 * Extracts clickable existing embedded images AND curved vector signature clusters
 * from a pdfjs-dist page in CropBox top-left PDF point coordinates (scale=1).
 */
export async function extractDetectedGraphicBlocks(
  page: PdfJsPageLike,
  pageNumber: number,
  textBlocks: DetectedTextBlock[] = [],
): Promise<DetectedGraphicBlock[]> {
  if (typeof page.getOperatorList !== "function") {
    return [];
  }

  const [{ OPS }, opList] = await Promise.all([
    import("pdfjs-dist"),
    page.getOperatorList(),
  ]);

  const viewport = page.getViewport({ scale: 1 });
  const pageW = viewport.width;
  const pageH = viewport.height;

  const fnArray = opList.fnArray ?? [];
  const argsArray = opList.argsArray ?? [];

  let ctm: number[] = [1, 0, 0, 1, 0, 0];
  const ctmStack: number[][] = [];

  const rawImages: RectBox[] = [];
  const vectorCandidates: VectorCluster[] = [];

  // Standalone path accumulator (fallback for PDFs emitting unbundled path ops)
  let pathMinX = Infinity;
  let pathMinY = Infinity;
  let pathMaxX = -Infinity;
  let pathMaxY = -Infinity;
  let pathCurX = 0;
  let pathCurY = 0;
  let pathHasCur = false;
  let pathHasCurve = false;
  let pathHasDiagonal = false;
  let pathSegments = 0;

  const resetPath = () => {
    pathMinX = Infinity;
    pathMinY = Infinity;
    pathMaxX = -Infinity;
    pathMaxY = -Infinity;
    pathHasCur = false;
    pathHasCurve = false;
    pathHasDiagonal = false;
    pathSegments = 0;
  };

  const trackStandalonePt = (x: number, y: number) => {
    if (x < pathMinX) pathMinX = x;
    if (y < pathMinY) pathMinY = y;
    if (x > pathMaxX) pathMaxX = x;
    if (y > pathMaxY) pathMaxY = y;
  };

  const pushVectorCandidate = (
    ux0: number,
    uy0: number,
    ux1: number,
    uy1: number,
    hasCurve: boolean,
    hasDiagonal: boolean,
    segmentCount: number,
  ) => {
    if (!hasCurve && !hasDiagonal) return;
    const box = toViewportRect(ctm, ux0, uy0, ux1, uy1, viewport);
    if (!box) return;
    // Exclude full-page frames or huge page-spanning decorative paths
    if (box.width > pageW * 0.85 || box.height > pageH * 0.85) return;
    vectorCandidates.push({
      ...box,
      hasCurve,
      strokeCount: 1,
      segmentCount,
    });
  };

  const isPaintOp = (fn: number): boolean =>
    fn === OPS.stroke ||
    fn === OPS.closeStroke ||
    fn === OPS.fill ||
    fn === OPS.eoFill ||
    fn === OPS.fillStroke ||
    fn === OPS.eoFillStroke ||
    fn === OPS.closeFillStroke ||
    fn === OPS.closeEOFillStroke;

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]!;
    const args = argsArray[i] as unknown[] | undefined;

    if (fn === OPS.save) {
      ctmStack.push([...ctm]);
      continue;
    }

    if (fn === OPS.restore) {
      const prev = ctmStack.pop();
      if (prev) ctm = prev;
      continue;
    }

    if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      const m = args.slice(0, 6).map(Number);
      if (m.every(Number.isFinite)) {
        ctm = multiplyTransform(ctm, m);
      }
      continue;
    }

    if (fn === OPS.paintFormXObjectBegin) {
      ctmStack.push([...ctm]);
      const matrix = args?.[0];
      if (Array.isArray(matrix) && matrix.length >= 6) {
        const m = matrix.slice(0, 6).map(Number);
        if (m.every(Number.isFinite)) {
          ctm = multiplyTransform(ctm, m);
        }
      }
      continue;
    }

    if (fn === OPS.paintFormXObjectEnd) {
      const prev = ctmStack.pop();
      if (prev) ctm = prev;
      continue;
    }

    // Embedded raster images & image masks
    if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintInlineImageXObject ||
      fn === OPS.paintImageMaskXObject ||
      fn === OPS.paintImageXObjectRepeat ||
      fn === OPS.paintImageMaskXObjectGroup ||
      fn === OPS.paintInlineImageXObjectGroup
    ) {
      const box = toViewportRect(ctm, 0, 0, 1, 1, viewport);
      if (
        box &&
        box.width >= 12 &&
        box.height >= 12 &&
        !(box.width > pageW * 0.9 && box.height > pageH * 0.9)
      ) {
        rawImages.push(box);
      }
      continue;
    }

    // Bundled constructPath (pdfjs-dist v5/v6 and legacy v3/v4)
    if (fn === OPS.constructPath && Array.isArray(args)) {
      // pdfjs-dist v5/v6: args = [paintOp, [Float32Array/number[]], minMax]
      if (typeof args[0] === "number") {
        const paintOp = args[0];
        if (paintOp === OPS.endPath) {
          continue;
        }
        const dataContainer = args[1];
        const drawData = Array.isArray(dataContainer)
          ? (dataContainer[0] as ArrayLike<number> | undefined)
          : (dataContainer as ArrayLike<number> | undefined);
        const minMax = args[2] as ArrayLike<number> | undefined;

        const parsed = parseV6ConstructPathData(drawData, ctm);
        const ux0 = minMax && minMax.length >= 4 ? Number(minMax[0]) : parsed.minX;
        const uy0 = minMax && minMax.length >= 4 ? Number(minMax[1]) : parsed.minY;
        const ux1 = minMax && minMax.length >= 4 ? Number(minMax[2]) : parsed.maxX;
        const uy1 = minMax && minMax.length >= 4 ? Number(minMax[3]) : parsed.maxY;

        if (Number.isFinite(ux0) && Number.isFinite(uy0) && Number.isFinite(ux1) && Number.isFinite(uy1)) {
          pushVectorCandidate(
            ux0,
            uy0,
            ux1,
            uy1,
            parsed.hasCurve,
            parsed.hasDiagonal,
            parsed.segmentCount,
          );
        }
        continue;
      }

      // Legacy pdfjs-dist: args = [ops[], coords[]]
      if (Array.isArray(args[0]) && Array.isArray(args[1])) {
        const subOps = args[0] as number[];
        const coords = args[1] as number[];
        let ci = 0;
        let hasCurve = false;
        let hasDiagonal = false;
        let segs = 0;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let cx = 0;
        let cy = 0;
        let hasCur = false;

        const tp = (x: number, y: number) => {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        };

        for (const sop of subOps) {
          if (sop === OPS.moveTo) {
            const x = coords[ci++] ?? 0;
            const y = coords[ci++] ?? 0;
            tp(x, y);
            cx = x;
            cy = y;
            hasCur = true;
          } else if (sop === OPS.lineTo) {
            const x = coords[ci++] ?? 0;
            const y = coords[ci++] ?? 0;
            tp(x, y);
            if (hasCur && isDiagonalSegment(ctm, cx, cy, x, y)) {
              hasDiagonal = true;
            }
            cx = x;
            cy = y;
            hasCur = true;
            segs += 1;
          } else if (sop === OPS.curveTo) {
            const x1 = coords[ci++] ?? 0;
            const y1 = coords[ci++] ?? 0;
            const x2 = coords[ci++] ?? 0;
            const y2 = coords[ci++] ?? 0;
            const x3 = coords[ci++] ?? 0;
            const y3 = coords[ci++] ?? 0;
            tp(x1, y1);
            tp(x2, y2);
            tp(x3, y3);
            cx = x3;
            cy = y3;
            hasCur = true;
            hasCurve = true;
            segs += 1;
          } else if (sop === OPS.curveTo2 || sop === OPS.curveTo3) {
            const x1 = coords[ci++] ?? 0;
            const y1 = coords[ci++] ?? 0;
            const x2 = coords[ci++] ?? 0;
            const y2 = coords[ci++] ?? 0;
            tp(x1, y1);
            tp(x2, y2);
            cx = x2;
            cy = y2;
            hasCur = true;
            hasCurve = true;
            segs += 1;
          } else if (sop === OPS.rectangle) {
            ci += 4;
          }
        }

        if (Number.isFinite(minX)) {
          pushVectorCandidate(minX, minY, maxX, maxY, hasCurve, hasDiagonal, segs);
        }
        continue;
      }
    }

    // Standalone path operators
    if (fn === OPS.moveTo && Array.isArray(args) && args.length >= 2) {
      const x = Number(args[0]);
      const y = Number(args[1]);
      trackStandalonePt(x, y);
      pathCurX = x;
      pathCurY = y;
      pathHasCur = true;
      continue;
    }

    if (fn === OPS.lineTo && Array.isArray(args) && args.length >= 2) {
      const x = Number(args[0]);
      const y = Number(args[1]);
      trackStandalonePt(x, y);
      if (pathHasCur && isDiagonalSegment(ctm, pathCurX, pathCurY, x, y)) {
        pathHasDiagonal = true;
      }
      pathCurX = x;
      pathCurY = y;
      pathHasCur = true;
      pathSegments += 1;
      continue;
    }

    if (fn === OPS.curveTo && Array.isArray(args) && args.length >= 6) {
      trackStandalonePt(Number(args[0]), Number(args[1]));
      trackStandalonePt(Number(args[2]), Number(args[3]));
      const x3 = Number(args[4]);
      const y3 = Number(args[5]);
      trackStandalonePt(x3, y3);
      pathCurX = x3;
      pathCurY = y3;
      pathHasCur = true;
      pathHasCurve = true;
      pathSegments += 1;
      continue;
    }

    if ((fn === OPS.curveTo2 || fn === OPS.curveTo3) && Array.isArray(args) && args.length >= 4) {
      trackStandalonePt(Number(args[0]), Number(args[1]));
      const x2 = Number(args[2]);
      const y2 = Number(args[3]);
      trackStandalonePt(x2, y2);
      pathCurX = x2;
      pathCurY = y2;
      pathHasCur = true;
      pathHasCurve = true;
      pathSegments += 1;
      continue;
    }

    if (isPaintOp(fn)) {
      if (Number.isFinite(pathMinX)) {
        pushVectorCandidate(
          pathMinX,
          pathMinY,
          pathMaxX,
          pathMaxY,
          pathHasCurve,
          pathHasDiagonal,
          pathSegments,
        );
      }
      resetPath();
      continue;
    }

    if (fn === OPS.endPath) {
      resetPath();
    }
  }

  // Deduplicate identical/overlapping images
  const uniqueImages: RectBox[] = [];
  for (const img of rawImages) {
    if (!uniqueImages.some((existing) => isNearlySameBox(existing, img))) {
      uniqueImages.push(img);
    }
  }

  // Cluster nearby vector stroke boxes into signature/graphic regions
  const mergedVectors = mergeVectorClusters(vectorCandidates);
  const validVectors: RectBox[] = [];

  for (const cluster of mergedVectors) {
    if (cluster.width < 14 || cluster.height < 10) continue;
    if (cluster.width > pageW * 0.85 && cluster.height > pageH * 0.85) continue;
    if (!cluster.hasCurve && cluster.strokeCount < 3 && cluster.segmentCount < 5) continue;

    // Add 2pt padding so stroke thickness is cleanly covered when lifting/masking
    const pad = 2;
    const padded: RectBox = {
      x: Math.max(0, cluster.x - pad),
      y: Math.max(0, cluster.y - pad),
      width: Math.min(pageW, cluster.x + cluster.width + pad) - Math.max(0, cluster.x - pad),
      height: Math.min(pageH, cluster.y + cluster.height + pad) - Math.max(0, cluster.y - pad),
    };

    // Skip if heavily covered by an already-detected image
    const area = padded.width * padded.height;
    const coveredByImage = uniqueImages.some(
      (img) => intersectionArea(padded, img) / area > 0.7,
    );
    if (coveredByImage) continue;

    // Skip small vector artifacts that sit almost entirely inside a text block
    const coveredBySmallText =
      padded.height < 16 &&
      textBlocks.some((tb) => intersectionArea(padded, tb) / area > 0.8);
    if (coveredBySmallText) continue;

    validVectors.push(padded);
  }

  const combined: Array<{ kind: "image" | "vector"; box: RectBox }> = [
    ...uniqueImages.map((box) => ({ kind: "image" as const, box })),
    ...validVectors.map((box) => ({ kind: "vector" as const, box })),
  ];

  // Sort top-to-bottom, then left-to-right
  combined.sort((a, b) => {
    if (Math.abs(a.box.y - b.box.y) > 8) return a.box.y - b.box.y;
    return a.box.x - b.box.x;
  });

  return combined.map((entry, idx) => ({
    id: `gfx-p${pageNumber}-${idx}`,
    page: pageNumber,
    kind: entry.kind,
    x: Math.round(entry.box.x * 10) / 10,
    y: Math.round(entry.box.y * 10) / 10,
    width: Math.round(entry.box.width * 10) / 10,
    height: Math.round(entry.box.height * 10) / 10,
  }));
}
