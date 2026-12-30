import type {
  CoverageRecord,
  EvidenceSource,
  MedicationAssertion,
} from "./medication";
import {
  validateCoverageRecord,
  validateMedicationAssertion,
} from "./medication";

export interface EvidenceSqlResult<Row> { rows: Row[]; }
export interface EvidenceSqlTransaction {
  query<Row = Record<string, unknown>>(sql: string, parameters?: unknown[]): Promise<EvidenceSqlResult<Row>>;
}
export interface EvidenceTransactionalDatabase {
  transaction<T>(work: (transaction: EvidenceSqlTransaction) => Promise<T>): Promise<T>;
}

export interface EvidenceScope {
  tenantId: string;
  subjectRef: string;
}

export interface AppendEvidenceInput extends EvidenceScope {
  source: EvidenceSource;
  assertions: MedicationAssertion[];
  coverage: CoverageRecord[];
}

export interface PersistedMedicationEvidence {
  sources: EvidenceSource[];
  assertions: MedicationAssertion[];
  coverage: CoverageRecord[];
}

interface SourceRow {
  source_id: string;
  source_kind: EvidenceSource["kind"];
  display_name: string;
  organization_label: string | null;
  source_record_ref: string;
  captured_at: string | Date;
}
interface AssertionRow {
  assertion_id: string;
  source_id: string;
  medication_concept_ref: string | null;
  medication_display: string;
  strength_text: string | null;
  form_text: string | null;
  asserted_status: MedicationAssertion["assertedStatus"];
  effective_from: string | Date;
  effective_to: string | Date | null;
  recorded_at: string | Date;
  source_kind: EvidenceSource["kind"];
  source_display_name: string;
  source_organization_label: string | null;
  source_record_ref: string;
  source_captured_at: string | Date;
}
interface CoverageRow {
  coverage_id: string;
  source_id: string;
  scope: CoverageRecord["scope"];
  period_start: string | Date;
  period_end: string | Date;
  completeness: CoverageRecord["completeness"];
  queried_at: string | Date;
  limitations: string[] | string;
}

const iso = (value: string | Date): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/**
 * Append-only PostgreSQL adapter for source metadata, medication assertions,
 * and coverage. It never persists MedicationAssertion.sourceText.
 *
 * Callers must supply tenantId from verified server authorization context and
 * an opaque subjectRef. The transaction wrapper must pin all statements to one
 * connection; the database role must be non-owner and subject to forced RLS.
 */
export class PostgresMedicationEvidenceRepository {
  constructor(private readonly database: EvidenceTransactionalDatabase) {}

