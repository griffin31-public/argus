-- Retired catalog items deleted from Argus (see src/lib/removed-catalog.ts, which holds the same table).
-- Four reports move to their replacement with equivalent settings; the other four reports and the
-- Expired App Secret Cleanup automation have no replacement, so their saved jobs and policies are
-- paused and keep their old id. Each job or policy changed here gets one Activity event
-- (audit action catalog.item_removed). Every statement can run twice without changing anything more.
WITH removed(removed_id, removed_name, replacement_id, replacement_name) AS (VALUES
  ('dlp-alerts', 'DLP Alerts', 'security-alerts-digest', 'Security Alerts Digest'),
  ('m365-groups-activity', 'M365 Groups Activity', 'groups-and-sites-activity', 'Microsoft 365 Groups and SharePoint Sites Activity'),
  ('sharepoint-site-usage', 'SharePoint Site Usage', 'groups-and-sites-activity', 'Microsoft 365 Groups and SharePoint Sites Activity'),
  ('sp-risk-detections', 'Service Principal Risk Detections', 'risky-service-principals', 'Risky Service Principals'),
  ('active-users-counts', 'Active Users per Service', NULL, NULL),
  ('teams-user-activity', 'Teams User Activity', NULL, NULL),
  ('custom-attr-audits', 'Custom Security Attribute Audit', NULL, NULL),
  ('manual-graph-query', 'Manual Graph Query', NULL, NULL)
)
INSERT INTO `audit` (`id`, `action`, `provider`, `outcome`, `detail`, `created_at`)
SELECT
  lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-'
    || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  'catalog.item_removed',
  NULL,
  CASE WHEN r.replacement_id IS NULL THEN 'partial' ELSE 'success' END,
  json_object(
    'kind', 'report',
    'jobId', j.id,
    'name', j.name,
    'removedId', r.removed_id,
    'removedName', r.removed_name,
    'replacementId', r.replacement_id,
    'replacementName', r.replacement_name,
    'change', CASE WHEN r.replacement_id IS NULL THEN 'paused' ELSE 'moved' END
  ),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `jobs` j
JOIN removed r ON r.removed_id = j.report_type
WHERE NOT EXISTS (
  SELECT 1 FROM `audit` a
  WHERE a.action = 'catalog.item_removed'
    AND json_valid(a.detail)
    AND json_extract(a.detail, '$.jobId') = j.id
    AND json_extract(a.detail, '$.removedId') = j.report_type
);--> statement-breakpoint
UPDATE `jobs` SET
  `params` = CASE `report_type`
    WHEN 'dlp-alerts' THEN json_set(CASE WHEN json_valid(`params`) AND json_type(`params`) = 'object' THEN `params` ELSE '{}' END, '$.source', 'dataLossPrevention', '$.statusMode', 'all')
    WHEN 'm365-groups-activity' THEN json_set(CASE WHEN json_valid(`params`) AND json_type(`params`) = 'object' THEN `params` ELSE '{}' END, '$.inactiveDays', 7)
    WHEN 'sharepoint-site-usage' THEN json_set(CASE WHEN json_valid(`params`) AND json_type(`params`) = 'object' THEN `params` ELSE '{}' END, '$.inactiveDays', 7)
    ELSE `params`
  END,
  `report_type` = CASE `report_type`
    WHEN 'dlp-alerts' THEN 'security-alerts-digest'
    WHEN 'm365-groups-activity' THEN 'groups-and-sites-activity'
    WHEN 'sharepoint-site-usage' THEN 'groups-and-sites-activity'
    WHEN 'sp-risk-detections' THEN 'risky-service-principals'
  END,
  `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `report_type` IN ('dlp-alerts', 'm365-groups-activity', 'sharepoint-site-usage', 'sp-risk-detections');--> statement-breakpoint
UPDATE `jobs` SET `status` = 'disabled', `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `report_type` IN ('active-users-counts', 'teams-user-activity', 'custom-attr-audits', 'manual-graph-query')
  AND `status` <> 'disabled';--> statement-breakpoint
