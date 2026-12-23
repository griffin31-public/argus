import { notFound } from "next/navigation";
import { executionsDao, logsDao } from "@/db/dao/executions";
import { executionRowsDao, ROWS_FOUND_MARK, storedPartOfRows } from "@/db/dao/execution-rows";
import { jobsDao } from "@/db/dao/jobs";
import { mailSendsDao } from "@/db/dao/mail-sends";
import {
  automationActionsDao,
  automationLogsDao,
  automationPoliciesDao,
  automationRunsDao,
} from "@/db/dao/automations";
import { getDeclarativeEntry } from "@/services/reports/registry";
import { getAutomation } from "@/services/automations/registry";
import { AppShell } from "@/components/app-shell";
import { Badge, LinkButton } from "@/components/ui/primitives";
import type { JobStatus } from "@/components/ui/status-pill";
import { TrendChart } from "@/components/ui/trend-chart";
import { RowsTable, RunConsole, RunHeader, RunSection } from "@/components/runs/run-parts";
import { durationLabel } from "@/lib/activity";
import { Notice } from "@/components/ui/notice";
import { MODE_LABEL, automationRunOutcome } from "@/lib/work-items";
import { RollbackButton } from "@/components/automations/rollback-button";
import { LEGACY_ENTRA_DEVICE_DELETE_ACTION, isPartiallyApplied } from "@/services/automations/types";

export const dynamic = "force-dynamic";

/**
 * /runs/:id — one page for every run. A report run and an automation run share
 * the same order: header, Result (what it found / what it changed), Delivery, Console.
 * /executions/:id and /automations/runs/:id redirect here.
 */
export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (process.env.NEXT_PHASE === "phase-production-build") return null;
  const execution = executionsDao.findById(id);
  if (execution) return <ReportRun execution={execution} />;
  const run = automationRunsDao.findById(id);
  if (run) return <AutomationRun run={run} />;
  notFound();
}

type Execution = NonNullable<ReturnType<typeof executionsDao.findById>>;
type AutomationRunRow = NonNullable<ReturnType<typeof automationRunsDao.findById>>;

const DELIVERY: Record<string, string> = {
  not_attempted: "No email was sent.",
  accepted: "Email accepted by Microsoft Graph (not proof of receipt).",
  failed: "Sending the email failed.",
  unknown: "Delivery unknown: check the mailbox before running again.",
};
const REPORT_TRIGGER: Record<string, string> = { manual: "run manually", scheduled: "scheduled" };
const AUTO_TRIGGER: Record<string, string> = { manual: "run manually", schedule: "scheduled", rollback: "rollback" };

