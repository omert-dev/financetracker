import { useEffect, useState } from "react";
import { Avatar, Card } from "../components/ui";
import { useStore } from "../data/store";
import { secrets, isTauri } from "../lib/native";
import { money } from "../lib/format";

const GROUPS = [
  { label: "Cash", kinds: ["checking", "savings"] },
  { label: "Credit cards", kinds: ["credit"] },
  { label: "Investments", kinds: ["brokerage", "crypto"] },
];

const PROVIDERS = [
  { id: "simplefin_access_url", name: "SimpleFIN Bridge", what: "Banks and credit cards", hint: "Paste the SimpleFIN setup token or access URL" },
  { id: "snaptrade_consumer_key", name: "SnapTrade", what: "Robinhood and other brokerages", hint: "Paste your SnapTrade Personal consumer key" },
  { id: "finnhub_token", name: "Finnhub", what: "Live stock prices", hint: "Paste your Finnhub API token" },
] as const;

export function Accounts() {
  const { accounts } = useStore();
  return (
    <div className="page">
      {GROUPS.map((g) => {
        const list = accounts.filter((a) => g.kinds.includes(a.kind));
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
                  <div className={`tx-amt ${a.balance < 0 ? "neg" : ""}`}>{money(a.balance)}</div>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      <Card title="Connections">
        <p className="footnote">Read-only. Keys are stored in Windows Credential Manager and never shown again after saving.</p>
        <ul className="conn-list">{PROVIDERS.map((p) => <Connection key={p.id} {...p} />)}</ul>
      </Card>
    </div>
  );
}

function Connection({ id, name, what, hint }: { id: string; name: string; what: string; hint: string }) {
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
        <div className="tx-merchant">{name}</div>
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
        <button className={connected ? "" : "primary"} disabled={!isTauri} title={isTauri ? "" : "Run the desktop app to connect"} onClick={() => setEditing(true)}>
          {connected ? "Replace key" : "Connect"}
        </button>
      )}
    </li>
  );
}
