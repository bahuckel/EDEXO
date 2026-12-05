/**
 * The EDDN watch tab's Rules view: his keep and drop rules (shared/eddnCollect.ts), in order, each with its hits; an
 * editor with fields grouped as the collector has them, the operators a field takes, a Test against what was heard,
 * and "ring the bell" for a keep rule. Drop rules are checked first: a body one of them matches is never kept.
 */
import { useCallback, useEffect, useState } from "react";
import {
  EDDN_CONDITIONS_MAX,
  EDDN_FIELDS,
  EDDN_OPS,
  type EddnBodyRowDTO,
  type EddnCollectRule,
  type EddnCondition,
  type EddnOp,
} from "@shared/eddnCollect";
import { eddnBodySummary, eddnCollect, eddnFieldLabel } from "./eddnCollectClient";

const GROUPS: readonly [string, string][] = [
  ["life", "Life"],
  ["finds", "Finds"],
  ["signals", "Signals"],
  ["planet", "Planet"],
  ["atmosphere", "Atmosphere"],
  ["star", "Stars"],
  ["place", "Place"],
  ["meta", "Upload"],
];

const FIELD = new Map(EDDN_FIELDS.map((f) => [f.key, f]));
const OP = new Map(EDDN_OPS.map((o) => [o.op, o]));

const opsFor = (field: string) => {
  const t = FIELD.get(field)?.type;
  return EDDN_OPS.filter((o) => t && o.types.includes(t));
};

export function conditionText(c: EddnCondition): string {
  const op = OP.get(c.op);
  return `${eddnFieldLabel(c.field)} ${op?.label ?? c.op}${op?.value ? ` ${c.value ?? ""}` : ""}`;
}

type Draft = Pick<EddnCollectRule, "name" | "action" | "match" | "conditions" | "notify" | "enabled"> & { id?: string };

const blank = (): Draft => ({
  name: "",
  action: "keep",
  match: "all",
  conditions: [{ field: "bioValue", op: "gte", value: "10000000" }],
  notify: false,
  enabled: true,
});

