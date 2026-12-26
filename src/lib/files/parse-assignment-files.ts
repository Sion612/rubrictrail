import { bareCriterionName, cleanHeading, flattenedTableCriterion, hasWeightHeader, isWeightCell, parsePointCriterionLine, parseRubricCriterionLine, rubricColumns, rubricHeading, tableCriterion } from "@/lib/files/rubric-lines";
import { structuredLines, type TextLine } from "@/lib/files/structured-lines";
import { INSTRUCTION, INSTRUCTION_HEADING, instructionLines } from "@/lib/files/requirements";
import { compactHan, fieldText, normalizeNumbers, withoutBullet } from "@/lib/files/text-matching";
import { deadlineMatches, isDeadlineTime, normalizeDateForInput } from "@/lib/files/deadlines";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_COUNT = 10;
const MAX_TOTAL_FILE_SIZE_BYTES = 25 * 1024 * 1024;
const MAX_EXTRACTED_TEXT_CHARACTERS = 2_000_000;
const MAX_EXTRACTED_TEXT_LINES = 50_000;
const MAX_EXTRACTED_TEXT_WORDS = 100_000;
const MAX_PDF_PAGES = 200;
const MAX_TOTAL_PDF_PAGES = 400;
const MAX_IMAGE_DIMENSION = 16_384;
const MAX_IMAGE_PIXELS = 20_000_000;
const MAX_EVIDENCE_EXCERPT_CHARACTERS = 500;
const UNSAFE_FILE_NAME_CHARACTER = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;

export const ASSIGNMENT_FILE_MAX_BYTES = MAX_FILE_SIZE_BYTES;
export const ASSIGNMENT_FILE_MAX_COUNT = MAX_FILE_COUNT;
export const ASSIGNMENT_FILES_MAX_TOTAL_BYTES = MAX_TOTAL_FILE_SIZE_BYTES;
export const ASSIGNMENT_EXTRACTED_TEXT_MAX_CHARACTERS =
  MAX_EXTRACTED_TEXT_CHARACTERS;
export const ASSIGNMENT_EXTRACTED_TEXT_MAX_LINES = MAX_EXTRACTED_TEXT_LINES;
export const ASSIGNMENT_EXTRACTED_TEXT_MAX_WORDS = MAX_EXTRACTED_TEXT_WORDS;
export const ASSIGNMENT_PDF_MAX_PAGES = MAX_PDF_PAGES;
export const ASSIGNMENT_PDFS_MAX_TOTAL_PAGES = MAX_TOTAL_PDF_PAGES;
export const ASSIGNMENT_IMAGE_MAX_DIMENSION = MAX_IMAGE_DIMENSION;
export const ASSIGNMENT_IMAGE_MAX_PIXELS = MAX_IMAGE_PIXELS;
export const ASSIGNMENT_EVIDENCE_EXCERPT_MAX_CHARACTERS =
  MAX_EVIDENCE_EXCERPT_CHARACTERS;

export type AssignmentFileErrorCode =
  | "UNSUPPORTED_FILE_TYPE"
  | "INVALID_FILE_NAME"
  | "FILE_TOO_LARGE"
  | "TOO_MANY_FILES"
  | "TOTAL_FILE_SIZE_TOO_LARGE"
  | "EXTRACTED_TEXT_TOO_LARGE"
  | "EXTRACTED_TEXT_TOO_MANY_LINES"
  | "EXTRACTED_TEXT_TOO_MANY_WORDS"
  | "PDF_TOO_MANY_PAGES"
  | "TOTAL_PDF_PAGES_TOO_LARGE"
  | "EMPTY_FILE"
  | "INVALID_TEXT_ENCODING"
  | "INVALID_IMAGE"
  | "IMAGE_DIMENSIONS_TOO_LARGE"
  | "OCR_UNAVAILABLE"
  | "OCR_NO_TEXT"
  | "SCANNED_NO_TEXT"
  | "ENCRYPTED_PDF"
  | "PARSER_UNAVAILABLE"
  | "CORRUPT_DOCUMENT";

export type AssignmentImageKind = "png" | "jpeg" | "webp";
export type AssignmentFileKind = "txt" | "docx" | "pdf" | AssignmentImageKind;
export type AssignmentSourceOrigin = "extracted" | "ocr";

export interface AssignmentImageOcrProgress {
  fileName: string;
  currentFile: number;
  totalFiles: number;
  phase: "loading" | "recognizing";
  progress: number | null;
}

export interface AssignmentImageOcrSession {
  recognize(file: File, onProgress: (progress: number) => void): Promise<string>;
  terminate(): Promise<void>;
}

export interface AssignmentImageOcrAdapter {
  inspect(
    file: File,
    expectedKind: AssignmentImageKind,
  ): Promise<{ width: number; height: number }>;
  createSession(): Promise<AssignmentImageOcrSession>;
}

export interface ParseAssignmentFilesOptions {
  imageOcrAdapter?: AssignmentImageOcrAdapter;
  onImageOcrProgress?: (progress: AssignmentImageOcrProgress) => void;
}

export class AssignmentFileParseError extends Error {
  readonly code: AssignmentFileErrorCode;
  readonly fileName: string | null;

  constructor(
    code: AssignmentFileErrorCode,
    message: string,
    fileName: string | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AssignmentFileParseError";
    this.code = code;
    this.fileName = fileName;
  }
}

export class AssignmentFileBatchParseError extends Error {
  readonly failures: readonly SkippedAssignmentFile[];

  constructor(failures: readonly SkippedAssignmentFile[]) {
    super("None of the selected files could be read safely.");
    this.name = "AssignmentFileBatchParseError";
    this.failures = failures;
  }
}

export interface ParsedAssignmentPage {
  pageNumber: number;
  text: string;
  /** Character offsets in the merged ParsedAssignmentFiles.text value. */
  startOffset: number;
  endOffset: number;
}

export interface ParsedAssignmentSource {
  id: string;
  fileName: string;
  kind: AssignmentFileKind;
  origin: AssignmentSourceOrigin;
  mediaType: string;
  sizeBytes: number;
  lastModified: number | null;
  text: string;
  wordCount: number;
  /** Character offsets in the merged ParsedAssignmentFiles.text value. */
  startOffset: number;
  endOffset: number;
  pageCount: number | null;
  pages: ParsedAssignmentPage[];
}

export interface SkippedAssignmentFile {
  inputIndex: number;
  fileName: string;
  code: AssignmentFileErrorCode;
  message: string;
}

export interface ParsedAssignmentFiles {
  text: string;
  sources: ParsedAssignmentSource[];
  totalBytes: number;
  wordCount: number;
}

export interface RecoveredAssignmentFiles {
  parsed: ParsedAssignmentFiles;
  skippedFiles: SkippedAssignmentFile[];
  selectedFileCount: number;
}

export interface UploadedSourceEvidence {
  sourceId: string | null;
  fileName: string | null;
  page: number | null;
  excerpt: string;
  startOffset: number;
  endOffset: number;
  origin?: AssignmentSourceOrigin;
}

export type UploadedSummaryFieldStatus = "found" | "inferred" | "missing";

export interface UploadedSummaryField<T> {
  value: T | null;
  raw: string | null;
  status: UploadedSummaryFieldStatus;
  evidence: UploadedSourceEvidence | null;
}

export interface UploadedRubricCriterion {
  name: string;
  /** Intake only. Keep marks out of the percentage and saved-project fields. */
  pointLabel?: string;
  /** Null means the source did not explicitly state a weight. */
  weight: number | null;
  evidence: UploadedSourceEvidence;
}

export interface UploadedRubricSummary {
  status: "complete" | "incomplete";
  criteria: UploadedRubricCriterion[];
  /** Only populated when every detected criterion has an explicit weight. */
  totalWeight: number | null;
  message: string;
}

export interface DeadlineCandidate {
  raw: string;
  /** Null for ambiguous or impossible dates. Always preserve the source line. */
  iso: string | null;
  needsConfirmation?: boolean;
  evidence: UploadedSourceEvidence;
}

