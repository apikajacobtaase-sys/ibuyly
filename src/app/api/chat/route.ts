 import { db } from "@/lib/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { NextResponse } from "next/server";
import { pusherServer } from "@/lib/pusher";

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    const userId = session?.user?.id;

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await db.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true, accountStatus: true },
    });

    if (!user || !user.isActive || user.accountStatus !== "ACTIVE") {
      return NextResponse.json({ error: "Account is inactive" }, { status: 403 });
    }

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const data = body as Record<string, unknown>;
    const content = typeof data.content === "string" ? data.content.trim() : "";

    if (!content || content.length > 2000) {
      return NextResponse.json(
        { error: "Message must contain between 1 and 2000 characters" },
        { status: 400 }
      );
    }

    let conversation;

    if (typeof data.conversationId === "string" && data.conversationId.trim()) {
      if (
        data.receiverId !== undefined ||
        data.productId !== undefined ||
        data.offerId !== undefined
      ) {
        return NextResponse.json(
          { error: "Invalid conversation request" },
          { status: 400 }
        );
      }

      conversation = await db.conversation.findFirst({
        where: {
          id: data.conversationId.trim(),
          OR: [{ buyerId: userId }, { sellerId: userId }],
        },
        select: { id: true },
      });

      if (!conversation) {
        return NextResponse.json(
          { error: "Conversation not found" },
          { status: 404 }
        );
      }
    } else {
      const offerId =
        typeof data.offerId === "string" ? data.offerId.trim() : "";

      if (!offerId || offerId.length > 191) {
        return NextResponse.json(
          { error: "A valid store offer is required" },
          { status: 400 }
        );
      }

      const offer = await db.sellerOffer.findFirst({
        where: {
          id: offerId,
          status: "ACTIVE",
          stockQuantity: { gt: 0 },
          store: {
            is: { isActive: true },
          },
          seller: {
            is: {
              isActive: true,
              verificationStatus: "VERIFIED",
              user: {
                isActive: true,
                accountStatus: "ACTIVE",
              },
            },
          },
          variant: {
            is: {
              isActive: true,
              product: {
                is: { status: "ACTIVE" },
              },
            },
          },
        },
        select: {
          id: true,
          storeId: true,
          seller: {
            select: { userId: true },
          },
          variant: {
            select: { productId: true },
          },
        },
      });

      if (!offer) {
        return NextResponse.json(
          { error: "This store offer is unavailable" },
          { status: 404 }
        );
      }

      const sellerUserId = offer.seller.userId;
      const productId = offer.variant.productId;

      if (sellerUserId === userId) {
        return NextResponse.json(
          { error: "You cannot start a conversation with your own store" },
          { status: 400 }
        );
      }

      conversation = await db.conversation.findFirst({
        where: {
          buyerId: userId,
          sellerId: sellerUserId,
          productId,
          storeId: offer.storeId,
        },
        select: { id: true },
      });

      if (!conversation) {
        conversation = await db.conversation.create({
          data: {
            buyerId: userId,
            sellerId: sellerUserId,
            productId,
            storeId: offer.storeId,
          },
          select: { id: true },
        });
      }
    }

    const message = await db.message.create({
      data: {
        conversationId: conversation.id,
        senderId: userId,
        content,
      },
      include: {
        sender: {
          select: { firstName: true, lastName: true },
        },
      },
    });

    try {
      await pusherServer.trigger(
        `private-chat-${conversation.id}`,
        "new-message",
        message
      );
    } catch (pusherError) {
      console.error("Chat message saved, but Pusher delivery failed:", pusherError);
    }

    return NextResponse.json({
      success: true,
      conversationId: conversation.id,
      message,
    });
  } catch (error) {
    console.error("Chat error:", error);
    return NextResponse.json(
      { error: "Failed to send message" },
      { status: 500 }
    );
  }
}