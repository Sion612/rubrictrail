import { ArrowLeft, ArrowRight, Clipboard, FileText, LockKeyhole, Upload } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { useLocalizedMessages } from "@/components/locale-provider";
import {
  AssignmentFileBatchParseError,
  AssignmentFileParseError,
  buildUploadedAssignmentSummary,
  parseAssignmentFilesWithRecovery,
  type AssignmentImageOcrProgress,
  type SkippedAssignmentFile,
  type UploadedAssignmentSummary,
} from "@/lib/files/parse-assignment-files";
import { fileIssueReason, intakeEn, intakeZhCN } from "@/lib/i18n/messages/intake";
import { validatePastedAssignmentText } from "@/lib/pasted-text-intake";
import { checklistFromSummary, pastedChecklist, withManualRequirements } from "@/lib/requirement-review";

import { FileNotice, ReadingStatus } from "./file-notice";
import type { StandaloneProps } from "./index";
import { reviewEn, reviewZhCN } from "./messages";
import { ReviewList } from "./review-list";
import styles from "./review.module.css";

type Side = "source" | "draft";
interface TextInput {
  text: string;
  ocr?: boolean;
  omitted?: number;
  summary?: UploadedAssignmentSummary;
}
interface InputError {
  side: Side;
  target: "upload" | "text";
  reason: "error" | "missing" | "oversize" | AssignmentFileParseError;
}
interface FileProblem {
  side: Side;
  issues: readonly SkippedAssignmentFile[];
  ready: string[];
  partial?: TextInput;
}
interface ActiveCheck {
  source: TextInput;
  draft: string;
  list: ReturnType<typeof checklistFromSummary>;
  version: number;
}

function tooLarge(text: string) {
  const issue = validatePastedAssignmentText({ brief: text, rubric: "" });
  return issue && issue.code !== "brief-required";
}

function selectDraftPassage(field: HTMLTextAreaElement, start: number, end: number) {
  field.focus({ preventScroll: true });
  field.setSelectionRange(start, end);
  field.scrollIntoView({ block: "center" });
  if (field.scrollHeight <= field.clientHeight) return;

  // WebKit can select text without scrolling the textarea's own viewport.
  // Measure the wrapped prefix in the same editor, including its scrollbar.
  const probe = document.createElement("textarea");
  probe.tabIndex = -1;
  probe.setAttribute("aria-hidden", "true");
  probe.dir = getComputedStyle(field).direction;
  probe.spellcheck = false;
  Object.assign(probe.style, {
    position: "fixed", visibility: "hidden", pointerEvents: "none",
    width: field.getBoundingClientRect().width + "px", minHeight: "0", height: "1px",
    top: "0", left: "0", overflowY: "scroll",
  });
  probe.value = field.value.slice(0, start) + "\u200B";
  field.after(probe);
  try {
    field.scrollTop = Math.max(0, probe.scrollHeight - field.clientHeight / 2);
  } finally {
    probe.remove();
  }
}

function focusChecklist() {
  const target = document.getElementById("review-heading");
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}

