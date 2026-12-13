export const QUEUE_NAMES = {
  DOCUMENT: "document-jobs",
  CONVERSION: "conversion-jobs",
  IMAGE: "image-jobs",
  OCR: "ocr-jobs",
  AI_BG_REMOVAL: "ai-background-removal-jobs",
  CLEANUP: "cleanup-jobs",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export type ToolAccessLevelType = "PUBLIC_GUEST" | "AUTHENTICATED" | "ADMIN_ONLY";

export type ApplicationRoleType = "USER" | "ADMIN" | "SUPER_ADMIN";

export type JobStatusType =
  | "PENDING"
  | "QUEUED"
  | "PROCESSING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED";

export type ToolCategorySlug =
  | "pdf-organize"
  | "pdf-edit"
  | "pdf-convert"
  | "pdf-security"
  | "pdf-optimize"
  | "convert"
  | "images"
  | "ai"
  | "ocr";

export interface ToolCategoryDefinition {
  slug: ToolCategorySlug;
  name: string;
  description: string;
  icon: string;
  sortOrder: number;
}

export interface ToolOptionField {
  name: string;
  label: string;
  type: "text" | "number" | "select" | "boolean" | "color" | "textarea";
  defaultValue?: string | number | boolean;
  placeholder?: string;
  description?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface ToolDefinition {
  slug: string;
  name: string;
  shortDescription: string;
  description: string;
  categorySlug: ToolCategorySlug;
  icon: string;
  inputFormats: string[];
  outputFormats: string[];
  processingEngine: string;
  workerQueue: string;
  accessLevel: ToolAccessLevelType;
  guestEnabled: boolean;
  isFeatured: boolean;
  maxFileSizeBytes: number;
  maxFilesCount: number;
  sortOrder: number;
  customWorkspace?: "standard" | "pdf-editor" | "signature-studio" | "image-studio" | "bg-remover";
  optionsSchema: ToolOptionField[];
  relatedTools: string[];
}

export interface ConversionPairDefinition {
  pairKey: string;
  sourceFormat: string;
  targetFormat: string;
  category: "office" | "document" | "data" | "image" | "archive";
  processingEngine: string;
  workerQueue: string;
  isLossy: boolean;
  requiresOcr: boolean;
  maxFileSizeBytes: number;
  supportedFeatures: string[];
  limitations: string[];
}

export interface ApiErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ApiSuccessEnvelope<T> {
  ok: true;
  data: T;
}

export type ApiResponseEnvelope<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope;