export interface UploadedAssignmentSummary {
  /** Intake-only. No full source or deadline candidates are saved with a project. */
  deadlineCandidates?: DeadlineCandidate[];
  instructions?: UploadedSourceEvidence[];
  reviewCandidates?: UploadedRubricCriterion[];
  instructionsTruncated?: boolean;
  status: "complete" | "incomplete";
  title: UploadedSummaryField<string>;
  dueDate: UploadedSummaryField<string>;
  wordCount: UploadedSummaryField<number>;
  citationStyle: UploadedSummaryField<string>;
  rubric: UploadedRubricSummary;
  warnings: string[];
}

interface LocallyParsedFile {
  text: string;
  lineCount: number;
  wordCount: number;
  pageCount: number | null;
  pages: Array<{
    pageNumber: number;
    text: string;
    startOffset: number;
    endOffset: number;
  }>;
}

interface RemainingExtractionLimits {
  characters: number;
  lines: number;
  words: number;
  onPdfPagesDiscovered: (pageCount: number) => void;
}

interface PdfTextItemLike {
  str?: unknown;
  hasEOL?: unknown;
}

interface PdfPageLike {
  getTextContent(): Promise<{ items: unknown[] }>;
}

interface PdfDocumentLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
  destroy?: () => Promise<void> | void;
}

interface PdfLoadingTaskLike {
  promise: Promise<PdfDocumentLike>;
}

interface PdfModuleLike {
  getDocument(options: {
    data: Uint8Array;
    enableScripting: boolean;
    isEvalSupported: boolean;
    useSystemFonts: boolean;
  }): PdfLoadingTaskLike;
  GlobalWorkerOptions?: { workerSrc: string };
}

interface MammothModuleLike {
  extractRawText?: (options: {
    arrayBuffer: ArrayBuffer;
  }) => Promise<{ value: string }>;
  default?: {
    extractRawText?: (options: {
      arrayBuffer: ArrayBuffer;
    }) => Promise<{ value: string }>;
  };
}

const MIME_KIND_MAP: Readonly<Record<string, AssignmentFileKind>> = {
  "text/plain": "txt",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
};

const EXTENSION_KIND_MAP: Readonly<Record<string, AssignmentFileKind>> = {
  txt: "txt",
  pdf: "pdf",
  docx: "docx",
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  webp: "webp",
};

function isImageKind(kind: AssignmentFileKind): kind is AssignmentImageKind {
  return kind === "png" || kind === "jpeg" || kind === "webp";
}

class ImageOcrBatch {
  private readonly options: ParseAssignmentFilesOptions;
  private readonly totalFiles: number;
  private adapterPromise: Promise<AssignmentImageOcrAdapter> | null = null;
  private sessionPromise: Promise<AssignmentImageOcrSession> | null = null;
  private currentFile = 0;

  constructor(options: ParseAssignmentFilesOptions, totalFiles: number) {
    this.options = options;
    this.totalFiles = totalFiles;
  }

  private progress(
    file: File,
    phase: AssignmentImageOcrProgress["phase"],
    progress: number | null,
  ): void {
    this.options.onImageOcrProgress?.({
      fileName: file.name,
      currentFile: this.currentFile,
      totalFiles: this.totalFiles,
      phase,
      progress,
    });
  }

  private adapter(): Promise<AssignmentImageOcrAdapter> {
    this.adapterPromise ??= this.options.imageOcrAdapter
      ? Promise.resolve(this.options.imageOcrAdapter)
      : import("./local-image-ocr").then((module) => module.browserImageOcrAdapter);
    return this.adapterPromise;
  }

  private async session(file: File): Promise<AssignmentImageOcrSession> {
    if (!this.sessionPromise) {
      this.progress(file, "loading", null);
      this.sessionPromise = this.adapter().then((adapter) => adapter.createSession());
    }
    try {
      return await this.sessionPromise;
    } catch (error) {
      throw new AssignmentFileParseError(
        "OCR_UNAVAILABLE",
        `Local OCR could not start for "${file.name}". Try another supported file or paste the text instead.`,
        file.name,
        { cause: error },
      );
    }
  }

  async recognize(
    file: File,
    kind: AssignmentImageKind,
    limits: RemainingExtractionLimits,
  ): Promise<LocallyParsedFile> {
    this.currentFile += 1;
    this.progress(file, "loading", null);

    let adapter: AssignmentImageOcrAdapter;
    try {
      adapter = await this.adapter();
    } catch (error) {
      throw new AssignmentFileParseError(
        "OCR_UNAVAILABLE",
        `Local OCR could not load for "${file.name}". Try again or paste the text instead.`,
        file.name,
        { cause: error },
      );
    }

    let dimensions: { width: number; height: number };
    try {
      dimensions = await adapter.inspect(file, kind);
    } catch (error) {
      throw new AssignmentFileParseError(
        "INVALID_IMAGE",
        `"${file.name}" is damaged or does not match its declared PNG, JPEG, or WebP type.`,
        file.name,
        { cause: error },
      );
    }

    const { width, height } = dimensions;
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width <= 0 ||
      height <= 0
    ) {
      throw new AssignmentFileParseError(
        "INVALID_IMAGE",
        `"${file.name}" has invalid image dimensions.`,
        file.name,
      );
    }
    if (
      width > MAX_IMAGE_DIMENSION ||
      height > MAX_IMAGE_DIMENSION ||
      width * height > MAX_IMAGE_PIXELS
    ) {
      throw new AssignmentFileParseError(
        "IMAGE_DIMENSIONS_TOO_LARGE",
        `"${file.name}" exceeds the ${MAX_IMAGE_DIMENSION.toLocaleString("en-US")}-pixel side or ${MAX_IMAGE_PIXELS.toLocaleString("en-US")}-pixel decoded-image limit.`,
        file.name,
      );
    }

    const session = await this.session(file);
    let rawText: string;
    try {
      this.progress(file, "recognizing", 0);
      rawText = await session.recognize(file, (progress) => {
        this.progress(file, "recognizing", progress);
      });
    } catch (error) {
      throw new AssignmentFileParseError(
        "OCR_UNAVAILABLE",
        `Local OCR could not read "${file.name}". Try a clearer image or paste the text instead.`,
        file.name,
        { cause: error },
      );
    }

    const text = normalizeExtractedText(rawText);
    if (!text.trim()) {
      throw new AssignmentFileParseError(
        "OCR_NO_TEXT",
        `Local OCR found no readable English or Simplified Chinese text in "${file.name}".`,
        file.name,
      );
    }
    const metrics = extractedTextMetrics(text, file, limits);
    this.progress(file, "recognizing", 1);
    return { text, ...metrics, pageCount: null, pages: [] };
  }

  async terminate(): Promise<void> {
    if (!this.sessionPromise) return;
    try {
      const session = await this.sessionPromise;
      await session.terminate();
    } catch {
      // Cleanup is best effort and must not replace the stable parse result/error.
    }
  }
}

const CITATION_STYLE_PATTERN =
  /\b(?:APA(?:\s*(?:6|6th|7|7th)(?:\s+edition)?)?|Harvard(?!\s+(?:Business School|University|Business Review))|Chicago|MLA|IEEE|OSCOLA|Vancouver|GB\/T\s*7714(?:-\d{4})?)\b/giu;

const RUBRIC_HEADING_PATTERN =
  /^(?:.{1,160}\s+[-–—|:]\s+)?(?:(?:(?:assessment|grading|marking|evaluation)\s+)?(?:rubric|criteria)(?:\s+(?:and|&)\s+weightings?)?|(?:criterion|criteria)\s*[|\t]\s*weight(?:ing)?(?:\s*\(%\))?(?:\s*[|\t]\s*(?:description|descriptor))?|(?:考核|评分|评估|打分)(?:标准|细则|项目|依据|量表))\s*(?:[（(]\s*(?:总分\s*|满分\s*)?[\d０-９]{1,3}\s*(?:分|marks?|points?|pts?)\s*[）)])?\s*[:：]?$/iu;

const RUBRIC_END_HEADING_PATTERN =
  /^(?:submission requirements?|deadline|due date|academic integrity|referenc(?:e|es|ing)|bibliography|appendix|learning outcomes?|assignment task|deliverables?|case (?:data|pack)|penalties|案例数据|评分扣分|提交要求|截止日期|学术诚信|参考文献|附录|作业要求)\s*[:：]?$/iu;