export function EddnRulesView({ onChanged }: { onChanged: () => void }) {
  const [rules, setRules] = useState<EddnCollectRule[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<{ pending: number; kept: number; sample: EddnBodyRowDTO[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await eddnCollect.rules();
    if (r) setRules(r);
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  const after = (r: { ok: boolean; error?: string; rules?: EddnCollectRule[] }) => {
    if (!r.ok) {
      setError(r.error ?? "Not saved.");
      return false;
    }
    if (r.rules) setRules(r.rules);
    setError(null);
    onChanged();
    return true;
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    const r = await eddnCollect.putRule(draft);
    setBusy(false);
    if (after(r)) {
      setDraft(null);
      setTest(null);
    }
  };
  const runTest = async () => {
    if (!draft) return;
    setBusy(true);
    // A draft is tested before it has a name.
    const r = await eddnCollect.testRule({ ...draft, name: draft.name.trim() || "Test" });
    setBusy(false);
    if ("pending" in r && r.ok) {
      setTest({ pending: r.pending, kept: r.kept, sample: r.sample });
      setError(null);
    } else setError(r.error ?? "Could not test.");
  };
  const toggle = async (rule: EddnCollectRule, patch: Partial<EddnCollectRule>) => after(await eddnCollect.putRule({ ...rule, ...patch }));

  const setCond = (i: number, patch: Partial<EddnCondition>) => {
    if (!draft) return;
    const conditions = draft.conditions.map((c, j) => {
      if (j !== i) return c;
      const next = { ...c, ...patch };
      // A field change keeps the operator only if the new field takes it.
      if (patch.field && !opsFor(patch.field).some((o) => o.op === next.op)) next.op = opsFor(patch.field)[0]!.op;
      if (!OP.get(next.op)?.value) delete next.value;
      return next;
    });
    setDraft({ ...draft, conditions });
    setTest(null);
  };

  return (
    <>
      <p className="dim tiny">
        A body is kept when any switched-on keep rule matches it and no drop rule does. Each rule matches all or any of
        its conditions; an unknown value (no scan yet, no signals yet) never matches a comparison, and a body is asked
        again each time more news of it comes. Changing a rule asks again every body heard in the last hours.
      </p>
      <div className="eddn-tab__bar">
        <button
          type="button"
          className="ui-btn ui-btn--primary ui-btn--sm"
          disabled={!!draft}
          onClick={() => {
            setDraft(blank());
            setTest(null);
            setError(null);
          }}
        >
          New rule
        </button>
        {error ? (
          <span className="eddn-tab__error" role="alert">
            {error}
          </span>
        ) : null}
      </div>
      {draft ? (
        <div className="eddn-rule-edit" role="group" aria-label={draft.id ? "Edit rule" : "New rule"}>
          <div className="eddn-tab__bar">
            <label className="eddn-tab__field eddn-rule-edit__name">
              <span className="dim tiny">Name</span>
              <input type="text" value={draft.name} maxLength={80} onChange={(ev) => setDraft({ ...draft, name: ev.target.value })} />
            </label>
            <label className="eddn-tab__field">
              <span className="dim tiny">It</span>
              <select
                value={draft.action}
                onChange={(ev) => setDraft({ ...draft, action: ev.target.value as Draft["action"], notify: ev.target.value === "keep" && draft.notify })}
              >
                <option value="keep">keeps a body</option>
                <option value="drop">keeps a body out</option>
              </select>
            </label>
            <label className="eddn-tab__field">
              <span className="dim tiny">When it meets</span>
              <select value={draft.match} onChange={(ev) => setDraft({ ...draft, match: ev.target.value as Draft["match"] })}>
                <option value="all">all of these</option>
                <option value="any">any of these</option>
              </select>
            </label>
          </div>
          {draft.conditions.map((c, i) => {
            const def = OP.get(c.op);
            const field = FIELD.get(c.field);
            return (
              <div key={i} className="eddn-tab__bar eddn-rule-edit__cond">
                <select aria-label="Field" value={c.field} onChange={(ev) => setCond(i, { field: ev.target.value })}>
                  {GROUPS.map(([g, label]) => (
                    <optgroup key={g} label={label}>
                      {EDDN_FIELDS.filter((f) => f.group === g).map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <select aria-label="Operator" value={c.op} onChange={(ev) => setCond(i, { op: ev.target.value as EddnOp })}>
                  {opsFor(c.field).map((o) => (
                    <option key={o.op} value={o.op}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {def?.value ? (
                  <input
                    type="text"
                    aria-label="Value"
                    className="eddn-rule-edit__value"
                    value={c.value ?? ""}
                    maxLength={200}
                    placeholder={field?.type === "number" ? "a number" : "text"}
                    onChange={(ev) => setCond(i, { value: ev.target.value })}
                  />
                ) : null}
                <button
                  type="button"
                  className="ui-btn ui-btn--ghost ui-btn--sm"
                  aria-label="Remove this condition"
                  disabled={draft.conditions.length < 2}
                  onClick={() => setDraft({ ...draft, conditions: draft.conditions.filter((_, j) => j !== i) })}
                >
                  ✕
                </button>
                {field?.hint ? <span className="dim tiny eddn-rule-edit__hint">{field.hint}</span> : null}
              </div>
            );
          })}
          {draft.conditions.some((c) => c.field === "wasDiscovered" && c.op === "isFalse") ? (
            // Owner 2026-12-05: a "new discovery" rule needs a word that the rest of it must be rare.
            <p className="dim tiny eddn-rule-edit__note" role="note">
              New discoveries only: thousands of bodies a day are first scans. Pair it with a rare condition (a green gas giant, a rare star class, a codex
              entry). A common one fills the Kept list, and with the bell on the hourly limit holds the rest back.
            </p>
          ) : null}
          <div className="eddn-tab__bar">
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={draft.conditions.length >= EDDN_CONDITIONS_MAX}
              onClick={() => setDraft({ ...draft, conditions: [...draft.conditions, { field: "planetClass", op: "eq", value: "" }] })}
            >
              Add a condition
            </button>
            {draft.action === "keep" ? (
              <label className="options-toggle" title="A notice in the bell when this rule keeps a body (the hourly limit in Options → Notify me applies)">
                <input type="checkbox" checked={draft.notify} onChange={(ev) => setDraft({ ...draft, notify: ev.target.checked })} />
                <span>Ring the bell when it keeps one</span>
              </label>
            ) : null}
          </div>
          <div className="eddn-tab__bar">
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy} onClick={() => void runTest()}>
              Test
            </button>
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={busy} onClick={() => void save()}>
              Save
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--ghost ui-btn--sm"
              onClick={() => {
                setDraft(null);
                setTest(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
          {test ? (
            <div className="eddn-rule-edit__test" role="status">
              <p className="tiny">
                Among the bodies heard lately it {draft.action === "keep" ? "would keep" : "would keep out"} {test.pending.toLocaleString("en-US")} waiting
                {draft.action === "keep" ? "" : ","} and matches {test.kept.toLocaleString("en-US")} already kept.
              </p>
              {test.sample.length ? (
                <ul className="tiny">
                  {test.sample.slice(0, 10).map((s) => (
                    <li key={s.key}>
                      {s.body ?? s.system ?? s.key} <span className="dim">· {eddnBodySummary(s.values)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {!rules ? (
        <p className="dim tiny">Reading…</p>
      ) : (
        <div className="eddn-rules" role="table" aria-label="Rules">
          {rules.map((r, i) => (
            <div key={r.id} className={`eddn-rules__row${r.enabled ? "" : " eddn-rules__row--off"}`} role="row">
              <span role="cell" className="eddn-rules__order">
                <button
                  type="button"
                  className="ui-btn ui-btn--ghost ui-btn--sm"
                  aria-label={`Move ${r.name} up`}
                  disabled={i === 0}
                  onClick={() => void eddnCollect.moveRule(r.id, -1).then(after)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="ui-btn ui-btn--ghost ui-btn--sm"
                  aria-label={`Move ${r.name} down`}
                  disabled={i === rules.length - 1}
                  onClick={() => void eddnCollect.moveRule(r.id, 1).then(after)}
                >
                  ↓
                </button>
              </span>
              <label role="cell" className="options-toggle">
                <input type="checkbox" checked={r.enabled} aria-label={`${r.name} on`} onChange={(ev) => void toggle(r, { enabled: ev.target.checked })} />
              </label>
              <span role="cell">
                <span className={`eddn-chip${r.action === "drop" ? " eddn-chip--drop" : ""}`}>{r.action === "keep" ? "Keep" : "Drop"}</span>{" "}
                <b>{r.name}</b>
                <span className="dim tiny eddn-rules__conds">
                  {" "}
                  {r.conditions.map(conditionText).join(r.match === "all" ? " and " : " or ")}
                </span>
              </span>
              <span role="cell">
                {r.action === "keep" ? (
                  <label className="options-toggle" title="Ring the bell when it keeps a body">
                    <input type="checkbox" checked={r.notify} aria-label={`${r.name}: ring the bell`} onChange={(ev) => void toggle(r, { notify: ev.target.checked })} />
                    <span className="tiny">🔔</span>
                  </label>
                ) : null}
              </span>
              <span role="cell" className="dim tiny" title={r.action === "keep" ? "Bodies it kept" : "Bodies it kept out"}>
                {r.hits.toLocaleString("en-US")}
              </span>
              <span role="cell" className="eddn-rules__tools">
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  disabled={!!draft}
                  onClick={() => {
                    setDraft({ id: r.id, name: r.name, action: r.action, match: r.match, conditions: r.conditions.map((c) => ({ ...c })), notify: r.notify, enabled: r.enabled });
                    setTest(null);
                    setError(null);
                  }}
                >
                  Edit
                </button>
                <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => void eddnCollect.deleteRule(r.id).then(after)}>
                  Delete
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
