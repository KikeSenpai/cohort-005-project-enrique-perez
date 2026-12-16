import { and, count, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  enrollments,
  lessonProgress,
  lessons,
  modules,
  quizAttempts,
  quizzes,
  users,
} from "~/db/schema";

export type AppDb = typeof db;

export const activeEnrollmentFilter = isNull(enrollments.revokedAt);

export function findActiveEnrollment(
  userId: number,
  courseId: number,
  database: AppDb = db
) {
  return database
    .select()
    .from(enrollments)
    .where(
      and(
        eq(enrollments.userId, userId),
        eq(enrollments.courseId, courseId),
        activeEnrollmentFilter
      )
    )
    .get();
}

export function isUserActivelyEnrolled(
  userId: number,
  courseId: number,
  database: AppDb = db
) {
  return !!findActiveEnrollment(userId, courseId, database);
}

export function getActiveEnrollmentCountForCourse(
  courseId: number,
  database: AppDb = db
) {
  const result = database
    .select({ count: sql<number>`count(*)` })
    .from(enrollments)
    .where(and(eq(enrollments.courseId, courseId), activeEnrollmentFilter))
    .get();

  return result?.count ?? 0;
}

export function enrollLearner(
  userId: number,
  courseId: number,
  database: AppDb = db
) {
  const existing = findActiveEnrollment(userId, courseId, database);
  if (existing) {
    throw new Error("User is already enrolled in this course");
  }

  const course = database
    .select({ id: courses.id })
    .from(courses)
    .where(eq(courses.id, courseId))
    .get();
  if (!course) {
    throw new Error("Course not found");
  }

  return database
    .insert(enrollments)
    .values({ userId, courseId })
    .returning()
    .get();
}

export function getRecentlyProgressedCourses(
  userId: number,
  limit: number = 3,
  database: AppDb = db
) {
  return database
    .select({
      courseId: courses.id,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      coverImageUrl: courses.coverImageUrl,
      lastActivityId: sql<number>`max(${lessonProgress.id})`,
    })
    .from(lessonProgress)
    .innerJoin(lessons, eq(lessonProgress.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .innerJoin(
      enrollments,
      and(
        eq(enrollments.userId, lessonProgress.userId),
        eq(enrollments.courseId, courses.id),
        activeEnrollmentFilter
      )
    )
    .where(eq(lessonProgress.userId, userId))
    .groupBy(courses.id)
    .orderBy(desc(sql`max(${lessonProgress.id})`))
    .limit(limit)
    .all();
}

export function getActiveCourseRoster(
  courseId: number,
  database: AppDb = db
) {
  return database
    .select({
      enrollmentId: enrollments.id,
      userId: enrollments.userId,
      enrolledAt: enrollments.enrolledAt,
      completedAt: enrollments.completedAt,
      userName: users.name,
      userEmail: users.email,
      userAvatarUrl: users.avatarUrl,
    })
    .from(enrollments)
    .innerJoin(users, eq(enrollments.userId, users.id))
    .where(and(eq(enrollments.courseId, courseId), activeEnrollmentFilter))
    .all();
}

export function getActiveCourseQuizPassRates(
  courseId: number,
  sinceIso: string | null,
  database: AppDb = db
) {
  const quizRows = database
    .select({
      quizId: quizzes.id,
      title: quizzes.title,
      passingScore: quizzes.passingScore,
      moduleTitle: modules.title,
      lessonTitle: lessons.title,
    })
    .from(quizzes)
    .innerJoin(lessons, eq(quizzes.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(modules.position, lessons.position, quizzes.id)
    .all();

  if (quizRows.length === 0) return [];

  const quizIds = quizRows.map((quiz) => quiz.quizId);

  const bestAttempts = database
    .select({
      quizId: quizAttempts.quizId,
      bestScore: sql<number>`max(${quizAttempts.score})`.as("best_score"),
      passed: sql<number>`${quizAttempts.passed}`.as("best_passed"),
    })
    .from(quizAttempts)
    .innerJoin(
      enrollments,
      and(
        eq(enrollments.userId, quizAttempts.userId),
        eq(enrollments.courseId, courseId),
        activeEnrollmentFilter
      )
    )
    .where(
      and(
        inArray(quizAttempts.quizId, quizIds),
        sinceIso === null ? undefined : gte(quizAttempts.attemptedAt, sinceIso)
      )
    )
    .groupBy(quizAttempts.quizId, quizAttempts.userId)
    .as("best_attempts");

  const stats = database
    .select({
      quizId: bestAttempts.quizId,
      learnerCount: count(),
      passedCount: sql<number>`sum(${bestAttempts.passed})`,
      averageBestScore: sql<number>`avg(${bestAttempts.bestScore})`,
    })
    .from(bestAttempts)
    .groupBy(bestAttempts.quizId)
    .all();

  const statsByQuiz = new Map(stats.map((row) => [row.quizId, row]));

  return quizRows.map((quiz) => {
    const row = statsByQuiz.get(quiz.quizId);
    const learnerCount = row?.learnerCount ?? 0;
    const passedCount = Number(row?.passedCount ?? 0);

    return {
      quizId: quiz.quizId,
      title: quiz.title,
      moduleTitle: quiz.moduleTitle,
      lessonTitle: quiz.lessonTitle,
      passingScorePercent: Math.round(quiz.passingScore * 100),
      learnerCount,
      passedCount,
      passRatePercent:
        learnerCount === 0
          ? null
          : Math.round((passedCount / learnerCount) * 100),
      averageBestScorePercent:
        learnerCount === 0
          ? null
          : Math.round(Number(row?.averageBestScore ?? 0) * 100),
    };
  });
}
