import { db } from "@/lib/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { NextResponse } from "next/server";

type RouteContext = {
  params: Promise<{ slug: string }>;
};

const eligibleProductWhere = {
  status: "ACTIVE" as const,
  variants: {
    some: {
      isActive: true,
      sellerOffers: {
        some: {
          status: "ACTIVE" as const,
          stockQuantity: { gt: 0 },
          store: {
            isActive: true,
            approvalStatus: "APPROVED" as const,
            seller: {
              isActive: true,
              verificationStatus: "VERIFIED" as const,
            },
          },
        },
      },
    },
  },
};

export async function GET(
  req: Request,
  { params }: RouteContext
) {
  try {
    const { slug } = await params;

    if (!slug) {
      return NextResponse.json(
        { error: "Slug is required" },
        { status: 400 }
      );
    }

    const product = await db.product.findFirst({
      where: {
        slug,
        ...eligibleProductWhere,
      },
      include: {
        reviews: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
                avatarUrl: true,
              },
            },
          },
          orderBy: {
            createdAt: "desc",
          },
        },
      },
    });

    if (!product) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    const reviewList = product.reviews || [];

    const totalRating = reviewList.reduce(
      (acc, rev) => acc + rev.rating,
      0
    );

    const avgRating =
      reviewList.length > 0
        ? totalRating / reviewList.length
        : 0;

    return NextResponse.json({
      reviews: reviewList,
      avgRating: Number(avgRating.toFixed(1)),
      totalReviews: reviewList.length,
    });
  } catch (error) {
    console.error("GET Reviews Error:", error);

    return NextResponse.json(
      {
        error: "Failed to fetch reviews",
        details:
          error instanceof Error
            ? error.message
            : "Unknown error",
      },
      { status: 500 }
    );
  }
}

export async function POST(
  req: Request,
  { params }: RouteContext
) {
  try {
    const { slug } = await params;

    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const body = await req.json();

    const rating = Number(body.rating);
    const title =
      typeof body.title === "string"
        ? body.title.trim()
        : null;
    const comment =
      typeof body.comment === "string"
        ? body.comment.trim()
        : null;
    const orderId =
      typeof body.orderId === "string"
        ? body.orderId
        : null;

    if (
      !Number.isInteger(rating) ||
      rating < 1 ||
      rating > 5
    ) {
      return NextResponse.json(
        { error: "Invalid rating" },
        { status: 400 }
      );
    }

    const product = await db.product.findFirst({
      where: {
        slug,
        ...eligibleProductWhere,
      },
      select: {
        id: true,
      },
    });

    if (!product) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    let isVerified = false;

    if (orderId) {
      const order = await db.order.findFirst({
        where: {
          id: orderId,
          userId: session.user.id,
        },
        include: {
          items: {
            include: {
              variant: true,
            },
          },
        },
      });

      isVerified =
        order?.items.some(
          (item) =>
            item.variant.productId === product.id
        ) ?? false;
    }

    const review = await db.review.upsert({
      where: {
        userId_productId: {
          userId: session.user.id,
          productId: product.id,
        },
      },
      update: {
        rating,
        title: title || null,
        comment: comment || null,
        orderId,
        isVerified,
        updatedAt: new Date(),
      },
      create: {
        userId: session.user.id,
        productId: product.id,
        rating,
        title: title || null,
        comment: comment || null,
        orderId,
        isVerified,
      },
    });

    return NextResponse.json({
      success: true,
      review,
    });
  } catch (error) {
    console.error("Review submission error:", error);

    return NextResponse.json(
      { error: "Failed to submit review" },
      { status: 500 }
    );
  }
}