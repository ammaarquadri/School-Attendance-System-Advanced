/** Appends a row to the generic, append-only audit_log. `db` may be a pool or a transaction client. */
export async function logAudit(db, { actorUserId, action, entityType, entityId, details = {} }) {
  await db.query(
    'INSERT INTO audit_log(actor_user_id, action, entity_type, entity_id, details) VALUES($1,$2,$3,$4,$5)',
    [actorUserId ?? null, action, entityType, entityId == null ? null : String(entityId), JSON.stringify(details)],
  );
}
