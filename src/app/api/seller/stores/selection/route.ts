 // src/app/api/seller/stores/selection/route.ts
import { NextRequest, NextResponse } from "next/server";
import { authorizeStoreSelection, ACTIVE_STORE_COOKIE } from "@/lib/seller-auth";

const LEGACY_SELLER_COOKIE = "ibuy_active_seller_id";

export async function POST(request: NextRequest) {
  try {
    const body: unknown = await request.json().catch(() => null);

    if (
      !body ||
      typeof body !== "object" ||
      !("storeId" in body) ||
      typeof body.storeId !== "string" ||
      !body.storeId.trim() ||
      body.storeId.length > 191
    ) {
      return NextResponse.json(
        { error: "A valid store ID is required." },
        { status: 400 }
      );
    }

    const storeId = body.storeId.trim();
    const access = await authorizeStoreSelection(storeId);

    if (!access.authorized) {
      return access.response;
    }

    const response = NextResponse.json({
      success: true,
      selectedStore: {
        id: access.storeId,
        sellerId: access.sellerId,
      },
    });

    response.cookies.set(ACTIVE_STORE_COOKIE, access.storeId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });

    response.cookies.set(LEGACY_SELLER_COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });

    return response;
  } catch (error) {
    console.error("Select store error:", error);

    return NextResponse.json(
      { error: "Failed to select store." },
      { status: 500 }
    );
  }
}