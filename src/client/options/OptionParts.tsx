/**
 * The building blocks of Options: a group (a heading, what belongs under it, its explanations behind the "?"), a row
 * (a name and one line on the left, its control on the right), a row of choices and a switch. Every page of Options
 * (OptionsPanels.tsx) is built from these, so a setting looks the same wherever it stands.
 */
import { useId, useState, type ReactNode } from "react";
import { HelpToggle } from "../ui/Fold";
import { closingAttr, usePresence } from "../ui/usePresence";

export function OptionGroup({
  title,
  help,
  testId,
  children,
}: {
  title: string;
  /** The longer explanation, behind a "?" on the heading's line. */
  help?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const shown = usePresence(!!help && open);
  const id = useId();
  return (
    <section className="opt-group" aria-labelledby={`${id}-t`} data-testid={testId}>
      <div className="opt-group__head">
        <h4 id={`${id}-t`}>{title}</h4>
        {help ? <HelpToggle open={open} onToggle={() => setOpen((o) => !o)} controls={`${id}-h`} title={open ? "Hide the explanations" : "What do these mean?"} /> : null}
      </div>
      {help && shown.mounted ? (
        <div id={`${id}-h`} className="fold-help opt-group__help" {...closingAttr(shown.closing)}>
          {help}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function OptionRow({
  label,
  note,
  labelFor,
  below,
  children,
}: {
  label: ReactNode;
  /** One line on what it does, or on the choice made. */
  note?: ReactNode;
  /** The id of the field the name belongs to. */
  labelFor?: string;
  /** Wider things under the row (a list, a slider). */
  below?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="opt-row">
      <div className="opt-row__main">
        <div className="opt-row__text">
          {labelFor ? (
            <label className="opt-row__label" htmlFor={labelFor}>
              {label}
            </label>
          ) : (
            <span className="opt-row__label">{label}</span>
          )}
          {note ? <span className="opt-row__note">{note}</span> : null}
        </div>
        {children ? <div className="opt-row__control">{children}</div> : null}
      </div>
      {below}
    </div>
  );
}

export interface Choice<K extends string> {
  key: K;
  label: string;
  /** What it does, as the button's tooltip. */
  note?: string;
}

/** One of a few, as buttons side by side. */
export function OptionChoice<K extends string>({
  label,
  choices,
  value,
  onPick,
  disabled,
}: {
  /** The group's name for a screen reader. */
  label: string;
  choices: readonly Choice<K>[];
  value: K;
  onPick: (key: K) => void;
  disabled?: boolean;
}) {
  return (
    <div className="opt-choice" role="radiogroup" aria-label={label}>
      {choices.map((c) => (
        <button
          key={c.key}
          type="button"
          role="radio"
          aria-checked={value === c.key}
          className={`btn-top-toggle${value === c.key ? " btn-top-toggle--on" : ""}`}
          title={c.note}
          disabled={disabled}
          onClick={() => onPick(c.key)}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** A setting that is on or off: the whole row is the switch. */
export function OptionSwitch({
  label,
  note,
  checked,
  disabled,
  title,
  testId,
  onChange,
}: {
  label: ReactNode;
  note?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  title?: string;
  testId?: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={`opt-row opt-row--switch${disabled ? " opt-row--off" : ""}`} title={title} data-testid={testId}>
      <span className="opt-row__main">
        <span className="opt-row__text">
          <span className="opt-row__label">{label}</span>
          {note ? <span className="opt-row__note">{note}</span> : null}
        </span>
        <span className="opt-row__control">
          <input type="checkbox" checked={checked} disabled={disabled} onChange={(ev) => onChange(ev.target.checked)} />
        </span>
      </span>
    </label>
  );
}

/** A part of a group few need, folded away under a plain line of text. */
export function OptionMore({ title, summary, defaultOpen = false, children }: { title: string; summary?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={`opt-more${open ? " opt-more--open" : ""}`}>
      <button type="button" className="opt-more__toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        <span className="opt-more__chevron" aria-hidden="true" />
        <span className="opt-row__label">{title}</span>
        {summary && !open ? <span className="opt-row__note">{summary}</span> : null}
      </button>
      {open ? (
        <div id={id} className="opt-more__body">
          {children}
        </div>
      ) : null}
    </div>
  );
}
