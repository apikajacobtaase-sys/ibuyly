 // src/app/api/user/orders/[id]/route.ts
import { db } from "@/lib/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { NextResponse } from "next/server";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const order = await db.order.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
      include: {
        shippingAddress: {
          select: {
            recipientName: true,
            phone: true,
            alternativePhone: true,
            country: {
              select: {
                id: true,
                name: true,
              },
            },
            region: {
              select: {
                id: true,
                name: true,
              },
            },
            district: {
              select: {
                id: true,
                name: true,
              },
            },
            locality: {
              select: {
                id: true,
                name: true,
              },
            },
            neighbourhood: true,
            street: true,
            houseNumber: true,
            landmark: true,
            deliveryInstructions: true,
          },
        },
        items: {
          include: {
           offer: {
  include: {
    seller: {
      select: {
        businessName: true,
        id: true,
        isActive: true,
        verificationStatus: true,
      },
    },
    store: {
      select: {
        isActive: true,
        approvalStatus: true,
      },
    },
    flashDeals: {
      where: {
        isActive: true,
        startsAt: { lte: new Date() },
        endsAt: { gt: new Date() },
      },
      orderBy: { endsAt: "asc" },
      take: 1,
    },
  },
},
variant: {
  select: {
    sku: true,
    isActive: true,
    product: {
      select: {
        id: true,
        slug: true,
        status: true,
        images: {
          where: { isPrimary: true },
          take: 1,
          select: { url: true },
        },
      },
    },
  },
},
          },
        },
      },
    });

    if (!order) {
      return NextResponse.json(
        { error: "Order not found" },
        { status: 404 }
      );
    }

    // Prefer the immutable order snapshot over the mutable saved address.
    const savedAddress = order.shippingAddress;

    const deliveryRecipient =
      order.deliveryRecipient ?? savedAddress?.recipientName ?? null;

    const deliveryPhone =
      order.deliveryPhone ?? savedAddress?.phone ?? null;

    const deliveryRegion =
      order.deliveryRegion ?? savedAddress?.region.name ?? null;

    const deliveryDistrict =
      order.deliveryDistrict ?? savedAddress?.district.name ?? null;

    const deliveryLocality =
      order.deliveryLocality ?? savedAddress?.locality.name ?? null;

    const deliveryLandmark =
      order.deliveryLandmark ?? savedAddress?.landmark ?? null;

    const deliveryStreet =
      order.deliveryStreet ?? savedAddress?.street ?? null;

    const shippingAddress = savedAddress
      ? {
          ...savedAddress,
          recipientName: deliveryRecipient,
          phone: deliveryPhone,
          region: {
            ...savedAddress.region,
            name: deliveryRegion,
          },
          district: {
            ...savedAddress.district,
            name: deliveryDistrict,
          },
          locality: {
            ...savedAddress.locality,
            name: deliveryLocality,
          },
          landmark: deliveryLandmark,
          street: deliveryStreet,
        }
      : {
          recipientName: deliveryRecipient,
          phone: deliveryPhone,
          alternativePhone: null,
          country: null,
          region: deliveryRegion ? { name: deliveryRegion } : null,
          district: deliveryDistrict ? { name: deliveryDistrict } : null,
          locality: deliveryLocality ? { name: deliveryLocality } : null,
          neighbourhood: null,
          street: deliveryStreet,
          houseNumber: null,
          landmark: deliveryLandmark,
          deliveryInstructions: null,
        };

     const formattedItems = order.items.map((item) => {
  const offer = item.offer;
  const variant = item.variant;
  const product = variant?.product;
  const deal = offer?.flashDeals?.[0];

  const dealRemaining = deal
    ? deal.dealQuantity - deal.soldQuantity - deal.reservedQuantity
    : 0;

  const hasValidDeal =
    !!deal &&
    dealRemaining > 0 &&
    Number(deal.promotionalPrice) > 0 &&
    Number(deal.promotionalPrice) < Number(offer?.price);

  const currentPrice = hasValidDeal
    ? Number(deal!.promotionalPrice)
    : Number(offer?.price ?? 0);

  const currentStock = offer
    ? hasValidDeal
      ? Math.min(offer.stockQuantity, dealRemaining)
      : offer.stockQuantity
    : 0;

  const isReorderable =
    !!offer &&
    !!variant &&
    !!product &&
    offer.status === "ACTIVE" &&
    offer.store.isActive &&
    offer.store.approvalStatus === "APPROVED" &&
    offer.seller.isActive &&
    offer.seller.verificationStatus === "VERIFIED" &&
    variant.isActive &&
    product.status === "ACTIVE" &&
    currentStock > 0;

  return {
    id: item.id,
    title: item.title,
    slug: product?.slug || null,
    productId: product?.id || null,
    variantId: item.variantId,
    quantity: item.quantity,
    price: item.price.toNumber(),
    subtotal: item.price.toNumber() * item.quantity,
    status: item.status,
    trackingNumber: item.trackingNumber,
    trackingCarrier: item.trackingCarrier,
    shippedAt: item.shippedAt?.toISOString() || null,
    deliveredAt: item.deliveredAt?.toISOString() || null,
    imageUrl: product?.images?.[0]?.url || null,
    sku: variant?.sku || "N/A",
    sellerId: item.sellerId,
    sellerName: offer?.seller?.businessName || "Seller information unavailable",
    offerId: item.offerId,

    // Current availability for reordering.
    isReorderable,
    currentPrice,
    currentStock,
  };
});

    return NextResponse.json({
      order: {
        ...order,
        shippingAddress,
        items: formattedItems,
        totalAmount: order.totalAmount.toNumber(),
        deliveryFee: order.deliveryFee.toNumber(),
        subtotal: formattedItems.reduce(
          (sum, item) => sum + item.subtotal,
          0
        ),
      },
    });
  } catch (error) {
    console.error("Failed to fetch order:", error);

    return NextResponse.json(
      { error: "Failed to fetch order" },
      { status: 500 }
    );
  }
}