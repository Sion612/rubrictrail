import { useEffect, useRef } from "react";

import { useLocalizedMessages } from "@/components/locale-provider";
import type { AssignmentImageOcrProgress, SkippedAssignmentFile } from "@/lib/files/parse-assignment-files";
import { fileIssueReason, formatIntakeMessage as fill, intakeEn, intakeZhCN } from "@/lib/i18n/messages/intake";

import { reviewEn, reviewZhCN } from "./messages";
import styles from "./review.module.css";

export function ReadingStatus({ progress }: { progress: AssignmentImageOcrProgress | null }) {
  const m = useLocalizedMessages(reviewEn, reviewZhCN);
  const intake = useLocalizedMessages(intakeEn, intakeZhCN);
  return (
    <small role="status" className={styles.help}>
      {progress ? fill(progress.phase === "recognizing" ? intake.ocrRecognizing : intake.ocrLoading, {
        file: progress.fileName, current: progress.currentFile, total: progress.totalFiles,
        progress: Math.round((progress.progress ?? 0) * 100),
      }) : m.reading}
    </small>
  );
}

export function FileNotice({
  ready, issues, decide,
}: {
  ready: string[];
  issues: readonly SkippedAssignmentFile[];
  decide: (accept: boolean) => void;
}) {
  const m = useLocalizedMessages(reviewEn, reviewZhCN);
  const intake = useLocalizedMessages(intakeEn, intakeZhCN);
  const title = useRef<HTMLParagraphElement>(null);
  useEffect(() => { title.current?.focus(); }, [issues]);
  return (
    <div className={styles.caution} role={ready.length ? "group" : "alert"}>
      <p ref={title} tabIndex={-1}>
        {fill(intake.partialTitle, { ready: ready.length, selected: ready.length + issues.length })}
      </p>
      {ready.length ? <p dir="auto">{ready.join(", ")}</p> : null}
      {issues.map((issue) => (
        <p key={issue.inputIndex}>
          <strong>{fill(intake.notIncluded, { fileName: issue.fileName })}</strong>
          {" · "}{fileIssueReason(issue.code, intake)}
        </p>
      ))}
      {ready.length ? (
        <div className={styles.tools}>
          <button type="button" className={styles.outline} onClick={() => decide(false)}>{m.keep}</button>
          <button type="button" className={styles.primary} onClick={() => decide(true)}>
            {fill(ready.length === 1 ? intake.reviewReadyFile : intake.reviewReadyFiles, { count: ready.length })}
          </button>
        </div>
      ) : null}
    </div>
  );
}
