import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ChevronDown, Download, PencilLine, Plus, Trash2 } from "lucide-react";

import { useI18n, useLocalizedMessages } from "@/components/locale-provider";
import { formatIntakeMessage as fill } from "@/lib/i18n/messages/intake";
import {
  type DraftLocation,
  type ReviewItem,
  type checklistFromSummary,
  draftCounts,
  findDraftLocations,
  MAX_REVIEW_ITEMS,
} from "@/lib/requirement-review";

import { reviewEn, reviewZhCN } from "./messages";
import styles from "./review.module.css";

type Review = ReturnType<typeof checklistFromSummary>;
interface Row extends ReviewItem {
  id: number;
  originalName: string;
}

const row = (item: ReviewItem, id: number): Row => ({ ...item, id, originalName: item.name });

function CorrectionDialog({ item, save, close }: {
  item: Row;
  save: (name: string) => void;
  close: () => void;
}) {
  const m = useLocalizedMessages(reviewEn, reviewZhCN);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    input.current?.focus();
  }, []);

  return (
    <dialog className={styles.correction} ref={dialog} aria-labelledby="correction-title"
      aria-describedby="correction-help" onClose={close}>
      <form onSubmit={(event) => {
        event.preventDefault();
        const name = input.current?.value.trim().replace(/[\r\n\u2028\u2029]+/gu, " ");
        if (!name || name.length > 500) {
          setInvalid(true);
          input.current?.focus();
          return;
        }
        if (name !== item.name) save(name);
        dialog.current?.close();
      }}>
        <h2 id="correction-title">{m.editTitle}</h2>
        <p className={styles.help} id="correction-help">{m.editHelp}</p>
        {item.evidence ? (
          <blockquote dir="auto">{item.evidence.excerpt}</blockquote>
        ) : null}
        <label htmlFor="corrected-text">{m.editText}</label>
        <textarea ref={input} id="corrected-text" dir="auto" rows={3} maxLength={500}
          defaultValue={item.name} aria-invalid={invalid} aria-describedby={invalid ? "correction-error" : undefined}
          onChange={() => setInvalid(false)} autoComplete="off" spellCheck={false} />
        {invalid ? <p role="alert" id="correction-error" className={styles.caution}>{m.editBlank}</p> : null}
        {item.name !== item.originalName ? (
          <button type="button" className={styles.link} onClick={() => {
            if (input.current) {
              input.current.value = item.originalName;
              setInvalid(false);
              input.current.focus();
            }
          }}>{m.revert}</button>
        ) : null}
        <div className={styles.footer}>
          <button type="button" onClick={() => dialog.current?.close()}>{m.cancel}</button>
          <button type="submit" className={styles.primary}>{m.editSave}</button>
        </div>
      </form>
    </dialog>
  );
}

