export function jobLabel(t, job) {
  const kind = t.has(`kinds.${job.kind}`) ? t(`kinds.${job.kind}`) : job.kind;
  return job.subject?.name ? `${kind} · ${job.subject.name}` : kind;
}

// Certificate jobs can jump the queue, so position is only an estimate.
export function queueText(t, operation) {
  const position = operation.queue_position;
  const holder = operation.waiting_for;
  // queue_position starts at 1 and excludes the running job.
  const ahead = position == null ? null : position - 1 + (holder ? 1 : 0);
  const place = position == null ? null : position <= 1 ? t("queue.next") : t("queue.position", { count: ahead });
  let behind = null;
  // A null subject means this role cannot see the job details.
  if (holder?.subject === null) behind = t("queue.behindHidden");
  else if (holder) behind = t("queue.behind", { job: jobLabel(t, holder) });
  return { place, behind };
}