const RECOVERABLE_PER_FILE_ERROR_CODES = new Set<AssignmentFileErrorCode>([
  "UNSUPPORTED_FILE_TYPE",
  "INVALID_FILE_NAME",
  "FILE_TOO_LARGE",
  "EMPTY_FILE",
  "INVALID_TEXT_ENCODING",
  "INVALID_IMAGE",
  "IMAGE_DIMENSIONS_TOO_LARGE",
  "OCR_UNAVAILABLE",
  "OCR_NO_TEXT",
  "SCANNED_NO_TEXT",
  "ENCRYPTED_PDF",
  "PDF_TOO_MANY_PAGES",
  "CORRUPT_DOCUMENT",
]);

/**
 * Parses assignment files entirely in the browser. DOCX and PDF parsers are
 * loaded only when their file type is encountered so TXT-only use stays light.
 */
export async function parseAssignmentFiles(
  files: readonly File[],
  options: ParseAssignmentFilesOptions = {},
): Promise<ParsedAssignmentFiles> {
  if (files.length === 0) {
    throw new AssignmentFileParseError(
      "EMPTY_FILE",
      "Choose at least one assignment file.",
    );
  }

  if (files.length > MAX_FILE_COUNT) {
    throw new AssignmentFileParseError(
      "TOO_MANY_FILES",
      `Choose no more than ${MAX_FILE_COUNT} assignment files at once.`,
    );
  }

  const validatedFiles = files.map((file, inputIndex) => ({
    file,
    inputIndex,
    kind: validateFile(file),
  }));
  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  if (totalBytes > MAX_TOTAL_FILE_SIZE_BYTES) {
    throw new AssignmentFileParseError(
      "TOTAL_FILE_SIZE_TOO_LARGE",
      "The selected files exceed the 25 MiB combined limit.",
    );
  }

  const parsedFiles: Array<{
    file: File;
    inputIndex: number;
    kind: AssignmentFileKind;
    parsed: LocallyParsedFile;
  }> = [];
  let extractedCharacterCount = 0;
  let extractedLineCount = 0;
  let extractedWordCount = 0;
  let discoveredPdfPageCount = 0;
  const imageOcr = new ImageOcrBatch(
    options,
    validatedFiles.filter(({ kind }) => isImageKind(kind)).length,
  );

  try {
    // Keep input order stable and avoid loading several large documents at once.
    for (const { file, inputIndex, kind } of validatedFiles) {
      const separatorLength = parsedFiles.length > 0 ? 2 : 0;
      const separatorLineCount = parsedFiles.length > 0 ? 1 : 0;
      const remainingCharacters =
        MAX_EXTRACTED_TEXT_CHARACTERS - extractedCharacterCount - separatorLength;
      const remainingLines =
        MAX_EXTRACTED_TEXT_LINES - extractedLineCount - separatorLineCount;
      const remainingWords = MAX_EXTRACTED_TEXT_WORDS - extractedWordCount;
      if (remainingCharacters <= 0) throw extractedTextTooLargeError(file);
      if (remainingLines <= 0) throw extractedTextTooManyLinesError(file);
      if (remainingWords <= 0) throw extractedTextTooManyWordsError(file);

      const parsed = await parseSingleFile(
        file,
        kind,
        {
          characters: remainingCharacters,
          lines: remainingLines,
          words: remainingWords,
          onPdfPagesDiscovered: (pageCount) => {
            const nextPageCount = discoveredPdfPageCount + pageCount;
            if (nextPageCount > MAX_TOTAL_PDF_PAGES) {
              throw totalPdfPagesTooLargeError(file);
            }
            discoveredPdfPageCount = nextPageCount;
          },
        },
        imageOcr,
      );
      parsedFiles.push({ file, inputIndex, kind, parsed });
      extractedCharacterCount += separatorLength + parsed.text.length;
      extractedLineCount += separatorLineCount + parsed.lineCount;
      extractedWordCount += parsed.wordCount;
    }

    return mergeParsedAssignmentFiles(parsedFiles, totalBytes);
  } finally {
    await imageOcr.terminate();
  }
}

/**
 * Parses a user-selected file batch while retaining files that can be read.
 * Selection-wide count and byte limits remain strict; only per-file failures
 * are recoverable. The strict parser above remains the default for callers
 * such as pasted-text intake that require all supplied sources to succeed.
 */
export async function parseAssignmentFilesWithRecovery(
  files: readonly File[],
  options: ParseAssignmentFilesOptions = {},
): Promise<RecoveredAssignmentFiles> {
  if (files.length === 0) {
    throw new AssignmentFileParseError(
      "EMPTY_FILE",
      "Choose at least one assignment file.",
    );
  }
  if (files.length > MAX_FILE_COUNT) {
    throw new AssignmentFileParseError(
      "TOO_MANY_FILES",
      `Choose no more than ${MAX_FILE_COUNT} assignment files at once.`,
    );
  }

  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  if (totalBytes > MAX_TOTAL_FILE_SIZE_BYTES) {
    throw new AssignmentFileParseError(
      "TOTAL_FILE_SIZE_TOO_LARGE",
      "The selected files exceed the 25 MiB combined limit.",
    );
  }

  const parsedFiles: Array<{
    file: File;
    inputIndex: number;
    kind: AssignmentFileKind;
    parsed: LocallyParsedFile;
  }> = [];
  const skippedFiles: SkippedAssignmentFile[] = [];
  let extractedCharacterCount = 0;
  let extractedLineCount = 0;
  let extractedWordCount = 0;
  let discoveredPdfPageCount = 0;
  const imageOcr = new ImageOcrBatch(
    options,
    files.filter((file) => {
      const kind = detectFileKind(file);
      return kind !== null && isImageKind(kind);
    }).length,
  );

  try {
    // Parse sequentially so one large or damaged source cannot fan out memory use.
    for (const [inputIndex, file] of files.entries()) {
      try {
        const kind = validateFile(file);
        const separatorLength = parsedFiles.length > 0 ? 2 : 0;
        const separatorLineCount = parsedFiles.length > 0 ? 1 : 0;
        const remainingCharacters =
          MAX_EXTRACTED_TEXT_CHARACTERS - extractedCharacterCount - separatorLength;
        const remainingLines =
          MAX_EXTRACTED_TEXT_LINES - extractedLineCount - separatorLineCount;
        const remainingWords = MAX_EXTRACTED_TEXT_WORDS - extractedWordCount;
        if (remainingCharacters <= 0) throw extractedTextTooLargeError(file);
        if (remainingLines <= 0) throw extractedTextTooManyLinesError(file);
        if (remainingWords <= 0) throw extractedTextTooManyWordsError(file);

        const parsed = await parseSingleFile(
          file,
          kind,
          {
            characters: remainingCharacters,
            lines: remainingLines,
            words: remainingWords,
            onPdfPagesDiscovered: (pageCount) => {
              const nextPageCount = discoveredPdfPageCount + pageCount;
              if (nextPageCount > MAX_TOTAL_PDF_PAGES) {
                throw totalPdfPagesTooLargeError(file);
              }
              discoveredPdfPageCount = nextPageCount;
            },
          },
          imageOcr,
        );
        parsedFiles.push({ file, inputIndex, kind, parsed });
        extractedCharacterCount += separatorLength + parsed.text.length;
        extractedLineCount += separatorLineCount + parsed.lineCount;
        extractedWordCount += parsed.wordCount;
      } catch (error) {
        if (!(error instanceof AssignmentFileParseError)) {
          throw error;
        }
        if (!RECOVERABLE_PER_FILE_ERROR_CODES.has(error.code)) {
          throw error;
        }
        skippedFiles.push(skippedAssignmentFile(inputIndex, file, error));
      }
    }

    if (parsedFiles.length === 0) {
      throw new AssignmentFileBatchParseError(skippedFiles);
    }

    return {
      parsed: mergeParsedAssignmentFiles(
        parsedFiles,
        parsedFiles.reduce((total, item) => total + item.file.size, 0),
      ),
      skippedFiles,
      selectedFileCount: files.length,
    };
  } finally {
    await imageOcr.terminate();
  }
}

