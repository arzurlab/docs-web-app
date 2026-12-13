export const SPLIT_PDF_PAGE_SIZE = 10;

/**
 * Formats a sorted list of 1-based page numbers into compact range notation
 * (e.g. [1, 2, 3, 5, 7, 8] -> "1-3, 5, 7-8").
 */
export function formatPageNumbersToRanges(pages: number[]): string {
  if (pages.length === 0) return "";
  const sorted = [...pages].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = sorted[0]!;
  let prev = sorted[0]!;

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i]!;
    if (curr === prev + 1) {
      prev = curr;
      continue;
    }
    parts.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = curr;
    prev = curr;
  }
  parts.push(start === prev ? `${start}` : `${start}-${prev}`);
  return parts.join(", ");
}

export interface BuiltSplitRanges {
  ranges: string;
  groups: number[][];
  outputCount: number;
  keptCount: number;
  pageToPart: Map<number, number>;
}

/**
 * Converts visual split-after markers and removed page numbers into a `ranges`
 * string compatible with `split-pdf` in `@ekasaar/processing`.
 *
 * - Contiguous output groups use standard comma separation ("1-3, 4-6").
 * - When an output group has internal gaps due to removed pages, ";" separates
 *   output PDFs so non-contiguous ranges stay together in one output PDF
 *   (e.g. "1-2, 4-5; 6-10" or "1-2, 4-10;" for a single output PDF).
 */
export function buildSplitRanges(
  totalPages: number,
  splitAfter: Set<number>,
  removedPages: Set<number>,
): BuiltSplitRanges {
  const groups: number[][] = [];
  let currentGroup: number[] = [];

  for (let p = 1; p <= totalPages; p++) {
    if (!removedPages.has(p)) {
      currentGroup.push(p);
    }
    if (splitAfter.has(p) && currentGroup.length > 0) {
      groups.push(currentGroup);
      currentGroup = [];
    }
  }
  if (currentGroup.length > 0) {
    groups.push(currentGroup);
  }

  const pageToPart = new Map<number, number>();
  let keptCount = 0;
  for (let idx = 0; idx < groups.length; idx++) {
    const group = groups[idx]!;
    keptCount += group.length;
    for (const p of group) {
      pageToPart.set(p, idx + 1);
    }
  }

  if (groups.length === 0) {
    return { ranges: "", groups: [], outputCount: 0, keptCount: 0, pageToPart };
  }

  const formattedGroups = groups.map(formatPageNumbersToRanges);
  const hasInternalGaps = formattedGroups.some((g) => g.includes(","));

  let ranges: string;
  if (!hasInternalGaps) {
    ranges = formattedGroups.join(", ");
  } else if (formattedGroups.length === 1) {
    ranges = `${formattedGroups[0]};`;
  } else {
    ranges = formattedGroups.join("; ");
  }

  return {
    ranges,
    groups,
    outputCount: groups.length,
    keptCount,
    pageToPart,
  };
}

/**
 * Builds compact pagination items with ellipsis for large page counts.
 */
export function getPaginationItems(
  currentPage: number,
  totalPages: number,
): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const items: Array<number | "ellipsis"> = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) {
    items.push("ellipsis");
  }
  for (let p = left; p <= right; p++) {
    items.push(p);
  }
  if (right < totalPages - 1) {
    items.push("ellipsis");
  }
  items.push(totalPages);
  return items;
}
