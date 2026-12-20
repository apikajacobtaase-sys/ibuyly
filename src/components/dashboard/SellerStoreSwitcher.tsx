 "use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Store,
  ChevronDown,
  Loader2,
  Plus,
  X,
  Clock,
  CheckCircle2,
  Smartphone,
  ShieldCheck,
  Wallet,
  AlertCircle,
  Mail,
} from "lucide-react";

interface SellerStore {
  id: string;
  name: string;
  businessType: string | null;
  logoUrl: string | null;
  sellerId: string;
  accessRole: string;
  isOwner: boolean;
  permissions: {
    canManageProducts: boolean;
    canManageInventory: boolean;
    canManageOrders: boolean;
    canViewFinances: boolean;
    canManageReviews: boolean;
    canManageSettings: boolean;
  };
}

interface SettlementAccount {
  status: string;
  verifiedAt: string | null;
  recipientConfigured: boolean;
}

interface WorkspaceStore {
  id: string;
  name: string;
  approvalStatus: string;
  isActive: boolean;
  reviewNote?: string | null;
  submittedAt?: string | null;
  settlementAccount?: SettlementAccount | null;
  settlementVerificationPending?: boolean;
}

interface WorkspaceResponse {
  state: string;
  isOwner?: boolean;
  profile?: {
    id?: string;
    businessName?: string;
    verificationStatus?: string;
    isActive?: boolean;
  };
  stores?: WorkspaceStore[];
  error?: string;
}

interface StoresResponse {
  stores: SellerStore[];
  selectedStoreId: string | null;
  error?: string;
}

interface ApiResponse {
  success?: boolean;
  error?: string;
  message?: string;
  emailDestination?: string;
  store?: {
    id: string;
    name: string;
  };
}

type SettlementStep = "WALLET" | "OTP" | "RECIPIENT";

