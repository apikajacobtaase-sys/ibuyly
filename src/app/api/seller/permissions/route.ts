 // src/app/api/seller/permissions/route.ts
import { NextResponse } from "next/server";
import { authorizeSeller } from "@/lib/seller-auth";

export async function GET() {
  try {
    const access = await authorizeSeller();

    if (!access.authorized) {
      // Multiple stores require a selection, not an authorization error.
      if (access.response.status === 409) {
        return NextResponse.json({
          permissions: null,
          requiresStoreSelection: true,
        });
      }

      return access.response;
    }

    return NextResponse.json({
      sellerId: access.sellerId,
      storeId: access.storeId,
      permissions: {
        ...access.permissions,
        isOwner: access.isOwner,
      },
    });
  } catch (error) {
    console.error("Fetch seller permissions error:", error);

    return NextResponse.json(
      { error: "Failed to fetch permissions" },
      { status: 500 }
    );
  }
}