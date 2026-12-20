
"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import Link from "next/link";
import {
  MapPin,
  ArrowLeft,
  Plus,
  X,
  Loader2,
  Phone,
  User,
  Home,
  CheckCircle2,
  AlertCircle,
  Star,
} from "lucide-react";

interface Region {
  id: string;
  name: string;
  countryId: string;
}

interface District {
  id: string;
  name: string;
  code?: string;
}

interface Locality {
  id: string;
  name: string;
}

interface Address {
  id: string;
  recipientName: string;
  phone: string;
  alternativePhone: string | null;
  countryId: string;
  regionId: string;
  districtId: string;
  localityId: string;
  neighbourhood: string | null;
  street: string | null;
  houseNumber: string | null;
  landmark: string | null;
  deliveryInstructions: string | null;
  isDefault: boolean;
  country: { id: string; name: string };
  region: { id: string; name: string };
  district: { id: string; name: string };
  locality: { id: string; name: string };
}

interface AddressForm {
  recipientName: string;
  phone: string;
  alternativePhone: string;
  regionId: string;
  districtId: string;
  localityId: string;
  neighbourhood: string;
  street: string;
  houseNumber: string;
  landmark: string;
  deliveryInstructions: string;
  isDefault: boolean;
}

const initialForm: AddressForm = {
  recipientName: "",
  phone: "",
  alternativePhone: "",
  regionId: "",
  districtId: "",
  localityId: "",
  neighbourhood: "",
  street: "",
  houseNumber: "",
  landmark: "",
  deliveryInstructions: "",
  isDefault: false,
};

