import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import path from "path";
import { eq, and } from "drizzle-orm";
import * as schema from "~/db/schema";
import {
  UserRole,
  CourseStatus,
  LessonProgressStatus,
  QuestionType,
  RefundRequestStatus,
} from "~/db/schema";
import {
  approveRefundRequest,
  declineRefundRequest,
  getRefundOffer,
  listRefundRequests,
  RefundRequestError,
} from "./refund-requests.server";
import { enrollLearner } from "./enrollments.server";

const migrationsFolder = path.resolve(process.cwd(), "drizzle");

function createTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const testDb = drizzle(sqlite, { schema });
  migrate(testDb, { migrationsFolder });
  return testDb;
}

function seedRefundScenario(testDb: ReturnType<typeof createTestDb>) {
  const admin = testDb
    .insert(schema.users)
    .values({
      name: "Admin User",
      email: "admin@example.com",
      role: UserRole.Admin,
    })
    .returning()
    .get();

  const instructor = testDb
    .insert(schema.users)
    .values({
      name: "Instructor User",
      email: "instructor@example.com",
      role: UserRole.Instructor,
    })
    .returning()
    .get();

  const learner = testDb
    .insert(schema.users)
    .values({
      name: "Liam Learner",
      email: "liam@example.com",
      role: UserRole.Student,
    })
    .returning()
    .get();

  const category = testDb
    .insert(schema.categories)
    .values({ name: "Programming", slug: "programming" })
    .returning()
    .get();

  const course = testDb
    .insert(schema.courses)
    .values({
      title: "Introduction to TypeScript",
      slug: "introduction-to-typescript",
      description: "Learn TypeScript",
      salesCopy: "Master TypeScript.",
      instructorId: instructor.id,
      categoryId: category.id,
      status: CourseStatus.Published,
      price: 7900,
    })
    .returning()
    .get();

  const mod = testDb
    .insert(schema.modules)
    .values({ courseId: course.id, title: "Basics", position: 1 })
    .returning()
    .get();

  const lesson = testDb
    .insert(schema.lessons)
    .values({ moduleId: mod.id, title: "Types", position: 1 })
    .returning()
    .get();

  const quiz = testDb
    .insert(schema.quizzes)
    .values({ lessonId: lesson.id, title: "Types Quiz", passingScore: 0.7 })
    .returning()
    .get();

  const question = testDb
    .insert(schema.quizQuestions)
    .values({
      quizId: quiz.id,
      questionText: "Is TS typed?",
      questionType: QuestionType.TrueFalse,
      position: 1,
    })
    .returning()
    .get();

  const option = testDb
    .insert(schema.quizOptions)
    .values({ questionId: question.id, optionText: "True", isCorrect: true })
    .returning()
    .get();

  const purchase = testDb
    .insert(schema.purchases)
    .values({
      userId: learner.id,
      courseId: course.id,
      amountPaid: 5900,
      country: "BR",
    })
    .returning()
    .get();

  const enrollment = testDb
    .insert(schema.enrollments)
    .values({ userId: learner.id, courseId: course.id })
    .returning()
    .get();

  testDb
    .insert(schema.lessonProgress)
    .values({
      userId: learner.id,
      lessonId: lesson.id,
      status: LessonProgressStatus.Completed,
      completedAt: "2026-12-10T00:00:00.000Z",
    })
    .run();

  const attempt = testDb
    .insert(schema.quizAttempts)
    .values({ userId: learner.id, quizId: quiz.id, score: 1, passed: true })
    .returning()
    .get();

  testDb
    .insert(schema.quizAnswers)
    .values({
      attemptId: attempt.id,
      questionId: question.id,
      selectedOptionId: option.id,
    })
    .run();

  testDb
    .insert(schema.videoWatchEvents)
    .values({
      userId: learner.id,
      lessonId: lesson.id,
      eventType: "progress",
      positionSeconds: 300,
    })
    .run();

  testDb
    .insert(schema.comments)
    .values({
      lessonId: lesson.id,
      userId: learner.id,
      body: "Great lesson!",
    })
    .run();

  testDb
    .insert(schema.courseRatings)
    .values({
      userId: learner.id,
      courseId: course.id,
      rating: 4,
    })
    .run();

  const refundRequest = testDb
    .insert(schema.refundRequests)
    .values({
      purchaseId: purchase.id,
      status: RefundRequestStatus.Open,
      reason: "Bought the wrong course by mistake.",
    })
    .returning()
    .get();

  return { admin, instructor, learner, course, lesson, quiz, purchase, enrollment, refundRequest };
}

