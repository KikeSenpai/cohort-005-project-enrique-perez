import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import path from "path";
import { and, eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import {
  CourseStatus,
  LessonProgressStatus,
  RefundRequestStatus,
  UserRole,
} from "~/db/schema";
import { approveRefundRequest } from "./refund-requests.server";
import {
  enrollStudent,
  getActiveCourseQuizPassRates,
  getActiveCourseRoster,
  getActiveEnrollmentCountForCourse,
  getRecentlyProgressedCourses,
  isUserActivelyEnrolled,
} from "./enrollments.server";

const migrationsFolder = path.resolve(process.cwd(), "drizzle");

function createTestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const testDb = drizzle(sqlite, { schema });
  migrate(testDb, { migrationsFolder });
  return testDb;
}

function seedCourseWithStudent(testDb: ReturnType<typeof createTestDb>) {
  const admin = testDb
    .insert(schema.users)
    .values({ name: "Admin", email: "admin@example.com", role: UserRole.Admin })
    .returning()
    .get();

  const instructor = testDb
    .insert(schema.users)
    .values({
      name: "Instructor",
      email: "inst@example.com",
      role: UserRole.Instructor,
    })
    .returning()
    .get();

  const liam = testDb
    .insert(schema.users)
    .values({ name: "Liam", email: "liam@example.com", role: UserRole.Student })
    .returning()
    .get();

  const alice = testDb
    .insert(schema.users)
    .values({ name: "Alice", email: "alice@example.com", role: UserRole.Student })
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
      description: "Learn TS",
      salesCopy: "Master TS",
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
    .values({ lessonId: lesson.id, title: "Basics Quiz", passingScore: 0.7 })
    .returning()
    .get();

  const liamPurchase = testDb
    .insert(schema.purchases)
    .values({ userId: liam.id, courseId: course.id, amountPaid: 7900 })
    .returning()
    .get();

  testDb
    .insert(schema.enrollments)
    .values([
      { userId: liam.id, courseId: course.id },
      { userId: alice.id, courseId: course.id },
    ])
    .run();

  testDb
    .insert(schema.lessonProgress)
    .values({
      userId: liam.id,
      lessonId: lesson.id,
      status: LessonProgressStatus.Completed,
      completedAt: "2026-12-10T00:00:00.000Z",
    })
    .run();

  testDb
    .insert(schema.quizAttempts)
    .values([
      { userId: liam.id, quizId: quiz.id, score: 0.2, passed: false },
      { userId: alice.id, quizId: quiz.id, score: 1.0, passed: true },
    ])
    .run();

  const refundRequest = testDb
    .insert(schema.refundRequests)
    .values({
      purchaseId: liamPurchase.id,
      status: RefundRequestStatus.Open,
      reason: "Bought the wrong course by mistake.",
    })
    .returning()
    .get();

  return { admin, liam, alice, course, lesson, quiz, refundRequest };
}

describe("enrollments.server", () => {
  it("hides refunded courses from active enrollment checks, counts, and sidebar recent courses", () => {
    const testDb = createTestDb();
    const { admin, liam, course, refundRequest } = seedCourseWithStudent(testDb);

    expect(isUserActivelyEnrolled(liam.id, course.id, testDb)).toBe(true);
    expect(getActiveEnrollmentCountForCourse(course.id, testDb)).toBe(2);
    expect(getRecentlyProgressedCourses(liam.id, 3, testDb)).toHaveLength(1);

    approveRefundRequest(
      { refundRequestId: refundRequest.id, reviewerId: admin.id },
      testDb
    );

    expect(isUserActivelyEnrolled(liam.id, course.id, testDb)).toBe(false);
    expect(getActiveEnrollmentCountForCourse(course.id, testDb)).toBe(1);
    expect(getRecentlyProgressedCourses(liam.id, 3, testDb)).toHaveLength(0);
  });

  it("allows re-enrollment with a new active row while preserving history and resuming progress", () => {
    const testDb = createTestDb();
    const { admin, liam, course, refundRequest } = seedCourseWithStudent(testDb);

    approveRefundRequest(
      { refundRequestId: refundRequest.id, reviewerId: admin.id },
      testDb
    );

    const newEnrollment = enrollStudent(liam.id, course.id, testDb);
    expect(newEnrollment.revokedAt).toBeNull();
    expect(isUserActivelyEnrolled(liam.id, course.id, testDb)).toBe(true);
    expect(getRecentlyProgressedCourses(liam.id, 3, testDb)).toHaveLength(1);

    const allEnrollments = testDb
      .select()
      .from(schema.enrollments)
      .where(
        and(
          eq(schema.enrollments.userId, liam.id),
          eq(schema.enrollments.courseId, course.id)
        )
      )
      .all();
    expect(allEnrollments).toHaveLength(2);
    expect(allEnrollments.filter((e) => e.revokedAt !== null)).toHaveLength(1);
    expect(allEnrollments.filter((e) => e.revokedAt === null)).toHaveLength(1);
  });

  it("excludes refunded Students from instructor roster and quiz pass-rate analytics", () => {
    const testDb = createTestDb();
    const { admin, alice, course, refundRequest } = seedCourseWithStudent(testDb);

    expect(getActiveCourseRoster(course.id, testDb)).toHaveLength(2);
    expect(getActiveCourseQuizPassRates(course.id, null, testDb)[0]).toMatchObject({
      studentCount: 2,
      passedCount: 1,
      passRatePercent: 50,
    });

    approveRefundRequest(
      { refundRequestId: refundRequest.id, reviewerId: admin.id },
      testDb
    );

    const roster = getActiveCourseRoster(course.id, testDb);
    expect(roster).toHaveLength(1);
    expect(roster[0]?.userId).toBe(alice.id);

    expect(getActiveCourseQuizPassRates(course.id, null, testDb)[0]).toMatchObject({
      studentCount: 1,
      passedCount: 1,
      passRatePercent: 100,
      averageBestScorePercent: 100,
    });
  });
});