function ReportRun({ execution: e }: { execution: Execution }) {
  const job = jobsDao.findById(e.jobId);
  const history = executionsDao.summariesForJob(e.jobId, 20); // newest first
  const idx = history.findIndex((h) => h.id === e.id);
  const previous = idx >= 0 ? history[idx + 1] : undefined;
  const rows = executionRowsDao.forExecution(e.id);
  const stored = executionRowsDao.countForExecution(e.id);
  const partial = storedPartOfRows(e, stored, job && getDeclarativeEntry(job.reportType)?.spec.query.rowLimit);
  const diff = previous ? e.recordsProcessed - previous.recordsProcessed : 0;
  const recipients = e.emailRecipients ?? [];
  const sends = mailSendsDao.listForExecution(e.id);
  const bounce = sends.find((m) => m.status === "bounced");

  return (
    <AppShell title={job?.name ?? "Deleted report"}>
      <div className="space-y-5">
        <RunHeader
          kind="Report"
          status={e.status as JobStatus}
          startedAt={e.startedAt}
          trigger={REPORT_TRIGGER[e.trigger ?? ""] ?? "started"}
          duration={durationLabel(e.startedAt, e.endedAt)}
          manageHref={job ? `?edit=job:${encodeURIComponent(job.id)}` : null}
          history={history.map((h) => ({ id: h.id, outcome: h.status, startedAt: h.startedAt }))}
          currentId={e.id}
        />

        <RunSection title="Result" testId="run-result">
          {e.errorMessage && <Notice tone="danger" title="Run failed" testId="execution-error">{e.errorMessage}</Notice>}
          {e.suppressionReason && <Notice tone="info" title="Not sent">{e.suppressionReason}</Notice>}
          <p className="text-lg text-fg">
            <strong>{e.recordsProcessed}</strong> {e.recordsProcessed === 1 ? "item" : "items"} found
            {previous && (
              <span className="text-fg-muted">
                {" "}· {diff === 0 ? "same as last run" : `${diff > 0 ? "▲" : "▼"} ${Math.abs(diff)} since last run`}
              </span>
            )}
          </p>
          <RowsTable rows={rows} total={e.metricsSnapshot?.[ROWS_FOUND_MARK] ?? stored} partial={partial} />
          {history.length > 1 && (
            <TrendChart
              points={[...history].reverse().map((h) => ({ value: h.recordsProcessed, status: h.status, iso: h.startedAt, id: h.id }))}
              currentId={e.id}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {e.outputHtml && (
              <LinkButton href={`/api/executions/${e.id}/preview`} variant="outline" size="sm">Open email as sent ↗</LinkButton>
            )}
            {previous && (
              <LinkButton href={`/executions/compare?a=${previous.id}&b=${e.id}`} variant="ghost" size="sm" data-testid="compare-previous">
                Compare with last run
              </LinkButton>
            )}
            <LinkButton href={`/api/executions/${e.id}/download?format=csv`} variant="ghost" size="sm" data-testid="download-csv">
              Download CSV
            </LinkButton>
            {e.outputHtml && (
              <LinkButton href={`/api/executions/${e.id}/download?format=html`} variant="ghost" size="sm" data-testid="download-html">
                Download HTML
              </LinkButton>
            )}
          </div>
        </RunSection>

        <RunSection title="Delivery" testId="run-delivery">
          <p className="text-sm text-fg">
            {DELIVERY[e.deliveryStatus ?? (e.emailSent ? "accepted" : "not_attempted")]}
            {recipients.length > 0 && <span className="text-fg-muted"> To {recipients.join(", ")}.</span>}
            {sends[0]?.graphRequestId && <span className="text-fg-muted"> Microsoft request {sends[0].graphRequestId}.</span>}
          </p>
          {bounce && (
            <Notice tone="danger" title={`Bounced: ${bounce.bounceCode} to ${bounce.bounceRecipient}`} testId="execution-bounced">
              {bounce.bounceDiagnostic}
            </Notice>
          )}
        </RunSection>

        <RunConsole logs={logsDao.forExecution(e.id)} />
      </div>
    </AppShell>
  );
}

function AutomationRun({ run }: { run: AutomationRunRow }) {
  const policy = automationPoliciesDao.findByIdIncludingDeleted(run.policyId);
  const def = policy ? getAutomation(policy.automationType) : undefined;
  const actions = automationActionsDao.forRun(run.id);
  const history = automationRunsDao.forPolicy(run.policyId, 20);
  const outcome = automationRunOutcome(run.status);

  return (
    <AppShell title={policy?.name ?? "Deleted automation"}>
      <div className="space-y-5">
        <RunHeader
          kind={`Automation${def ? ` · ${def.name}` : ""} · ${MODE_LABEL[run.mode as keyof typeof MODE_LABEL] ?? run.mode}`}
          status={outcome === "never" ? null : (outcome as JobStatus)}
          startedAt={run.startedAt}
          trigger={AUTO_TRIGGER[run.trigger] ?? run.trigger}
          duration={durationLabel(run.startedAt, run.endedAt)}
          manageHref={policy ? `?edit=automation:${encodeURIComponent(policy.id)}` : null}
          history={history.map((h) => ({ id: h.id, outcome: automationRunOutcome(h.status), startedAt: h.startedAt }))}
          currentId={run.id}
        />

        <RunSection title="Result" testId="run-result">
          {run.errorMessage && (
            <Notice tone="danger" title={run.status === "halted" ? "Run halted" : "Run failed"} testId="run-error">{run.errorMessage}</Notice>
          )}
          <p className="text-lg text-fg">
            {run.mode === "audit" ? (
              <><strong>{run.plannedCount}</strong> {run.plannedCount === 1 ? "change" : "changes"} planned <span className="text-fg-muted">· nothing changed (Audit)</span></>
            ) : (
              <><strong>{run.appliedCount}</strong> applied{run.failedCount > 0 && <span className="text-danger"> · {run.failedCount} failed</span>}</>
            )}
            <span className="text-fg-muted"> · {run.evaluatedCount} checked</span>
          </p>
          {run.summaryText && <p className="text-sm text-fg-muted" data-testid="run-summary">{run.summaryText}</p>}
          {actions.length === 0 ? (
            <p className="text-sm text-fg-muted">Nothing needed a change.</p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {actions.map((a) => (
                <li key={a.id} className="py-2" data-testid="run-action">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium text-fg">{a.targetLabel}</span>
                      <span className="text-fg-muted">· {a.actionType}</span>
                      <Badge className="ml-auto">{a.status.replace("_", " ")}</Badge>
                      {a.irreversible && (
                        <Badge className="border-danger/30 text-danger" title="Argus cannot roll this change back" data-testid="action-irreversible">
                          Irreversible
                        </Badge>
                      )}
                    </summary>
                    <p className="mt-2 text-xs text-fg-muted">{a.reason}</p>
                    {a.errorMessage && <p className="mt-1 text-xs text-danger">{a.errorMessage}</p>}
                    {run.endedAt && (a.status === "applied" || isPartiallyApplied(a)) && a.rollbackPayload && a.actionType !== LEGACY_ENTRA_DEVICE_DELETE_ACTION && (
                      <div className="mt-2">
                        <RollbackButton actionId={a.id} />
                      </div>
                    )}
                    {a.actionType === LEGACY_ENTRA_DEVICE_DELETE_ACTION && a.status === "applied" && (
                      <p className="mt-2 text-xs text-fg-muted">
                        Recovery was not checked for this old device deletion. See{" "}
                        <a className="underline" href="https://learn.microsoft.com/en-us/entra/identity/devices/concept-soft-delete-devices#restore-a-soft-deleted-device">
                          Microsoft&apos;s recovery steps
                        </a>{" "}
                        before restoring it by hand.
                      </p>
                    )}
                    <div className="mt-2 grid gap-2">
                      <pre className="max-h-64 overflow-auto rounded-md bg-surface-2/60 p-2.5 font-mono text-[12px] text-fg-muted" data-testid="action-before">
                        Before: {JSON.stringify(a.beforeState, null, 2)}
                      </pre>
                      <pre className="max-h-64 overflow-auto rounded-md bg-surface-2/60 p-2.5 font-mono text-[12px] text-fg-muted" data-testid="action-after">
                        After: {a.afterState ? JSON.stringify(a.afterState, null, 2) : "—"}
                      </pre>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <LinkButton href={`/api/automations/runs/${run.id}`} variant="ghost" size="sm">Raw JSON</LinkButton>
          </div>
        </RunSection>

        <RunSection title="Delivery" testId="run-delivery">
          <p className="text-sm text-fg">{run.emailSent ? "Summary email accepted by Microsoft Graph (not proof of receipt)." : "No email was sent."}</p>
        </RunSection>

        <RunConsole logs={automationLogsDao.forRun(run.id)} />
      </div>
    </AppShell>
  );
}
