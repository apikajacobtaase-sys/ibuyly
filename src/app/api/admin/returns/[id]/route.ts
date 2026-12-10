import { db } from "@/lib/db";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

type ReturnAction = "APPROVE" | "REJECT" | "RECEIVE";

const ACTION_MESSAGES: Record<ReturnAction, string> = {
  APPROVE: "Return request approved successfully.",
  REJECT: "Return request rejected successfully.",
  RECEIVE: "Returned item marked as received successfully.",
};

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id || session.user.role !== "SUPER_ADMIN") {
      return NextResponse.json(
        { error: "Unauthorized. Super Admin only." },
        { status: 403 }
      );
    }

    const { id } = await params;

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 }
      );
    }

    const data = body as Record<string, unknown>;
    const action = data.action;

    if (
      typeof action !== "string" ||
      !["APPROVE", "REJECT", "RECEIVE"].includes(action)
    ) {
      return NextResponse.json(
        { error: "Invalid return action." },
        { status: 400 }
      );
    }

    const validAction = action as ReturnAction;

    if (
      data.reviewNote !== undefined &&
      typeof data.reviewNote !== "string"
    ) {
      return NextResponse.json(
        { error: "Review note must be a string." },
        { status: 400 }
      );
    }

    const reviewNote =
      typeof data.reviewNote === "string"
        ? data.reviewNote.trim()
        : "";

    if (reviewNote.length > 1000) {
      return NextResponse.json(
        { error: "Review note cannot exceed 1000 characters." },
        { status: 400 }
      );
    }

    const initialReturn = await db.return.findUnique({
      where: { id },
      select: { orderId: true },
    });

    if (!initialReturn) {
      return NextResponse.json(
        { error: "Return request not found." },
        { status: 404 }
      );
    }

    const updatedReturn = await db.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM orders
        WHERE id = ${initialReturn.orderId}
        FOR UPDATE
      `;

      const returnRequest = await tx.return.findUnique({
        where: { id },
      });

      if (!returnRequest) {
        throw new Error("RETURN_NOT_FOUND");
      }

      if (returnRequest.orderId !== initialReturn.orderId) {
        throw new Error("RETURN_CHANGED");
      }

      const now = new Date();

      let updated;

      if (validAction === "APPROVE") {
        if (returnRequest.status !== "REQUESTED") {
          throw new Error("INVALID_APPROVAL_STATUS");
        }

        updated = await tx.return.update({
          where: { id },
          data: {
            status: "APPROVED",
            reviewedById: session.user.id,
            reviewedAt: now,
            ...(reviewNote ? { reviewNote } : {}),
          },
        });
      } else if (validAction === "REJECT") {
        if (returnRequest.status !== "REQUESTED") {
          throw new Error("INVALID_REJECTION_STATUS");
        }

        updated = await tx.return.update({
          where: { id },
          data: {
            status: "REJECTED",
            reviewedById: session.user.id,
            reviewedAt: now,
            ...(reviewNote ? { reviewNote } : {}),
          },
        });
      } else {
        if (returnRequest.status !== "APPROVED") {
          throw new Error("INVALID_RECEIVE_STATUS");
        }

        updated = await tx.return.update({
          where: { id },
          data: {
            status: "RECEIVED",
            receivedAt: now,
            ...(reviewNote ? { reviewNote } : {}),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: `RETURN_${validAction === "RECEIVE" ? "RECEIVED" : validAction === "APPROVE" ? "APPROVED" : "REJECTED"}`,
          resourceType: "Return",
          resourceId: id,
          metadata: {
            orderId: returnRequest.orderId,
            previousStatus: returnRequest.status,
            newStatus: updated.status,
            reviewNote: reviewNote || null,
          },
        },
      });

      return updated;
    });

    return NextResponse.json(
      {
        success: true,
        message: ACTION_MESSAGES[validAction],
        return: updatedReturn,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    const errors: Record<string, { message: string; status: number }> = {
      RETURN_NOT_FOUND: {
        message: "Return request not found.",
        status: 404,
      },
      RETURN_CHANGED: {
        message: "Return request changed. Please try again.",
        status: 409,
      },
      INVALID_APPROVAL_STATUS: {
        message: "Only requested returns can be approved.",
        status: 400,
      },
      INVALID_REJECTION_STATUS: {
        message: "Only requested returns can be rejected.",
        status: 400,
      },
      INVALID_RECEIVE_STATUS: {
        message: "Only approved returns can be marked as received.",
        status: 400,
      },
    };

    const key = error instanceof Error ? error.message : "";
    const known = errors[key];

    if (known) {
      return NextResponse.json(
        { error: known.message },
        { status: known.status }
      );
    }

    console.error("Return review error:", error);

    return NextResponse.json(
      { error: "Unable to update return request." },
      { status: 500 }
    );
  }
}