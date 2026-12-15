export async function audit(pool, actorId, action, entityType, entityId = null, details = {}) {
  await pool.query(
    'INSERT INTO audit_logs(actor_id, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)',
    [actorId ?? null, action, entityType, entityId == null ? null : String(entityId), JSON.stringify(details)],
  );
}