export function StandaloneCheckView({ imported, onBack, onDirtyChange, startWithExample = false }: StandaloneProps) {
  const m = useLocalizedMessages(reviewEn, reviewZhCN);
  const intake = useLocalizedMessages(intakeEn, intakeZhCN);
  const openExample = startWithExample && !imported;
  const [pristineExample, setPristineExample] = useState(openExample);
  const [importedList] = useState(() => imported ? checklistFromSummary(imported.summary, imported.edits) : null);
  const lockedSource = Boolean(importedList?.items.length);
  const [located, setLocated] = useState<number | null>(null);
  const [source, setSource] = useState<TextInput>(() => ({
    text: openExample ? m.exampleBrief : importedList ? importedList.items.map((item) =>
      item.name + (item.pointLabel ? " · " + item.pointLabel : "") + (item.weight === null ? "" : " · " + item.weight + "%"),
    ).join("\n") : "",
    ocr: imported?.ocr,
    omitted: imported?.omitted,
    summary: imported?.summary,
  }));
  const [draft, setDraft] = useState<TextInput>({ text: openExample ? m.exampleDraft : "" });
  const [active, setActive] = useState<ActiveCheck | null>(() => openExample ? {
    source, draft: draft.text, list: pastedChecklist(source.text), version: 1,
  } : null);
  const [reading, setReading] = useState<Side | null>(null);
  const [problem, setProblem] = useState<FileProblem | null>(null);
  const [progress, setProgress] = useState<AssignmentImageOcrProgress | null>(null);
  const busy = !!reading || !!problem?.partial;
  const [error, setError] = useState<InputError | null>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const sourceFileRef = useRef<HTMLInputElement>(null);
  const draftFileRef = useRef<HTMLInputElement>(null);
  const changed = useRef(false);
  const mounted = useRef(false);
  const hasSourceChange = active && (source.text !== active.source.text || source.summary !== active.source.summary);
  const stale = hasSourceChange || (active && draft.text !== active.draft);
  const hasInput = Boolean((!lockedSource && source.text) || draft.text);
  const hasContent = !pristineExample && Boolean(hasInput || active);

  // Focus before the lazy view paints. A later effect can steal the first keystroke.
  useLayoutEffect(() => {
    mounted.current = true;
    const title = heading.current;
    if (openExample) {
      focusChecklist();
    } else if (title && !title.closest("section")?.contains(document.activeElement)) {
      title.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    return () => { mounted.current = false; };
  }, [openExample]);

  useLayoutEffect(() => {
    if (!error || reading) return;
    // The upload button is disabled during reading. Wait for it to be enabled again.
    const control = error.target === "upload" ? retryRef : error.side === "source" ? sourceRef : draftRef;
    control.current?.focus();
    errorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [error, reading]);

  useEffect(() => {
    if (!hasContent) return;
    function confirmClose(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", confirmClose);
    return () => window.removeEventListener("beforeunload", confirmClose);
  }, [hasContent]);

  function markDirty() {
    setPristineExample(false);
    onDirtyChange?.(true);
  }

  function replace(side: Side, data: TextInput) {
    setError(null);
    setProblem(null);
    setLocated(null);
    if (side === "source") setSource(data);
    else setDraft(data);
    markDirty();
  }

  function clear() {
    if (hasContent && !window.confirm(m.clearConfirm)) return;
    if (!lockedSource) setSource({ text: "" });
    setDraft({ text: "" });
    setError(null);
    setActive(null);
    setLocated(null);
    setProblem(null);
    changed.current = false;
    onDirtyChange?.(false);
    (lockedSource ? draftRef : sourceRef).current?.focus();
  }

  async function read(side: Side, files: File[]) {
    if (!files.length || busy) return;
    if ((side === "source" ? source : draft).text && !window.confirm(m.replace)) return;
    setReading(side);
    setError(null);
    setProblem(null);
    setProgress(null);
    try {
      const { parsed, skippedFiles } = await parseAssignmentFilesWithRecovery(files, {
        onImageOcrProgress: (info) => { if (mounted.current) setProgress(info); },
      });
      if (!mounted.current) return;
      if (tooLarge(parsed.text)) {
        setError({ side, target: "upload", reason: "oversize" });
        return;
      }
      const selection = {
        text: parsed.text,
        omitted: skippedFiles.length,
        ocr: parsed.sources.some((item) => item.origin === "ocr"),
        summary: side === "source" ? buildUploadedAssignmentSummary(parsed) : undefined,
      };
      if (skippedFiles.length) {
        setProblem({ side, issues: skippedFiles, ready: parsed.sources.map((item) => item.fileName), partial: selection });
      } else {
        replace(side, selection);
      }
    } catch (reason) {
      if (!mounted.current) return;
      if (reason instanceof AssignmentFileBatchParseError) {
        setProblem({ side, ready: [], issues: reason.failures });
      } else {
        setError({ side, target: "upload", reason: reason instanceof AssignmentFileParseError ? reason : "error" });
      }
    } finally {
      if (mounted.current) setReading(null);
    }
  }

  function run() {
    if (busy) return;
    if (!imported && !source.text.replace(/\u0000/gu, "").trim()) {
      setError({ side: "source", target: "text", reason: "missing" });
      return;
    }
    const oversized = tooLarge(source.text) ? "source" : tooLarge(draft.text) ? "draft" : null;
    if (oversized) {
      setError({ side: oversized, target: "text", reason: "oversize" });
      return;
    }
    if (hasSourceChange && changed.current && !window.confirm(m.resetReview)) return;
    setError(null);
    const reuse = active && !hasSourceChange;
    if (!reuse) changed.current = false;
    setLocated(null);
    const list = reuse ? active.list : importedList
      ? lockedSource ? importedList : withManualRequirements(importedList, source.text)
      : pastedChecklist(source.text, source.summary);
    setActive({
      list,
      source,
      draft: draft.text,
      version: (active?.version ?? 0) + (reuse ? 0 : 1),
    });
    requestAnimationFrame(focusChecklist);
  }

  function editor(side: Side) {
    const brief = side === "source";
    const label = brief ? m.source : m.draft;
    const fileLabel = brief ? m.addFiles : m.addDraft;
    const field = brief ? source : draft;
    const inputRef = brief ? sourceRef : draftRef;
    const fileRef = brief ? sourceFileRef : draftFileRef;
    const locked = brief && lockedSource;
    const issue = error?.side === side ? error : null;
    const uploadIssue = issue?.target === "upload";
    const errorId = `review-${side}-error`;
    return (
      <div className={styles.editor}>
        <div className={styles.bar}>
          <label htmlFor={`review-${side}`}>
            {brief ? <Clipboard aria-hidden="true" /> : <FileText aria-hidden="true" />}
            {label}
          </label>
          {!brief || !imported ? (
            <>
              <button
                type="button"
                className={styles.outline}
                ref={uploadIssue ? retryRef : undefined}
                aria-describedby={uploadIssue ? errorId : undefined}
                onClick={() => fileRef.current?.click()}
                disabled={busy}
              >
                <Upload aria-hidden="true" /> {fileLabel}
              </button>
              <input
                ref={fileRef}
                type="file"
                hidden
                multiple={brief}
                data-testid={`review-${side}-file`}
                accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"
                aria-label={fileLabel}
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  void read(side, files);
                }}
              />
            </>
          ) : null}
        </div>
        {issue ? (
          <p ref={errorRef} id={errorId} role="alert" className={styles.caution}>
            {issue.reason instanceof AssignmentFileParseError ? fileIssueReason(issue.reason.code, intake) : m[issue.reason]}
          </p>
        ) : null}
        <textarea
          id={`review-${side}`}
          ref={inputRef}
          aria-invalid={issue?.target === "text" || undefined}
          aria-describedby={issue?.target === "text" ? errorId : undefined}
          placeholder={brief ? m.sourceHint : m.draftHint}
          rows={7}
          readOnly={locked || busy}
          aria-busy={reading === side}
          autoComplete="off"
          spellCheck={false}
          value={field.text}
          dir="auto"
          onChange={(event) => {
            const text = event.target.value;
            // Undoing edits to uploaded text restores its exact original provenance.
            replace(side, brief && active && text === active.source.text && !source.summary
              ? active.source : { text, ocr: field.ocr, omitted: field.omitted });
          }}
        />
        {reading === side ? <ReadingStatus progress={progress} /> : null}
        {problem?.side === side ? (
          <FileNotice
            ready={problem.ready}
            issues={problem.issues}
            decide={(accept) => {
              if (accept && problem.partial) replace(side, problem.partial);
              else setProblem(null);
              inputRef.current?.focus();
            }}
          />
        ) : null}
        {brief && imported ? <small>{locked ? m.imported : m.noImported}</small> : null}
        {!brief && located !== null && active && !stale ? (
          <button type="button" className={styles.link} onClick={() => {
            const target = document.getElementById(`requirement-${located}`)
              ?? document.getElementById("review-heading");
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ block: "center" });
          }}>
            {m.returnToList}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <section className={styles.page} aria-labelledby="check-title">
      {onBack ? (
        <button type="button" className={styles.link}
          onClick={() => { if ((!hasInput && !changed.current) || window.confirm(m.leave)) onBack(); }}>
          <ArrowLeft aria-hidden="true" /> {m.back}
        </button>
      ) : null}
      <header className={styles.bar}>
        <div>
          <h1 id="check-title" ref={heading} tabIndex={-1}>{m.title}</h1>
          <p>{m.intro}</p>
        </div>
        <div className={styles.tools}>
          {!imported ? (
            <button type="button" disabled={busy} onClick={() => {
              if (hasContent && !window.confirm(m.replace)) return;
              setActive(null);
              replace("source", { text: m.exampleBrief });
              replace("draft", { text: m.exampleDraft });
              changed.current = false;
              sourceRef.current?.focus();
            }}>{m.example}</button>
          ) : null}
          <button type="button" disabled={busy} onClick={clear}>{m.clear}</button>
        </div>
      </header>
      <div className={styles.panel}>
        <div className={styles.editors}>
          {editor("source")}
          {editor("draft")}
        </div>
        <small className={styles.help}>{m.limits}</small>
        {source.ocr || draft.ocr ? <p className={styles.caution}>{m.ocr}</p> : null}
        {stale && active ? (
          <div className={styles.caution} role="status">
            {hasSourceChange ? m.sourceChanged : m.updated}
            {hasSourceChange ? (
              <button type="button" disabled={busy} onClick={() => {
                replace("source", active.source);
                sourceRef.current?.focus();
              }}>{m.restore}</button>
            ) : null}
          </div>
        ) : null}
        <div className={styles.footer}>
          <span><LockKeyhole aria-hidden="true" /> {m.privacy}</span>
          <button type="button" className={styles.primary} onClick={run} disabled={busy}>
            {reading ? m.reading : stale ? m.update : active ? m.view : m.run} <ArrowRight aria-hidden="true" />
          </button>
        </div>
      </div>
      {active ? (
        <div hidden={!!stale}>
          <ReviewList
            key={active.version}
            review={active.list}
            draft={active.draft}
            omitted={active.source.omitted ?? 0}
            markDirty={() => { changed.current = true; markDirty(); }}
            locate={({ start, end }, id) => {
              setLocated(id);
              const field = draftRef.current;
              if (field) selectDraftPassage(field, start, end);
            }}
          />
        </div>
      ) : null}
    </section>
  );
}
