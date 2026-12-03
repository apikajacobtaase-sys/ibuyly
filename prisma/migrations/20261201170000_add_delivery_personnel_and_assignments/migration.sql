-- Add delivery personnel role
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'DELIVERY_PERSONNEL';

-- Create delivery personnel status enum
CREATE TYPE "DeliveryPersonnelStatus" AS ENUM (
    'PENDING_VERIFICATION',
    'ACTIVE',
    'SUSPENDED',
    'INACTIVE'
);

-- Create delivery assignment status enum
CREATE TYPE "DeliveryAssignmentStatus" AS ENUM (
    'ACTIVE',
    'REASSIGNED',
    'COMPLETED',
    'CANCELLED'
);

-- Create delivery personnel profiles
CREATE TABLE "delivery_personnel_profiles" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" "DeliveryPersonnelStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "vehicle_type" TEXT,
    "vehicle_registration" TEXT,
    "service_regions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "verified_at" TIMESTAMP(3),
    "verified_by_id" TEXT,
    "suspended_at" TIMESTAMP(3),
    "suspension_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_personnel_profiles_pkey" PRIMARY KEY ("id")
);

-- Create delivery assignments
CREATE TABLE "delivery_assignments" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "delivery_personnel_user_id" TEXT NOT NULL,
    "assigned_by_id" TEXT NOT NULL,
    "status" "DeliveryAssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_assignments_pkey" PRIMARY KEY ("id")
);

-- Create indexes
CREATE UNIQUE INDEX "delivery_personnel_profiles_user_id_key"
ON "delivery_personnel_profiles"("user_id");

CREATE INDEX "delivery_personnel_profiles_status_idx"
ON "delivery_personnel_profiles"("status");

CREATE INDEX "delivery_assignments_order_id_idx"
ON "delivery_assignments"("order_id");

CREATE INDEX "delivery_assignments_delivery_personnel_user_id_status_idx"
ON "delivery_assignments"("delivery_personnel_user_id", "status");

CREATE INDEX "delivery_assignments_assigned_by_id_idx"
ON "delivery_assignments"("assigned_by_id");

-- Enforce one active delivery assignment per order
CREATE UNIQUE INDEX "delivery_assignments_one_active_per_order"
ON "delivery_assignments"("order_id")
WHERE "status" = 'ACTIVE';

-- Create foreign keys
ALTER TABLE "delivery_personnel_profiles"
ADD CONSTRAINT "delivery_personnel_profiles_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "delivery_assignments"
ADD CONSTRAINT "delivery_assignments_order_id_fkey"
FOREIGN KEY ("order_id") REFERENCES "orders"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "delivery_assignments"
ADD CONSTRAINT "delivery_assignments_delivery_personnel_user_id_fkey"
FOREIGN KEY ("delivery_personnel_user_id") REFERENCES "users"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;