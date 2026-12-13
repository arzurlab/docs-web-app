import { describe, expect, it } from "vitest";
import { summarizeDocumentText } from "../../apps/web/lib/ai/summarize-text";

describe("summarizeDocumentText", () => {
  it("extracts summary, key points, and smart title/ID/date filename", () => {
    const sample = `
ACME Cloud Services Invoice
Invoice #INV-2026-409
Date: 2026-12-13

This invoice covers annual enterprise document processing infrastructure and storage.
Total amount due is $2,400.00 payable within thirty days of receipt.
All PDF redaction and conversion quotas are included for unlimited team seats.
Please remit payment via ACH to the account listed on page two.
    `.trim();

    const res = summarizeDocumentText(sample, "scan-001.pdf", "pdf");
    expect(res.wordCount).toBeGreaterThan(30);
    expect(res.summary.length).toBeGreaterThan(20);
    expect(res.keyPoints.length).toBeGreaterThan(0);
    expect(res.suggestedFilename).toBe("acme-cloud-services-invoice-inv-2026-409-2026-12-13.pdf");
  });

  it("handles scanned/empty text gracefully", () => {
    const res = summarizeDocumentText("   --- Page 1 ---  ", "receipt.pdf", "pdf");
    expect(res.summary).toContain("No selectable text was detected");
    expect(res.keyPoints).toEqual([]);
    expect(res.suggestedFilename).toBe("receipt.pdf");
  });
});
