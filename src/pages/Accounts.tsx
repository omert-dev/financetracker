import { AiCard } from "../components/AiCategorize";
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
  const { accounts, source } = useStore();
  return (
    <div className="page">
      <SimpleFinCard />
      {accounts.length > 0 && <Breakdown accounts={accounts} />}
      {GROUPS.map((g) => {
        const list = accounts.filter((a) => g.kinds.includes(a.kind));
        if (list.length === 0) return null;
        const total = list.filter((a) => !a.excluded).reduce((s, a) => s + a.balance, 0);
        return (
          <Card key={g.label} title={g.label} action={<b className={total < 0 ? "neg num" : "num"}>{money(total)}</b>} className="flush">
            <ul className="tx-list">
              {list.map((a) => <AccountRow key={a.id} a={a} editable={source === "live"} />)}
            </ul>
          </Card>
        );
      })}
      <Card title="AI categorization">
        <AiCard />
      </Card>
      <Card title="Coming next">
        <ul className="conn-list">
          <KeyConnection id="snaptrade_consumer_key" name="SnapTrade" what="Robinhood holdings" hint="Paste your SnapTrade Personal consumer key" />
          <KeyConnection id="finnhub_token" name="Finnhub" what="Live stock prices" hint="Paste your Finnhub API token" />
        </ul>
      </Card>
    </div>
  );
}

/** Where net worth comes from: every account that counts, assets vs. debts, biggest first. */
function Breakdown({ accounts }: { accounts: Account[] }) {
  const counted = accounts.filter((a) => !a.excluded);
  const assets = counted.filter((a) => a.balance > 0).sort((a, b) => b.balance - a.balance);
  const debts = counted.filter((a) => a.balance < 0).sort((a, b) => a.balance - b.balance);
  const totalA = assets.reduce((s, a) => s + a.balance, 0);
  const totalD = debts.reduce((s, a) => s + a.balance, 0);
  const excluded = accounts.length - counted.length;
  const Col = ({ title, list, total }: { title: string; list: Account[]; total: number }) => (
    <div className="bd-col">
      <div className="bd-head"><span>{title}</span><b className={total < 0 ? "neg num" : "num"}>{money(total)}</b></div>
      {list.length === 0 && <div className="muted small">None</div>}
      {list.map((a) => (
        <div key={a.id} className="bd-row">
          <span className="bd-name">{a.name}<span className="muted"> · {a.institution}</span></span>
          <span className={`num ${a.balance < 0 ? "neg" : ""}`}>{money(a.balance)}</span>
        </div>
      ))}
    </div>
  );
  return (
    <Card title="Net worth breakdown" action={<b className={`num ${totalA + totalD < 0 ? "neg" : ""}`}>{money(totalA + totalD)}</b>}>
      <div className="bd-grid">
        <Col title="Assets" list={assets} total={totalA} />
        <Col title="Debts" list={debts} total={totalD} />
      </div>
      <p className="footnote">
        Balances are exactly what your bank reports through SimpleFIN. If one looks wrong, click the ⋯ next to that account below to flip its sign or leave it out of net worth.
        {excluded > 0 ? ` ${excluded} account${excluded === 1 ? " is" : "s are"} currently left out.` : ""}
      </p>
    </Card>
  );
}

function AccountRow({ a, editable }: { a: Account; editable: boolean }) {
  const { setAccountKind, setAccountFlags } = useStore();
  const [open, setOpen] = useState(false);
  return (
    <li className={`acct-row ${a.excluded ? "excluded" : ""}`}>
      <Avatar name={a.institution} />
      <div className="tx-main">
        <div className="tx-merchant">
          {a.name}{a.mask && <span className="muted"> ••{a.mask}</span>}
          {a.excluded && <span className="pill quiet">Not in net worth</span>}
          {a.inverted && <span className="pill quiet">Sign flipped</span>}
        </div>
        <div className="tx-cat">
          {a.institution}
          {a.kind === "credit" && a.available != null ? ` · ${money(a.available)} available` : ""}
        </div>
        {open && (
          <div className="acct-settings">
            <label>
              Type
              <select className="kind-select" value={a.kind} onChange={(e) => setAccountKind(a.id, e.target.value as Account["kind"])}>
                {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={!a.excluded} onChange={(e) => setAccountFlags(a.id, !e.target.checked, !!a.inverted)} />
              Count in net worth
            </label>
            <label className="check">
              <input type="checkbox" checked={!!a.inverted} onChange={(e) => setAccountFlags(a.id, !!a.excluded, e.target.checked)} />
              Flip balance sign <span className="muted">(use if a card shows what you owe as money you have, or the reverse)</span>
            </label>
          </div>
        )}
      </div>
      <div className={`tx-amt ${a.balance < 0 ? "neg" : ""}`}>{money(a.balance)}</div>
      {editable && (
        <button className="icon-btn" aria-label={`Settings for ${a.name}`} aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      )}
    </li>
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
