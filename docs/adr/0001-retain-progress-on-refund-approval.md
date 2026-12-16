---
status: accepted
---

# Retain Student Progress and Soft-Revoke Access on Refund Approval

When an Approved Refund Request ends a Student's access to a course, we soft-revoke the enrollment immediately on approval and retain the Student's learning progress (`lesson_progress`, `quiz_attempts`, `quiz_answers`, and `video_watch_events`) and lesson `comments` indefinitely, while deleting the Student's `course_ratings` row for that course.

We do this so Students who re-enroll later automatically resume their work, refund and watch-time audit history stay intact, discussion threads do not break, and no background purge job is needed — while preventing refunded purchases from skewing public star ratings or leaving Students with ratings they can no longer edit.

## Considered Options

- **Delete progress immediately or after a retention window (30–90 days):** Rejected because it destroys work for Students who later re-purchase or claim a Team Seat, erases watch-time history needed for refund auditing, and introduces scheduled deletion machinery.
- **Hard-delete the enrollment row:** Rejected because it loses historical enrollment and refund-revocation context.
- **Keep `course_ratings` after a refund:** Rejected even though it would preserve negative feedback from dissatisfied Students, because Cadence allows any enrolled Student to rate immediately and keeping ratings enables buy-rate-refund abuse while leaving the Student unable to edit their rating once access ends.
- **Wait until the Refund is `Issued` to end access:** Rejected because approval is the business decision; a `Pending` or `Failed` Refund is a payout retry concern, not a reason to keep course access open.
- **Reset refund limits or ban refunds entirely on re-purchase:** Rejected in favour of counting retained progress cumulatively against the 50% completion and 2-hour watch-time limits while starting a fresh 14-day Refund Window from the new purchase. This prevents watching a course in free chunks across buy-refund cycles without penalising genuine accidental re-purchases.

## Consequences

- **Visibility gating:** Every Student-facing view of progress — lessons, dashboard, course page, and sidebar recent courses (`app/routes/layout.app.tsx`) — must filter on active enrollment. Once access ends, the course page renders the standard non-enrolled purchase view with no progress shown.
- **Re-enrollment:** Re-purchasing a course or claiming a Team Seat creates a new active enrollment row for `(userId, courseId)` and automatically resumes the retained progress.
- **Instructor views and analytics:** Instructor rosters, active enrollment counts, completion metrics, and quiz analytics must exclude ended enrollments.
- **Revenue analytics boundary:** `purchases` rows remain intact for financial and refund auditing, so gross revenue charts and "Top Buyers" are unchanged by refund approval; net revenue deduction is a separate concern.
- **Cumulative refund eligibility:** Retained `lesson_progress` and `video_watch_events` remain counted toward watch-time and completion limits if the Student later re-purchases the course and raises a new Refund Request.
- **Team Licences:** Approving a Refund Request for a Team Licence (which is only Refundable when it has no Claimed Team Seat) voids its unclaimed Team Seats (`coupons`) in place so they cannot be redeemed later while preserving the audit record alongside the purchase.
