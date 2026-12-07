export function jobLabel(t, job) {
  const kind = t.has(`kinds.${job.kind}`) ? t(`kinds.${job.kind}`) : job.kind;
  return job.subject?.name ? `${kind} · ${job.subject.name}` : kind;
}

// One worker runs jobs one at a time, so a waiting job says how many are ahead and what holds the
// worker. The count is approximate (a certificate can pass), so it never promises a time.
export function queueText(t, operation) {
  const position = operation.queue_position;
  const holder = operation.waiting_for;
  // queue_position counts the waiting jobs (1 = first in line); the running one is ahead too.
  const ahead = position == null ? null : position - 1 + (holder ? 1 : 0);
  const place = position == null ? null : position <= 1 ? t("queue.next") : t("queue.position", { count: ahead });
  let behind = null;
  // subject null: this role can't see that kind of job.
  if (holder?.subject === null) behind = t("queue.behindHidden");
  else if (holder) behind = t("queue.behind", { job: jobLabel(t, holder) });
  return { place, behind };
}
