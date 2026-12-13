export interface ProcessorInputFile {
  id: string;
  originalName: string;
  safeName: string;
  extension: string;
  mimeType: string;
  buffer: Buffer;
}

export interface ProcessorOutputArtifact {
  fileName: string;
  extension: string;
  mimeType: string;
  buffer: Buffer;
  pageCount?: number;
  width?: number;
  height?: number;
  summary?: Record<string, unknown>;
}

export interface ProcessorContext {
  jobId: string;
  toolSlug: string;
  inputs: ProcessorInputFile[];
  auxiliaryInputs: ProcessorInputFile[];
  options: Record<string, unknown>;
  signal?: AbortSignal;
  onProgress: (progress: number, stage: string) => Promise<void>;
}
