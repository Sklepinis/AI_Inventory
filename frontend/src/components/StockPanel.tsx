import { ArrowRightLeft, CalendarClock, MapPin, PackageMinus, PackagePlus, ShoppingCart } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { EDIT, useAuth } from "../hooks/useAuth";
import { errMsg, fmtMoney, http } from "../services/api";
import { Item, ItemStock, Location } from "../types";
import { ErrorBanner, Field, Modal, Spinner } from "./ui";

type Op = "receive" | "sell" | "transfer" | "writeoff";

export function expiryTone(date: string | null): [string, string] | null {
  if (!date) return null;
  const days = Math.ceil((new Date(date).getTime() - Date.now()) / 86400000);
  if (days < 0) return ["bg-red-50 text-red-700", `expired ${-days} d ago`];
  if (days <= 7) return ["bg-red-50 text-red-700", `expires in ${days} d`];
  if (days <= 30) return ["bg-amber-50 text-amber-800", `expires in ${days} d`];
  return ["bg-slate-100 text-slate-600", `expires ${new Date(date).toLocaleDateString("en-GB")}`];
}

/** Where an item's stock is (per location, batches, expiry) and the stock operations. */
export default function StockPanel({ item, locations, initial, onClose, onChanged }: {
  item: Item; locations: Location[]; initial?: Op; onClose: () => void; onChanged: () => void;
}) {
  const { can } = useAuth();
  const allowed: Record<Op, boolean> = {
    receive: can("inventory.receive", EDIT), sell: can("inventory", EDIT),
    transfer: can("inventory.transfer", EDIT), writeoff: can("inventory.writeoff", EDIT),
  };
  const [stock, setStock] = useState<ItemStock | null>(null);
  const [op, setOp] = useState<Op | null>(initial && allowed[initial] ? initial : null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const load = useCallback(() => http.get(`/api/inventory/${item.id}/stock`).then((r) => setStock(r.data)).catch((e) => setError(errMsg(e))), [item.id]);
  useEffect(() => { load(); }, [load]);

  const finished = (msg: string) => { setDone(msg); setOp(null); load(); onChanged(); };
  const OPS: [Op, string, typeof PackagePlus][] = [["receive", "Receive", PackagePlus], ["sell", "Sell", ShoppingCart], ["transfer", "Transfer", ArrowRightLeft], ["writeoff", "Write off", PackageMinus]];

  return (
    <Modal title={`Stock: ${item.display_name}`} onClose={onClose} wide>
      <ErrorBanner message={error} onClose={() => setError("")} />
      {done && <div role="status" className="anim-pop mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{done}</div>}
      <div className="grid gap-5 md:grid-cols-[1fr_1.1fr]">
        <section>
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="text-sm font-semibold text-slate-700">Where it is</h3>
            {stock && <span className="text-2xl font-extrabold text-slate-900">{stock.quantity} <span className="text-sm font-medium text-slate-400">{stock.unit}</span></span>}
          </div>
          {!stock ? <Spinner label="Loading…" /> : stock.locations.length ? (
            <ul className="space-y-3">
              {stock.locations.map((l) => (
                <li key={l.location_id ?? 0} className="rounded-2xl border border-slate-200 p-3">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-1.5 font-semibold text-slate-800"><MapPin className="h-4 w-4 text-slate-400" />{l.location_name}
                      {l.location_id === item.location_id && <span className="pill bg-slate-100 !py-0 text-[10px] text-slate-500">home</span>}</span>
                    <b className="tabular-nums">{l.quantity}</b>
                  </div>
                  {(l.lots.length > 1 || l.lots.some((x) => x.lot_code || x.expiry_date)) && (
                    <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs">
                      {l.lots.map((lot) => {
                        const tone = expiryTone(lot.expiry_date);
                        return (
                          <li key={lot.id} className="flex items-center justify-between gap-2">
                            <span className="text-slate-500">{lot.lot_code ? `Batch ${lot.lot_code}` : "No batch"}</span>
                            <span className="flex items-center gap-2">{tone && <span className={`pill !py-0 ${tone[0]}`}><CalendarClock className="h-3 w-3" />{tone[1]}</span>}<b className="tabular-nums text-slate-700">{lot.quantity}</b></span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">No stock anywhere.</p>}
        </section>

        <section>
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {OPS.filter(([k]) => allowed[k]).map(([k, label, Icon]) => (
              <button key={k} onClick={() => { setOp(k); setDone(""); }}
                      className={`flex flex-col items-center gap-1 rounded-2xl border px-2 py-3 text-xs font-semibold transition ${op === k ? "border-slate-900 bg-slate-900 text-[rgb(var(--surface))]" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>
                <Icon className="h-5 w-5" />{label}
              </button>
            ))}
          </div>
          {op === "receive" && <ReceiveForm item={item} locations={locations} onDone={finished} onError={setError} />}
          {op === "sell" && <SellForm item={item} stock={stock} onDone={finished} onError={setError} />}
          {op === "transfer" && <TransferForm item={item} stock={stock} locations={locations} onDone={finished} onError={setError} />}
          {op === "writeoff" && <WriteoffForm item={item} stock={stock} onDone={finished} onError={setError} />}
          {!op && <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">Choose what happened: a delivery arrived, units were sold, moved to another place, or have to be written off (damaged, expired, lost).</p>}
        </section>
      </div>
    </Modal>
  );
}

type FormProps = { item: Item; onDone: (msg: string) => void; onError: (e: string) => void };
const locOptions = (stock: ItemStock | null) => (stock?.locations ?? []).map((l) => ({ id: l.location_id, name: `${l.location_name} (${l.quantity})`, qty: l.quantity }));

function Qty({ value, onChange, max }: { value: number; onChange: (n: number) => void; max?: number }) {
  return <Field label={`Quantity${max != null ? ` (max ${max})` : ""}`}><input className="input" type="number" min={1} max={max} value={value} onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))} /></Field>;
}

function ReceiveForm({ item, locations, onDone, onError }: FormProps & { locations: Location[] }) {
  const { can } = useAuth();
  const [qty, setQty] = useState(1);
  const [loc, setLoc] = useState(String(item.location_id ?? ""));
  const [cost, setCost] = useState<string>(item.cost_price != null ? String(item.cost_price) : "");
  const [updateCost, setUpdateCost] = useState(true);
  const [lot, setLot] = useState(""); const [expiry, setExpiry] = useState(""); const [ref, setRef] = useState("");
  const prices = can("inventory.prices", EDIT);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await http.post(`/api/inventory/${item.id}/receive`, {
        quantity: qty, location_id: loc ? Number(loc) : null, lot_code: lot || null, expiry_date: expiry || null, reference: ref || null,
        ...(prices && cost !== "" ? { unit_cost: Number(cost), update_cost: updateCost } : { update_cost: false }),
      });
      onDone(`Received ${qty} ${item.unit}${lot ? ` (batch ${lot})` : ""}.`);
    } catch (err) { onError(errMsg(err)); }
  }
  return (
    <form onSubmit={submit} className="anim-fade space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Qty value={qty} onChange={setQty} />
        <Field label="Into location"><select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">No location</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        <Field label="Batch / lot (optional)"><input className="input" maxLength={64} value={lot} onChange={(e) => setLot(e.target.value)} /></Field>
        <Field label="Expiry date (optional)"><input className="input" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
        <Field label="Supplier / delivery note"><input className="input" maxLength={120} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        {prices && <Field label="Cost per unit (€)"><input className="input" type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>}
      </div>
      {prices && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} /> Use this as the item's cost price</label>}
      <button className="btn btn-primary w-full">Receive {qty} {item.unit}{prices && cost ? ` · ${fmtMoney(qty * Number(cost))}` : ""}</button>
    </form>
  );
}

function SellForm({ item, stock, onDone, onError }: FormProps & { stock: ItemStock | null }) {
  const [qty, setQty] = useState(1);
  const [loc, setLoc] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await http.post(`/api/inventory/${item.id}/sell`, { quantity: qty, location_id: loc === "" ? null : Number(loc) });
      onDone(`Sold ${qty} ${item.unit}${item.sale_price != null ? ` for ${fmtMoney(qty * (item.sale_price ?? 0))}` : ""}.`);
    } catch (err) { onError(errMsg(err)); }
  }
  return (
    <form onSubmit={submit} className="anim-fade space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Qty value={qty} onChange={setQty} max={stock?.quantity} />
        <Field label="From"><select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="">Anywhere (earliest expiry first)</option>{locOptions(stock).map((l) => <option key={l.id ?? 0} value={l.id ?? ""}>{l.name}</option>)}</select></Field>
      </div>
      <button className="btn btn-primary w-full">Sell {qty} {item.unit}{item.sale_price != null ? ` · ${fmtMoney(qty * (item.sale_price ?? 0))}` : ""}</button>
    </form>
  );
}

function TransferForm({ item, stock, locations, onDone, onError }: FormProps & { stock: ItemStock | null; locations: Location[] }) {
  const from0 = stock?.locations[0]?.location_id;
  const [qty, setQty] = useState(1);
  const [from, setFrom] = useState(from0 != null ? String(from0) : "");
  const [to, setTo] = useState("");
  const max = stock?.locations.find((l) => String(l.location_id ?? "") === from)?.quantity;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (from === to) return onError("Choose two different locations.");
    try {
      await http.post(`/api/inventory/${item.id}/transfer`, { quantity: qty, from_location_id: from ? Number(from) : null, to_location_id: to ? Number(to) : null });
      onDone(`Moved ${qty} ${item.unit}.`);
    } catch (err) { onError(errMsg(err)); }
  }
  return (
    <form onSubmit={submit} className="anim-fade space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Qty value={qty} onChange={setQty} max={max} />
        <Field label="From"><select className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
          {locOptions(stock).map((l) => <option key={l.id ?? 0} value={l.id ?? ""}>{l.name}</option>)}</select></Field>
        <Field label="To"><select className="input" required value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose…</option>{locations.filter((l) => String(l.id) !== from).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
      </div>
      <p className="text-xs text-slate-500">Batches and expiry dates move with the units; the earliest-expiring units move first.</p>
      <button className="btn btn-primary w-full">Move {qty} {item.unit}</button>
    </form>
  );
}

function WriteoffForm({ item, stock, onDone, onError }: FormProps & { stock: ItemStock | null }) {
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState<"damaged" | "expired" | "lost" | "other">("damaged");
  const [loc, setLoc] = useState("any");
  const [note, setNote] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await http.post(`/api/inventory/${item.id}/writeoff`, {
        quantity: qty, reason, note, any_location: loc === "any", location_id: loc === "any" || loc === "" ? null : Number(loc),
      });
      onDone(`Wrote off ${qty} ${item.unit} (${reason}).`);
    } catch (err) { onError(errMsg(err)); }
  }
  return (
    <form onSubmit={submit} className="anim-fade space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {(["damaged", "expired", "lost", "other"] as const).map((r) => (
          <button type="button" key={r} onClick={() => setReason(r)} className={`btn !px-3 !py-1.5 text-xs capitalize ${reason === r ? "!border-red-300 !bg-red-50 !text-red-700" : ""}`}>{r}</button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Qty value={qty} onChange={setQty} max={stock?.quantity} />
        <Field label="From"><select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="any">Earliest-expiring units, anywhere</option>{locOptions(stock).map((l) => <option key={l.id ?? 0} value={l.id ?? ""}>{l.name}</option>)}</select></Field>
      </div>
      <Field label="Note (optional)"><input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. dropped during delivery" /></Field>
      <p className="text-xs text-slate-500">A write-off is not a sale: it shows in the reports as a loss valued at cost.</p>
      <button className="btn btn-danger w-full">Write off {qty} {item.unit}</button>
    </form>
  );
}