export default function AddressesPage() {
  const { status } = useSession();
  const router = useRouter();

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [regions, setRegions] = useState<Region[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);

  const [form, setForm] = useState<AddressForm>(initialForm);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingDistricts, setLoadingDistricts] = useState(false);
  const [loadingLocalities, setLoadingLocalities] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login?callbackUrl=/account/addresses");
    }
  }, [status, router]);

  const loadAddresses = useCallback(async () => {
    const response = await fetch("/api/addresses", {
      credentials: "include",
      cache: "no-store",
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Could not load saved addresses.");
    }

    setAddresses(data.addresses ?? []);
  }, []);

  const loadRegions = useCallback(async () => {
    const response = await fetch("/api/locations/regions", {
      cache: "no-store",
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Could not load regions.");
    }

    setRegions(data.regions ?? []);
  }, []);

  useEffect(() => {
    if (status !== "authenticated") return;

    let cancelled = false;

    async function initialise() {
      try {
        setLoading(true);
        setError("");

        const [addressResponse, regionResponse] = await Promise.all([
          fetch("/api/addresses", { cache: "no-store" }),
          fetch("/api/locations/regions", { cache: "no-store" }),
        ]);

        const [addressData, regionData] = await Promise.all([
          addressResponse.json(),
          regionResponse.json(),
        ]);

        if (!addressResponse.ok) {
          throw new Error(
            addressData.error || "Could not load saved addresses."
          );
        }

        if (!regionResponse.ok) {
          throw new Error(
            regionData.error || "Could not load delivery regions."
          );
        }

        if (!cancelled) {
          setAddresses(addressData.addresses ?? []);
          setRegions(regionData.regions ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Something went wrong while loading addresses."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    initialise();

    return () => {
      cancelled = true;
    };
  }, [status]);

  async function handleRegionChange(regionId: string) {
    setForm((previous) => ({
      ...previous,
      regionId,
      districtId: "",
      localityId: "",
    }));

    setDistricts([]);
    setLocalities([]);

    if (!regionId) return;

    try {
      setLoadingDistricts(true);

      const response = await fetch(
        `/api/locations/districts?regionId=${encodeURIComponent(regionId)}`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load districts.");
      }

      setDistricts(data.districts ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load districts."
      );
    } finally {
      setLoadingDistricts(false);
    }
  }

  async function handleDistrictChange(districtId: string) {
    setForm((previous) => ({
      ...previous,
      districtId,
      localityId: "",
    }));

    setLocalities([]);

    if (!districtId) return;

    try {
      setLoadingLocalities(true);

      const response = await fetch(
        `/api/locations/localities?districtId=${encodeURIComponent(
          districtId
        )}`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load localities.");
      }

      setLocalities(data.localities ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load localities."
      );
    } finally {
      setLoadingLocalities(false);
    }
  }

  function updateField<K extends keyof AddressForm>(
    field: K,
    value: AddressForm[K]
  ) {
    setForm((previous) => ({
      ...previous,
      [field]: value,
    }));
  }

  function openForm() {
    setForm(initialForm);
    setDistricts([]);
    setLocalities([]);
    setError("");
    setSuccess("");
    setShowForm(true);
  }

  function closeForm() {
    if (saving) return;

    setShowForm(false);
    setForm(initialForm);
    setDistricts([]);
    setLocalities([]);
    setError("");
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setError("");
    setSuccess("");

    const selectedRegion = regions.find(
      (region) => region.id === form.regionId
    );

    if (!selectedRegion) {
      setError("Please select a valid region.");
      return;
    }

    if (!form.districtId || !form.localityId) {
      setError("Please select your district and locality.");
      return;
    }

    try {
      setSaving(true);

      const response = await fetch("/api/addresses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({
          recipientName: form.recipientName.trim(),
          phone: form.phone.trim(),
          alternativePhone: form.alternativePhone.trim() || undefined,
          countryId: selectedRegion.countryId,
          regionId: form.regionId,
          districtId: form.districtId,
          localityId: form.localityId,
          neighbourhood: form.neighbourhood.trim() || undefined,
          street: form.street.trim() || undefined,
          houseNumber: form.houseNumber.trim() || undefined,
          landmark: form.landmark.trim() || undefined,
          deliveryInstructions:
            form.deliveryInstructions.trim() || undefined,
          isDefault: form.isDefault,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not save your address.");
      }

      await loadAddresses();

      setSuccess("Your delivery address has been saved.");
      setShowForm(false);
      setForm(initialForm);
      setDistricts([]);
      setLocalities([]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save your address."
      );
    } finally {
      setSaving(false);
    }
  }

  if (status === "loading" || status === "unauthenticated") {
    return null;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-gray-500">
          <Loader2 className="w-8 h-8 animate-spin text-orange-600" />
          <p className="text-sm">Loading your addresses...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-20 md:pb-8">
      <header className="md:hidden bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <Link
            href="/account"
            className="p-2 -ml-2 hover:bg-gray-100 rounded-full"
            aria-label="Back to account"
          >
            <ArrowLeft className="w-5 h-5 text-gray-700" />
          </Link>

          <h1 className="text-lg font-bold text-gray-900">Address Book</h1>
        </div>

        <button
          onClick={openForm}
          className="p-2 text-orange-600 hover:bg-orange-50 rounded-full"
          aria-label="Add address"
        >
          <Plus className="w-5 h-5" />
        </button>
      </header>

      <main className="max-w-4xl mx-auto p-4 md:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-7">
          <div>
            <Link
              href="/account"
              className="hidden md:inline-flex items-center gap-2 text-sm text-gray-500 hover:text-orange-600 mb-3"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to account
            </Link>

            <h1 className="text-2xl font-bold text-gray-900">
              My Address Book
            </h1>

            <p className="text-sm text-gray-500 mt-1">
              Manage your delivery addresses for faster checkout.
            </p>
          </div>

          <button
            onClick={openForm}
            className="hidden sm:inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-orange-600 text-white font-medium rounded-lg hover:bg-orange-700 transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add New Address
          </button>
        </div>

        {success && (
          <div className="mb-5 flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            {success}
          </div>
        )}

        {error && !showForm && (
          <div className="mb-5 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertCircle className="w-5 h-5 shrink-0" />
            {error}
          </div>
        )}

        {addresses.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-200 p-8 md:p-12 text-center">
            <div className="w-16 h-16 bg-orange-50 rounded-full flex items-center justify-center mx-auto mb-4">
              <MapPin className="w-8 h-8 text-orange-600" />
            </div>

            <h2 className="text-lg font-semibold text-gray-900">
              No saved addresses
            </h2>

            <p className="text-gray-500 mt-2 mb-6 max-w-sm mx-auto">
              Add a delivery address to make checkout faster and easier.
            </p>

            <button
              onClick={openForm}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-orange-600 text-white font-medium rounded-lg hover:bg-orange-700 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Add New Address
            </button>
          </div>
        ) : (
          <div className="grid gap-4">
            {addresses.map((address) => (
              <article
                key={address.id}
                className="bg-white rounded-xl border border-gray-200 p-5 md:p-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 shrink-0 rounded-full bg-orange-50 flex items-center justify-center">
                      <MapPin className="w-5 h-5 text-orange-600" />
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-semibold text-gray-900">
                          {address.recipientName}
                        </h2>

                        {address.isDefault && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-1 text-xs font-medium text-orange-700">
                            <Star className="w-3 h-3 fill-current" />
                            Default address
                          </span>
                        )}
                      </div>

                      <p className="flex items-center gap-2 text-sm text-gray-500 mt-2">
                        <Phone className="w-4 h-4 shrink-0" />
                        {address.phone}
                      </p>

                      {address.alternativePhone && (
                        <p className="text-sm text-gray-500 mt-1 ml-6">
                          Alternative: {address.alternativePhone}
                        </p>
                      )}

                      <div className="mt-3 text-sm text-gray-600 space-y-1">
                        {address.houseNumber && (
                          <p>{address.houseNumber}</p>
                        )}

                        {address.street && <p>{address.street}</p>}

                        {address.neighbourhood && (
                          <p>{address.neighbourhood}</p>
                        )}

                        <p>
                          {address.locality.name}, {address.district.name}
                        </p>

                        <p>
                          {address.region.name}, {address.country.name}
                        </p>

                        {address.landmark && (
                          <p className="text-gray-500">
                            Landmark: {address.landmark}
                          </p>
                        )}

                        {address.deliveryInstructions && (
                          <p className="text-gray-500">
                            Instructions: {address.deliveryInstructions}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {showForm && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center overflow-y-auto p-3 sm:p-6">
            <div className="bg-white w-full max-w-2xl rounded-xl shadow-xl my-auto">
              <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    Add Delivery Address
                  </h2>
                  <p className="text-xs text-gray-500 mt-1">
                    Enter the details for your delivery location.
                  </p>
                </div>

                <button
                  onClick={closeForm}
                  disabled={saving}
                  className="p-2 rounded-full hover:bg-gray-100 disabled:opacity-50"
                  aria-label="Close form"
                >
                  <X className="w-5 h-5 text-gray-600" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="p-5 space-y-5">
                {error && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    <AlertCircle className="w-5 h-5 shrink-0" />
                    {error}
                  </div>
                )}

                <section>
                  <h3 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                    <User className="w-4 h-4 text-orange-600" />
                    Recipient details
                  </h3>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <label className="sm:col-span-2 text-sm font-medium text-gray-700">
                      Recipient name *
                      <input
                        required
                        maxLength={150}
                        value={form.recipientName}
                        onChange={(event) =>
                          updateField("recipientName", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                        placeholder="Full name"
                      />
                    </label>

                    <label className="text-sm font-medium text-gray-700">
                      Phone number *
                      <input
                        required
                        maxLength={40}
                        type="tel"
                        value={form.phone}
                        onChange={(event) =>
                          updateField("phone", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                        placeholder="024 XXX XXXX"
                      />
                    </label>

                    <label className="text-sm font-medium text-gray-700">
                      Alternative phone
                      <input
                        maxLength={40}
                        type="tel"
                        value={form.alternativePhone}
                        onChange={(event) =>
                          updateField("alternativePhone", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                        placeholder="Optional"
                      />
                    </label>
                  </div>
                </section>

                <section>
                  <h3 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-orange-600" />
                    Delivery location
                  </h3>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <label className="text-sm font-medium text-gray-700">
                      Region *
                      <select
                        required
                        value={form.regionId}
                        onChange={(event) =>
                          handleRegionChange(event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                      >
                        <option value="">Select region</option>
                        {regions.map((region) => (
                          <option key={region.id} value={region.id}>
                            {region.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="text-sm font-medium text-gray-700">
                      District *
                      <select
                        required
                        disabled={!form.regionId || loadingDistricts}
                        value={form.districtId}
                        onChange={(event) =>
                          handleDistrictChange(event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100 disabled:bg-gray-100"
                      >
                        <option value="">
                          {loadingDistricts
                            ? "Loading districts..."
                            : "Select district"}
                        </option>

                        {districts.map((district) => (
                          <option key={district.id} value={district.id}>
                            {district.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="sm:col-span-2 text-sm font-medium text-gray-700">
                      Locality / Town *
                      <select
                        required
                        disabled={!form.districtId || loadingLocalities}
                        value={form.localityId}
                        onChange={(event) =>
                          updateField("localityId", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100 disabled:bg-gray-100"
                      >
                        <option value="">
                          {loadingLocalities
                            ? "Loading localities..."
                            : "Select locality"}
                        </option>

                        {localities.map((locality) => (
                          <option key={locality.id} value={locality.id}>
                            {locality.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </section>

                <section>
                  <h3 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
                    <Home className="w-4 h-4 text-orange-600" />
                    Street and address details
                  </h3>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <label className="text-sm font-medium text-gray-700">
                      House number
                      <input
                        maxLength={100}
                        value={form.houseNumber}
                        onChange={(event) =>
                          updateField("houseNumber", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                        placeholder="House number"
                      />
                    </label>

                    <label className="text-sm font-medium text-gray-700">
                      Street
                      <input
                        maxLength={500}
                        value={form.street}
                        onChange={(event) =>
                          updateField("street", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                        placeholder="Street name"
                      />
                    </label>

                    <label className="text-sm font-medium text-gray-700">
                      Neighbourhood
                      <input
                        maxLength={200}
                        value={form.neighbourhood}
                        onChange={(event) =>
                          updateField("neighbourhood", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                        placeholder="Neighbourhood"
                      />
                    </label>

                    <label className="text-sm font-medium text-gray-700">
                      Nearby landmark
                      <input
                        maxLength={300}
                        value={form.landmark}
                        onChange={(event) =>
                          updateField("landmark", event.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100"
                        placeholder="Nearby landmark"
                      />
                    </label>

                    <label className="sm:col-span-2 text-sm font-medium text-gray-700">
                      Delivery instructions
                      <textarea
                        maxLength={1000}
                        rows={3}
                        value={form.deliveryInstructions}
                        onChange={(event) =>
                          updateField(
                            "deliveryInstructions",
                            event.target.value
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100 resize-y"
                        placeholder="Additional directions for the delivery person..."
                      />
                    </label>
                  </div>
                </section>

                <label className="flex items-start gap-3 rounded-lg border border-gray-200 p-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isDefault}
                    onChange={(event) =>
                      updateField("isDefault", event.target.checked)
                    }
                    className="mt-1 accent-orange-600"
                  />

                  <span>
                    <span className="block text-sm font-medium text-gray-900">
                      Set as default address
                    </span>
                    <span className="block text-xs text-gray-500 mt-1">
                      Use this address as your preferred delivery address.
                    </span>
                  </span>
                </label>

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3 pt-2 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={closeForm}
                    disabled={saving}
                    className="px-5 py-2.5 rounded-lg border border-gray-300 text-gray-700 font-medium hover:bg-gray-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-orange-600 text-white font-medium hover:bg-orange-700 disabled:opacity-60"
                  >
                    {saving ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        Save Address
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <button
          onClick={openForm}
          className="sm:hidden fixed bottom-20 right-4 z-30 flex items-center gap-2 rounded-full bg-orange-600 px-5 py-3 text-white shadow-lg hover:bg-orange-700"
        >
          <Plus className="w-5 h-5" />
          Add Address
        </button>
      </main>
    </div>
  );
}