function mergeParsedAssignmentFiles(
  parsedFiles: Array<{
    file: File;
    inputIndex: number;
    kind: AssignmentFileKind;
    parsed: LocallyParsedFile;
  }>,
  totalBytes: number,
): ParsedAssignmentFiles {
  let mergedText = "";
  const sources: ParsedAssignmentSource[] = [];

  parsedFiles.forEach(({ file, inputIndex, kind, parsed }, index) => {
    if (index > 0) {
      mergedText += "\n\n";
    }

    const startOffset = mergedText.length;
    mergedText += parsed.text;
    const endOffset = mergedText.length;

    sources.push({
      id: `source-${inputIndex + 1}`,
      fileName: file.name,
      kind,
      origin: isImageKind(kind) ? "ocr" : "extracted",
      mediaType: file.type || mediaTypeForKind(kind),
      sizeBytes: file.size,
      lastModified:
        typeof file.lastModified === "number" ? file.lastModified : null,
      text: parsed.text,
      wordCount: parsed.wordCount,
      startOffset,
      endOffset,
      pageCount: parsed.pageCount,
      pages: parsed.pages.map((page) => ({
        ...page,
        startOffset: page.startOffset + startOffset,
        endOffset: page.endOffset + startOffset,
      })),
    });
  });

  return {
    text: mergedText,
    sources,
    totalBytes,
    wordCount: parsedFiles.reduce(
      (total, item) => total + item.parsed.wordCount,
      0,
    ),
  };
}

function skippedAssignmentFile(
  inputIndex: number,
  file: File,
  error: AssignmentFileParseError,
): SkippedAssignmentFile {
  return {
    inputIndex,
    fileName: safeDisplayFileName(error.fileName ?? file.name, inputIndex),
    code: error.code,
    message: error.message,
  };
}

function safeDisplayFileName(value: string, inputIndex: number): string {
  const normalized = value
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!normalized) {
    return `File ${inputIndex + 1}`;
  }
  return normalized.length > 255
    ? `${normalized.slice(0, 254)}…`
    : normalized;
}

/**
 * A conservative, deterministic fallback for uploaded documents. It only
 * returns values present in the source text. Missing rubric weights remain
 * null; no weighting or grading data is inferred.
 */
export function buildUploadedAssignmentSummary(
  input: ParsedAssignmentFiles | string,
  options: { rubricSourceId?: string } = {},
): UploadedAssignmentSummary {
  if (
    typeof input === "string" &&
    input.length > MAX_EXTRACTED_TEXT_CHARACTERS
  ) {
    throw extractedTextTooLargeError(null);
  }
  const text = typeof input === "string" ? normalizeExtractedText(input) : input.text;
  const sources = typeof input === "string" ? [] : input.sources;
  extractedTextMetrics(text, null, {
    characters: MAX_EXTRACTED_TEXT_CHARACTERS,
    lines: MAX_EXTRACTED_TEXT_LINES,
    words: MAX_EXTRACTED_TEXT_WORDS,
  });
  const originalLines = toTextLines(text);
  const lines = structuredLines(originalLines, RUBRIC_HEADING_PATTERN);

  const title = extractTitle(lines, sources);
  const deadlineCandidates = extractDeadlines(originalLines, sources);
  const first = deadlineCandidates[0];
  const dueDate: UploadedSummaryField<string> =
    first?.iso && deadlineCandidates.length < 6 &&
      deadlineCandidates.every((item) => item.iso === first.iso && !item.needsConfirmation)
      ? { status: "found", value: first.raw, raw: first.raw, evidence: first.evidence }
      : missingField();
  const wordCount = extractWordCount(originalLines, sources);
  const citationStyle = extractCitationStyle(originalLines, sources);
  const rubric = extractRubric(lines, sources, text, options.rubricSourceId);
  const { instructions, candidates } = instructionLines(
    lines,
    new Set(sources.map((source) => source.startOffset)),
    rubric.criteria.map(({ evidence }) => evidence),
    RUBRIC_HEADING_PATTERN,
  );
  const warnings: string[] = [];

  if (title.status === "missing") {
    warnings.push("Assignment title was not found in the uploaded text.");
  } else if (title.status === "inferred") {
    warnings.push(
      "The title was inferred from the first heading; verify it against the brief.",
    );
  }
  if (dueDate.status === "missing") {
    warnings.push(deadlineCandidates.length
      ? "Check the deadline against the source and choose a date."
      : "Due date was not found; add it before relying on the plan.");
  }
  if (wordCount.status === "missing") {
    warnings.push("Word count was not found in the uploaded text.");
  }
  if (citationStyle.status === "missing") {
    warnings.push("Citation or referencing style was not found.");
  }
  if (rubric.status === "incomplete") {
    warnings.push(rubric.message);
  }

  const allFieldsFound = [title, dueDate, wordCount, citationStyle].every(
    (field) => field.status === "found",
  );

  return {
    status: allFieldsFound && rubric.status === "complete" ? "complete" : "incomplete",
    title,
    dueDate,
    deadlineCandidates,
    instructions: instructions.slice(0, 50).map((line) => evidenceForLine(line, sources)),
    reviewCandidates: candidates.slice(0, 50).map(({ line, ...item }) => ({
      ...item, evidence: evidenceForLine(line, sources),
    })),
    instructionsTruncated: instructions.length + candidates.length > 50,
    wordCount,
    citationStyle,
    rubric,
    warnings,
  };
}

function validateFile(file: File): AssignmentFileKind {
  if (
    !file.name.trim() ||
    file.name.length > 255 ||
    UNSAFE_FILE_NAME_CHARACTER.test(file.name)
  ) {
    throw new AssignmentFileParseError(
      "INVALID_FILE_NAME",
      file.name.trim()
        ? "A selected file name is unsafe or longer than 255 characters. Rename it before trying again."
        : "A selected file has no usable name. Rename it before trying again.",
      null,
    );
  }
  const kind = detectFileKind(file);
  if (!kind) {
    throw new AssignmentFileParseError(
      "UNSUPPORTED_FILE_TYPE",
      `"${file.name}" is not a supported TXT, DOCX, PDF, PNG, JPEG, or WebP file.`,
      file.name,
    );
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new AssignmentFileParseError(
      "FILE_TOO_LARGE",
      `"${file.name}" is larger than the 10 MiB per-file limit.`,
      file.name,
    );
  }
  if (file.size === 0) {
    throw new AssignmentFileParseError(
      "EMPTY_FILE",
      `"${file.name}" is empty.`,
      file.name,
    );
  }
  return kind;
}

function detectFileKind(file: File): AssignmentFileKind | null {
  const extension = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (extension && EXTENSION_KIND_MAP[extension]) {
    return EXTENSION_KIND_MAP[extension];
  }
  return MIME_KIND_MAP[file.type.toLowerCase()] ?? null;
}

async function parseSingleFile(
  file: File,
  kind: AssignmentFileKind,
  limits: RemainingExtractionLimits,
  imageOcr: ImageOcrBatch,
): Promise<LocallyParsedFile> {
  if (kind === "txt") {
    return parseTextFile(file, limits);
  }
  if (kind === "docx") {
    return parseDocxFile(file, limits);
  }
  if (isImageKind(kind)) {
    const extension = file.name.toLowerCase().match(/\.([a-z0-9]+)$/u)?.[1];
    const extensionKind = extension ? EXTENSION_KIND_MAP[extension] : undefined;
    const mimeKind = file.type ? MIME_KIND_MAP[file.type.toLowerCase()] : undefined;
    if (
      extensionKind &&
      mimeKind &&
      (extensionKind !== mimeKind || !isImageKind(mimeKind))
    ) {
      throw new AssignmentFileParseError(
        "INVALID_IMAGE",
        `"${file.name}" has conflicting image extension and media-type declarations.`,
        file.name,
      );
    }
  }
  if (kind === "pdf") {
    return parsePdfFile(file, limits);
  }
  return imageOcr.recognize(file, kind, limits);
}

