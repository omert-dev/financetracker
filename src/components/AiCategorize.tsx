import { useCallback, useEffect, useState } from "react";
import { useStore } from "../data/store";
import { api, isTauri, secrets, type AiStatus } from "../lib/native";

/** AI categorization status, shared by the Accounts card and the Uncategorized view. */
export function useAi() {
  const { refresh, source } = useStore();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    if (isTauri && source === "live") api.aiStatus().then(setStatus).catch(() => setStatus(null));
  }, [source]);
  useEffect(load, [load]);

  const run = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await api.aiCategorize();
      await refresh();
      setMsg(r.merchants === 0 ? "Nothing new to sort." : `Claude looked at ${r.merchants} merchant${r.merchants === 1 ? "" : "s"} and sorted ${r.changed} transaction${r.changed === 1 ? "" : "s"}.`);
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy(false);
      load();
    }
  };
  const clear = async () => {
    await api.aiClear();
    await refresh();
    setMsg("Removed every AI category. Those transactions are back in Other.");
    load();
  };
  return { status, busy, msg, run, clear, reload: load };
}

/** "Sort with Claude" button for the Uncategorized view. */
export function AiSortButton() {
  const { status, busy, msg, run } = useAi();
  if (!status?.hasKey) {
    return <span className="muted small">Tip: let Claude sort these. Set it up under Accounts → AI categorization.</span>;
  }
  return (
    <span className="ai-inline">
      {msg && <span className="muted small">{msg}</span>}
      {status.pending > 0 && (
        <button className="pill-btn" disabled={busy} onClick={run}>
          {busy ? "Asking Claude…" : `✨ Sort ${status.pending} merchant${status.pending === 1 ? "" : "s"} with Claude`}
        </button>
      )}
    </span>
  );
}

/** Settings card: save the key, run it, undo it. */
export function AiCard() {
  const { status, busy, msg, run, clear, reload } = useAi();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");

  const save = async () => {
    setErr("");
    try {
      await secrets.set("anthropic_api_key", value.trim());
      setEditing(false);
      setValue("");
      reload();
    } catch (e) {
      setErr(String(e));
    }
  };
  const remove = async () => {
    await secrets.remove("anthropic_api_key");
    reload();
  };

  return (
    <div className="ai-card">
      <p className="muted small">
        When the built-in merchant list can't tell what a purchase was, Claude can sort it. Only the cleaned-up
        merchant name and a typical amount are sent (for example <i>“Zeppelin Noodle Co, $16”</i>), never account names, numbers,
        balances or dates. Each merchant is asked about once, and anything you set yourself always wins. Usually a few cents a month.
      </p>
      {!isTauri ? (
        <p className="muted small">Run the desktop app to set this up.</p>
      ) : (
        <>
          <div className="ai-row">
            <span>
              <b>Anthropic API key</b>{" "}
              {status?.hasKey ? <span className="pill quiet">Saved in Windows Credential Manager</span> : <span className="muted small">Not set</span>}
            </span>
            {!editing && (
              <span className="ai-actions">
                <button className="pill-btn" onClick={() => setEditing(true)}>{status?.hasKey ? "Replace key" : "Add key"}</button>
                {status?.hasKey && <button className="link-btn" onClick={remove}>Remove</button>}
              </span>
            )}
          </div>
          {editing && (
            <div className="conn-form">
              <input type="password" autoComplete="off" placeholder="sk-ant-…" value={value} onChange={(e) => setValue(e.target.value)} />
              <button className="primary" disabled={!value.trim()} onClick={save}>Save</button>
              <button onClick={() => setEditing(false)}>Cancel</button>
            </div>
          )}
          {err && <div className="small neg">{err}</div>}
          {status?.hasKey && (
            <div className="ai-row">
              <span className="small">
                {status.pending} merchant{status.pending === 1 ? "" : "s"} waiting · {status.categorized} transaction{status.categorized === 1 ? "" : "s"} sorted by Claude.
                <span className="muted"> New merchants are sent automatically after each sync.</span>
              </span>
              <span className="ai-actions">
                <button className="primary" disabled={busy || status.pending === 0} onClick={run}>{busy ? "Asking Claude…" : "Sort now"}</button>
                {status.categorized > 0 && <button className="link-btn" onClick={clear}>Undo all</button>}
              </span>
            </div>
          )}
          {msg && <div className="small">{msg}</div>}
        </>
      )}
    </div>
  );
}
