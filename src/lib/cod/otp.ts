 import {
  randomInt,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const OTP_LENGTH = 6;
const HASH_LENGTH = 64;

export const OTP_EXPIRY_MINUTES = 5;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_RESENDS = 3;

const generateSalt = () => randomBytes(16).toString("hex");

export function generateOtp(): string {
  return randomInt(0, 1_000_000)
    .toString()
    .padStart(OTP_LENGTH, "0");
}

export function hashOtp(code: string): string {
  if (!/^\d{6}$/.test(code)) {
    throw new Error("OTP must contain exactly six digits.");
  }

  const salt = generateSalt();
  const hash = scryptSync(code, salt, HASH_LENGTH).toString("hex");

  return `${salt}:${hash}`;
}

export function verifyOtpHash(
  code: string,
  storedHash: string,
): boolean {
  if (!/^\d{6}$/.test(code)) {
    return false;
  }

  const [salt, originalHash] = storedHash.split(":");

  if (!salt || !originalHash || !/^[a-f0-9]{128}$/i.test(originalHash)) {
    return false;
  }

  try {
    const calculatedHash = scryptSync(
      code,
      salt,
      HASH_LENGTH,
    );

    const expectedHash = Buffer.from(originalHash, "hex");

    return (
      calculatedHash.length === expectedHash.length &&
      timingSafeEqual(calculatedHash, expectedHash)
    );
  } catch {
    return false;
  }
}