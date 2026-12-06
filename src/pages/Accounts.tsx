import { useEffect, useState } from "react";
import { Avatar, Card } from "../components/ui";
import { useStore } from "../data/store";
import type { Account } from "../data/types";
import { money } from "../lib/format";
import { isTauri, secrets, SIMPLEFIN_DEMO } from "../lib/native";

const GROUPS = [
  { label: "Cash", kinds: ["checking", "savings"] },
  { label: "Credit cards", kinds: ["credit"] },
  { label: "Investments", kinds: ["brokerage", "crypto"] },
];

const KIND_LABEL: Record<Account["kind"], string> = {
  checking: "Checking", savings: "Savings", credit: "Credit card", brokerage: "Investment", crypto: "Crypto",
};

export function Accounts() {
  const { accounts, source, setAccountKind } = useStore();
  return (
    <div className="page">
      <SimpleFinCard />
      {GROUPS.map((g) => {
        const list = accounts.filter((a) => g.kinds.includes(a.kind));
        if (list.length === 0) return null;
        const total = list.reduce((s, a) => s + a.balance, 0);
        return (
          <Card key={g.label} title={g.label} action={<b className={total < 0 ? "neg num" : "num"}>{money(total)}</b>} className="flush">
            <ul className="tx-list">
              {list.map((a) => (
                <li key={a.id}>
                  <Avatar name={a.institution} />
                  <div className="tx-main">
                    <div className="tx-merchant">{a.name}{a.mask && <span className="muted"> ••{a.mask}</span>}</div>
                    <div className="tx-cat">{a.institution}</div>
                  </div>
                  {source === "live" && (
                    <select className="kind-select" value={a.kind} aria-label={`Account type for ${a.name}`} onChange={(e) => setAccountKind(a.id, e.target.value as Account["kind"])}>
                      {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                  )}
                  <div className={`tx-amt ${a.balance < 0 ? "neg" : ""}`}>{money(a.balance)}</div>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      <Card title="Coming next">
        <ul className="conn-list">
          <KeyConnection id="snaptrade_consumer_key" name="SnapTrade" what="Robinhood holdings" hint="Paste your SnapTrade Personal consumer key" />
          <KeyConnection id="finnhub_token" name="Finnhub" what="Live stock prices" hint="Paste your Finnhub API token" />
        </ul>
      </Card>
    </div>
  );
}

function SimpleFinCard() {
  const { source, sync, connectSimplefin, disconnectSimplefin, syncNow } = useStore();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirming, setConfirming] = useState(false);
  const connected = source === "live";

  const connect = async (value: string) => {
    setBusy(true);
    setErr("");
    try {
      await connectSimplefin(value.trim());
      setToken("");
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Banks and credit cards" action={connected && <span className="status-ok">● Connected to SimpleFIN</span>}>
      {!connected ? (
        <div className="connect">
          <ol className="steps">
            <li>Create an account at <b>bridge.simplefin.org</b> ($15/year) and link your banks there.</li>
            <li>On that site, click <b>New connection</b> to get a setup token.</li>
            <li>Paste the token below. It can only be used once; the app then stores a private access key in Windows Credential Manager.</li>
          </ol>
          <div className="conn-form">
            <input type="password" autoComplete="off" spellCheck={false} placeholder="Paste your SimpleFIN setup token" value={token}
              onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => e.key === "Enter" && token.trim() && connect(token)} disabled={!isTauri || busy} />
            <button className="primary" disabled={!isTauri || busy || !token.trim()} onClick={() => connect(token)}>
              {busy ? "Connecting…" : "Connect"}
            </button>
          </div>
          {err && <div className="error-box">{err}</div>}
          <button className="link small" disabled={!isTauri || busy} onClick={() => connect(SIMPLEFIN_DEMO)}>
            Or try it first with SimpleFIN's demo bank
          </button>
          {!isTauri && <p className="footnote">Connecting works in the desktop app (npm run tauri dev), not in the browser preview.</p>}
        </div>
      ) : (
        <div className="connected">
          <p className="muted">
            Read-only. Balances and transactions refresh every 6 hours while the app is open.
            {sync.lastSync ? ` Last synced ${relative(sync.lastSync)}.` : ""}
          </p>
          {sync.messages.length > 0 && (
            <div className={sync.ok ? "warn-box" : "error-box"}>{sync.messages.map((m) => <div key={m}>{m}</div>)}</div>
          )}
          <div className="row-actions">
            <button onClick={syncNow} disabled={sync.syncing}>{sync.syncing ? "Syncing…" : "Sync now"}</button>
            {!confirming ? (
              <button className="danger-quiet" onClick={() => setConfirming(true)}>Disconnect…</button>
            ) : (
              <span className="confirm">
                Disconnect SimpleFIN?
                <button onClick={() => { disconnectSimplefin(false); setConfirming(false); }}>Keep my history</button>
                <button className="danger" onClick={() => { disconnectSimplefin(true); setConfirming(false); }}>Delete synced data</button>
                <button className="link" onClick={() => setConfirming(false)}>Cancel</button>
              </span>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function KeyConnection({ id, name, what, hint }: { id: string; name: string; what: string; hint: string }) {
  const [connected, setConnected] = useState(false);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    secrets.has(id).then(setConnected).catch(() => setConnected(false));
  }, [id]);

  const save = async () => {
    setErr("");
    try {
      await secrets.set(id, value.trim());
      setConnected(true);
      setEditing(false);
      setValue("");
    } catch (e) {
      setErr(String(e));
    }
  };

  return (
    <li>
      <Avatar name={name} />
      <div className="tx-main">
        <div className="tx-merchant">{name}{connected && <span className="pill quiet">Key saved</span>}</div>
        <div className="tx-cat">{what}</div>
        {editing && (
          <div className="conn-form">
            <input type="password" autoComplete="off" placeholder={hint} value={value} onChange={(e) => setValue(e.target.value)} />
            <button className="primary" disabled={!value.trim()} onClick={save}>Save</button>
            <button onClick={() => setEditing(false)}>Cancel</button>
          </div>
        )}
        {err && <div className="small neg">{err}</div>}
      </div>
      {!editing && (
        <button disabled={!isTauri} title={isTauri ? "" : "Run the desktop app to connect"} onClick={() => setEditing(true)}>
          {connected ? "Replace key" : "Add key"}
        </button>
      )}
    </li>
  );
}

export function relative(unix: number) {
  const s = Math.round(Date.now() / 1000 - unix);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(unix * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