async function parseTextFile(
  file: File,
  limits: RemainingExtractionLimits,
): Promise<LocallyParsedFile> {
  try {
    const bytes = await file.arrayBuffer();
    let decodedText: string;
    try {
      decodedText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (error) {
      throw new AssignmentFileParseError(
        "INVALID_TEXT_ENCODING",
        `"${file.name}" is not valid UTF-8 text. Save it as UTF-8 and try again.`,
        file.name,
        { cause: error },
      );
    }
    const text = normalizeExtractedText(decodedText);
    ensureTextWasExtracted(text, file, "EMPTY_FILE");
    const metrics = extractedTextMetrics(text, file, limits);
    return { text, ...metrics, pageCount: null, pages: [] };
  } catch (error) {
    throw preserveOrWrapCorruptError(error, file);
  }
}

async function parseDocxFile(
  file: File,
  limits: RemainingExtractionLimits,
): Promise<LocallyParsedFile> {
  let mammoth: MammothModuleLike;
  try {
    mammoth = (await import("mammoth")) as unknown as MammothModuleLike;
  } catch (error) {
    throw parserUnavailableError(file, "DOCX", error);
  }
  const extractRawText =
    mammoth.extractRawText ?? mammoth.default?.extractRawText;
  if (!extractRawText) {
    throw parserUnavailableError(
      file,
      "DOCX",
      new Error("The DOCX parser did not expose extractRawText."),
    );
  }

  try {
    const result = await extractRawText({ arrayBuffer: await file.arrayBuffer() });
    const text = normalizeExtractedText(result.value);
    ensureTextWasExtracted(text, file, "EMPTY_FILE");
    const metrics = extractedTextMetrics(text, file, limits);
    return { text, ...metrics, pageCount: null, pages: [] };
  } catch (error) {
    throw preserveOrWrapCorruptError(error, file);
  }
}

async function parsePdfFile(
  file: File,
  limits: RemainingExtractionLimits,
): Promise<LocallyParsedFile> {
  let pdfjs: PdfModuleLike;
  try {
    pdfjs = (await import("pdfjs-dist")) as unknown as PdfModuleLike;
    if (typeof pdfjs.getDocument !== "function") {
      throw new Error("The PDF parser did not expose getDocument.");
    }
    if (
      typeof window !== "undefined" &&
      pdfjs.GlobalWorkerOptions &&
      !pdfjs.GlobalWorkerOptions.workerSrc
    ) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
    }
  } catch (error) {
    throw parserUnavailableError(file, "PDF", error);
  }

  let document: PdfDocumentLike | null = null;

  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      enableScripting: false,
      isEvalSupported: false,
      useSystemFonts: true,
    });
    document = await loadingTask.promise;

    limits.onPdfPagesDiscovered(document.numPages);
    if (document.numPages > MAX_PDF_PAGES) {
      throw pdfTooManyPagesError(file);
    }

    const pages: LocallyParsedFile["pages"] = [];
    let documentText = "";
    let documentLineCount = 0;
    let documentWordCount = 0;

    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = normalizeExtractedText(
        content.items
          .map((item) => textFromPdfItem(item))
          .filter(Boolean)
          .join(""),
      );

      const separatorLength = documentText && pageText ? 2 : 0;
      const separatorLineCount = documentText && pageText ? 1 : 0;
      let pageMetrics: Pick<LocallyParsedFile, "lineCount" | "wordCount"> = {
        lineCount: 0,
        wordCount: 0,
      };
      if (pageText) {
        pageMetrics = extractedTextMetrics(pageText, file, {
          characters:
            limits.characters - documentText.length - separatorLength,
          lines:
            limits.lines - documentLineCount - separatorLineCount,
          words: limits.words - documentWordCount,
        });
      }

      if (documentText && pageText) {
        documentText += "\n\n";
      }
      const startOffset = documentText.length;
      documentText += pageText;
      pages.push({
        pageNumber,
        text: pageText,
        startOffset,
        endOffset: documentText.length,
      });
      if (pageText) {
        documentLineCount += separatorLineCount + pageMetrics.lineCount;
        documentWordCount += pageMetrics.wordCount;
      }
    }

    ensureTextWasExtracted(documentText, file, "SCANNED_NO_TEXT");

    return {
      text: documentText,
      lineCount: documentLineCount,
      wordCount: documentWordCount,
      pageCount: document.numPages,
      pages,
    };
  } catch (error) {
    if (error instanceof AssignmentFileParseError) {
      throw error;
    }
    if (isEncryptedPdfError(error)) {
      throw new AssignmentFileParseError(
        "ENCRYPTED_PDF",
        `"${file.name}" is password-protected and cannot be read locally.`,
        file.name,
        { cause: error },
      );
    }
    throw new AssignmentFileParseError(
      "CORRUPT_DOCUMENT",
      `"${file.name}" could not be read as a PDF.`,
      file.name,
      { cause: error },
    );
  } finally {
    try {
      await document?.destroy?.();
    } catch {
      // PDF.js cleanup is best effort and must not replace a stable parse result.
    }
  }
}

function parserUnavailableError(
  file: File,
  format: "DOCX" | "PDF",
  cause: unknown,
): AssignmentFileParseError {
  return new AssignmentFileParseError(
    "PARSER_UNAVAILABLE",
    `The local ${format} reader is unavailable. Try again or paste the assignment text.`,
    file.name,
    { cause },
  );
}

function textFromPdfItem(item: unknown): string {
  if (!item || typeof item !== "object") {
    return "";
  }
  const candidate = item as PdfTextItemLike;
  if (typeof candidate.str !== "string") {
    return "";
  }
  return `${candidate.str}${candidate.hasEOL === true ? "\n" : " "}`;
}

function ensureTextWasExtracted(
  text: string,
  file: File,
  code: "EMPTY_FILE" | "SCANNED_NO_TEXT",
): void {
  if (text.trim()) {
    return;
  }
  const message =
    code === "SCANNED_NO_TEXT"
      ? `"${file.name}" contains no extractable text and may be a scanned PDF.`
      : `"${file.name}" contains no readable text.`;
  throw new AssignmentFileParseError(code, message, file.name);
}

function extractedTextMetrics(
  text: string,
  file: File | null,
  limits: Pick<RemainingExtractionLimits, "characters" | "lines" | "words">,
): Pick<LocallyParsedFile, "lineCount" | "wordCount"> {
  if (text.length > limits.characters) {
    throw extractedTextTooLargeError(file);
  }

  const lineCount = countExtractedTextLines(text, limits.lines);
  if (lineCount > limits.lines) {
    throw extractedTextTooManyLinesError(file);
  }

  const wordCount = countWords(text, limits.words);
  if (wordCount > limits.words) {
    throw extractedTextTooManyWordsError(file);
  }

  return { lineCount, wordCount };
}

function extractedTextTooLargeError(file: File | null): AssignmentFileParseError {
  return new AssignmentFileParseError(
    "EXTRACTED_TEXT_TOO_LARGE",
    `The selected files contain more than ${MAX_EXTRACTED_TEXT_CHARACTERS.toLocaleString("en-US")} extracted characters. Choose fewer or shorter files.`,
    file?.name ?? null,
  );
}

function extractedTextTooManyLinesError(
  file: File | null,
): AssignmentFileParseError {
  return new AssignmentFileParseError(
    "EXTRACTED_TEXT_TOO_MANY_LINES",
    `The selected files contain more than ${MAX_EXTRACTED_TEXT_LINES.toLocaleString("en-US")} extracted lines. Choose fewer or simpler files.`,
    file?.name ?? null,
  );
}

function extractedTextTooManyWordsError(
  file: File | null,
): AssignmentFileParseError {
  return new AssignmentFileParseError(
    "EXTRACTED_TEXT_TOO_MANY_WORDS",
    `The selected files contain more than ${MAX_EXTRACTED_TEXT_WORDS.toLocaleString("en-US")} extracted words. Choose fewer or shorter files.`,
    file?.name ?? null,
  );
}

function pdfTooManyPagesError(file: File): AssignmentFileParseError {
  return new AssignmentFileParseError(
    "PDF_TOO_MANY_PAGES",
    `"${file.name}" contains more than ${MAX_PDF_PAGES.toLocaleString("en-US")} pages. Choose a shorter PDF or paste only the relevant text.`,
    file.name,
  );
}

function totalPdfPagesTooLargeError(file: File): AssignmentFileParseError {
  return new AssignmentFileParseError(
    "TOTAL_PDF_PAGES_TOO_LARGE",
    `The selected PDF files contain more than ${MAX_TOTAL_PDF_PAGES.toLocaleString("en-US")} pages in total. Choose fewer or shorter PDFs.`,
    file.name,
  );
}

