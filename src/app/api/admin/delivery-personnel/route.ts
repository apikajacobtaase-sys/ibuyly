 import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin";
import { logAudit } from "@/lib/audit";
import { DeliveryPersonnelStatus, Prisma } from "@prisma/client";

const onboardingSchema = z.object({
  firstName: z.string().trim().min(2).max(60),
  lastName: z.string().trim().min(2).max(60),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(7).max(20),
  vehicleType: z.string().trim().max(50).optional(),
  vehicleRegistration: z.string().trim().max(30).optional(),
  serviceRegions: z
    .array(z.string().trim().min(2).max(100))
    .max(30)
    .default([]),
});

export async function POST(req: NextRequest) {
  const { user: admin, error } = await requireAdmin();

  if (error || !admin) {
    return error ?? NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsed = onboardingSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid onboarding information.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const email = data.email.toLowerCase();
    const phone = data.phone.trim();

    // Find an existing account using either identifier.
    const existingUser = await db.user.findFirst({
      where: {
        OR: [{ email }, { phone }],
      },
      select: {
        id: true,
        email: true,
        phone: true,
        role: true,
        additionalRoles: true,
        firstName: true,
        lastName: true,
        deliveryPersonnelProfile: {
          select: { id: true },
        },
      },
    });

    // Existing account: preserve customer identity and credentials.
    if (existingUser) {
      // Both identifiers must belong to the same existing account.
      if (
        existingUser.email.toLowerCase() !== email ||
        existingUser.phone !== phone
      ) {
        return NextResponse.json(
          {
            error:
              "The email and phone number must both match the same existing account.",
          },
          { status: 409 }
        );
      }

      // Only existing customer accounts can use this onboarding path.
      if (existingUser.role !== "CUSTOMER") {
        return NextResponse.json(
          {
            error:
              "This account type cannot be converted through customer delivery onboarding.",
          },
          { status: 409 }
        );
      }

      if (existingUser.deliveryPersonnelProfile) {
        return NextResponse.json(
          {
            error:
              "This account already has a delivery personnel profile.",
          },
          { status: 409 }
        );
      }

      const personnel = await db.$transaction(async (tx) => {
        const currentUser = await tx.user.findUnique({
          where: { id: existingUser.id },
          select: {
            role: true,
            additionalRoles: true,
            deliveryPersonnelProfile: {
              select: { id: true },
            },
          },
        });

        if (
          !currentUser ||
          currentUser.role !== "CUSTOMER" ||
          currentUser.deliveryPersonnelProfile
        ) {
          throw new Error("ACCOUNT_CHANGED_DURING_ONBOARDING");
        }

        const additionalRoles = Array.from(
          new Set([
            ...currentUser.additionalRoles,
            "DELIVERY_PERSONNEL" as const,
          ])
        );

        return tx.user.update({
          where: { id: existingUser.id },
          data: {
            additionalRoles,

            // Preserve the existing primary role, password,
            // account status and customer information.
            deliveryPersonnelProfile: {
              create: {
                status: "PENDING_VERIFICATION",
                vehicleType: data.vehicleType || null,
                vehicleRegistration:
                  data.vehicleRegistration || null,
                serviceRegions: data.serviceRegions,
              },
            },
          },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            role: true,
            additionalRoles: true,
            isActive: true,
            accountStatus: true,
            deliveryPersonnelProfile: {
              select: {
                id: true,
                status: true,
                vehicleType: true,
                vehicleRegistration: true,
                serviceRegions: true,
                createdAt: true,
              },
            },
          },
        });
      });

      await logAudit({
        userId: admin.id,
        action: "DELIVERY_PERSONNEL_APPLICATION_CREATED",
        resourceType: "User",
        resourceId: personnel.id,
        metadata: {
          email: personnel.email,
          phone: personnel.phone,
          profileId: personnel.deliveryPersonnelProfile?.id,
          status: "PENDING_VERIFICATION",
          existingCustomer: true,
          originalRole: "CUSTOMER",
        },
      });

      return NextResponse.json(
        {
          message:
            "Existing customer successfully registered for delivery personnel verification. Customer privileges remain unchanged.",
          personnel,
          existingCustomer: true,
        },
        { status: 201 }
      );
    }

    // New account: create delivery-only credentials.
    const temporaryPassword = randomBytes(24).toString("base64url");
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);

    const personnel = await db.$transaction(async (tx) => {
      return tx.user.create({
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          email,
          phone,
          passwordHash,
          role: "DELIVERY_PERSONNEL",
          isActive: false,
          accountStatus: "DISABLED",

          deliveryPersonnelProfile: {
            create: {
              status: "PENDING_VERIFICATION",
              vehicleType: data.vehicleType || null,
              vehicleRegistration:
                data.vehicleRegistration || null,
              serviceRegions: data.serviceRegions,
            },
          },
        },

        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          role: true,
          additionalRoles: true,
          isActive: true,
          deliveryPersonnelProfile: {
            select: {
              id: true,
              status: true,
              vehicleType: true,
              vehicleRegistration: true,
              serviceRegions: true,
              createdAt: true,
            },
          },
        },
      });
    });

    await logAudit({
      userId: admin.id,
      action: "DELIVERY_PERSONNEL_CREATED",
      resourceType: "User",
      resourceId: personnel.id,
      metadata: {
        email: personnel.email,
        phone: personnel.phone,
        profileId: personnel.deliveryPersonnelProfile?.id,
        status: "PENDING_VERIFICATION",
        existingCustomer: false,
      },
    });

    return NextResponse.json(
      {
        message:
          "Delivery personnel registered successfully. Verification is pending.",
        personnel,
        temporaryPassword,
        existingCustomer: false,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    const prismaError = err as { code?: string };

    if (
      err instanceof Error &&
      err.message === "ACCOUNT_CHANGED_DURING_ONBOARDING"
    ) {
      return NextResponse.json(
        {
          error:
            "The account changed during onboarding. Please refresh and try again.",
        },
        { status: 409 }
      );
    }

    if (prismaError.code === "P2002") {
      return NextResponse.json(
        {
          error: "Email or phone number is already registered.",
        },
        { status: 409 }
      );
    }

    console.error("Delivery personnel onboarding error:", err);

    return NextResponse.json(
      {
        error: "Unable to register delivery personnel.",
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const { user: admin, error } = await requireAdmin();

  if (error || !admin) {
    return error ?? NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);

    const page = Math.max(
      1,
      Number.parseInt(searchParams.get("page") || "1", 10) || 1
    );

    const limit = Math.min(
      100,
      Math.max(
        1,
        Number.parseInt(searchParams.get("limit") || "20", 10) || 20
      )
    );

    const status = searchParams.get("status");

    if (
      status &&
      status !== "ALL" &&
      !Object.values(DeliveryPersonnelStatus).includes(
        status as DeliveryPersonnelStatus
      )
    ) {
      return NextResponse.json(
        { error: "Invalid personnel status filter." },
        { status: 400 }
      );
    }

    const where: Prisma.UserWhereInput = {
      OR: [
        { role: "DELIVERY_PERSONNEL" },
        {
          additionalRoles: {
            has: "DELIVERY_PERSONNEL",
          },
        },
      ],
      deliveryPersonnelProfile:
        status && status !== "ALL"
          ? {
              is: {
                status: status as DeliveryPersonnelStatus,
              },
            }
          : {
              isNot: null,
            },
    };

    const [personnel, total] = await Promise.all([
      db.user.findMany({
        where,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          role: true,
          additionalRoles: true,
          isActive: true,
          accountStatus: true,
          createdAt: true,
          deliveryPersonnelProfile: {
            select: {
              id: true,
              status: true,
              vehicleType: true,
              vehicleRegistration: true,
              serviceRegions: true,
              verifiedAt: true,
              suspendedAt: true,
              suspensionReason: true,
              createdAt: true,
              updatedAt: true,
            },
          },
        },
        orderBy: {
          createdAt: "desc",
        },
        skip: (page - 1) * limit,
        take: limit,
      }),

      db.user.count({ where }),
    ]);

    return NextResponse.json({
      personnel,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("Delivery personnel listing error:", err);

    return NextResponse.json(
      { error: "Unable to retrieve delivery personnel." },
      { status: 500 }
    );
  }
}