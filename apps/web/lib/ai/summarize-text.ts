import { sanitizeFilename } from "@ekasaar/validation";

export interface SmartSummaryResult {
  summary: string;
  keyPoints: string[];
  suggestedFilename: string;
  wordCount: number;
}

const STOPWORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "you", "your", "all", "can", "will",
  "one", "two", "out", "use", "any", "our", "their", "there", "they", "which",
  "when", "what", "where", "who", "how", "into", "more", "than", "also", "been",
  "being", "would", "could", "should", "about", "after", "before", "other",
  "such", "only", "page", "document", "file",
]);

function normalizeText(raw: string): string {
  return raw
    .replace(/^---\s*Page\s+\d+\s*---$/gim, "\n")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitSentences(text: string): string[] {
  const candidates = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 20 && /[a-zA-Z0-9]{3,}/.test(s));

  // Deduplicate near-identical lines
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const s of candidates) {
    const key = s.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(s);
    }
  }
  return unique;
}

function extractDateToken(text: string): string | null {
  // ISO date: 2025-03-14
  const iso = /\b(20\d{2}|19\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/.exec(text);
  if (iso) {
    return `${iso[1]}-${iso[2]!.padStart(2, "0")}-${iso[3]!.padStart(2, "0")}`;
  }
  // Month name + year: March 14, 2025 or March 2025
  const months: Record<string, string> = {
    jan: "01", january: "01",
    feb: "02", february: "02",
    mar: "03", march: "03",
    apr: "04", april: "04",
    may: "05",
    jun: "06", june: "06",
    jul: "07", july: "07",
    aug: "08", august: "08",
    sep: "09", sept: "09", september: "09",
    oct: "10", october: "10",
    nov: "11", november: "11",
    dec: "12", december: "12",
  };
  const named = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?:\d{1,2},?\s+)?(20\d{2}|19\d{2})\b/i.exec(
    text,
  );
  if (named) {
    const m = months[named[1]!.toLowerCase()];
    if (m) return `${named[2]}-${m}`;
  }
  return null;
}

function extractIdToken(text: string): string | null {
  const match =
    /\b(?:invoice|inv|order|ref|contract|quote|po|id|case|ticket)\b(?:[ \t]+(?:#|no\.?|number)[ \t]*[:#-]?|[ \t]*[:#-])[ \t]*((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{2,18})\b/i.exec(
      text,
    );
  if (!match) return null;
  const token = match[1]!.replace(/[^a-zA-Z0-9-]/g, "").toLowerCase();
  if (token.length < 3) return null;
  return token;
}

function extractTitleSlug(lines: string[], fallbackStem: string): string {
  const docTypeKeywords = [
    "invoice",
    "receipt",
    "contract",
    "agreement",
    "proposal",
    "statement",
    "report",
    "resume",
    "curriculum vitae",
    "letter",
    "memo",
    "specification",
    "manual",
    "summary",
    "policy",
  ];

  // Prefer a clean early heading line (3..65 chars, mostly words)
  for (const line of lines.slice(0, 12)) {
    const cleaned = line.replace(/^[#*\-\s]+/, "").trim();
    if (cleaned.length < 4 || cleaned.length > 65) continue;
    if (/^\d+$/.test(cleaned)) continue;
    if (/^https?:\/\//i.test(cleaned)) continue;

    const lower = cleaned.toLowerCase();
    const hasDocKeyword = docTypeKeywords.some((kw) => lower.includes(kw));
    const wordCount = cleaned.split(/\s+/).length;
    if (hasDocKeyword || (wordCount >= 2 && wordCount <= 8 && !/[.!?]$/.test(cleaned))) {
      const slug = cleaned
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 42);
      if (slug.length >= 3) return slug;
    }
  }

  return (
    fallbackStem
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "document"
  );
}

export function summarizeDocumentText(
  rawText: string,
  originalFilename: string,
  extension: string,
): SmartSummaryResult {
  const ext = extension.toLowerCase().replace(/^\./, "") || "pdf";
  const stem = originalFilename.replace(/\.[^.]+$/, "");
  const cleanText = normalizeText(rawText);
  const words = cleanText ? cleanText.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;

  if (cleanText.length < 15) {
    return {
      summary:
        "No selectable text was detected in this document (it may be scanned or image-based). Try running OCR Extract Text first.",
      keyPoints: [],
      suggestedFilename: sanitizeFilename(`${stem || "document"}.${ext}`, ext),
      wordCount,
    };
  }

  const sentences = splitSentences(cleanText);
  const tf = new Map<string, number>();
  for (const w of words) {
    const tok = w.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (tok.length >= 3 && !STOPWORDS.has(tok)) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
  }

  const scored = sentences.map((sentence, idx) => {
    const tokens = sentence
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9]/g, ""))
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t));

    let score = 0;
    for (const t of tokens) {
      score += tf.get(t) ?? 0;
    }
    const normScore = tokens.length > 0 ? score / Math.sqrt(tokens.length) : 0;
    const positionBoost = idx < 3 ? 1.25 : idx < 8 ? 1.1 : 1.0;
    const dataBoost = /\d/.test(sentence) ? 1.12 : 1.0;
    const lengthPenalty = sentence.length > 260 ? 0.8 : 1.0;

    return {
      idx,
      sentence,
      score: normScore * positionBoost * dataBoost * lengthPenalty,
    };
  });

  const topK = [...scored]
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .sort((a, b) => a.idx - b.idx);

  const keyPoints = topK.map((item) => item.sentence);
  const summaryParts = topK.slice(0, 2).map((item) => item.sentence);
  let summary = summaryParts.join(" ");
  if (!summary) {
    summary = cleanText.slice(0, 320);
  }
  if (summary.length > 420) {
    summary = `${summary.slice(0, 417).trimEnd()}...`;
  }

  const lines = cleanText
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const headText = lines.slice(0, 20).join("\n");
  const titleSlug = extractTitleSlug(lines, stem);
  const idToken = extractIdToken(headText);
  const dateToken = extractDateToken(headText);

  const nameParts = [titleSlug];
  if (idToken && !titleSlug.includes(idToken)) {
    nameParts.push(idToken);
  }
  if (dateToken && !titleSlug.includes(dateToken)) {
    nameParts.push(dateToken);
  }

  const rawSuggested = `${nameParts.join("-")}.${ext}`;
  const suggestedFilename = sanitizeFilename(rawSuggested, ext);

  return {
    summary,
    keyPoints,
    suggestedFilename,
    wordCount,
  };
}
