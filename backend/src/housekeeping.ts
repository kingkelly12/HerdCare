import type { Env } from './types';

/**
 * Nightly clean-up of tables that would otherwise grow for ever.
 *
 * Only working data is pruned. The money ledger (`payments`), farms, agents and backups are never
 * touched here, and every table below keeps enough history to answer a support question.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Retention, in days, for each table pruned. */
export const RETENTION_DAYS = {
  /** Sign-in codes are dead within half an hour; a day covers any question about one. */
  otpCodes: 1,
  /**
   * Payment attempts that never went through. Paid and rejected rows are kept for good: a paid row
   * is the M-Pesa side of the ledger, and a rejected one means money arrived that a person still
   * has to sort out.
   */
  unsettledPayments: 90,
  /** The licence audit trail. Each farm's latest code is always kept: `/pay/:id` reads it back. */
  issuedLicenses: 180,
  /** Recoveries are kept a full year, since a SIM-swap dispute can surface months later. */
  recoveryLog: 365,
  /** Renewal notices only stop repeats; one about a date long past cannot repeat. */
  notices: 365,
} as const;

export async function pruneOldRows(env: Env, now = new Date()): Promise<Record<keyof typeof RETENTION_DAYS, number>> {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();

  const [otpCodes, unsettledPayments, issuedLicenses, recoveryLog, notices] = await env.DB.batch([
    env.DB.prepare('DELETE FROM otp_codes WHERE expires_at < ?').bind(before(RETENTION_DAYS.otpCodes)),
    env.DB.prepare(
      "DELETE FROM pending_payments WHERE status IN ('pending', 'failed', 'cancelled') AND created_at < ?",
    ).bind(before(RETENTION_DAYS.unsettledPayments)),
    env.DB.prepare(
      `DELETE FROM issued_licenses
       WHERE issued_at < ?
         AND issued_at < (SELECT MAX(latest.issued_at) FROM issued_licenses latest WHERE latest.farm_id = issued_licenses.farm_id)`,
    ).bind(before(RETENTION_DAYS.issuedLicenses)),
    env.DB.prepare('DELETE FROM recovery_log WHERE created_at < ?').bind(before(RETENTION_DAYS.recoveryLog)),
    // `about_date` is a YYYY-MM-DD, so it is compared as one.
    env.DB.prepare('DELETE FROM notices WHERE about_date < ?').bind(before(RETENTION_DAYS.notices).slice(0, 10)),
  ]);

  return {
    otpCodes: otpCodes.meta.changes,
    unsettledPayments: unsettledPayments.meta.changes,
    issuedLicenses: issuedLicenses.meta.changes,
    recoveryLog: recoveryLog.meta.changes,
    notices: notices.meta.changes,
  };
}
