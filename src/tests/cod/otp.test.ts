 import { describe, expect, it } from "vitest";
import {
  generateOtp,
  hashOtp,
  verifyOtpHash,
} from "@/lib/cod/otp";

describe("COD OTP security", () => {
  it("generates a six-digit OTP", () => {
    const otp = generateOtp();

    expect(otp).toMatch(/^\d{6}$/);
  });

  it("generates different OTPs", () => {
    expect(generateOtp()).not.toBe(generateOtp());
  });

  it("hashes an OTP without storing plaintext", () => {
    const otp = generateOtp();
    const hash = hashOtp(otp);

    expect(hash).not.toContain(otp);
    expect(hash).toContain(":");
  });

  it("successfully verifies a correct OTP", () => {
    const otp = generateOtp();
    const hash = hashOtp(otp);

    expect(verifyOtpHash(otp, hash)).toBe(true);
  });

  it("rejects an incorrect OTP", () => {
    const hash = hashOtp("123456");

    expect(verifyOtpHash("654321", hash)).toBe(false);
  });

  it("rejects malformed OTPs", () => {
    const hash = hashOtp("123456");

    expect(verifyOtpHash("12345", hash)).toBe(false);
    expect(verifyOtpHash("abcdef", hash)).toBe(false);
  });

  it("rejects invalid hashes", () => {
    expect(verifyOtpHash("123456", "invalid-hash")).toBe(false);
  });

  it("uses a different salt for each hash", () => {
    const first = hashOtp("123456");
    const second = hashOtp("123456");

    expect(first).not.toBe(second);
    expect(verifyOtpHash("123456", first)).toBe(true);
    expect(verifyOtpHash("123456", second)).toBe(true);
  });
});