function preserveOrWrapCorruptError(
  error: unknown,
  file: File,
): AssignmentFileParseError {
  if (error instanceof AssignmentFileParseError) {
    return error;
  }
  return new AssignmentFileParseError(
    "CORRUPT_DOCUMENT",
    `"${file.name}" could not be read.`,
    file.name,
    { cause: error },
  );
}

function isEncryptedPdfError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as { name?: unknown; message?: unknown };
  const name = typeof candidate.name === "string" ? candidate.name : "";
  const message =
    typeof candidate.message === "string" ? candidate.message : "";
  return name === "PasswordException" || /password|encrypted/i.test(message);
}

function normalizeExtractedText(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/(?<![\t ])[\t ]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function countExtractedTextLines(text: string, maximum: number): number {
  if (!text) {
    return 0;
  }

  let lineCount = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) !== 10) {
      continue;
    }
    lineCount += 1;
    if (lineCount > maximum) {
      return lineCount;
    }
  }
  return lineCount;
}

function countWords(text: string, maximum = Number.POSITIVE_INFINITY): number {
  const matcher = /\S+/gu;
  let wordCount = 0;
  while (matcher.exec(text) !== null) {
    wordCount += 1;
    if (wordCount > maximum) {
      return wordCount;
    }
  }
  return wordCount;
}

