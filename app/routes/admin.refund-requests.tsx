import { useEffect } from "react";
import { data, isRouteErrorResponse, Link, useFetcher } from "react-router";
import { toast } from "sonner";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { AlertTriangle, Check, RotateCcw, X } from "lucide-react";
import type { Route } from "./+types/admin.refund-requests";
import { db } from "~/db";
import { RefundRequestStatus, UserRole, users } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { parseFormData } from "~/lib/validation";
import { formatPrice } from "~/lib/utils";
import {
  approveRefundRequest,
  declineRefundRequest,
  listRefundRequests,
  RefundRequestError,
} from "~/lib/refund-requests.server";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";

const refundDecisionSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("approve"),
    refundRequestId: z.coerce.number().int().positive(),
  }),
  z.object({
    intent: z.literal("decline"),
    refundRequestId: z.coerce.number().int().positive(),
  }),
]);

async function requireAdmin(request: Request) {
  const currentUserId = await getCurrentUserId(request);
  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to review refund requests.", {
      status: 401,
    });
  }

  const currentUser = db
    .select()
    .from(users)
    .where(eq(users.id, currentUserId))
    .get();

  if (!currentUser || currentUser.role !== UserRole.Admin) {
    throw data("Only admins can access this page.", { status: 403 });
  }

  return currentUser;
}

export function meta() {
  return [
    { title: "Refund Requests — Cadence" },
    { name: "description", content: "Review and resolve student refund requests" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const requests = listRefundRequests();
  return { requests };
}

export async function action({ request }: Route.ActionArgs) {
  const admin = await requireAdmin(request);
  const formData = await request.formData();
  const parsed = parseFormData(formData, refundDecisionSchema);

  if (!parsed.success) {
    throw data(
      Object.values(parsed.errors)[0] ?? "Invalid refund request action.",
      { status: 400 }
    );
  }

  try {
    if (parsed.data.intent === "approve") {
      approveRefundRequest({
        refundRequestId: parsed.data.refundRequestId,
        reviewerId: admin.id,
      });
      return { ok: true, decision: "approved" as const };
    }

    declineRefundRequest({
      refundRequestId: parsed.data.refundRequestId,
      reviewerId: admin.id,
    });
    return { ok: true, decision: "declined" as const };
  } catch (error) {
    if (error instanceof RefundRequestError) {
      throw data(error.message, { status: error.status });
    }
    throw error;
  }
}

type RefundRequestRow = ReturnType<typeof listRefundRequests>[number];

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function StatusBadge({ status }: { status: RefundRequestStatus }) {
  switch (status) {
    case RefundRequestStatus.Open:
      return (
        <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
          Open
        </span>
      );
    case RefundRequestStatus.Approved:
      return (
        <span className="inline-flex items-center rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/30 dark:text-green-400">
          Approved
        </span>
      );
    case RefundRequestStatus.Declined:
      return (
        <span className="inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-400">
          Declined
        </span>
      );
  }
}

function OpenRefundRequestCard({
  request,
  isSubmitting,
  onDecision,
}: {
  request: RefundRequestRow;
  isSubmitting: boolean;
  onDecision: (intent: "approve" | "decline", refundRequestId: number) => void;
}) {
  return (
    <div className="flex flex-col justify-between gap-4 border-b border-border p-4 last:border-0 md:flex-row md:items-start">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{request.studentName}</span>
          <span className="text-sm text-muted-foreground">
            ({request.studentEmail})
          </span>
          <StatusBadge status={request.status} />
        </div>
        <div className="text-sm text-muted-foreground">
          <Link
            to={`/courses/${request.courseSlug}`}
            className="font-medium text-foreground hover:underline"
          >
            {request.courseTitle}
          </Link>
          <span> · {formatPrice(request.amountPaid)}</span>
          <span> · Raised {formatDate(request.requestedAt)}</span>
        </div>
        <p className="text-sm">{request.reason}</p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={isSubmitting}
          onClick={() => onDecision("approve", request.id)}
        >
          <Check className="mr-1.5 size-3.5" />
          Approve
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isSubmitting}
          onClick={() => onDecision("decline", request.id)}
        >
          <X className="mr-1.5 size-3.5" />
          Decline
        </Button>
      </div>
    </div>
  );
}

export function HydrateFallback() {
  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <div className="mb-8">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="mt-2 h-5 w-80" />
      </div>
      <Card>
        <CardContent className="space-y-4 p-6">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export default function AdminRefundRequests({
  loaderData,
}: Route.ComponentProps) {
  const { requests } = loaderData;
  const fetcher = useFetcher<{ ok: true; decision: "approved" | "declined" }>();
  const isSubmitting = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      toast.success(
        fetcher.data.decision === "approved"
          ? "Refund Request approved. Student access has ended."
          : "Refund Request declined."
      );
    }
  }, [fetcher.state, fetcher.data]);

  function handleDecision(
    intent: "approve" | "decline",
    refundRequestId: number
  ) {
    fetcher.submit(
      { intent, refundRequestId: String(refundRequestId) },
      { method: "post" }
    );
  }

  const openRequests = requests.filter(
    (r) => r.status === RefundRequestStatus.Open
  );
  const resolvedRequests = requests.filter(
    (r) => r.status !== RefundRequestStatus.Open
  );

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Refund Requests</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Refund Requests</h1>
        <p className="mt-1 text-muted-foreground">
          Review Open Refund Requests from Students. Approving ends course
          access immediately and retains learning progress.
        </p>
      </div>

      <Card className="mb-8">
        <CardHeader>
          <div className="flex items-center gap-2">
            <RotateCcw className="size-4 text-muted-foreground" />
            <h2 className="text-lg font-semibold">
              Open Refund Requests ({openRequests.length})
            </h2>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {openRequests.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              No Open Refund Requests waiting for review.
            </div>
          ) : (
            <div>
              {openRequests.map((request) => (
                <OpenRefundRequestCard
                  key={request.id}
                  request={request}
                  isSubmitting={isSubmitting}
                  onDecision={handleDecision}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">
            Resolved Refund Requests ({resolvedRequests.length})
          </h2>
        </CardHeader>
        <CardContent className="p-0">
          {resolvedRequests.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">
              No resolved Refund Requests yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Student
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Course
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Refund Amount
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Status
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Reviewed By
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      Resolved
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {resolvedRequests.map((request) => (
                    <tr
                      key={request.id}
                      className="border-b border-border last:border-0"
                    >
                      <td className="px-4 py-3">
                        <div className="text-sm font-medium">
                          {request.studentName}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {request.studentEmail}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm">
                        <Link
                          to={`/courses/${request.courseSlug}`}
                          className="hover:underline"
                        >
                          {request.courseTitle}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground">
                        {request.amountRefunded !== null
                          ? formatPrice(request.amountRefunded)
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={request.status} />
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground">
                        {request.reviewerName ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground">
                        {request.resolvedAt
                          ? formatDate(request.resolvedAt)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading refund requests.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === 403) {
      title = "Access denied";
      message =
        typeof error.data === "string"
          ? error.data
          : "Only admins can access this page.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
