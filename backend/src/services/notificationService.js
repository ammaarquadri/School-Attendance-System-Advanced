// Notification lifecycle:  QUEUED -> SENT | FAILED ;  FAILED -> (retry) -> SENT | FAILED ;
//                          QUEUED | FAILED -> CANCELLED (absence corrected) ; CANCELLED -> QUEUED (absence re-marked)
// Records are created INSIDE the attendance transaction (so they always match the attendance rows);
// the provider is called only AFTER that transaction commits, so a provider outage can never lose
// or roll back attendance. The database guarantees one notification per student per date.
import { buildAbsenceMessage, formatSchoolDate } from '../utils/messages.js';
import { isE164 } from '../utils/phone.js';
import { ApiError } from '../utils/errors.js';

const MISSING = 'Parent WhatsApp number is missing';
const INVALID = 'Parent WhatsApp number is invalid';

const numberProblem = (n) => (!n ? MISSING : (isE164(n) ? null : INVALID));
export const modeLabel = (provider) => (provider.simulated ? 'SIMULATED' : provider.name.toUpperCase());

/**
 * Creates (or revives) the notification for one ABSENT attendance row.
 * item = { attendanceId, studentName, parentNumber, standard, division, date }
 * Returns { action: 'created' | 'revived' | 'exists', notificationId, needsDispatch }
 */
export async function ensureAbsenceNotification(db, item, config) {
  const message = buildAbsenceMessage({ studentName: item.studentName, standard: item.standard, division: item.division, date: item.date, schoolName: config.schoolName });
  const problem = numberProblem(item.parentNumber);
  const status = problem ? 'FAILED' : 'QUEUED';

  const ins = await db.query(
    `INSERT INTO whatsapp_notifications(attendance_id, parent_number, message, status, failure_reason, provider)
     VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (attendance_id) DO NOTHING RETURNING notification_id`,
    [item.attendanceId, item.parentNumber || null, message, status, problem, config.notifications.provider === 'whatsapp_cloud' ? 'whatsapp_cloud' : 'simulated'],
  );
  if (ins.rowCount) return { action: 'created', notificationId: ins.rows[0].notification_id, needsDispatch: !problem };

  // A notification already exists for this student and date: never create a second one.
  const rev = await db.query(
    `UPDATE whatsapp_notifications
        SET status=$2, failure_reason=$3, attempts=0, last_attempt_at=NULL, provider_message_id=NULL, sent_at=NULL, message=$4, parent_number=$5
      WHERE attendance_id=$1 AND status='CANCELLED' RETURNING notification_id`,
    [item.attendanceId, status, problem, message, item.parentNumber || null],
  );
  if (rev.rowCount) return { action: 'revived', notificationId: rev.rows[0].notification_id, needsDispatch: !problem };
  const ex = await db.query('SELECT notification_id FROM whatsapp_notifications WHERE attendance_id=$1', [item.attendanceId]);
  return { action: 'exists', notificationId: ex.rows[0]?.notification_id ?? null, needsDispatch: false };
}

/** The student is no longer absent: cancel a notification that has not gone out. Returns 'cancelled' | 'already_sent' | 'none'. */
export async function cancelForAttendance(db, attendanceId) {
  const r = await db.query(
    `UPDATE whatsapp_notifications SET status='CANCELLED', failure_reason='Absence corrected to PRESENT by administrator'
      WHERE attendance_id=$1 AND status IN ('QUEUED','FAILED') RETURNING notification_id`, [attendanceId]);
  if (r.rowCount) return 'cancelled';
  const s = await db.query(`SELECT 1 FROM whatsapp_notifications WHERE attendance_id=$1 AND status='SENT'`, [attendanceId]);
  return s.rowCount ? 'already_sent' : 'none';
}

async function markFailed(client, id, reason, provider, attempted) {
  await client.query(
    `UPDATE whatsapp_notifications SET status='FAILED', failure_reason=$2, provider=$3,
            attempts = attempts + $4, last_attempt_at = CASE WHEN $4 = 1 THEN NOW() ELSE last_attempt_at END WHERE notification_id=$1`,
    [id, String(reason).slice(0, 500), provider, attempted ? 1 : 0]);
}

/**
 * Sends one notification. Takes a row lock (SKIP LOCKED) so two concurrent dispatches/retries can never
 * send the same message twice. Returns 'sent' | 'failed' | 'cancelled' | 'skipped'.
 */
export async function dispatchOne(pool, id, provider, config) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT n.*, a.status AS attendance_status, a.attendance_date, s.name AS student_name, c.standard, c.division
         FROM whatsapp_notifications n
         JOIN attendance a ON a.attendance_id = n.attendance_id
         JOIN students s ON s.student_id = a.student_id
         JOIN classes c ON c.class_id = a.class_id
        WHERE n.notification_id = $1 AND n.status IN ('QUEUED','FAILED')
        FOR UPDATE OF n SKIP LOCKED`, [id]);
    if (!rows.length) { await client.query('COMMIT'); return 'skipped'; }
    const n = rows[0];

    if (n.attendance_status !== 'ABSENT') {
      await client.query(`UPDATE whatsapp_notifications SET status='CANCELLED', failure_reason='Student is no longer marked absent' WHERE notification_id=$1`, [id]);
      await client.query('COMMIT');
      return 'cancelled';
    }
    const problem = numberProblem(n.parent_number);
    if (problem) {
      await markFailed(client, id, problem, provider.name, false);
      await client.query('COMMIT');
      return 'failed';
    }
    let outcome;
    try {
      const r = await provider.send({
        to: n.parent_number, message: n.message,
        context: { studentName: n.student_name, classLabel: `${n.standard}-${n.division}`, dateText: formatSchoolDate(n.attendance_date), schoolName: config.schoolName },
      });
      await client.query(
        `UPDATE whatsapp_notifications SET status='SENT', sent_at=NOW(), provider=$2, provider_message_id=$3, failure_reason=NULL,
                attempts=attempts+1, last_attempt_at=NOW() WHERE notification_id=$1`, [id, provider.name, r.providerMessageId]);
      outcome = 'sent';
    } catch (e) {
      await markFailed(client, id, e.message || 'Provider error', provider.name, true);
      outcome = 'failed';
    }
    await client.query('COMMIT');
    return outcome;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Dispatches notifications after the attendance transaction has committed. Never throws. */
export async function dispatchMany(ctx, ids) {
  const summary = { sent: 0, failed: 0, cancelled: 0, skipped: 0 };
  await Promise.all(ids.map(async (id) => {
    try { summary[await dispatchOne(ctx.pool, id, ctx.provider, ctx.config)] += 1; }
    catch (e) { summary.failed += 1; ctx.log.error(`notification ${id} dispatch error:`, e); }
  }));
  return summary;
}

/** Admin "retry": only FAILED notifications can be retried. */
export async function retryNotification(ctx, id) {
  const { rows } = await ctx.pool.query('SELECT status FROM whatsapp_notifications WHERE notification_id=$1', [id]);
  if (!rows.length) throw new ApiError(404, 'NOT_FOUND', 'Notification not found');
  if (rows[0].status !== 'FAILED') {
    throw new ApiError(409, 'NOT_RETRYABLE', `Only FAILED notifications can be retried (this one is ${rows[0].status}).`);
  }
  const outcome = await dispatchOne(ctx.pool, id, ctx.provider, ctx.config);
  if (outcome === 'skipped') throw new ApiError(409, 'IN_PROGRESS', 'This notification is being processed right now. Try again in a moment.');
  return outcome;
}
