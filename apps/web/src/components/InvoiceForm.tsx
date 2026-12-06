import { FormEvent, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../api/client";
import { AttachButton } from "./AttachButton";
import { SearchableSelect } from "./SearchableSelect";
import { useAuth } from "../auth/AuthContext";
import { defaultTaxCategory, previewRate, TaxCategory, taxOptionsFor } from "../utils/taxLocale";

interface Partner {
  id: string;
  code: string;
  name: string;
  partnerType: "CUSTOMER" | "VENDOR" | "BOTH";
  isActive?: boolean;
}

interface Item {
  id: string;
  code: string;
  name: string;
  vatCategory: TaxCategory;
  isInventoryItem?: boolean;
  reducedRate?: string | null;
  retailPrice?: string | null;
}

interface Account {
  id: string;
  code: string;
  name: string;
  isPostable: boolean;
  controlAccountType?: string | null;
}

interface Warehouse {
  id: string;
  code: string;
  name: string;
  isDefault: boolean;
}

interface ProjectRef {
  id: string;
  code: string;
  name: string;
  status: string;
}

interface TaskRef {
  id: string;
  code: string;
  name: string;
}

type TaxMode = "EXCLUSIVE" | "INCLUSIVE";

interface LineForm {
  itemId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  vatCategory: TaxCategory;
  taxMode: TaxMode;
  accountId: string;
  warehouseId: string;
  projectId: string;
  wbsTaskId: string;
  attachmentFile: File | null;
}


// Most purchase invoices at this company are the same recurring vendor,
// account, description, and memo (site fuel, consumables, etc.) — only the
// amount, qty, vendor invoice number, and receipt photo actually change
// invoice to invoice. Remembering the last-used values here (client-side,
// per browser — not synced across devices) means opening a new invoice
// starts pre-filled with everything except what genuinely varies, so the
// user only has to fill those in and attach the receipt before posting.
const AP_LAST_DEFAULTS_KEY = "ap-invoice-last-defaults";

interface ApLastDefaults {
  partnerId: string;
  memo: string;
  accountId: string;
  description: string;
  vatCategory: LineForm["vatCategory"];
  taxMode: TaxMode;
}

function loadApLastDefaults(): ApLastDefaults | null {
  try {
    const raw = localStorage.getItem(AP_LAST_DEFAULTS_KEY);
    return raw ? (JSON.parse(raw) as ApLastDefaults) : null;
  } catch {
    return null;
  }
}

function saveApLastDefaults(defaults: ApLastDefaults) {
  try {
    localStorage.setItem(AP_LAST_DEFAULTS_KEY, JSON.stringify(defaults));
  } catch {
    // private-browsing/storage-full — the prefill is a convenience, not required
  }
}

// Purchase invoice amounts are entered as what the vendor actually charged
// (VAT-inclusive) — default AP drafts to inclusive so VAT is backed out of
// the typed total rather than added on top. Sales quotes are typically net,
// so AR keeps the exclusive default.
function emptyLine(side: "ar" | "ap", countryCode?: string | null): LineForm {
  return {
    itemId: "",
    description: "",
    quantity: "1",
    unitPrice: "0",
    discountAmount: "0",
    vatCategory: defaultTaxCategory(countryCode),
    taxMode: side === "ap" ? "INCLUSIVE" : "EXCLUSIVE",
    accountId: "",
    warehouseId: "",
    projectId: "",
    wbsTaskId: "",
    attachmentFile: null,
  };
}

// Indicative preview only — the server is authoritative (and adds Pakistan
// further tax for unregistered buyers, which depends on the customer).
function lineAmounts(line: LineForm, item?: Item) {
  const rawAmount = Math.max(0, (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0) - (Number(line.discountAmount) || 0));
  const rawRounded = Math.round(rawAmount * 100) / 100;
  const rate = previewRate(line.vatCategory, item?.reducedRate);
  if (line.vatCategory === "PK_THIRD_SCHEDULE") {
    // Third Schedule: 18% of the printed retail price, not of the sale price.
    const vat = Math.round((Number(item?.retailPrice ?? 0) * (Number(line.quantity) || 0) * rate) / 100 * 100) / 100;
    const net = line.taxMode === "INCLUSIVE" ? rawRounded - vat : rawRounded;
    return { net, vat, gross: net + vat };
  }
  if (line.taxMode === "INCLUSIVE") {
    const net = Math.round((rawRounded / (1 + rate / 100)) * 100) / 100;
    const vat = rawRounded - net;
    return { net, vat, gross: rawRounded };
  }
  const vat = Math.round((rawRounded * rate) / 100 * 100) / 100;
  return { net: rawRounded, vat, gross: rawRounded + vat };
}

export function InvoiceForm({ side }: { side: "ar" | "ap" }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const countryCode = user?.countryCode ?? null;
  const taxOptions = taxOptionsFor(countryCode);
  const storedApDefaults = side === "ap" ? loadApLastDefaults() : null;
  // A remembered category from another country (e.g. switching companies)
  // would be rejected by the server — fall back to this country's default.
  const apDefaults =
    storedApDefaults && !taxOptions.some((o) => o.value === storedApDefaults.vatCategory)
      ? { ...storedApDefaults, vatCategory: defaultTaxCategory(countryCode) }
      : storedApDefaults;
  const [partners, setPartners] = useState<Partner[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [partnerId, setPartnerId] = useState(apDefaults?.partnerId ?? "");
  const [vendorInvoiceNumber, setVendorInvoiceNumber] = useState("");
  const today = new Date().toISOString().slice(0, 10);
  const [postingDate, setPostingDate] = useState(today);
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10));

  // Purchase invoices no longer show a Due Date field — the backend still
  // requires one (it drives AP aging), so keep it in sync with the posting
  // date behind the scenes instead of asking the user to pick it.
  useEffect(() => {
    if (side !== "ap") return;
    setDueDate(new Date(new Date(postingDate).getTime() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10));
  }, [side, postingDate]);
  const [memo, setMemo] = useState(apDefaults?.memo ?? "");
  const [lines, setLines] = useState<LineForm[]>([
    apDefaults
      ? {
          ...emptyLine(side, countryCode),
          accountId: apDefaults.accountId,
          description: apDefaults.description,
          vatCategory: apDefaults.vatCategory,
          taxMode: apDefaults.taxMode,
        }
      : emptyLine(side, countryCode),
  ]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [tasksByProject, setTasksByProject] = useState<Record<string, TaskRef[]>>({});
  const [accounts, setAccounts] = useState<Account[]>([]);
  // Optional one-step flow: post the invoice and pay it from this bank/cash account (e.g. a petty cash float).
  const [payFromId, setPayFromId] = useState("");
  // Balance of the chosen account today (closing balance from the trial balance), shown next to the picker.
  const [payFromBalance, setPayFromBalance] = useState<number | null>(null);
  useEffect(() => {
    setPayFromBalance(null);
    if (!payFromId) return;
    let cancelled = false;
    apiClient
      .get<{ rows: Array<{ accountId: string; closingBalance: string }> }>("/reports/trial-balance", { params: { asOfDate: new Date().toISOString().slice(0, 10) } })
      .then((res) => {
        const row = res.data.rows.find((r) => r.accountId === payFromId);
        if (!cancelled && row) setPayFromBalance(Number(row.closingBalance));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [payFromId]);
  const payFromAccounts = accounts.filter((a) => a.controlAccountType === "BANK" || a.controlAccountType === "CASH");

  useEffect(() => {
    apiClient.get<Partner[]>("/partners").then((res) => {
      const wanted = side === "ar" ? ["CUSTOMER", "BOTH"] : ["VENDOR", "BOTH"];
      setPartners(res.data.filter((p) => p.isActive !== false && wanted.includes(p.partnerType)));
    });
    apiClient.get<Item[]>("/items").then((res) => setItems(res.data));
    apiClient.get<Warehouse[]>("/warehouses").then((res) => setWarehouses(res.data));
    apiClient.get<ProjectRef[]>("/projects").then((res) => {
      // Costs need ACTIVE; billing allows ACTIVE/COMPLETED
      const allowed = side === "ap" ? ["ACTIVE"] : ["ACTIVE", "COMPLETED"];
      setProjects(res.data.filter((p) => allowed.includes(p.status)));
    });
    if (side === "ap") {
      apiClient.get<Account[]>("/coa/accounts").then((res) => setAccounts(res.data.filter((a) => a.isPostable)));
    }
  }, [side]);

  async function loadTasks(projectId: string) {
    if (!projectId || tasksByProject[projectId]) return;
    const res = await apiClient.get(`/projects/${projectId}`);
    setTasksByProject((prev) => ({ ...prev, [projectId]: res.data.tasks.filter((t: any) => t.isActive) }));
  }

  const totals = useMemo(() => {
    return lines.reduce(
      (acc, line) => {
        const amounts = lineAmounts(line, items.find((i) => i.id === line.itemId));
        return { net: acc.net + amounts.net, vat: acc.vat + amounts.vat, gross: acc.gross + amounts.gross };
      },
      { net: 0, vat: 0, gross: 0 },
    );
  }, [lines, items]);

  function updateLine(index: number, patch: Partial<LineForm>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  function selectItem(index: number, itemId: string) {
    const item = items.find((i) => i.id === itemId);
    const defaultWarehouse = warehouses.find((w) => w.isDefault);
    updateLine(index, {
      itemId,
      description: item ? item.name : "",
      vatCategory: item?.vatCategory ?? defaultTaxCategory(countryCode),
      warehouseId: item?.isInventoryItem ? defaultWarehouse?.id ?? "" : "",
    });
  }

  function isInventoryLine(line: LineForm): boolean {
    return !!items.find((i) => i.id === line.itemId)?.isInventoryItem;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        businessPartnerId: partnerId,
        postingDate: new Date(postingDate).toISOString(),
        dueDate: new Date(dueDate).toISOString(),
        memo: memo || undefined,
        lines: lines.map((line) => ({
          itemId: line.itemId || undefined,
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          discountAmount: line.discountAmount || "0",
          vatCategory: line.vatCategory,
          taxMode: line.taxMode,
          accountId: line.accountId || undefined,
          warehouseId: line.warehouseId || undefined,
          projectId: line.projectId || undefined,
          wbsTaskId: line.wbsTaskId || undefined,
        })),
      };
      if (side === "ar") {
        payload.issueDateTime = new Date(postingDate).toISOString();
      } else {
        payload.vendorInvoiceNumber = vendorInvoiceNumber;
      }
      const created = await apiClient.post(`/${side}/invoices`, payload);
      if (side === "ap") {
        saveApLastDefaults({
          partnerId,
          memo,
          accountId: lines[0].accountId,
          description: lines[0].description,
          vatCategory: lines[0].vatCategory,
          taxMode: lines[0].taxMode,
        });
      }
      // Optional one-step: post it and pay it in full from the chosen bank/cash account. The invoice is real by now,
      // so a failure here is reported as such (it can be finished from Purchase Invoices / Payments).
      let payError: string | null = null;
      if (side === "ap" && payFromId) {
        try {
          await apiClient.post(`/ap/invoices/${created.data.id}/post`);
          await apiClient.post("/payments/outgoing", {
            businessPartnerId: partnerId,
            paymentDate: new Date(postingDate).toISOString(),
            bankCashAccountId: payFromId,
            amount: String(created.data.grossTotal),
            allocations: [{ invoiceId: created.data.id, amount: String(created.data.grossTotal) }],
          });
        } catch (err: any) {
          payError = `Invoice ${created.data.invoiceNumber ?? ""} was saved, but posting/paying it failed: ${err?.response?.data?.message ?? "unknown error"}. Finish it from Purchase Invoices (Post) and Payments.`;
        }
      }
      // Once the invoice itself is created, a failed attachment upload
      // shouldn't block navigation or be reported as "invoice creation
      // failed" — the invoice is real; only the evidence needs a retry
      // (from the Purchase Invoices tab, where Attach is always available).
      if (side === "ap") {
        const createdLines: Array<{ id: string; lineNumber: number }> = created.data.lines ?? [];
        const uploads = lines
          .map((line, i) => ({ file: line.attachmentFile, lineNumber: i + 1 }))
          .filter((l): l is { file: File; lineNumber: number } => l.file !== null)
          .map(({ file, lineNumber }) => {
            const createdLine = createdLines.find((l) => l.lineNumber === lineNumber);
            if (!createdLine) return Promise.resolve();
            const form = new FormData();
            form.append("file", file);
            return apiClient.post(`/ap/invoices/lines/${createdLine.id}/attachment`, form, {
              headers: { "Content-Type": "multipart/form-data" },
            });
          });
        const results = await Promise.allSettled(uploads);
        const failures = results.filter((r) => r.status === "rejected").length;
        if (failures > 0) {
          setError(
            `${payError ? payError + " Also, " : "Invoice saved, but "}${failures} attachment${failures > 1 ? "s" : ""} failed to upload (file may be too large or an unsupported type) — attach ${failures > 1 ? "them" : "it"} again from the Purchase Invoices tab.`,
          );
          setSubmitting(false);
          return;
        }
      }
      if (payError) {
        setError(payError);
        setSubmitting(false);
        return;
      }
      navigate(`/${side}/invoices`);
    } catch (err: any) {
      setError(err?.response?.data?.message ?? "Failed to create invoice");
    } finally {
      setSubmitting(false);
    }
  }

  const partyLabel = side === "ar" ? "Customer" : "Vendor";
  const taxLabel = countryCode === "PK" ? "Sales tax" : "VAT";

  return (
    <div className="card invoice-edit">
      <div className="invoice-edit-header">
        <div>
          <h2 style={{ margin: 0 }}>{side === "ar" ? "New Sales Invoice" : "New Purchase Invoice"}</h2>
          <p className="invoice-edit-sub">Saved as a draft first — review it, then post it from the invoice list.</p>
        </div>
        <span className="badge draft">NEW</span>
      </div>
      {error && <div className="error-banner">{Array.isArray(error) ? (error as string[]).join("; ") : error}</div>}
      <form onSubmit={handleSubmit}>
        <div className="invoice-edit-section">Invoice details</div>
        <div className="field-grid">
          <div className="field field-wide">
            <label>{partyLabel}</label>
            <SearchableSelect
              options={partners}
              value={partnerId}
              onChange={setPartnerId}
              placeholder={`Search ${partyLabel.toLowerCase()} by code or name…`}
              required
            />
          </div>
          {side === "ap" && (
            <div className="field">
              <label>Vendor invoice no.</label>
              <input
                placeholder="e.g. INV-1042"
                value={vendorInvoiceNumber}
                onChange={(e) => setVendorInvoiceNumber(e.target.value)}
                required
              />
            </div>
          )}
          <div className="field">
            <label>Posting date</label>
            <input type="date" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} required />
          </div>
          {side === "ar" && (
            <div className="field">
              <label>Due date</label>
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
            </div>
          )}
          <div className="field field-full">
            <label>Memo</label>
            <input placeholder="Optional note for this invoice" value={memo} onChange={(e) => setMemo(e.target.value)} />
          </div>
        </div>

        <div className="invoice-edit-section">Line items</div>
        <div className="invoice-lines-wrap">
          <table className="invoice-lines">
            <thead>
              <tr>
                <th style={{ minWidth: 150 }}>Item</th>
                {side === "ap" && <th style={{ minWidth: 220 }}>Account</th>}
                <th style={{ minWidth: 200 }}>Description</th>
                <th className="num">Qty</th>
                <th className="num">Unit price</th>
                <th className="num">Discount</th>
                <th>{taxLabel}</th>
                {side === "ap" && <th>{taxLabel} mode</th>}
                <th>Warehouse</th>
                <th>Project</th>
                <th>Task</th>
                <th className="num">Net</th>
                <th className="num">{taxLabel} amt</th>
                {side === "ap" && <th>Evidence</th>}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const amounts = lineAmounts(line, items.find((i) => i.id === line.itemId));
                return (
                  <tr key={index}>
                    <td>
                      <select value={line.itemId} onChange={(e) => selectItem(index, e.target.value)}>
                        <option value="">(no item)</option>
                        {items.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.code} — {item.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    {side === "ap" && (
                      <td>
                        <SearchableSelect
                          options={accounts}
                          value={line.accountId}
                          onChange={(accountId) => updateLine(index, { accountId })}
                          placeholder={line.itemId ? "(default from item)" : "Search account…"}
                          required={!line.itemId}
                        />
                      </td>
                    )}
                    <td>
                      <input
                        value={line.description}
                        placeholder="What was purchased"
                        onChange={(e) => updateLine(index, { description: e.target.value })}
                        required
                      />
                    </td>
                    <td>
                      <input type="number" min="0.000001" step="any" className="num" value={line.quantity} onChange={(e) => updateLine(index, { quantity: e.target.value })} />
                    </td>
                    <td>
                      <input type="number" min="0" step="0.01" className="num" value={line.unitPrice} onChange={(e) => updateLine(index, { unitPrice: e.target.value })} />
                    </td>
                    <td>
                      <input type="number" min="0" step="0.01" className="num" value={line.discountAmount} onChange={(e) => updateLine(index, { discountAmount: e.target.value })} />
                    </td>
                    <td>
                      <select value={line.vatCategory} onChange={(e) => updateLine(index, { vatCategory: e.target.value as LineForm["vatCategory"] })}>
                        {taxOptions.map((o) => (
                          <option key={o.value} value={o.value}>{o.short}</option>
                        ))}
                      </select>
                    </td>
                    {side === "ap" && (
                      <td>
                        <select value={line.taxMode} onChange={(e) => updateLine(index, { taxMode: e.target.value as TaxMode })}>
                          <option value="INCLUSIVE">Inclusive</option>
                          <option value="EXCLUSIVE">Exclusive</option>
                        </select>
                      </td>
                    )}
                    <td>
                      {isInventoryLine(line) ? (
                        <select
                          value={line.warehouseId}
                          onChange={(e) => updateLine(index, { warehouseId: e.target.value })}
                          required
                        >
                          <option value="" disabled>
                            Select…
                          </option>
                          {warehouses.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.code}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span style={{ color: "#98a2b3" }}>—</span>
                      )}
                    </td>
                    <td>
                      <select
                        value={line.projectId}
                        onChange={(e) => {
                          updateLine(index, { projectId: e.target.value, wbsTaskId: "" });
                          loadTasks(e.target.value);
                        }}
                      >
                        <option value="">— None —</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {line.projectId ? (
                        <select value={line.wbsTaskId} onChange={(e) => updateLine(index, { wbsTaskId: e.target.value })}>
                          <option value="">— None —</option>
                          {(tasksByProject[line.projectId] ?? []).map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.code}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span style={{ color: "#98a2b3" }}>—</span>
                      )}
                    </td>
                    <td className="num">{amounts.net.toFixed(2)}</td>
                    <td className="num">{amounts.vat.toFixed(2)}</td>
                    {side === "ap" && (
                      <td>
                        <AttachButton
                          uploading={false}
                          label={line.attachmentFile ? line.attachmentFile.name.slice(0, 14) : "Attach"}
                          onFile={(file) => updateLine(index, { attachmentFile: file })}
                        />
                      </td>
                    )}
                    <td>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          className="secondary"
                          title="Remove line"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))}
                        >
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="invoice-edit-footer">
          <button type="button" className="secondary" onClick={() => setLines((prev) => [...prev, emptyLine(side, countryCode)])}>
            + Add line
          </button>
          <div>
            <div className="invoice-totals">
              <div>
                <span>Net</span>
                <span>{totals.net.toFixed(2)}</span>
              </div>
              <div>
                <span>{taxLabel}</span>
                <span>{totals.vat.toFixed(2)}</span>
              </div>
              <div className="invoice-totals-gross">
                <span>Gross total</span>
                <span>{totals.gross.toFixed(2)}</span>
              </div>
            </div>
            {countryCode === "PK" && side === "ar" && (
              <p className="field-hint" style={{ margin: "6px 0 0", textAlign: "right" }}>
                + further tax for unregistered buyers, added on save
              </p>
            )}
          </div>
        </div>

        {side === "ap" && payFromAccounts.length > 0 && (
          <label style={{ display: "block", maxWidth: 420, margin: "12px 0" }}>
            Pay now from (optional)
            <select value={payFromId} onChange={(e) => setPayFromId(e.target.value)}>
              <option value="">— don't pay yet —</option>
              {payFromAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
            {payFromId && payFromBalance !== null ? (
              <span className="field-hint" style={{ fontWeight: 600 }}>
                Balance now: {payFromBalance.toFixed(2)} → after this invoice: {(payFromBalance - totals.gross).toFixed(2)}
              </span>
            ) : (
              <span className="field-hint">Choose e.g. Petty Cash - Khafji to post the invoice and pay it in full in one step.</span>
            )}
          </label>
        )}

        <div className="invoice-edit-actions">
          <button type="submit" disabled={submitting || !partnerId}>
            {submitting ? "Saving…" : payFromId ? "Save, post & pay" : "Save as draft"}
          </button>
          <button type="button" className="secondary" onClick={() => navigate(`/${side}/invoices`)}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
