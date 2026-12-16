import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { db } from "~/db";
import {
  coupons,
  courseRatings,
  courses,
  enrollments,
  lessonProgress,
  LessonProgressStatus,
  lessons,
  modules,
  purchases,
  refundRequests,
  RefundRequestStatus,
  users,
  videoWatchEvents,
} from "~/db/schema";
import { isUserActivelyEnrolled } from "~/lib/enrollments.server";

export const REFUND_WINDOW_DAYS = 14;
export const REFUND_WATCH_LIMIT_SECONDS = 2 * 60 * 60;
export const REFUND_COMPLETION_LIMIT = 0.5;

export type AppDb = typeof db;

export class RefundRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "RefundRequestError";
    this.status = status;
  }
}

export function listRefundRequests(database: AppDb = db) {
  const reviewers = alias(users, "reviewers");

  return database
    .select({
      id: refundRequests.id,
      status: refundRequests.status,
      reason: refundRequests.reason,
      amountPaid: purchases.amountPaid,
      amountRefunded: refundRequests.amountRefunded,
      requestedAt: refundRequests.requestedAt,
      resolvedAt: refundRequests.resolvedAt,
      learnerId: users.id,
      learnerName: users.name,
      learnerEmail: users.email,
      courseId: courses.id,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      reviewerName: reviewers.name,
    })
    .from(refundRequests)
    .innerJoin(purchases, eq(refundRequests.purchaseId, purchases.id))
    .innerJoin(users, eq(purchases.userId, users.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .leftJoin(reviewers, eq(refundRequests.resolvedByUserId, reviewers.id))
    .orderBy(
      sql`case when ${refundRequests.status} = ${RefundRequestStatus.Open} then 0 else 1 end`,
      desc(refundRequests.requestedAt),
      desc(refundRequests.id)
    )
    .all();
}

function requireOpenRefundRequest(
  tx: Parameters<Parameters<AppDb["transaction"]>[0]>[0],
  refundRequestId: number
) {
  const existing = tx
    .select({
      id: refundRequests.id,
      status: refundRequests.status,
      userId: purchases.userId,
      courseId: purchases.courseId,
      amountPaid: purchases.amountPaid,
    })
    .from(refundRequests)
    .innerJoin(purchases, eq(refundRequests.purchaseId, purchases.id))
    .where(eq(refundRequests.id, refundRequestId))
    .get();

  if (!existing) {
    throw new RefundRequestError("Refund request not found.", 404);
  }

  if (existing.status !== RefundRequestStatus.Open) {
    throw new RefundRequestError(
      "This refund request has already been resolved.",
      409
    );
  }

  return existing;
}

export function approveRefundRequest(
  input: { refundRequestId: number; reviewerId: number; now?: Date },
  database: AppDb = db
) {
  const nowIso = (input.now ?? new Date()).toISOString();

  return database.transaction((tx) => {
    const existing = requireOpenRefundRequest(tx, input.refundRequestId);

    tx.update(refundRequests)
      .set({
        status: RefundRequestStatus.Approved,
        amountRefunded: existing.amountPaid,
        resolvedAt: nowIso,
        resolvedByUserId: input.reviewerId,
      })
      .where(eq(refundRequests.id, existing.id))
      .run();

    tx.update(enrollments)
      .set({ revokedAt: nowIso })
      .where(
        and(
          eq(enrollments.userId, existing.userId),
          eq(enrollments.courseId, existing.courseId),
          isNull(enrollments.revokedAt)
        )
      )
      .run();

    tx.delete(courseRatings)
      .where(
        and(
          eq(courseRatings.userId, existing.userId),
          eq(courseRatings.courseId, existing.courseId)
        )
      )
      .run();
  });
}

export function declineRefundRequest(
  input: { refundRequestId: number; reviewerId: number; now?: Date },
  database: AppDb = db
) {
  const nowIso = (input.now ?? new Date()).toISOString();

  return database.transaction((tx) => {
    const existing = requireOpenRefundRequest(tx, input.refundRequestId);

    tx.update(refundRequests)
      .set({
        status: RefundRequestStatus.Declined,
        amountRefunded: null,
        resolvedAt: nowIso,
        resolvedByUserId: input.reviewerId,
      })
      .where(eq(refundRequests.id, existing.id))
      .run();
  });
}

function calendarDay(when: Date): string {
  const year = when.getFullYear();
  const month = String(when.getMonth() + 1).padStart(2, "0");
  const day = String(when.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function requireRefundEligibility(
  userId: number,
  courseId: number,
  now: Date = new Date(),
  database: AppDb = db
): { purchaseId: number; amount: number; lastDayInWindow: string } {
  if (!isUserActivelyEnrolled(userId, courseId, database)) {
    throw new RefundRequestError(
      "You do not have active access to this course.",
      403
    );
  }

  const purchase = database
    .select()
    .from(purchases)
    .where(and(eq(purchases.userId, userId), eq(purchases.courseId, courseId)))
    .orderBy(desc(purchases.createdAt), desc(purchases.id))
    .get();

  if (!purchase) {
    throw new RefundRequestError("You have not bought this course.", 403);
  }

  const existingRequest = database
    .select({ status: refundRequests.status })
    .from(refundRequests)
    .where(
      and(
        eq(refundRequests.purchaseId, purchase.id),
        inArray(refundRequests.status, [
          RefundRequestStatus.Open,
          RefundRequestStatus.Approved,
        ])
      )
    )
    .get();

  if (existingRequest?.status === RefundRequestStatus.Open) {
    throw new RefundRequestError(
      "You already have an open refund request on this purchase.",
      409
    );
  }

  if (existingRequest?.status === RefundRequestStatus.Approved) {
    throw new RefundRequestError(
      "This purchase has already been refunded.",
      409
    );
  }

  const claimedTeamSeat = database
    .select({ id: coupons.id })
    .from(coupons)
    .where(
      and(eq(coupons.purchaseId, purchase.id), isNotNull(coupons.redeemedAt))
    )
    .get();

  if (claimedTeamSeat) {
    throw new RefundRequestError(
      "A Team Licence with a Claimed Team Seat cannot be refunded.",
      403
    );
  }

  const purchasedDay = calendarDay(new Date(purchase.createdAt));
  const windowEnd = new Date(purchase.createdAt);
  windowEnd.setDate(windowEnd.getDate() + REFUND_WINDOW_DAYS);
  const lastDayInWindow = calendarDay(windowEnd);
  const todayDay = calendarDay(now);

  if (todayDay < purchasedDay || todayDay > lastDayInWindow) {
    throw new RefundRequestError(
      `The ${REFUND_WINDOW_DAYS}-day refund window has closed.`,
      403
    );
  }

  const lessonIds = database
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .all()
    .map((row) => row.id);

  if (lessonIds.length > 0) {
    const completed = database
      .select({ count: sql<number>`count(*)` })
      .from(lessonProgress)
      .where(
        and(
          eq(lessonProgress.userId, userId),
          eq(lessonProgress.status, LessonProgressStatus.Completed),
          inArray(lessonProgress.lessonId, lessonIds)
        )
      )
      .get();

    if ((completed?.count ?? 0) / lessonIds.length >= REFUND_COMPLETION_LIMIT) {
      throw new RefundRequestError(
        "You have completed too much of this course to get a refund.",
        403
      );
    }

    const furthestPerLesson = database
      .select({
        furthest: sql<number>`max(${videoWatchEvents.positionSeconds})`,
      })
      .from(videoWatchEvents)
      .where(
        and(
          eq(videoWatchEvents.userId, userId),
          inArray(videoWatchEvents.lessonId, lessonIds)
        )
      )
      .groupBy(videoWatchEvents.lessonId)
      .all();

    const watchedSeconds = furthestPerLesson.reduce(
      (total, row) => total + row.furthest,
      0
    );

    if (watchedSeconds >= REFUND_WATCH_LIMIT_SECONDS) {
      throw new RefundRequestError(
        "You have watched too much of this course to get a refund.",
        403
      );
    }
  }

  return {
    purchaseId: purchase.id,
    amount: purchase.amountPaid,
    lastDayInWindow,
  };
}

export function getRefundOffer(
  userId: number,
  courseId: number,
  now: Date = new Date(),
  database: AppDb = db
): { purchaseId: number; amount: number; lastDayInWindow: string } | null {
  try {
    return requireRefundEligibility(userId, courseId, now, database);
  } catch (error) {
    if (error instanceof RefundRequestError) return null;
    throw error;
  }
}