describe("refund-requests.server", () => {
  it("approving an Open Refund Request soft-revokes enrollment, deletes rating, and retains progress and comments", () => {
    const testDb = createTestDb();
    const { admin, learner, course, lesson, quiz, enrollment, refundRequest } =
      seedRefundScenario(testDb);
    const now = new Date("2026-12-16T12:00:00.000Z");

    approveRefundRequest(
      { refundRequestId: refundRequest.id, reviewerId: admin.id, now },
      testDb
    );

    const [listed] = listRefundRequests(testDb);
    expect(listed).toMatchObject({
      id: refundRequest.id,
      status: RefundRequestStatus.Approved,
      amountPaid: 5900,
      amountRefunded: 5900,
      resolvedAt: "2026-12-16T12:00:00.000Z",
      reviewerName: "Admin User",
    });

    const updatedEnrollment = testDb
      .select()
      .from(schema.enrollments)
      .where(eq(schema.enrollments.id, enrollment.id))
      .get();
    expect(updatedEnrollment?.revokedAt).toBe("2026-12-16T12:00:00.000Z");

    const rating = testDb
      .select()
      .from(schema.courseRatings)
      .where(
        and(
          eq(schema.courseRatings.userId, learner.id),
          eq(schema.courseRatings.courseId, course.id)
        )
      )
      .get();
    expect(rating).toBeUndefined();

    expect(
      testDb
        .select()
        .from(schema.lessonProgress)
        .where(eq(schema.lessonProgress.userId, learner.id))
        .all()
    ).toHaveLength(1);
    expect(
      testDb
        .select()
        .from(schema.quizAttempts)
        .where(
          and(
            eq(schema.quizAttempts.userId, learner.id),
            eq(schema.quizAttempts.quizId, quiz.id)
          )
        )
        .all()
    ).toHaveLength(1);
    expect(
      testDb
        .select()
        .from(schema.quizAnswers)
        .all()
    ).toHaveLength(1);
    expect(
      testDb
        .select()
        .from(schema.videoWatchEvents)
        .where(
          and(
            eq(schema.videoWatchEvents.userId, learner.id),
            eq(schema.videoWatchEvents.lessonId, lesson.id)
          )
        )
        .all()
    ).toHaveLength(1);
    expect(
      testDb
        .select()
        .from(schema.comments)
        .where(eq(schema.comments.userId, learner.id))
        .all()
    ).toHaveLength(1);
  });

  it("declining an Open Refund Request leaves enrollment active and rating intact", () => {
    const testDb = createTestDb();
    const { admin, learner, course, enrollment, refundRequest } =
      seedRefundScenario(testDb);
    const now = new Date("2026-12-16T13:00:00.000Z");

    declineRefundRequest(
      { refundRequestId: refundRequest.id, reviewerId: admin.id, now },
      testDb
    );

    const [listed] = listRefundRequests(testDb);
    expect(listed).toMatchObject({
      id: refundRequest.id,
      status: RefundRequestStatus.Declined,
      amountRefunded: null,
      resolvedAt: "2026-12-16T13:00:00.000Z",
      reviewerName: "Admin User",
    });

    const updatedEnrollment = testDb
      .select()
      .from(schema.enrollments)
      .where(eq(schema.enrollments.id, enrollment.id))
      .get();
    expect(updatedEnrollment?.revokedAt).toBeNull();

    const rating = testDb
      .select()
      .from(schema.courseRatings)
      .where(
        and(
          eq(schema.courseRatings.userId, learner.id),
          eq(schema.courseRatings.courseId, course.id)
        )
      )
      .get();
    expect(rating?.rating).toBe(4);
  });

  it("rejects missing or already-resolved Refund Requests", () => {
    const testDb = createTestDb();
    const { admin, refundRequest } = seedRefundScenario(testDb);

    expect(() =>
      approveRefundRequest(
        { refundRequestId: 99999, reviewerId: admin.id },
        testDb
      )
    ).toThrow(RefundRequestError);

    try {
      approveRefundRequest(
        { refundRequestId: 99999, reviewerId: admin.id },
        testDb
      );
    } catch (error) {
      expect(error).toBeInstanceOf(RefundRequestError);
      expect((error as RefundRequestError).status).toBe(404);
    }

    approveRefundRequest(
      { refundRequestId: refundRequest.id, reviewerId: admin.id },
      testDb
    );

    try {
      declineRefundRequest(
        { refundRequestId: refundRequest.id, reviewerId: admin.id },
        testDb
      );
      expect.unreachable("Expected already-resolved error");
    } catch (error) {
      expect(error).toBeInstanceOf(RefundRequestError);
      expect((error as RefundRequestError).status).toBe(409);
    }
  });

  it("counts retained progress cumulatively when checking refund eligibility after re-purchase", () => {
    const testDb = createTestDb();
    const { admin, learner, course, lesson, refundRequest } =
      seedRefundScenario(testDb);

    // Add 3 more lessons (4 total) so 1 completed lesson is 25% (< 50%)
    const mod = testDb
      .select()
      .from(schema.modules)
      .where(eq(schema.modules.courseId, course.id))
      .get();
    if (!mod) throw new Error("Expected module");

    const lesson2 = testDb
      .insert(schema.lessons)
      .values({ moduleId: mod.id, title: "Interfaces", position: 2 })
      .returning()
      .get();
    testDb
      .insert(schema.lessons)
      .values([
        { moduleId: mod.id, title: "Generics", position: 3 },
        { moduleId: mod.id, title: "Narrowing", position: 4 },
      ])
      .run();

    // Prior watch time on lesson 1: 1h30m (5400s)
    testDb
      .insert(schema.videoWatchEvents)
      .values({
        userId: learner.id,
        lessonId: lesson.id,
        eventType: "progress",
        positionSeconds: 5400,
      })
      .run();

    // Approve first refund
    const firstApproval = new Date("2026-12-16T12:00:00.000Z");
    approveRefundRequest(
      { refundRequestId: refundRequest.id, reviewerId: admin.id, now: firstApproval },
      testDb
    );

    // Not refundable while not actively enrolled / purchase already approved
    expect(getRefundOffer(learner.id, course.id, firstApproval, testDb)).toBeNull();

    // Re-purchase 20 days later (fresh 14-day window) and re-enroll
    const rePurchaseDate = new Date("2027-01-05T10:00:00.000Z");
    testDb
      .insert(schema.purchases)
      .values({
        userId: learner.id,
        courseId: course.id,
        amountPaid: 7900,
        createdAt: rePurchaseDate.toISOString(),
      })
      .run();
    enrollLearner(learner.id, course.id, testDb);

    // Cumulative: 25% completed, 1h30m watched -> still Refundable with fresh window
    const offer = getRefundOffer(
      learner.id,
      course.id,
      new Date("2027-01-08T10:00:00.000Z"),
      testDb
    );
    expect(offer).toMatchObject({
      amount: 7900,
      lastDayInWindow: "2027-01-19",
    });

    // Watch 45m more on lesson 2 -> cumulative 2h15m (>= 2h) -> no longer Refundable
    testDb
      .insert(schema.videoWatchEvents)
      .values({
        userId: learner.id,
        lessonId: lesson2.id,
        eventType: "progress",
        positionSeconds: 2700,
      })
      .run();

    expect(
      getRefundOffer(
        learner.id,
        course.id,
        new Date("2027-01-08T10:00:00.000Z"),
        testDb
      )
    ).toBeNull();
  });
});
