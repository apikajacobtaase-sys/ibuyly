 "use client";

import { useState, useEffect, Suspense } from "react";
import { signIn, useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useCartStore } from "@/store/cartStore";
import { Loader2, ShoppingBag } from "lucide-react";

function getSafeCallbackUrl(url: string | null): string {
  if (url?.startsWith("/") && !url.startsWith("//")) {
    return url;
  }

  return "/";
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status } = useSession();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const callbackUrl = getSafeCallbackUrl(
    searchParams.get("callbackUrl")
  );

  // Redirect users who already have an authenticated session.
  useEffect(() => {
    if (status === "authenticated" && !isLoading) {
      router.replace(callbackUrl);
    }
  }, [status, isLoading, callbackUrl, router]);

  async function mergeGuestCart() {
    const storageKey = "ibuy-cart-storage";

    try {
      const storedCart = localStorage.getItem(storageKey);

      if (!storedCart) {
        console.info("[iBUY Login] No guest cart found.");
        return;
      }

      const parsed = JSON.parse(storedCart);
      const guestItems = parsed?.state?.items;

      if (!Array.isArray(guestItems) || guestItems.length === 0) {
        console.info("[iBUY Login] Guest cart is empty.");
        return;
      }

      console.info(
        "[iBUY Login] Starting guest cart merge:",
        guestItems.length
      );

      // The API requires all three IDs.
      // Preserve the guest cart if any item is incomplete.
      const validItems = guestItems.every(
        (item: {
          productId?: string;
          variantId?: string;
          offerId?: string | null;
          quantity?: number;
        }) =>
          typeof item.productId === "string" &&
          typeof item.variantId === "string" &&
          typeof item.offerId === "string" &&
          Number.isInteger(item.quantity) &&
          Number(item.quantity) > 0
      );

      if (!validItems) {
        console.warn(
          "[iBUY Login] Some guest cart items have invalid data. Cart preserved."
        );
        return;
      }

      const controller = new AbortController();

      const timeout = setTimeout(() => {
        controller.abort();
      }, 5000);

      try {
        const response = await fetch("/api/cart/merge", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            guestCart: guestItems.map((item: {
              productId: string;
              variantId: string;
              offerId: string;
              quantity: number;
            }) => ({
              productId: item.productId,
              variantId: item.variantId,
              offerId: item.offerId,
              quantity: item.quantity,
            })),
          }),
          signal: controller.signal,
        });

        const result = await response.json().catch(() => null);

        console.info("[iBUY Login] Cart merge response:", {
          status: response.status,
          result,
        });

        if (!response.ok || result?.success !== true) {
          console.warn(
            "[iBUY Login] Cart merge unsuccessful. Guest cart preserved."
          );
          return;
        }

        if (Number(result.skippedCount) > 0) {
          console.warn(
            "[iBUY Login] Some items were skipped. Guest cart preserved.",
            result
          );
          return;
        }

        // Clear the guest cart only after a successful complete merge.
        useCartStore.getState().clearGuestCart();

        console.info("[iBUY Login] Guest cart merged successfully.");
      } finally {
        clearTimeout(timeout);
      }
    } catch (mergeError) {
      console.error(
        "[iBUY Login] Guest cart merge failed:",
        mergeError
      );

      // Cart merging must never prevent successful login navigation.
    }
  }

  async function handleSubmit(
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();

    if (isLoading) return;

    setIsLoading(true);
    setError("");

    console.info("[iBUY Login] Authentication started.");

    try {
      const result = await signIn("credentials", {
        email: email.trim(),
        password,
        redirect: false,
      });

      if (!result || result.error) {
        console.error(
          "[iBUY Login] Authentication failed:",
          result?.error
        );

        setError("Invalid email or password. Please try again.");
        setIsLoading(false);
        return;
      }

      console.info("[iBUY Login] Authentication successful.");

      // Give cart merging a limited opportunity to complete.
      await mergeGuestCart();

      console.info(
        "[iBUY Login] Navigating to:",
        callbackUrl
      );

      // Use a full browser navigation to avoid relying on
      // client-side router state after authentication.
      window.location.replace(callbackUrl);
    } catch (submitError) {
      console.error(
        "[iBUY Login] Login submission failed:",
        submitError
      );

      setError("An unexpected error occurred. Please try again.");
      setIsLoading(false);
    }
  }

  if (status === "loading" || status === "authenticated") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <Loader2 className="w-10 h-10 text-green-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-xl shadow-lg p-8 border border-gray-100">

        <div className="flex flex-col items-center mb-6">
          <div className="w-12 h-12 bg-green-600 rounded-xl flex items-center justify-center mb-3 shadow-sm">
            <ShoppingBag className="w-7 h-7 text-white" />
          </div>

          <h1 className="text-2xl font-bold text-gray-900">
            Welcome Back
          </h1>

          <p className="text-gray-500 text-sm">
            Sign in to your iBUY account
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 rounded-lg mb-4 text-sm bg-red-50 text-red-600 border border-red-100"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">

          <div>
            <label
              htmlFor="login-email"
              className="block text-sm font-medium text-gray-700 mb-1"
            >
              Email Address
            </label>

            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none transition-colors bg-gray-50 focus:bg-white text-gray-900"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-gray-700 mb-1"
            >
              Password
            </label>

            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="w-full px-4 py-3 border border-gray-200 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none transition-colors bg-gray-50 focus:bg-white text-gray-900"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full bg-ibuy-primary text-white py-3 px-4 rounded-lg font-semibold hover:bg-ibuy-primary-hover transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-sm"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                Signing In...
              </>
            ) : (
              "Sign In"
            )}
          </button>

        </form>

        <div className="mt-6 text-center space-y-2">

          <p className="text-sm text-gray-600">
            Don&apos;t have an account?{" "}
            <Link
              href={`/register?callbackUrl=${encodeURIComponent(callbackUrl)}`}
              className="text-ibuy-primary font-semibold hover:underline"
            >
              Create account
            </Link>
          </p>

          <Link
            href="/forgot-password"
            className="text-sm text-ibuy-primary font-medium hover:underline block"
          >
            Forgot Password?
          </Link>

        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-white">
          <Loader2 className="w-10 h-10 text-green-600 animate-spin" />
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}