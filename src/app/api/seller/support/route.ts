 import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { authorizeSeller } from "@/lib/seller-auth";

const CreateTicketSchema = z.object({
  subject: z.string().trim().min(5).max(150),
  message: z.string().trim().min(10).max(5000),
  category: z.enum([
    "GENERAL",
    "ORDER",
    "PAYMENT",
    "TECHNICAL",
    "OTHER",
  ]),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
});

// GET: Return only tickets created by the authenticated seller user.
export async function GET() {
  try {
    const access = await authorizeSeller();

    if (!access.authorized) {
      return access.response;
    }

    const tickets = await db.supportTicket.findMany({
      where: {
        userId: access.userId,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return NextResponse.json({ tickets });
  } catch (error) {
    console.error("Seller support GET error:", error);

    return NextResponse.json(
      { error: "Failed to retrieve support tickets." },
      { status: 500 }
    );
  }
}

// POST: Create a support ticket for the authenticated seller user.
export async function POST(req: Request) {
  try {
    const access = await authorizeSeller();

    if (!access.authorized) {
      return access.response;
    }

    const body = await req.json();
    const validation = CreateTicketSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          error: "Invalid support ticket details.",
          details: validation.error.flatten(),
        },
        { status: 400 }
      );
    }

    const ticket = await db.supportTicket.create({
      data: {
        userId: access.userId,
        subject: validation.data.subject,
        message: validation.data.message,
        category: validation.data.category,
        priority: validation.data.priority,
      },
    });

    return NextResponse.json(
      {
        success: true,
        ticket,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Seller support POST error:", error);

    return NextResponse.json(
      { error: "Failed to create support ticket." },
      { status: 500 }
    );
  }
}