  async append(input: AppendEvidenceInput): Promise<void> {
    this.validateInput(input);
    await this.database.transaction(async (transaction) => {
      await transaction.query(
        "SELECT set_config('helixis.tenant_id', $1, true)",
        [input.tenantId],
      );

      await transaction.query(
        `INSERT INTO helixis_evidence_sources
          (tenant_id, subject_ref, source_id, source_kind, display_name,
           organization_label, source_record_ref, captured_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [input.tenantId,input.subjectRef,input.source.id,input.source.kind,
         input.source.displayName,input.source.organization ?? null,
         input.source.sourceRecordId,input.source.capturedAt],
      );

      for (const assertion of input.assertions) {
        await transaction.query(
          `INSERT INTO helixis_medication_assertions
            (tenant_id, subject_ref, assertion_id, source_id,
             medication_concept_ref, medication_display, strength_text,
             form_text, asserted_status, effective_from, effective_to, recorded_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [input.tenantId,input.subjectRef,assertion.id,input.source.id,
           assertion.medication.conceptId ?? null,assertion.medication.display,
           assertion.medication.strength ?? null,assertion.medication.form ?? null,
           assertion.assertedStatus,assertion.temporal.effectiveFrom,
           assertion.temporal.effectiveTo,assertion.temporal.recordedAt],
        );
      }

      for (const coverage of input.coverage) {
        await transaction.query(
          `INSERT INTO helixis_evidence_coverage
            (tenant_id, subject_ref, coverage_id, source_id, scope,
             period_start, period_end, completeness, queried_at, limitations)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
          [input.tenantId,input.subjectRef,coverage.id,input.source.id,
           coverage.scope,coverage.periodStart,coverage.periodEnd,
           coverage.completeness,coverage.queriedAt,JSON.stringify(coverage.limitations)],
        );
      }
    });
  }

  async read(scope: EvidenceScope): Promise<PersistedMedicationEvidence> {
    this.validateScope(scope);
    return this.database.transaction(async (transaction) => {
      await transaction.query(
        "SELECT set_config('helixis.tenant_id', $1, true)",
        [scope.tenantId],
      );

      const sourceResult = await transaction.query<SourceRow>(
        `SELECT source_id, source_kind, display_name, organization_label,
                source_record_ref, captured_at
           FROM helixis_evidence_sources
          WHERE tenant_id = $1 AND subject_ref = $2
          ORDER BY captured_at, source_id`,
        [scope.tenantId,scope.subjectRef],
      );
      const assertionResult = await transaction.query<AssertionRow>(
        `SELECT a.assertion_id, a.source_id, a.medication_concept_ref,
                a.medication_display, a.strength_text, a.form_text,
                a.asserted_status, a.effective_from, a.effective_to, a.recorded_at,
                s.source_kind, s.display_name AS source_display_name,
                s.organization_label AS source_organization_label,
                s.source_record_ref, s.captured_at AS source_captured_at
           FROM helixis_medication_assertions a
           JOIN helixis_evidence_sources s
             ON s.tenant_id = a.tenant_id
            AND s.subject_ref = a.subject_ref
            AND s.source_id = a.source_id
          WHERE a.tenant_id = $1 AND a.subject_ref = $2
          ORDER BY a.recorded_at, a.assertion_id`,
        [scope.tenantId,scope.subjectRef],
      );
      const coverageResult = await transaction.query<CoverageRow>(
        `SELECT coverage_id, source_id, scope, period_start, period_end,
                completeness, queried_at, limitations
           FROM helixis_evidence_coverage
          WHERE tenant_id = $1 AND subject_ref = $2
          ORDER BY period_start, coverage_id`,
        [scope.tenantId,scope.subjectRef],
      );

      const sources = sourceResult.rows.map((row): EvidenceSource => ({
        id: row.source_id, kind: row.source_kind, displayName: row.display_name,
        ...(row.organization_label ? { organization: row.organization_label } : {}),
        sourceRecordId: row.source_record_ref, capturedAt: iso(row.captured_at),
      }));
      const assertions = assertionResult.rows.map((row): MedicationAssertion => ({
        id: row.assertion_id,
        medication: {
          ...(row.medication_concept_ref ? { conceptId: row.medication_concept_ref } : {}),
          display: row.medication_display,
          ...(row.strength_text ? { strength: row.strength_text } : {}),
          ...(row.form_text ? { form: row.form_text } : {}),
        },
        assertedStatus: row.asserted_status,
        temporal: {
          effectiveFrom: iso(row.effective_from),
          effectiveTo: row.effective_to === null ? null : iso(row.effective_to),
          recordedAt: iso(row.recorded_at),
        },
        source: {
          id: row.source_id, kind: row.source_kind,
          displayName: row.source_display_name,
          ...(row.source_organization_label ? { organization: row.source_organization_label } : {}),
          sourceRecordId: row.source_record_ref,
          capturedAt: iso(row.source_captured_at),
        },
      }));
      const coverage = coverageResult.rows.map((row): CoverageRecord => ({
        id: row.coverage_id, sourceId: row.source_id, scope: row.scope,
        periodStart: iso(row.period_start), periodEnd: iso(row.period_end),
        completeness: row.completeness, queriedAt: iso(row.queried_at),
        limitations: typeof row.limitations === "string"
          ? JSON.parse(row.limitations) as string[]
          : row.limitations,
      }));
      return { sources, assertions, coverage };
    });
  }

  private validateScope(scope: EvidenceScope): void {
    if (!scope.tenantId?.trim()) throw new Error("Tenant scope is required.");
    if (!scope.subjectRef?.trim()) throw new Error("Opaque subject reference is required.");
  }

  private validateInput(input: AppendEvidenceInput): void {
    this.validateScope(input);
    if (!input.source.id.trim() || !input.source.displayName.trim() ||
        !input.source.sourceRecordId.trim()) {
      throw new Error("Evidence source identity, display name, and source record reference are required.");
    }
    if (!Number.isFinite(Date.parse(input.source.capturedAt))) {
      throw new Error("Evidence source capturedAt must be a valid date-time.");
    }
    for (const assertion of input.assertions) {
      if (assertion.source.id !== input.source.id) {
        throw new Error("Every assertion must reference the source being appended.");
      }
      const issues = validateMedicationAssertion(assertion);
      if (issues.length) throw new Error(`Invalid medication assertion: ${issues.join(" ")}`);
    }
    for (const coverage of input.coverage) {
      if (coverage.sourceId !== input.source.id) {
        throw new Error("Every coverage record must reference the source being appended.");
      }
      const issues = validateCoverageRecord(coverage);
      if (issues.length) throw new Error(`Invalid coverage record: ${issues.join(" ")}`);
    }
  }
}
