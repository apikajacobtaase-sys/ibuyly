
import { createHash } from "crypto";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { valid: false, error: "Please sign in to continue." },
        { status: 401 }
      );
    }

    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        accountStatus: true,
        sellerProfile: {
          select: { id: true },
        },
      },
    });

    if (
      !user ||
      !user.isActive ||
      user.accountStatus !== "ACTIVE"
    ) {
      return NextResponse.json(
        { valid: false, error: "Your account is unavailable." },
        { status: 403 }
      );
    }

    if (user.role !== "CUSTOMER") {
      return NextResponse.json(
        {
          valid: false,
          error: "Only existing customer accounts can use seller invitations.",
        },
        { status: 403 }
      );
    }

    if (user.sellerProfile) {
      return NextResponse.json(
        { valid: false, error: "You already have a seller account." },
        { status: 409 }
      );
    }

    const params = new URL(req.url).searchParams;
    const token = params.get("token");

    // Invitation IDs are never accepted as authorization.
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      return NextResponse.json(
        { valid: false, error: "A valid invitation token is required." },
        { status: 400 }
      );
    }

    const tokenHash = createHash("sha256")
      .update(token)
      .digest("hex");

    const invitation = await db.sellerInvitation.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        email: true,
        expiresAt: true,
        redeemedAt: true,
        revokedAt: true,
        applicationId: true,
      },
    });

    if (
      !invitation ||
      invitation.email.toLowerCase().trim() !==
        user.email.toLowerCase().trim() ||
      invitation.redeemedAt ||
      invitation.revokedAt ||
      invitation.applicationId ||
      invitation.expiresAt <= new Date()
    ) {
      return NextResponse.json(
        {
          valid: false,
          error:
            "This invitation is invalid, expired, revoked, already used, or belongs to another email address.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        valid: true,
        message:
          "Your invitation is valid. You can proceed with your application.",
        expiresAt: invitation.expiresAt,
      },
      {
        headers: {
          "Cache-Control": "no-store, private",
        },
      }
    );
  } catch (error) {
    console.error("Seller invitation validation error:", error);

    return NextResponse.json(
      {
        valid: false,
        error: "Unable to validate your invitation.",
      },
      { status: 500 }
    );
  }
}