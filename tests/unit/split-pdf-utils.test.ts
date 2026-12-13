import { describe, expect, it } from "vitest";
import {
  SPLIT_PDF_PAGE_SIZE,
  buildSplitRanges,
  formatPageNumbersToRanges,
  getPaginationItems,
} from "../../apps/web/components/tools/split-pdf-utils";

describe("split-pdf-utils", () => {
  it("uses 10 pages per pagination view", () => {
    expect(SPLIT_PDF_PAGE_SIZE).toBe(10);
  });

  it("formats sorted page numbers into compact ranges", () => {
    expect(formatPageNumbersToRanges([])).toBe("");
    expect(formatPageNumbersToRanges([1])).toBe("1");
    expect(formatPageNumbersToRanges([1, 2, 3, 5, 7, 8, 9])).toBe("1-3, 5, 7-9");
  });

  it("builds a single range when no splits or removals exist", () => {
    const res = buildSplitRanges(77, new Set(), new Set());
    expect(res.ranges).toBe("1-77");
    expect(res.outputCount).toBe(1);
    expect(res.keptCount).toBe(77);
    expect(res.pageToPart.get(1)).toBe(1);
    expect(res.pageToPart.get(77)).toBe(1);
  });

  it("builds comma-separated groups when split points are marked", () => {
    const res = buildSplitRanges(10, new Set([3, 7]), new Set());
    expect(res.ranges).toBe("1-3, 4-7, 8-10");
    expect(res.outputCount).toBe(3);
    expect(res.keptCount).toBe(10);
    expect(res.pageToPart.get(3)).toBe(1);
    expect(res.pageToPart.get(4)).toBe(2);
    expect(res.pageToPart.get(8)).toBe(3);
  });

  it("keeps non-contiguous pages in one output group when pages are removed without a split", () => {
    const res = buildSplitRanges(6, new Set(), new Set([3]));
    expect(res.ranges).toBe("1-2, 4-6;");
    expect(res.outputCount).toBe(1);
    expect(res.keptCount).toBe(5);
    expect(res.pageToPart.get(3)).toBeUndefined();
    expect(res.pageToPart.get(4)).toBe(1);
  });

  it("combines split points and removed pages using semicolon group separators", () => {
    const res = buildSplitRanges(10, new Set([5]), new Set([3, 8]));
    expect(res.ranges).toBe("1-2, 4-5; 6-7, 9-10");
    expect(res.outputCount).toBe(2);
    expect(res.keptCount).toBe(8);
    expect(res.pageToPart.get(5)).toBe(1);
    expect(res.pageToPart.get(6)).toBe(2);
  });

  it("returns empty ranges when all pages are removed", () => {
    const res = buildSplitRanges(3, new Set([1]), new Set([1, 2, 3]));
    expect(res.ranges).toBe("");
    expect(res.outputCount).toBe(0);
    expect(res.keptCount).toBe(0);
  });

  it("generates compact pagination items with ellipsis for many pages", () => {
    expect(getPaginationItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(getPaginationItems(1, 8)).toEqual([1, 2, "ellipsis", 8]);
    expect(getPaginationItems(5, 10)).toEqual([1, "ellipsis", 4, 5, 6, "ellipsis", 10]);
  });
});
