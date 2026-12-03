ALTER TABLE "users" ADD COLUMN "additional_roles" "UserRole"[] NOT NULL DEFAULT ARRAY[]::"UserRole"[];