export function ReviewList({
  review, draft, locate, markDirty, omitted,
}: {
  review: Review;
  draft: string;
  omitted: number;
  locate: (hit: DraftLocation, id: number) => void;
  markDirty: () => void;
}) {
  const m = useLocalizedMessages(reviewEn, reviewZhCN);
  const { formatNumber } = useI18n();
  const [rows, setRows] = useState(() => review.items.map(row));
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [reviewedDraft, setReviewedDraft] = useState(draft);
  if (draft !== reviewedDraft) {
    setReviewedDraft(draft);
    setChecked({});
  }
  const [nextName, setNextName] = useState("");
  const [editing, setEditing] = useState<Row | null>(null);
  const [remaining, setRemaining] = useState(false);
  const [open, setOpen] = useState<number | null>(rows[0]?.id ?? null);
  const nextId = useRef(rows.length);
  const heading = useRef<HTMLHeadingElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const summary = review.summary;
  const dates = summary.deadlineCandidates ?? [];
  const details = [...new Set([
    ...dates.map(({ evidence }) => evidence.excerpt),
    summary.wordCount.evidence?.excerpt,
    summary.citationStyle.evidence?.excerpt,
  ].filter(Boolean))];
  const form = review.form;
  const formValues = [
    form?.date && (!summary.dueDate.value || form.date !== dates[0]?.iso) && m.selected + " · " + form.date,
    form?.wordCount && form.wordCount !== String(summary.wordCount.value) && m.formWords + " · " + form.wordCount,
    form?.citationStyle && form.citationStyle !== summary.citationStyle.value && m.formCitation + " · " + form.citationStyle,
  ].filter((value): value is string => !!value);
  const uncertain = dates.length > 0 && !summary.dueDate.value && !form?.date;
  const hasSuggestions = rows.some((item) => item.suggested);
  const repeated = new Set(rows.map((item) => item.name.toLowerCase())).size < rows.length;
  const omissions = omitted ? fill(m.omitted, { count: formatNumber(omitted) }) : "";
  const counts = useMemo(() => draftCounts(draft), [draft]);
  const done = rows.filter(({ id }) => checked[id]).length;
  const pending = rows.find(({ id }) => (open === null || id > open) && !checked[id])
    ?? rows.find(({ id }) => id !== open && !checked[id]);
  const hits = useMemo(
    () => {
      const matches = findDraftLocations(rows.map((item) => item.name), draft);
      return new Map(rows.map(({ id }, index) => [id, matches[index]]));
    },
    [rows, draft],
  );

  function focusRow(id?: number) {
    setOpen(id ?? null);
    requestAnimationFrame(() => {
      const target = id == null ? heading.current : document.getElementById(`requirement-${id}`);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    });
  }

  function toggleChecked(id: number, next: boolean) {
    markDirty();
    setChecked((current) => ({ ...current, [id]: next }));
    if (remaining && next) {
      const nextPending = rows.find((item) => item.id > id && !checked[item.id])
        ?? rows.find((item) => item.id !== id && !checked[item.id]);
      focusRow(nextPending?.id);
    }
  }

  function download() {
    const text = [
      "RubricTrail · " + m.list, m.hint,
      ...(omissions ? [omissions] : []),
      ...details,
      ...formValues,
      ...(uncertain ? [m.uncertain] : []),
      ...(hasSuggestions ? [m.suggestions] : []),
      ...(repeated ? [m.repeated] : []),
      ...(review.truncated ? [m.limit] : []),
      ...(review.unverifiedWeights ? [m.weights] : []),
      ...rows.map((item) => [
        `\n[${checked[item.id] ? "x" : " "}] ${item.name}${item.pointLabel ? " (" + item.pointLabel + ")" : ""}${item.weight == null ? "" : " (" + item.weight + "%)"}`,
        item.name !== item.originalName ? m.edited : "",
        item.suggested ? m.suggestion : "",
        notes[item.id],
      ].filter(Boolean).join("\n")),
    ].join("\n");
    const anchor = document.createElement("a");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    anchor.href = url;
    anchor.download = "rubrictrail-checklist.txt";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return (
    <section className={styles.results} aria-labelledby="review-heading">
      <div className={styles.bar}>
        <h2 id="review-heading" ref={heading} tabIndex={-1}>{m.list}</h2>
        <output aria-live="polite">
          {fill(m.progress, { done: formatNumber(done), total: formatNumber(rows.length) })}
        </output>
      </div>
      {omissions ? <p className={styles.caution}>{omissions}</p> : null}
      {details.length > 0 ? (
        <div className={styles.facts}>
          <strong>{m.original}</strong>
          {details.map((value) => <span dir="auto" key={value}>{value}</span>)}
        </div>
      ) : null}
      {formValues.length ? (
        <div className={styles.facts}>
          {formValues.map((value) => <span dir="auto" key={value}>{value}</span>)}
        </div>
      ) : null}
      {uncertain ? <p className={styles.caution}>{m.uncertain}</p> : null}
      {hasSuggestions ? <p className={styles.help}>{m.suggestions}</p> : null}
      {repeated ? <p className={styles.caution} role="status">{m.repeated}</p> : null}
      {review.unverifiedWeights ? <p className={styles.caution}>{m.weights}</p> : null}
      {draft.trim() ? (
        <p className={styles.help}>
          {fill(m.counts, { words: formatNumber(counts.words), han: formatNumber(counts.han) })} · {m.wordHint}
        </p>
      ) : null}
      <p className={styles.help}>{m.hint}</p>
      {review.truncated || rows.length >= MAX_REVIEW_ITEMS ? <p className={styles.caution}>{m.limit}</p> : null}
      {!rows.length ? <p className={styles.caution} role="status">{m.none}</p> : null}
      {rows.length > 1 || remaining ? (
        <div className={styles.tools}>
          <button type="button" aria-pressed={remaining} onClick={() => setRemaining(!remaining)}>
            {remaining ? m.all : m.remaining}
          </button>
          {pending ? (
            <button type="button" onClick={() => focusRow(pending.id)}>
              {m.pending} <ArrowDown aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
      {rows.length && done === rows.length ? <p role="status" className={styles.success}>{m.done}</p> : null}
      <ul className={styles.rows}>
        {rows.filter((item) => !remaining || !checked[item.id]).map((item) => {
          const hit = hits.get(item.id);
          const caption = !draft.trim() ? m.noDraft : hit ? fill(m.candidate, { line: hit.line }) : m.noMatch;
          return (
            <li key={item.id}>
              <label className={styles.checkTarget}>
                <input
                  type="checkbox"
                  checked={!!checked[item.id]}
                  aria-label={fill(m.tick, { name: item.name })}
                  onChange={(event) => toggleChecked(item.id, event.target.checked)}
                />
              </label>
              <button
                className={styles.toggle}
                type="button"
                id={`requirement-${item.id}`}
                aria-expanded={open === item.id}
                aria-controls={`passage-${item.id}`}
                onClick={() => setOpen(open === item.id ? null : item.id)}
              >
                <span>
                  <strong dir="auto">
                    {item.name}{item.pointLabel ? " (" + item.pointLabel + ")" : ""}
                    {item.weight === null ? "" : ` (${formatNumber(item.weight)}%)`}
                  </strong>
                  {item.name !== item.originalName ? <small>{m.edited}</small> : null}
                  <small>{item.suggested ? m.suggestion + " · " : ""}{caption}</small>
                </span>
                <ChevronDown aria-hidden="true" />
              </button>
              <div id={`passage-${item.id}`} className={styles.passage} hidden={open !== item.id}>
                {item.evidence ? (
                  <div>
                    <strong>{item.name === item.originalName ? m.quoted : m.beforeEdit}</strong>
                    <span dir="auto">{item.evidence.excerpt}</span>
                    {item.evidence.fileName ? (
                      <small>{item.evidence.fileName}{item.evidence.page ? ` · ${item.evidence.page}` : ""}</small>
                    ) : null}
                  </div>
                ) : null}
                {hit ? (
                  <div>
                    <button className={styles.link} type="button" onClick={() => locate(hit, item.id)}>{m.show}</button>
                    <blockquote dir="auto">{hit.text}</blockquote>
                  </div>
                ) : null}
                <label>
                  <strong>{m.note}</strong>
                  <textarea
                    value={notes[item.id] ?? ""}
                    rows={2}
                    maxLength={2000}
                    placeholder={m.noteHint}
                    onChange={(event) => {
                      const note = event.target.value;
                      setNotes((current) => ({ ...current, [item.id]: note }));
                      markDirty();
                    }}
                  />
                </label>
                <button type="button" className={styles.edit} onClick={() => setEditing(item)}>
                  <PencilLine aria-hidden="true" />{m.edit}
                </button>
                <button
                  className={styles.remove}
                  type="button"
                  onClick={() => {
                    const customText = item.evidence === null || item.name !== item.originalName;
                    if ((customText || notes[item.id] || checked[item.id]) && !window.confirm(m.removeConfirm)) return;
                    markDirty();
                    const nextNotes = { ...notes };
                    const nextChecked = { ...checked };
                    delete nextNotes[item.id];
                    delete nextChecked[item.id];
                    setNotes(nextNotes);
                    setChecked(nextChecked);
                    setRows(rows.filter(({ id }) => id !== item.id));
                    focusRow(rows.find((other) => item.id !== other.id && (!remaining || !checked[other.id]))?.id);
                  }}
                >
                  <Trash2 aria-hidden="true" />{fill(m.remove, { name: item.name })}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {editing ? (
        <CorrectionDialog
          item={editing}
          save={(name) => {
            markDirty();
            setChecked((current) => ({ ...current, [editing.id]: false }));
            setRows((current) => current.map((item) =>
              item.id === editing.id ? { ...item, name } : item,
            ));
          }}
          close={() => {
            setEditing(null);
            focusRow(editing.id);
          }}
        />
      ) : null}
      {rows.length < MAX_REVIEW_ITEMS ? (
        <form
          className={styles.add}
          onSubmit={(event) => {
            event.preventDefault();
            if (!nextName.trim()) {
              addInput.current?.focus();
              return;
            }
            const id = nextId.current++;
            const added = row({ name: nextName.trim(), evidence: null, weight: null }, id);
            setRows([...rows, added]);
            setNextName("");
            markDirty();
            focusRow(id);
          }}
        >
          <input
            ref={addInput}
            value={nextName}
            onChange={(event) => {
              setNextName(event.target.value);
              markDirty();
            }}
            aria-label={m.added}
            placeholder={m.added}
            maxLength={500}
            required
          />
          <button type="submit" className={styles.outline}><Plus aria-hidden="true" />{m.add}</button>
        </form>
      ) : null}
      {rows.length ? (
        <div className={styles.footer}>
          <span>{m.exportHelp}</span>
          <button type="button" className={styles.outline} onClick={download}>
            <Download aria-hidden="true" />{m.download}
          </button>
        </div>
      ) : null}
    </section>
  );
}
