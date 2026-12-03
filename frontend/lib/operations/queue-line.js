import { parseApiWallClock } from "../format/api-date.js";

export function jobLabel(t, job) {
  const kind = t.has(`kinds.${job.kind}`) ? t(`kinds.${job.kind}`) : job.kind;
  return job.subject?.name ? `${kind} · ${job.subject.name}` : kind;
}

// One worker runs jobs one at a time, so a waiting job says where it stands and what holds the
// worker. The place is approximate (a certificate can pass), so it never promises a time.
export function queueText(t, format, operation) {
  const position = operation.queue_position;
  const place = position == null ? null : position <= 1 ? t("queue.next") : t("queue.position", { position });
  const holder = operation.waiting_for;
  let behind = null;
  // subject null: this role can't see that kind of job.
  if (holder?.subject === null) behind = t("queue.behindHidden");
  else if (holder) {
    const started = parseApiWallClock(holder.started_at);
    const job = jobLabel(t, holder);
    behind = started ? t("queue.behind", { job, when: format.relativeTime(started, new Date()) }) : t("queue.behindNoTime", { job });
  }
  return { place, behind };
}
