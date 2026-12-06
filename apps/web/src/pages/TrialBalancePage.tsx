import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../api/client";
import { formatAmount } from "../utils/currency";
import { useProjectFilter, ProjectScopeNote } from "../components/ProjectFilter";

interface TrialBalanceRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  openingBalance: string;
  debit: string;
  credit: string;
  closingBalance: string;
}

interface TrialBalanceReport {
  asOfDate: string;
  rows: TrialBalanceRow[];
  totalDebit: string;
  totalCredit: string;
  project?: { id: string; code: string; name: string };
}

export function TrialBalancePage() {
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState<TrialBalanceReport | null>(null);
  const [loading, setLoading] = useState(true);
  const { projectId, projectQuery, picker } = useProjectFilter();

  useEffect(() => {
    setLoading(true);
    apiClient
      .get<TrialBalanceReport>("/reports/trial-balance", { params: { asOfDate, projectId: projectId || undefined } })
      .then((res) => setReport(res.data))
      .finally(() => setLoading(false));
  }, [asOfDate, projectId]);

  const isBalanced = report && report.totalDebit === report.totalCredit;

  return (
    <div className="card">
      <div className="form-row" style={{ justifyContent: "space-between" }}>
        <h2>Trial Balance</h2>
        <div>
          {picker}
          <label>As of </label>
          <input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
        </div>
      </div>
      {projectId && (
        <ProjectScopeNote project={report?.project}>
          Only the project's own postings are included, so debits and credits will not match on their own. Use the whole-company view for the full trial balance.
        </ProjectScopeNote>
      )}
      {loading || !report ? (
        <p>Loading…</p>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Account</th>
                <th>Opening</th>
                <th>Debit</th>
                <th>Credit</th>
                <th>Closing</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => (
                <tr key={row.accountId}>
                  <td>{row.accountCode}</td>
                  <td>
                    <Link to={`/accounts/${row.accountId}/transactions?asOfDate=${asOfDate}${projectQuery}&back=${encodeURIComponent(`/trial-balance${projectId ? `?projectId=${projectId}` : ""}`)}`}>
                      {row.accountName}
                    </Link>
                  </td>
                  <td>{formatAmount(row.openingBalance)}</td>
                  <td>{formatAmount(row.debit)}</td>
                  <td>{formatAmount(row.credit)}</td>
                  <td>{formatAmount(row.closingBalance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>
                  <strong>Totals</strong>
                </td>
                <td>
                  <strong>{formatAmount(report.totalDebit)}</strong>
                </td>
                <td>
                  <strong>{formatAmount(report.totalCredit)}</strong>
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
          <p style={{ color: "#98a2b3", fontSize: 12 }}>
            Debit and Credit leave out entries that were reversed along with their reversal (they net to zero); the Closing balance is unaffected.
          </p>
          <p className={isBalanced ? "balance-ok" : "balance-bad"}>
            {isBalanced ? "✓ Total debits equal total credits" : projectId ? "Not balanced — expected for a single-project view" : "✗ Totals do not balance — this should never happen"}
          </p>
        </>
      )}
    </div>
  );
}