function mediaTypeForKind(kind: AssignmentFileKind): string {
  if (kind === "txt") {
    return "text/plain";
  }
  if (kind === "pdf") {
    return "application/pdf";
  }
  if (kind === "png") return "image/png";
  if (kind === "jpeg") return "image/jpeg";
  if (kind === "webp") return "image/webp";
  return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

function toTextLines(text: string): TextLine[] {
  const lines: TextLine[] = [];
  let cursor = 0;
  while (cursor <= text.length) {
    if (lines.length >= MAX_EXTRACTED_TEXT_LINES) {
      throw extractedTextTooManyLinesError(null);
    }
    const newlineIndex = text.indexOf("\n", cursor);
    const endOffset = newlineIndex < 0 ? text.length : newlineIndex;
    const raw = text.slice(cursor, endOffset);
    lines.push({
      raw,
      trimmed: raw.trim(),
      startOffset: cursor,
      endOffset,
    });
    if (newlineIndex < 0) {
      break;
    }
    cursor = newlineIndex + 1;
  }
  return lines;
}

function isImageText(line: TextLine, sources: ParsedAssignmentSource[]) {
  return sources.some((source) => source.origin === "ocr" &&
    line.startOffset >= source.startOffset && line.startOffset < source.endOffset);
}

function extractTitle(
  lines: TextLine[],
  sources: ParsedAssignmentSource[],
): UploadedSummaryField<string> {
  const labelledPatterns = [
    /^(?:作业名称|作业标题|作业题目|报告题目|论文题目|标题|题目)\s*[:：—-]\s*(.{2,160})$/u,
    /^(?:assignment|assessment|report|case study)\s*(?:title|task|brief)?\s*[:\-–—]\s*(.{3,160})$/i,
    /^(?:title|task)\s*[:\-–—]\s*(.{3,160})$/i,
  ];

  for (const line of lines.slice(0, 40)) {
    const field = fieldText(line.trimmed, isImageText(line, sources));
    for (const pattern of labelledPatterns) {
      const match = field.text.match(pattern);
      if (match?.[1]) {
        const value = cleanInlineValue(match[1]);
        const { raw } = field.originalRange(field.text.length - match[1].length, field.text.length);
        return foundField(value, raw, line, sources);
      }
    }
  }

  // Only the opening heading can be an inferred title. Scanning into the body
  // turns the first instruction or a list of topics into a misleading title.
  const candidate = lines.find((line) =>
    line.trimmed && !/^(?:assignment|assessment)\s+brief$/iu.test(rubricHeading(line.trimmed)),
  );

  if (!candidate) return missingField();
  const title = fieldText(candidate.trimmed, isImageText(candidate, sources)).text;
  if (!isSafeInferredTitle(title)) return missingField();

  return {
    value: cleanHeading(title),
    raw: candidate.trimmed,
    status: "inferred",
    evidence: evidenceForLine(candidate, sources, candidate.trimmed),
  };
}

function extractDeadlines(lines: TextLine[], sources: ParsedAssignmentSource[]) {
  const candidates: DeadlineCandidate[] = [];
  for (const [index, line] of lines.entries()) {
    const previous = lines[index - 1];
    // Merged files are always separated by a blank line.
    const seenOnLine = new Set<string>();
    for (const { raw, start, end, needsConfirmation } of deadlineMatches(
      line.trimmed, previous?.trimmed, isImageText(line, sources),
    )) {
      if (seenOnLine.has(raw)) continue;
      seenOnLine.add(raw);
      const iso = normalizeDateForInput(raw) || null;
      let evidence = evidenceForLine(line, sources, { start, end });
      const next = lines[index + 1];
      if (next && next.endOffset - line.startOffset <= MAX_EVIDENCE_EXCERPT_CHARACTERS &&
          isDeadlineTime(next.trimmed)) {
        const time = evidenceForLine(next, sources);
        if (evidence.sourceId === time.sourceId && evidence.page === time.page) {
          const raw = line.raw + "\n" + next.raw;
          evidence = evidenceForLine({ ...line, raw, trimmed: raw.trim(), endOffset: next.endOffset }, sources);
        }
      }
      if (candidates.some((item) =>
        item.raw === raw && item.evidence.excerpt === evidence.excerpt &&
        item.evidence.sourceId === evidence.sourceId,
      )) continue;
      candidates.push({ raw, iso, evidence, ...(needsConfirmation ? { needsConfirmation } : {}) });
      // A saturated preview must never look like a single confirmed date.
      if (candidates.length === 6) return candidates;
    }
  }
  return candidates;
}

// A section budget is not an assignment total, even when every section
// has the same limit. Only inspect qualifiers attached to this quantity.
function hasSectionScope(text: string, start: number, end: number) {
  const before = text.slice(0, start).trimEnd()
    .replace(/(?:\b(?:write|submit|prepare)(?:\s+an?)?|请)$/iu, "").trimEnd()
    .replace(/[.:：–—(-]$/u, "").trimEnd();
  const after = text.slice(end).trimStart().replace(/^[（(]/u, "").trimStart();
  return /\b(?:abstract|executive summary|introduction|main body|conclusion|appendix)$/iu.test(before) ||
    /\b(?:part|section|question|chapter)\s+(?:[a-z]|\d+|[ivx]+)$/iu.test(before) ||
    /\beach\s+(?:part|section|question|chapter|paragraph|answer)\s+has\s+a$/iu.test(before) ||
    /(?:摘要|引言|正文|结论|附录|(?:第[一二三四五六七八九十\d]+|每个?)(?:部分|题|章|节|段))的?$/u.test(before) ||
    /^(?:(?:for\s+)?each\b|per\s+(?:part|section|question|chapter|paragraph|answer)\b)/iu.test(after) ||
    /^for\s+(?:the\s+)?(?:abstract|executive summary|introduction|main body|conclusion|appendix)\b/iu.test(after) ||
    /^每个?(?:部分|题|章|节|段)/u.test(after);
}

function hasAssignmentScope(text: string, start: number, end: number) {
  const prefix = withoutBullet(text.slice(0, start));
  const suffix = text.slice(end).trim().replace(/^[（(]\s*/u, "");
  return /^(?:overall|total|assignment|总|全文|作业)?$/iu.test(prefix) &&
    /^(?:word\s*(?:count|limit)\b|length\b|字数|篇幅|长度)/iu.test(text.slice(start)) &&
    /^(?:[.。]?$|±|(?:including|excluding)\b|不含|包括)/iu.test(suffix);
}

function extractWordCount(
  lines: TextLine[],
  sources: ParsedAssignmentSource[],
): UploadedSummaryField<number> {
  const patterns = [
    /(?:撰写|写作|写一篇|完成一篇)\s*(?:一篇)?(?:不少于|不得超过|不超过|约|最多|至少)?\s*([\d,]{1,9})\s*(?:个)?字(?:的)?(?:报告|论文|文章|短文|作文)/u,
    /(?:字数(?:要求|限制|上限)?|篇幅(?:要求)?|长度)\s*[:：]?\s*(?:不少于|不得超过|不超过|约|最多|至少)?\s*([\d,]{1,9})\s*(?:(?:个)?(?:字|词|words?)|(?=$|[|（(±]))/iu,
    /\bword\s*(?:count|limit)\s*[:–—-]\s*([\d,]{1,9})(?=\s*(?:$|[|（(±]))/iu,
    /(?:word\s*(?:count|limit)|length)\s*(?:is|required|of)?\s*[:\-–—]?\s*(?:approximately|approx\.?|about|maximum|max\.?|up to)?\s*([\d,]{1,9})\s*words?\b/i,
    /^(?:(?:maximum|minimum)(?: of)?\s+|up to\s+|at least\s+)?([\d,]{1,9})\s*words?\b(?=\s*(?:$|[±(（.]|(?:excluding|including)\b))/iu,
    /(?<![\d,.\-–—])\b([\d,]{1,9})[-\s]?word\s+(?:report|essay|analysis|assignment)\b/i,
  ];

  let candidate: UploadedSummaryField<number> | undefined;
  let assignment: UploadedSummaryField<number> | undefined;
  let hasSections = false;
  for (const line of lines) {
    const field = fieldText(line.trimmed, isImageText(line, sources));
    const text = normalizeNumbers(field.text).replace(/\*\*/gu, "  ");
    // The plan has exactly one quantity. Do not silently choose a range endpoint.
    if (/\d\s*(?:words?|字|词)?\s*(?:[-–—~～至到]|to|and)\s*\d[\d,]{0,9}\s*(?:[- ]?words?\b|字|词)/iu.test(text)) return missingField();
    const quantities = text.match(/\d[\d,]{0,8}[\s-]*(?:words?\b|字|词)/giu);
    if (quantities && quantities.length > 1) return missingField();
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (!match?.[1] || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(match[1])) continue;
      const value = Number(match[1].replaceAll(",", ""));
      if (value <= 0) continue;
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (hasSectionScope(text, start, end)) {
        hasSections = true;
        break;
      }
      if (candidate && candidate.value !== value) return missingField();
      const explicit = !assignment && hasAssignmentScope(text, start, end);
      if (!candidate || explicit) {
        const { raw } = field.originalRange(start, end);
        const found = foundField(value, raw, line, sources);
        candidate ??= found;
        if (explicit) assignment = found;
      }
      break;
    }
  }
  // Removing a recognised section must not turn an unfamiliar section
  // heading into the apparent total, regardless of document order.
  return (hasSections ? assignment : candidate) ?? missingField();
}

function extractCitationStyle(
  lines: TextLine[],
  sources: ParsedAssignmentSource[],
): UploadedSummaryField<string> {
  let candidate: UploadedSummaryField<string> | undefined;
  for (const line of lines) {
    const { text } = fieldText(line.trimmed, isImageText(line, sources));
    if (!/(?:referenc|citat|bibliograph|引用|参考文献|引文)/iu.test(text)) continue;
    for (const match of text.matchAll(CITATION_STYLE_PATTERN)) {
      const prefix = text.slice(Math.max(0, match.index - 44), match.index);
      if (/(?:\b(?:not|avoid|instead of|rather than|except|no)\b|不用|不要|不得|禁止|不可|避免)[^;.!?；。！？]*$/iu.test(prefix)) continue;
      const value = match[0].replace(/^APA(?=\d)/iu, "APA ");
      if (candidate && candidate.value?.toLowerCase() !== value.toLowerCase()) return missingField();
      candidate ??= foundField(value, match[0], line, sources);
    }
  }
  return candidate ?? missingField();
}

function extractRubric(
  lines: TextLine[],
  sources: ParsedAssignmentSource[],
  text: string,
  rubricSourceId?: string,
): UploadedRubricSummary {
  const criteria: UploadedRubricCriterion[] = [];
  const seen = new Map<string, Set<string | number | null>>();
  let section = false;
  let weightTableEnd = 0;
  let table: { columns: NonNullable<ReturnType<typeof rubricColumns>>; end: number } | null = null;
  let foundHeading = false;
  let duplicate = false;
  let source: ParsedAssignmentSource | undefined;
  let more = false;
  // Free-standing labels are a fallback for a pasted list, not descriptors in a marked table.
  const explicitSource = rubricSourceId ? sources.find((item) => item.id === rubricSourceId) : undefined;
  const allowBareNames = explicitSource && !lines.some((line) =>
    line.startOffset >= explicitSource.startOffset && line.startOffset < explicitSource.endOffset &&
    /[%％]/u.test(line.trimmed));

  for (const [index, line] of lines.entries()) {
    if (!line.trimmed) continue;
    if (sources.length && (!source || line.startOffset >= source.endOffset)) {
      source = sources.find((item) => item.startOffset <= line.startOffset && line.startOffset < item.endOffset);
      weightTableEnd = 0;
      table = null;
      // Never carry a rubric section into a separate case pack or brief.
      section = Boolean(source && (source.id === rubricSourceId ||
        /(?:^|[\s_.-])rubric(?:[\s_.-]|$)|评分标准|评分细则/iu.test(source.fileName)));
      if (section) foundHeading = true;
    }
    if (line.trimmed.length > MAX_EVIDENCE_EXCERPT_CHARACTERS) continue;
    const heading = rubricHeading(line.trimmed);
    const columns = rubricColumns(line.raw);
    if (columns || RUBRIC_HEADING_PATTERN.test(heading)) {
      weightTableEnd = 0;
      const end = source?.pages.length ? source.pages.find((page) =>
        line.startOffset >= page.startOffset && line.endOffset <= page.endOffset)?.endOffset ?? 0 : text.length;
      table = columns ? { columns, end } : null;
      section = true;
      foundHeading = true;
      continue;
    }
    if (RUBRIC_END_HEADING_PATTERN.test(heading) || INSTRUCTION_HEADING.test(heading)) {
      section = false;
      table = null;
    }
    if (!section || isWeightCell(line.trimmed)) continue;
    const image = source?.origin === "ocr";
    if (source && (image || source.kind === "pdf") && hasWeightHeader(heading)) {
      table = null;
      weightTableEnd = image ? source.endOffset : source.pages.find((page) =>
        line.startOffset >= page.startOffset && line.endOffset <= page.endOffset)?.endOffset ?? 0;
      continue;
    }
    const value = image ? compactHan(line.trimmed) : line.trimmed;
    if (table && line.endOffset > table.end) table = null;
    // A group label can separate rows without changing their column order.
    const rowColumns = table && line.raw.includes(table.columns.separator) ? table.columns : null;
    let parsed: Omit<UploadedRubricCriterion, "evidence"> | null = rowColumns
      ? tableCriterion(line.raw, rowColumns)
      : parsePointCriterionLine(value) ?? parseRubricCriterionLine(value);
    if (!table && !parsed && line.endOffset <= weightTableEnd) parsed = flattenedTableCriterion(value);
    let row = line;
    if (!table && parsed?.weight == null && !parsed?.pointLabel) {
      // DOCX extraction can put neighbouring table cells on separate lines.
      // Only pair a short label with an isolated percentage on the same page.
      const next = lines[index + 1]?.trimmed ? lines[index + 1] : lines[index + 2];
      const name = bareCriterionName(line.trimmed);
      if (name && next && next.endOffset - line.startOffset <= MAX_EVIDENCE_EXCERPT_CHARACTERS &&
          text.slice(line.endOffset, next.startOffset).includes("\n") &&
          isWeightCell(next.trimmed) && (!source || (next.endOffset <= source.endOffset &&
            (!source.pages.length || source.pages.some((page) =>
              line.startOffset >= page.startOffset && next.endOffset <= page.endOffset))))) {
        const weighted = parseRubricCriterionLine(name + " | " + next.trimmed);
        if (weighted) {
          row = {
            ...line,
            raw: text.slice(line.startOffset, next.endOffset),
            endOffset: next.endOffset,
          };
          parsed = weighted;
        }
      } else if (!parsed && name && allowBareNames && source?.id === rubricSourceId) {
        parsed = { name, weight: null };
      }
    }
    if (!parsed) continue;
    const key = parsed.name.toLowerCase();
    // A missing percentage cannot tell 15 marks from 25 marks.
    const mark = parsed.pointLabel?.toLowerCase().replace(/\s+/gu, "") ?? parsed.weight;
    const marks = seen.get(key) ?? new Set<string | number | null>();
    if (marks.has(mark)) continue;
    if (marks.size) duplicate = true;
    if (criteria.length === 50) {
      more = true;
      break;
    }
    marks.add(mark);
    seen.set(key, marks);
    criteria.push({ ...parsed, evidence: evidenceForLine(row, sources, parsed.name) });
  }

  if (!foundHeading) {
    return {
      status: "incomplete",
      criteria: [],
      totalWeight: null,
      message:
        "No reliable rubric section was detected. Rubric analysis is incomplete; no weights were assumed.",
    };
  }

  if (more || duplicate || criteria.some((item) => item.weight === 0)) {
    return {
      status: "incomplete",
      criteria,
      totalWeight: null,
      message: more
        ? "Only the first 50 criteria are shown. Review the original rubric before continuing."
        : duplicate
          ? "The same criterion has conflicting marks or weights. Keep the correct row or distinguish the names."
          : "A zero weight needs review. Check the original before using percentages.",
    };
  }

  if (criteria.length === 0) {
    return {
      status: "incomplete",
      criteria: [],
      totalWeight: null,
      message:
        "A rubric heading was found, but no reliable criteria were extracted. Rubric analysis is incomplete; no weights were assumed.",
    };
  }

  const missingWeightCount = criteria.filter(
    (criterion) => criterion.weight === null,
  ).length;
  if (missingWeightCount > 0) {
    return {
      status: "incomplete",
      criteria,
      totalWeight: null,
      message: `Detected ${criteria.length} rubric criteria, but ${missingWeightCount} ${missingWeightCount === 1 ? "weight was" : "weights were"} not explicit. Missing weights remain blank.`,
    };
  }

  const totalWeight = criteria.reduce(
    (total, criterion) => total + (criterion.weight ?? 0),
    0,
  );
  if (Math.abs(totalWeight - 100) > 0.01) {
    return {
      status: "incomplete",
      criteria,
      totalWeight,
      message: `Explicit rubric weights total ${formatWeight(totalWeight)}%, not 100%. Verify whether criteria are missing.`,
    };
  }

  return {
    status: "complete",
    criteria,
    totalWeight,
    message: `Detected ${criteria.length} rubric criteria with explicit weights totalling 100%.`,
  };
}

function isSafeInferredTitle(value: string): boolean {
  return (
    value.length >= 5 &&
    value.length <= 160 &&
    withoutBullet(value) === value &&
    !INSTRUCTION_HEADING.test(rubricHeading(value)) &&
    !INSTRUCTION.test(value) &&
    !/[.:：。;；]$/u.test(value) &&
    !/\b(?:opens?|closes?|feedback due|available (?:from|until))\b/iu.test(value) &&
    !/^(?:任务发布|作业发布|交作业|课程名称|course title|choose\b|please\b|截止|提交|字数|引用|参考文献|(?:assessment )?(?:due|deadline|submission|submit by)\b)/iu.test(value) &&
    !RUBRIC_HEADING_PATTERN.test(rubricHeading(value)) &&
    !rubricColumns(value) &&
    !/[%％]|^\d[\d,]*\s*words?\b/iu.test(value) &&
    !/(?:due(?:\s+date)?|deadline|submission date|word\s*(?:count|limit)|referenc(?:e|ing)\s+style)\s*[:\-–—]/i.test(
      value,
    )
  );
}

function foundField<T>(
  value: T,
  raw: string,
  line: TextLine,
  sources: ParsedAssignmentSource[],
): UploadedSummaryField<T> {
  return {
    value,
    raw: cleanInlineValue(raw),
    status: "found",
    evidence: evidenceForLine(line, sources, raw),
  };
}

function missingField<T>(): UploadedSummaryField<T> {
  return { value: null, raw: null, status: "missing", evidence: null };
}

function evidenceForLine(
  line: TextLine,
  sources: ParsedAssignmentSource[],
  preferredMatch?: string | { start: number; end: number },
): UploadedSourceEvidence {
  const excerpt = excerptForLine(line, preferredMatch);
  const excerptStartOffset = line.startOffset + excerpt.startOffset;
  const excerptEndOffset = line.startOffset + excerpt.endOffset;
  const source = sources.find(
    (candidate) =>
      excerptStartOffset >= candidate.startOffset &&
      excerptStartOffset < candidate.endOffset,
  );
  const page = source?.pages.find(
    (candidate) =>
      excerptStartOffset >= candidate.startOffset &&
      excerptStartOffset < candidate.endOffset,
  );
  return {
    sourceId: source?.id ?? null,
    fileName: source?.fileName ?? null,
    page: page?.pageNumber ?? null,
    excerpt: excerpt.text,
    startOffset: excerptStartOffset,
    endOffset: excerptEndOffset,
    ...(source ? { origin: source.origin } : {}),
  };
}

function excerptForLine(
  line: TextLine,
  preferredMatch?: string | { start: number; end: number },
): { text: string; startOffset: number; endOffset: number } {
  const contentStart = line.raw.search(/\S/u);
  if (contentStart < 0) {
    return { text: "", startOffset: 0, endOffset: 0 };
  }

  let contentEnd = line.raw.length;
  while (contentEnd > contentStart && /\s/u.test(line.raw[contentEnd - 1])) {
    contentEnd -= 1;
  }
  const content = line.raw.slice(contentStart, contentEnd);
  if (content.length <= MAX_EVIDENCE_EXCERPT_CHARACTERS) {
    return {
      text: content,
      startOffset: contentStart,
      endOffset: contentEnd,
    };
  }

  const match = findPreferredMatch(content, preferredMatch);
  if (!match) {
    return {
      text: content.slice(0, MAX_EVIDENCE_EXCERPT_CHARACTERS),
      startOffset: contentStart,
      endOffset: contentStart + MAX_EVIDENCE_EXCERPT_CHARACTERS,
    };
  }

  const matchLength = Math.min(
    match.end - match.start,
    MAX_EVIDENCE_EXCERPT_CHARACTERS,
  );
  const surroundingCharacters =
    MAX_EVIDENCE_EXCERPT_CHARACTERS - matchLength;
  let windowStart = Math.max(
    0,
    match.start - Math.floor(surroundingCharacters / 2),
  );
  let windowEnd = Math.min(
    content.length,
    windowStart + MAX_EVIDENCE_EXCERPT_CHARACTERS,
  );
  windowStart = Math.max(0, windowEnd - MAX_EVIDENCE_EXCERPT_CHARACTERS);
  if (windowEnd < match.end) {
    windowEnd = Math.min(content.length, match.end);
    windowStart = Math.max(0, windowEnd - MAX_EVIDENCE_EXCERPT_CHARACTERS);
  }

  return {
    text: content.slice(windowStart, windowEnd),
    startOffset: contentStart + windowStart,
    endOffset: contentStart + windowEnd,
  };
}

function findPreferredMatch(
  content: string,
  preferredMatch?: string | { start: number; end: number },
): { start: number; end: number } | null {
  if (typeof preferredMatch === "object") return preferredMatch;
  const preferred = preferredMatch?.trim();
  if (!preferred) {
    return null;
  }

  const directIndex = content.indexOf(preferred);
  if (directIndex >= 0) {
    return { start: directIndex, end: directIndex + preferred.length };
  }

  const tokens = preferred.split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) {
    return null;
  }
  const flexibleWhitespacePattern = tokens
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  const flexibleMatch = new RegExp(flexibleWhitespacePattern, "iu").exec(content);
  return flexibleMatch
    ? {
        start: flexibleMatch.index,
        end: flexibleMatch.index + flexibleMatch[0].length,
      }
    : null;
}

function cleanInlineValue(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function formatWeight(weight: number): string {
  return Number.isInteger(weight) ? String(weight) : weight.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}