export default function SellerStoreSwitcher() {
  const [stores, setStores] = useState<SellerStore[]>([]);
  const [workspace, setWorkspace] =
    useState<WorkspaceResponse | null>(null);

  const [selectedStoreId, setSelectedStoreId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [storeName, setStoreName] = useState("");
  const [description, setDescription] = useState("");

  // Settlement onboarding state
  const [onboardingStoreId, setOnboardingStoreId] = useState("");
  const [settlementStep, setSettlementStep] =
    useState<SettlementStep>("WALLET");

  const [provider, setProvider] = useState<"MTN" | "TELECEL">("MTN");
  const [accountName, setAccountName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [storeEmail, setStoreEmail] = useState("");
  const [otp, setOtp] = useState("");

  async function loadWorkspace() {
    const workspaceResponse = await fetch(
      "/api/seller/workspace",
      { cache: "no-store" }
    );

    const workspaceData =
      (await workspaceResponse.json()) as WorkspaceResponse;

    if (!workspaceResponse.ok) {
      throw new Error(
        workspaceData.error || "Failed to load seller workspace."
      );
    }

    setWorkspace(workspaceData);

    if (workspaceData.state === "ACTIVE") {
      const storesResponse = await fetch(
        "/api/seller/stores",
        { cache: "no-store" }
      );

      const storesData =
        (await storesResponse.json()) as StoresResponse;

      if (!storesResponse.ok) {
        throw new Error(
          storesData.error || "Failed to load approved stores."
        );
      }

      setStores(storesData.stores || []);
      setSelectedStoreId(storesData.selectedStoreId || "");
    } else {
      setStores([]);
      setSelectedStoreId("");
    }

    return workspaceData;
  }

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      try {
        const data = await loadWorkspace();

        if (cancelled) return;

        // Restore unfinished settlement onboarding after refresh.
        // Pending-review stores are prioritized before approved stores.
        const storesToConfigure = data.stores || [];

        const hasIncompleteSettlement = (
          store: WorkspaceStore
        ) => {
          const account = store.settlementAccount;

          return (
            !account ||
            account.status !== "ACTIVE" ||
            !account.recipientConfigured
          );
        };

        const pendingStore =
          storesToConfigure.find((store) => {
            return (
              store.approvalStatus === "PENDING_REVIEW" &&
              hasIncompleteSettlement(store)
            );
          }) ||
          storesToConfigure.find((store) => {
            return (
              store.approvalStatus === "APPROVED" &&
              store.isActive &&
              hasIncompleteSettlement(store)
            );
          });

        if (pendingStore) {
          setOnboardingStoreId(pendingStore.id);

          if (
            pendingStore.settlementAccount?.status === "PENDING" &&
            pendingStore.settlementAccount.verifiedAt
          ) {
            setSettlementStep("RECIPIENT");
          } else if (
            pendingStore.settlementVerificationPending
          ) {
            setSettlementStep("OTP");
          } else {
            setSettlementStep("WALLET");
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load seller workspace."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleStoreChange(storeId: string) {
    if (!storeId || storeId === selectedStoreId) return;

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        "/api/seller/stores/selection",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ storeId }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not switch stores.");
      }

      setSelectedStoreId(storeId);
      window.location.reload();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not switch stores."
      );

      setSaving(false);
    }
  }

  async function handleCreateStore(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (storeName.trim().length < 2) {
      setError("Store name must contain at least 2 characters.");
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const response = await fetch("/api/seller/stores", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: storeName.trim(),
          description: description.trim() || undefined,
        }),
      });

      const data = (await response.json()) as ApiResponse;

      if (!response.ok || !data.store?.id) {
        throw new Error(
          data.error || "Could not submit store application."
        );
      }

      setStoreName("");
      setDescription("");
      setShowCreateForm(false);

      setOnboardingStoreId(data.store.id);
      setSettlementStep("WALLET");

      setSuccess(
        `Your store "${data.store.name}" was created. Complete settlement setup to proceed with approval.`
      );

      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not submit store application."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleRegisterWallet(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!onboardingStoreId) return;

    const normalizedEmail = storeEmail.trim().toLowerCase();

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    ) {
      setError("Enter a valid store email address.");
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        "/api/seller/settlements/account",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            storeId: onboardingStoreId,
            provider,
            accountName: accountName.trim(),
            accountNumber: accountNumber.trim(),
            phoneNumber: phoneNumber.trim(),
            storeEmail: normalizedEmail,
          }),
        }
      );

      const data = (await response.json()) as ApiResponse;

      if (!response.ok) {
        throw new Error(
          data.error || "Could not register settlement wallet."
        );
      }

      setStoreEmail(normalizedEmail);
      setSettlementStep("OTP");

      setSuccess(
        data.message ||
          `Verification code submitted to ${normalizedEmail} and your mobile number.`
      );

      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not register settlement wallet."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleVerifyOtp(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    if (!onboardingStoreId) return;

    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the six-digit verification code.");
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        "/api/seller/settlements/account/verify",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            storeId: onboardingStoreId,
            otp,
          }),
        }
      );

      const data = (await response.json()) as ApiResponse;

      if (!response.ok) {
        throw new Error(
          data.error || "Wallet verification failed."
        );
      }

      setOtp("");
      setSettlementStep("RECIPIENT");

      setSuccess(
        data.message || "Wallet verified successfully."
      );

      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Wallet verification failed."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleConfigureRecipient() {
    if (!onboardingStoreId) return;

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        "/api/seller/settlements/account/recipient",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            storeId: onboardingStoreId,
          }),
        }
      );

      const data = (await response.json()) as ApiResponse;

      if (!response.ok) {
        throw new Error(
          data.error || "Paystack setup failed."
        );
      }

      setSuccess(
        "Settlement wallet successfully connected. Your store is now ready for administrative review."
      );

      setOnboardingStoreId("");
      setAccountName("");
      setAccountNumber("");
      setPhoneNumber("");
      setStoreEmail("");
      setOtp("");
      setSettlementStep("WALLET");

      await loadWorkspace();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Paystack setup failed."
      );
    } finally {
      setSaving(false);
    }
  }

  function openSettlementSetup(store: WorkspaceStore) {
    setOnboardingStoreId(store.id);
    setError("");
    setSuccess("");

    if (
      store.settlementAccount?.status === "PENDING" &&
      store.settlementAccount.verifiedAt
    ) {
      setSettlementStep("RECIPIENT");
    } else if (store.settlementVerificationPending) {
      setSettlementStep("OTP");
    } else {
      setSettlementStep("WALLET");
    }
  }

  if (loading) {
    return (
      <div className="mb-4 flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin text-orange-500" />
        Loading seller workspace...
      </div>
    );
  }

  if (!workspace) return null;

  const isOwner = workspace.isOwner === true;

  const canCreateStore =
    isOwner &&
    workspace.profile?.verificationStatus === "VERIFIED" &&
    workspace.profile?.isActive === true;

  const selectedStore = stores.find(
    (store) => store.id === selectedStoreId
  );

  const pendingStores =
    workspace.stores?.filter(
      (store) =>
        store.approvalStatus !== "APPROVED" ||
        !store.isActive
    ) || [];

  const settlementStores =
    workspace.stores?.filter(
      (store) =>
        store.approvalStatus === "APPROVED" &&
        store.isActive
    ) || [];

  const onboardingStore = workspace.stores?.find(
    (store) => store.id === onboardingStoreId
  );

  const hasWorkspaceContent =
    stores.length > 0 ||
    pendingStores.length > 0 ||
    (isOwner && settlementStores.length > 0) ||
    canCreateStore;

  if (!hasWorkspaceContent) return null;

  const normalizedStoreEmail = storeEmail.trim().toLowerCase();

  const isValidStoreEmail =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedStoreEmail);

  return (
    <section
      aria-label="Seller store management"
      aria-busy={saving}
      className="mb-4 rounded-xl border border-gray-200 bg-white p-3 shadow-sm"
    >
      {/* Active store selector */}
      {stores.length > 0 && (
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-orange-50 text-orange-600">
            {selectedStore?.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={selectedStore.logoUrl}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <Store className="h-5 w-5" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-gray-500">
              ACTIVE STORE
            </p>

            {selectedStore ? (
              <>
                <p className="truncate text-sm font-semibold text-gray-900">
                  {selectedStore.name}
                </p>

                <p className="text-xs text-gray-500">
                  {selectedStore.accessRole.replace("_", " ")}
                </p>
              </>
            ) : (
              <p className="text-sm font-medium text-orange-700">
                Choose a store to continue
              </p>
            )}
          </div>

          {stores.length === 1 && !selectedStore && (
            <button
              type="button"
              disabled={saving}
              onClick={() => handleStoreChange(stores[0].id)}
              className="shrink-0 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
            >
              {saving ? "Selecting..." : "Select this store"}
            </button>
          )}

          {stores.length > 1 && (
            <div className="relative shrink-0">
              {saving ? (
                <Loader2 className="h-5 w-5 animate-spin text-orange-600" />
              ) : (
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              )}

              <select
                aria-label="Select store"
                value={selectedStoreId}
                disabled={saving}
                onChange={(event) =>
                  handleStoreChange(event.target.value)
                }
                className="max-w-36 appearance-none rounded-lg border border-gray-200 bg-white py-2 pl-3 pr-8 text-xs font-medium text-gray-700 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100 disabled:opacity-60"
              >
                <option value="" disabled>
                  Select store
                </option>

                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {canCreateStore && (
            <button
              type="button"
              onClick={() => {
                setShowCreateForm(!showCreateForm);
                setError("");
              }}
              disabled={saving}
              aria-label="Add a store"
              className="flex shrink-0 items-center gap-1 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
            >
              {showCreateForm ? (
                <X className="h-4 w-4" />
              ) : (
                <Plus className="h-4 w-4" />
              )}

              <span>
                {showCreateForm ? "Close" : "Add Store"}
              </span>
            </button>
          )}
        </div>
      )}

      {/* First-store onboarding */}
      {stores.length === 0 && canCreateStore && (
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-orange-600">
            <Store className="h-5 w-5" />
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-gray-900">
              Set up your first store
            </p>

            <p className="mt-1 text-xs text-gray-500">
              Create a store and complete settlement setup.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowCreateForm(!showCreateForm);
              setError("");
            }}
            disabled={saving}
            className="flex shrink-0 items-center gap-1 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
          >
            {showCreateForm ? (
              <X className="h-4 w-4" />
            ) : (
              <Plus className="h-4 w-4" />
            )}

            <span>
              {showCreateForm ? "Close" : "Create Store"}
            </span>
          </button>
        </div>
      )}

            {/* Store applications */}
      {pendingStores.length > 0 && (
        <details className="mt-4 border-t border-gray-100 pt-4">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-2 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            <span>Store Applications</span>
            <span className="text-xs font-medium text-gray-400">
              {pendingStores.length} pending
            </span>
          </summary>

          <div className="mt-3 space-y-3">

          {pendingStores.map((store) => {
            const pending =
              store.approvalStatus === "PENDING_REVIEW";

            const settlementReady =
              store.settlementAccount?.status === "ACTIVE" &&
              store.settlementAccount.recipientConfigured;

            const canConfigureSettlement =
              isOwner &&
              pending &&
              !settlementReady;

            return (
              <div
                key={store.id}
                className="rounded-xl border border-gray-200 p-3"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-orange-600">
                    {settlementReady ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <Clock className="h-4 w-4" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-gray-800">
                      {store.name}
                    </p>

                    <p className="mt-1 text-xs font-medium text-gray-500">
                      {store.approvalStatus.replaceAll("_", " ")}
                    </p>

                    <div className="mt-2 flex items-center gap-1.5 text-xs">
                      {settlementReady ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                          <span className="font-medium text-green-700">
                            Settlement account connected
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                          <span className="text-amber-700">
                            Settlement setup incomplete
                          </span>
                        </>
                      )}
                    </div>

                    {store.reviewNote && (
                      <p className="mt-2 text-xs leading-5 text-gray-600">
                        {store.reviewNote}
                      </p>
                    )}

                    {canConfigureSettlement && (
                      <button
                        type="button"
                        onClick={() => openSettlementSetup(store)}
                        disabled={saving}
                        className="mt-3 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
                      >
                        {onboardingStoreId === store.id
                          ? "Continue setup"
                          : "Complete settlement setup"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
              </div>
        </details>
      )}

      {/* Approved store settlement accounts */}
           {/* Approved store settlement accounts */}
      {isOwner && settlementStores.length > 0 && (
        <details className="mt-4 border-t border-gray-100 pt-4">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-2 py-3 text-sm font-semibold text-gray-700 hover:bg-gray-50">
            <span>Settlement Accounts</span>
            <span className="text-xs font-medium text-gray-400">
              {settlementStores.length} stores
            </span>
          </summary>

          <div className="mt-3 space-y-3">

          {settlementStores.map((store) => {
            const settlementReady =
              store.settlementAccount?.status === "ACTIVE" &&
              store.settlementAccount.recipientConfigured;

            const isBeingConfigured =
              onboardingStoreId === store.id;

            return (
              <div
                key={store.id}
                className="rounded-xl border border-gray-200 p-3"
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      settlementReady
                        ? "bg-green-50 text-green-600"
                        : "bg-orange-50 text-orange-600"
                    }`}
                  >
                    {settlementReady ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <Wallet className="h-4 w-4" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-gray-800">
                      {store.name}
                    </p>

                    <p className="mt-1 text-xs text-gray-500">
                      Approved store
                    </p>

                    <div className="mt-2 flex items-center gap-1.5 text-xs">
                      {settlementReady ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                          <span className="font-medium text-green-700">
                            Settlement account connected
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                          <span className="font-medium text-amber-700">
                            Settlement setup incomplete
                          </span>
                        </>
                      )}
                    </div>

                    {!settlementReady && (
                      <button
                        type="button"
                        onClick={() => openSettlementSetup(store)}
                        disabled={saving}
                        className="mt-3 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
                      >
                        {isBeingConfigured
                          ? "Continue setup"
                          : "Configure settlement"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
              </div>
        </details>
      )}
      {/* Create store form */}
      {showCreateForm && canCreateStore && (
        <form
          onSubmit={handleCreateStore}
          className="mt-4 space-y-3 border-t border-gray-100 pt-4"
        >
          <div>
            <h3 className="text-sm font-semibold text-gray-900">
              Create a store
            </h3>

            <p className="mt-1 text-xs text-gray-500">
              Your store will be reviewed after settlement setup.
            </p>
          </div>

          <div>
            <label
              htmlFor="new-store-name"
              className="mb-1 block text-xs font-medium text-gray-700"
            >
              Store name
            </label>

            <input
              id="new-store-name"
              type="text"
              required
              minLength={2}
              maxLength={100}
              value={storeName}
              onChange={(event) =>
                setStoreName(event.target.value)
              }
              placeholder="e.g. iBUY Electronics"
              disabled={saving}
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
            />
          </div>

          <div>
            <label
              htmlFor="new-store-description"
              className="mb-1 block text-xs font-medium text-gray-700"
            >
              Description (optional)
            </label>

            <textarea
              id="new-store-description"
              maxLength={1000}
              rows={3}
              value={description}
              onChange={(event) =>
                setDescription(event.target.value)
              }
              placeholder="Describe what this store sells..."
              disabled={saving}
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
            />
          </div>

          <button
            type="submit"
            disabled={saving || storeName.trim().length < 2}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving && (
              <Loader2 className="h-4 w-4 animate-spin" />
            )}

            {saving ? "Creating store..." : "Create store"}
          </button>
        </form>
      )}

      {/* Settlement onboarding */}
      {onboardingStore && (
        <div className="mt-4 rounded-xl border border-orange-200 bg-orange-50/50 p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-600">
              <Wallet className="h-5 w-5" />
            </div>

            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-gray-900">
                Settlement account setup
              </h3>

              <p className="mt-1 text-xs text-gray-600">
                Connect a mobile money wallet for payments to{" "}
                <strong>{onboardingStore.name}</strong>.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setOnboardingStoreId("");
                setError("");
                setSuccess("");
              }}
              aria-label="Close settlement setup"
              className="rounded-lg p-1 text-gray-500 hover:bg-gray-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Progress */}
          <div className="my-4 grid grid-cols-3 gap-2">
            {[
              { label: "Wallet", step: "WALLET" },
              { label: "Verify", step: "OTP" },
              { label: "Connect", step: "RECIPIENT" },
            ].map((item, index) => {
              const steps = ["WALLET", "OTP", "RECIPIENT"];
              const currentIndex = steps.indexOf(settlementStep);
              const completed = index < currentIndex;
              const active = index === currentIndex;

              return (
                <div key={item.step}>
                  <div
                    className={`h-1.5 rounded-full ${
                      completed || active
                        ? "bg-orange-500"
                        : "bg-gray-200"
                    }`}
                  />

                  <p
                    className={`mt-1.5 text-center text-[10px] font-semibold ${
                      active || completed
                        ? "text-orange-700"
                        : "text-gray-400"
                    }`}
                  >
                    {item.label}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Step 1: Wallet details */}
          {settlementStep === "WALLET" && (
            <form
              onSubmit={handleRegisterWallet}
              className="space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-gray-700">
                <Smartphone className="h-4 w-4 text-orange-600" />
                Mobile money wallet details
              </div>

              <div>
                <label
                  htmlFor="settlement-provider"
                  className="mb-1 block text-xs font-medium text-gray-700"
                >
                  Mobile money network
                </label>

                <select
                  id="settlement-provider"
                  value={provider}
                  onChange={(event) =>
                    setProvider(event.target.value as "MTN" | "TELECEL")
                  }
                  disabled={saving}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-500"
                >
                  <option value="MTN">MTN Mobile Money</option>
                  <option value="TELECEL">Telecel Cash</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="settlement-account-name"
                  className="mb-1 block text-xs font-medium text-gray-700"
                >
                  Wallet account name
                </label>

                <input
                  id="settlement-account-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={accountName}
                  onChange={(event) =>
                    setAccountName(event.target.value)
                  }
                  placeholder="Name registered to the wallet"
                  disabled={saving}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-500"
                />
              </div>

              <div>
                <label
                  htmlFor="settlement-account-number"
                  className="mb-1 block text-xs font-medium text-gray-700"
                >
                  Mobile money number
                </label>

                <input
                  id="settlement-account-number"
                  type="tel"
                  required
                  minLength={10}
                  maxLength={15}
                  value={accountNumber}
                  onChange={(event) =>
                    setAccountNumber(event.target.value)
                  }
                  placeholder="024XXXXXXX"
                  disabled={saving}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-500"
                />
              </div>

              <div>
                <label
                  htmlFor="settlement-phone-number"
                  className="mb-1 block text-xs font-medium text-gray-700"
                >
                  Phone number for OTP
                </label>

                <input
                  id="settlement-phone-number"
                  type="tel"
                  required
                  minLength={10}
                  maxLength={15}
                  value={phoneNumber}
                  onChange={(event) =>
                    setPhoneNumber(event.target.value)
                  }
                  placeholder="024XXXXXXX"
                  disabled={saving}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-500"
                />
              </div>

              {/* New store email field */}
              <div>
                <label
                  htmlFor="settlement-store-email"
                  className="mb-1 flex items-center gap-1.5 text-xs font-medium text-gray-700"
                >
                  <Mail className="h-3.5 w-3.5 text-orange-600" />
                  Store email address
                </label>

                <input
                  id="settlement-store-email"
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  value={storeEmail}
                  onChange={(event) =>
                    setStoreEmail(event.target.value)
                  }
                  placeholder="store@example.com"
                  disabled={saving}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-500"
                />

                <p className="mt-1 text-[11px] leading-5 text-gray-500">
                  Your settlement verification code and future store
                  communications will be sent to this address.
                </p>
              </div>

              <p className="rounded-lg bg-orange-100/70 p-2.5 text-xs leading-5 text-orange-800">
                The wallet number and OTP phone number must be
                identical. Use a valid Ghanaian MTN or Telecel
                number.
              </p>

              <button
                type="submit"
                disabled={
                  saving ||
                  accountName.trim().length < 2 ||
                  !accountNumber.trim() ||
                  !phoneNumber.trim() ||
                  !isValidStoreEmail
                }
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}

                {saving
                  ? "Sending verification code..."
                  : "Send verification code"}
              </button>
            </form>
          )}

          {/* Step 2: OTP verification */}
          {settlementStep === "OTP" && (
            <form
              onSubmit={handleVerifyOtp}
              className="space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-gray-700">
                <ShieldCheck className="h-4 w-4 text-orange-600" />
                Verify wallet ownership
              </div>

              <div className="rounded-lg border border-orange-100 bg-white p-3">
                <p className="text-xs leading-5 text-gray-600">
                  Enter the six-digit verification code sent to
                  your store email and mobile money number.
                </p>

                {storeEmail && (
                  <p className="mt-2 flex items-center gap-1.5 break-all text-xs font-semibold text-orange-700">
                    <Mail className="h-3.5 w-3.5 shrink-0" />
                    {storeEmail}
                  </p>
                )}

                {phoneNumber && (
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-600">
                    <Smartphone className="h-3.5 w-3.5 shrink-0" />
                    {phoneNumber}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="settlement-otp"
                  className="mb-1 block text-xs font-medium text-gray-700"
                >
                  Verification code
                </label>

                <input
                  id="settlement-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={otp}
                  onChange={(event) =>
                    setOtp(
                      event.target.value.replace(/\D/g, "").slice(0, 6)
                    )
                  }
                  placeholder="000000"
                  disabled={saving}
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-3 text-center text-xl font-bold tracking-[0.5em] outline-none focus:border-orange-500"
                />
              </div>

              <button
                type="submit"
                disabled={saving || otp.length !== 6}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
              >
                {saving && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}

                {saving ? "Verifying..." : "Verify wallet"}
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setSettlementStep("WALLET");
                  setOtp("");
                  setError("");
                }}
                className="w-full rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-xs font-semibold text-gray-600 hover:bg-gray-50"
              >
                Register wallet again
              </button>
            </form>
          )}

          {/* Step 3: Paystack recipient */}
          {settlementStep === "RECIPIENT" && (
            <div className="space-y-3">
              <div className="rounded-lg border border-green-200 bg-green-50 p-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-green-600" />

                  <p className="text-xs font-semibold text-green-800">
                    Wallet ownership verified
                  </p>
                </div>

                <p className="mt-1 text-xs leading-5 text-green-700">
                  Your wallet has been verified. Connect it to
                  Paystack to complete settlement setup.
                </p>
              </div>
              <button
                type="button"
                onClick={handleConfigureRecipient}
                disabled={saving}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
              >
                {saving && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}

                {saving
                  ? "Connecting to Paystack..."
                  : "Connect settlement wallet"}
              </button>
            </div>
          )}

          <p className="mt-3 text-[11px] leading-5 text-gray-500">
            Your settlement details are securely processed.
            Store approval remains subject to SUPER_ADMIN review.
          </p>
        </div>
      )}

      {/* Feedback */}
      {success && (
        <div
          role="status"
          className="mt-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700"
        >
          {success}
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-600"
        >
          {error}
        </p>
      )}
    </section>
  );
}