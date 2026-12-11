// src/app/api/seller/stores/route.ts
import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  authorizeSeller,
  authorizeSellerOwner,
  ACTIVE_STORE_COOKIE,
} from "@/lib/seller-auth";

const createStoreSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000).optional(),
  logoUrl: z.string().trim().url().optional().or(z.literal("")),
});

function createStoreSlug(name: string, sellerId: string) {
  const slugBase =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "store";

  return `${slugBase}-${sellerId.toLowerCase()}`;
}

export async function GET() {
  try {
    const ownerAccess = await authorizeSellerOwner();

    const access = ownerAccess.authorized
      ? ownerAccess
      : await authorizeSeller();

    if (!access.authorized) {
      return access.response;
    }

    const userId = access.userId;

    const stores = await db.store.findMany({
      where: {
        isActive: true,
        approvalStatus: "APPROVED",
        seller: {
          isActive: true,
          verificationStatus: "VERIFIED",
        },
        OR: [
          { seller: { userId } },
          {
            memberships: {
              some: { userId, isActive: true },
            },
          },
          {
            seller: {
              memberships: {
                some: { userId, isActive: true },
              },
            },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        logoUrl: true,
        sellerId: true,
        createdAt: true,
        approvalStatus: true,
        seller: {
          select: {
            userId: true,
            businessType: true,
            verificationStatus: true,
            memberships: {
              where: { userId, isActive: true },
              select: {
                role: true,
                canManageProducts: true,
                canManageInventory: true,
                canManageOrders: true,
                canViewFinances: true,
                canManageReviews: true,
                canManageSettings: true,
              },
            },
          },
        },
        memberships: {
          where: { userId, isActive: true },
          select: {
            role: true,
            canManageProducts: true,
            canManageInventory: true,
            canManageOrders: true,
            canViewFinances: true,
            canManageReviews: true,
            canManageSettings: true,
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    const result = stores.map((store) => {
      const isOwner = store.seller.userId === userId;
      const membership =
        store.memberships[0] ?? store.seller.memberships[0];

      return {
        id: store.id,
        name: store.name,
        businessType: store.seller.businessType,
        logoUrl: store.logoUrl,
        sellerId: store.sellerId,
        verificationStatus: store.seller.verificationStatus,
        approvalStatus: store.approvalStatus,
        accessRole: isOwner ? "OWNER" : membership?.role ?? "STAFF",
        isOwner,
        permissions: {
          canManageProducts: isOwner || !!membership?.canManageProducts,
          canManageInventory: isOwner || !!membership?.canManageInventory,
          canManageOrders: isOwner || !!membership?.canManageOrders,
          canViewFinances: isOwner || !!membership?.canViewFinances,
          canManageReviews: isOwner || !!membership?.canManageReviews,
          canManageSettings: isOwner || !!membership?.canManageSettings,
        },
      };
    });

    const cookieStore = await cookies();
    const selectedCookie = cookieStore.get(ACTIVE_STORE_COOKIE)?.value;

    const selectedStoreId =
      selectedCookie && result.some((store) => store.id === selectedCookie)
        ? selectedCookie
        : !selectedCookie && result.length === 1
          ? result[0].id
          : null;

    return NextResponse.json({
      stores: result,
      count: result.length,
      selectedStoreId,
    });
  } catch (error) {
    console.error("Fetch seller stores error:", error);

    return NextResponse.json(
      { error: "Failed to fetch seller stores" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const access = await authorizeSellerOwner();

    if (!access.authorized) {
      return access.response;
    }

    const parsed = createStoreSchema.safeParse(await req.json());

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid store details.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const { name, description, logoUrl } = parsed.data;

    const slug = createStoreSlug(name, access.sellerId);

    const existingStore = await db.store.findUnique({
      where: { slug },
      select: { id: true },
    });

    if (existingStore) {
      return NextResponse.json(
        { error: "A store with this name already exists for this seller." },
        { status: 409 }
      );
    }

    const store = await db.store.create({
      data: {
        sellerId: access.sellerId,
        name,
        slug,
        description: description || null,
        logoUrl: logoUrl || null,
        approvalStatus: "PENDING_REVIEW",
        isActive: false,
        submittedAt: new Date(),
      },
      select: {
        id: true,
        sellerId: true,
        name: true,
        slug: true,
        description: true,
        logoUrl: true,
        approvalStatus: true,
        isActive: true,
        submittedAt: true,
        createdAt: true,
      },
    });

    return NextResponse.json(
      {
        message:
          "Store application submitted successfully. It will become active after approval.",
        store,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Create seller store error:", error);

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "A store with this name already exists." },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: "Failed to create store." },
      { status: 500 }
    );
  }
}