INSERT INTO `audit` (`id`, `action`, `provider`, `outcome`, `detail`, `created_at`)
SELECT
  lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-'
    || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  'catalog.item_removed',
  NULL,
  'partial',
  json_object(
    'kind', 'automation',
    'policyId', p.id,
    'name', p.name,
    'removedId', p.automation_type,
    'removedName', 'Expired App Secret Cleanup & Owner Enforcement',
    'replacementId', NULL,
    'replacementName', NULL,
    'change', 'paused'
  ),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `automation_policies` p
WHERE p.automation_type = 'expired-app-secret-hygiene'
  AND NOT EXISTS (
    SELECT 1 FROM `audit` a
    WHERE a.action = 'catalog.item_removed'
      AND json_valid(a.detail)
      AND json_extract(a.detail, '$.policyId') = p.id
  );--> statement-breakpoint
UPDATE `automation_policies` SET `status` = 'disabled', `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `automation_type` = 'expired-app-secret-hygiene' AND `status` <> 'disabled';--> statement-breakpoint
-- A suggestion an AI investigation made for the deleted automation can no longer be approved.
UPDATE `agent_proposals` SET `status` = 'rejected', `decided_by` = 'Argus', `decided_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `automation_type` = 'expired-app-secret-hygiene' AND `status` = 'pending';--> statement-breakpoint
-- Runs already queued for a paused job or policy would only fail: close them with the reason.
UPDATE `run_queue` SET
  `status` = 'failed',
  `last_error` = 'Not run: its report or automation was removed from Argus and it was paused.',
  `error_code` = 'ValidationError',
  `finished_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE `status` = 'queued' AND (
  (`kind` = 'job' AND `target_id` IN (SELECT `id` FROM `jobs` WHERE `report_type` IN ('active-users-counts', 'teams-user-activity', 'custom-attr-audits', 'manual-graph-query')))
  OR (`kind` = 'automation' AND `target_id` IN (SELECT `id` FROM `automation_policies` WHERE `automation_type` = 'expired-app-secret-hygiene'))
);--> statement-breakpoint
-- AI investigations limited to some reports: moved ids become their replacement (once), deleted ones
-- with no replacement are dropped. An empty list would mean "any report", so a list made only of
-- deleted reports is left as it is: those ids match no report, and the investigation can run none.
UPDATE `agents` SET
  `report_ids` = (
    SELECT json_group_array(id) FROM (
      SELECT id, MIN(pos) AS pos FROM (
        SELECT
          CASE j.value
            WHEN 'dlp-alerts' THEN 'security-alerts-digest'
            WHEN 'm365-groups-activity' THEN 'groups-and-sites-activity'
            WHEN 'sharepoint-site-usage' THEN 'groups-and-sites-activity'
            WHEN 'sp-risk-detections' THEN 'risky-service-principals'
            ELSE j.value
          END AS id,
          CAST(j.key AS INTEGER) AS pos
        FROM json_each(`agents`.`report_ids`) j
        WHERE j.value NOT IN ('active-users-counts', 'teams-user-activity', 'custom-attr-audits', 'manual-graph-query')
      )
      GROUP BY id
      ORDER BY pos
    )
  ),
  `updated_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE json_valid(`report_ids`)
  AND EXISTS (
    SELECT 1 FROM json_each(`agents`.`report_ids`) j
    WHERE j.value IN ('dlp-alerts', 'm365-groups-activity', 'sharepoint-site-usage', 'sp-risk-detections', 'active-users-counts', 'teams-user-activity', 'custom-attr-audits', 'manual-graph-query')
  )
  AND EXISTS (
    SELECT 1 FROM json_each(`agents`.`report_ids`) j
    WHERE j.value NOT IN ('active-users-counts', 'teams-user-activity', 'custom-attr-audits', 'manual-graph-query')
  );
