 "use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, AlertTriangle, CheckCircle, MapPin, Plus } from "lucide-react";

interface Region {
  id: string;
  name: string;
}

interface District {
  id: string;
  name: string;
}

interface Locality {
  id: string;
  name: string;
}

interface SavedAddress {
  id: string;
  recipientName: string;
  phone: string;
  alternativePhone?: string | null;
  countryId: string;
  regionId: string;
  districtId: string;
  localityId: string;
  neighbourhood?: string | null;
  street?: string | null;
  houseNumber?: string | null;
  landmark?: string | null;
  deliveryInstructions?: string | null;
  isDefault: boolean;
  country: { id: string; name: string };
  region: { id: string; name: string };
  district: { id: string; name: string };
  locality: { id: string; name: string };
}

interface DeliveryQuote {
  isServiceable: boolean;
  deliveryFee?: number;
  minOrderValue?: number | null;
  minOrderMet?: boolean;
  estimatedDays?: number | null;
  message?: string;
  canRequestCoverage?: boolean;
}

interface DeliveryAddressData {
  addressId?: string;
  regionId: string;
  districtId: string;
  localityId: string;
  regionName: string;
  localityName: string;
  landmark: string;
  street: string;
  instructions: string;
  recipientName: string;
  phone: string;
}

interface DeliveryAddressFormProps {
  cartSubtotal: number;
  onAddressChange: (
    addressData: DeliveryAddressData | null,
    quote: DeliveryQuote | null
  ) => void;
}

export default function DeliveryAddressForm({
  cartSubtotal,
  onAddressChange,
}: DeliveryAddressFormProps) {
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");

  const [regionId, setRegionId] = useState("");
  const [districtId, setDistrictId] = useState("");
  const [localityId, setLocalityId] = useState("");

  const [landmark, setLandmark] = useState("");
  const [street, setStreet] = useState("");
  const [instructions, setInstructions] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [phone, setPhone] = useState("");

  const [regions, setRegions] = useState<Region[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [localities, setLocalities] = useState<Locality[]>([]);

  const [isLoadingAddresses, setIsLoadingAddresses] = useState(true);
  const [isLoadingRegions, setIsLoadingRegions] = useState(true);
  const [isLoadingDistricts, setIsLoadingDistricts] = useState(false);
  const [isLoadingLocalities, setIsLoadingLocalities] = useState(false);

  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  const [isFetchingQuote, setIsFetchingQuote] = useState(false);
  const [addressError, setAddressError] = useState("");

  const isSavedAddressSelected = Boolean(selectedAddressId);

  const getAddressData = useCallback((): DeliveryAddressData | null => {
    if (!localityId || !regionId || !districtId) {
      return null;
    }

    const selectedRegion = regions.find((r) => r.id === regionId);
    const selectedLocality = localities.find((l) => l.id === localityId);

    return {
      ...(selectedAddressId ? { addressId: selectedAddressId } : {}),
      regionId,
      districtId,
      localityId,
      regionName: selectedRegion?.name || "",
      localityName: selectedLocality?.name || "",
      landmark,
      street,
      instructions,
      recipientName,
      phone,
    };
  }, [
    selectedAddressId,
    regionId,
    districtId,
    localityId,
    regions,
    localities,
    landmark,
    street,
    instructions,
    recipientName,
    phone,
  ]);

  // Fetch saved addresses and available regions.
  useEffect(() => {
    let cancelled = false;

    const loadInitialData = async () => {
      try {
        const [addressResponse, regionResponse] = await Promise.all([
          fetch("/api/addresses"),
          fetch("/api/locations/regions"),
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

        if (cancelled) return;

        const savedAddresses: SavedAddress[] = addressData.addresses || [];
        const availableRegions: Region[] = regionData.regions || [];

        setAddresses(savedAddresses);
        setRegions(availableRegions);

        // Automatically select the customer's default address.
        const defaultAddress = savedAddresses.find(
          (address) => address.isDefault
        );

        if (defaultAddress) {
          await selectSavedAddress(defaultAddress, availableRegions);
        }
      } catch (error) {
        if (!cancelled) {
          setAddressError(
            error instanceof Error
              ? error.message
              : "Failed to load delivery information."
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingAddresses(false);
          setIsLoadingRegions(false);
        }
      }
    };

    loadInitialData();

    return () => {
      cancelled = true;
    };
  }, []);

  // Select a saved address and load its location hierarchy.
  const selectSavedAddress = async (
    address: SavedAddress,
    availableRegions = regions
  ) => {
    setAddressError("");
    setQuote(null);
    setSelectedAddressId(address.id);

    setRecipientName(address.recipientName);
    setPhone(address.phone);
    setLandmark(address.landmark || "");
    setStreet(
      [address.houseNumber, address.street]
        .filter(Boolean)
        .join(", ")
    );
    setInstructions(address.deliveryInstructions || "");

    setRegionId(address.regionId);
    setDistrictId(address.districtId);
    setLocalityId(address.localityId);

    try {
      setIsLoadingDistricts(true);
      setIsLoadingLocalities(true);

      const districtResponse = await fetch(
        `/api/locations/districts?regionId=${address.regionId}`
      );

      const districtData = await districtResponse.json();

      if (!districtResponse.ok) {
        throw new Error(
          districtData.error || "Could not load districts."
        );
      }

      setDistricts(districtData.districts || []);

      const localityResponse = await fetch(
        `/api/locations/localities?districtId=${address.districtId}`
      );

      const localityData = await localityResponse.json();

      if (!localityResponse.ok) {
        throw new Error(
          localityData.error || "Could not load localities."
        );
      }

      setLocalities(localityData.localities || []);

      if (
        !availableRegions.some((region) => region.id === address.regionId)
      ) {
        throw new Error("The saved address region is no longer available.");
      }

      if (
        !(districtData.districts || []).some(
          (district: District) => district.id === address.districtId
        )
      ) {
        throw new Error("The saved address district is no longer available.");
      }

      if (
        !(localityData.localities || []).some(
          (locality: Locality) => locality.id === address.localityId
        )
      ) {
        throw new Error("The saved address locality is no longer available.");
      }
    } catch (error) {
      setAddressError(
        error instanceof Error
          ? error.message
          : "Could not load the saved address location."
      );
      setSelectedAddressId("");
      setQuote(null);
      onAddressChange(null, null);
    } finally {
      setIsLoadingDistricts(false);
      setIsLoadingLocalities(false);
    }
  };

  // Start entering a new delivery address.
  const handleNewAddress = () => {
    setSelectedAddressId("");

    setRegionId("");
    setDistrictId("");
    setLocalityId("");

    setDistricts([]);
    setLocalities([]);

    setLandmark("");
    setStreet("");
    setInstructions("");
    setRecipientName("");
    setPhone("");

    setQuote(null);
    setAddressError("");

    onAddressChange(null, null);
  };

  // Handle region selection.
  const handleRegionChange = async (newRegionId: string) => {
    setSelectedAddressId("");
    setRegionId(newRegionId);
    setDistrictId("");
    setLocalityId("");

    setDistricts([]);
    setLocalities([]);

    setQuote(null);
    setAddressError("");
    onAddressChange(null, null);

    if (!newRegionId) return;

    try {
      setIsLoadingDistricts(true);

      const response = await fetch(
        `/api/locations/districts?regionId=${newRegionId}`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load districts.");
      }

      setDistricts(data.districts || []);
    } catch (error) {
      setAddressError(
        error instanceof Error ? error.message : "Failed to load districts."
      );
    } finally {
      setIsLoadingDistricts(false);
    }
  };

  // Handle district selection.
  const handleDistrictChange = async (newDistrictId: string) => {
    setSelectedAddressId("");
    setDistrictId(newDistrictId);
    setLocalityId("");

    setLocalities([]);
    setQuote(null);
    setAddressError("");

    onAddressChange(null, null);

    if (!newDistrictId) return;

    try {
      setIsLoadingLocalities(true);

      const response = await fetch(
        `/api/locations/localities?districtId=${newDistrictId}`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load localities.");
      }

      setLocalities(data.localities || []);
    } catch (error) {
      setAddressError(
        error instanceof Error ? error.message : "Failed to load localities."
      );
    } finally {
      setIsLoadingLocalities(false);
    }
  };

  // Fetch delivery quote whenever the locality or subtotal changes.
  useEffect(() => {
    if (!localityId) {
      setQuote(null);
      onAddressChange(null, null);
      return;
    }

    let cancelled = false;

    const fetchQuote = async () => {
      setIsFetchingQuote(true);
      setAddressError("");

      try {
        const response = await fetch("/api/delivery/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            localityId,
            subtotal: cartSubtotal,
          }),
        });

        const data: DeliveryQuote = await response.json();

        if (!response.ok) {
          throw new Error(data.message || "Could not calculate delivery fee.");
        }

        if (cancelled) return;

        setQuote(data);

        const addressData = getAddressData();

        onAddressChange(
          addressData,
          data
        );
      } catch (error) {
        if (!cancelled) {
          setQuote(null);
          onAddressChange(null, null);

          setAddressError(
            error instanceof Error
              ? error.message
              : "Failed to calculate delivery fee."
          );
        }
      } finally {
        if (!cancelled) {
          setIsFetchingQuote(false);
        }
      }
    };

    const debounce = setTimeout(fetchQuote, 400);

    return () => {
      cancelled = true;
      clearTimeout(debounce);
    };
  }, [localityId, cartSubtotal, getAddressData, onAddressChange]);

  // Keep checkout address data synchronized with manual input.
  const updateField = (
    field: keyof DeliveryAddressData,
    value: string
  ) => {
    const updated = {
      recipientName,
      phone,
      landmark,
      street,
      instructions,
    };

    if (field === "recipientName") updated.recipientName = value;
    if (field === "phone") updated.phone = value;
    if (field === "landmark") updated.landmark = value;
    if (field === "street") updated.street = value;
    if (field === "instructions") updated.instructions = value;

    const addressData = getAddressData();

    if (!addressData) return;

    onAddressChange(
      {
        ...addressData,
        ...updated,
      },
      quote
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold text-gray-900 mb-1">
          Where should we deliver?
        </h2>
        <p className="text-sm text-gray-500">
          Select a saved delivery address or enter a new one.
        </p>
      </div>

      {/* Saved addresses */}
      <div className="space-y-3">
        <label className="block text-sm font-semibold text-gray-800">
          <MapPin className="inline w-4 h-4 mr-1" />
          Your delivery addresses
        </label>

        {isLoadingAddresses ? (
          <div className="flex items-center gap-2 text-sm text-gray-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading saved addresses...
          </div>
        ) : (
          <div className="space-y-2">
            {addresses.map((address) => (
              <button
                key={address.id}
                type="button"
                onClick={() => selectSavedAddress(address)}
                className={`w-full text-left p-4 border rounded-lg transition ${
                  selectedAddressId === address.id
                    ? "border-green-600 bg-green-50 ring-1 ring-green-600"
                    : "border-gray-200 hover:border-gray-400 bg-white"
                }`}
              >
                <div className="flex justify-between items-start gap-3">
                  <div>
                    <p className="font-semibold text-sm text-gray-900">
                      {address.recipientName}
                    </p>

                    <p className="text-sm text-gray-600 mt-1">
                      {address.phone}
                    </p>

                    <p className="text-sm text-gray-500 mt-1">
                      {[
                        address.houseNumber,
                        address.street,
                        address.locality.name,
                        address.district.name,
                        address.region.name,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                  </div>

                  <div className="flex flex-col items-end gap-2">
                    {address.isDefault && (
                      <span className="text-xs font-medium text-green-700 bg-green-100 px-2 py-1 rounded-full">
                        Default
                      </span>
                    )}

                    <span
                      className={`text-xs font-semibold ${
                        selectedAddressId === address.id
                          ? "text-green-700"
                          : "text-gray-400"
                      }`}
                    >
                      {selectedAddressId === address.id
                        ? "Selected"
                        : "Select"}
                    </span>
                  </div>
                </div>
              </button>
            ))}

            <button
              type="button"
              onClick={handleNewAddress}
              className={`w-full flex items-center justify-center gap-2 p-3 border border-dashed rounded-lg text-sm font-semibold transition ${
                !selectedAddressId
                  ? "border-green-600 text-green-700 bg-green-50"
                  : "border-gray-300 text-gray-600 hover:border-green-500 hover:text-green-700"
              }`}
            >
              <Plus className="w-4 h-4" />
              Deliver to a new address
            </button>
          </div>
        )}
      </div>

      {/* Selected saved address information */}
      {isSavedAddressSelected && (
        <div className="p-4 rounded-lg bg-green-50 border border-green-200">
          <div className="flex items-center gap-2 text-green-700 font-semibold text-sm">
            <CheckCircle className="w-5 h-5" />
            Saved delivery address selected
          </div>

          <p className="text-sm text-gray-600 mt-2">
            {recipientName} · {phone}
          </p>

          <p className="text-sm text-gray-600">
            {regions.find((r) => r.id === regionId)?.name},{" "}
            {districts.find((d) => d.id === districtId)?.name},{" "}
            {localities.find((l) => l.id === localityId)?.name}
          </p>
        </div>
      )}

      {/* New address form */}
      {!isSavedAddressSelected && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Country
              </label>
              <input
                type="text"
                value="Ghana"
                disabled
                className="w-full px-3 py-2.5 bg-gray-100 border border-gray-300 rounded-lg text-sm text-gray-600"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Region *
              </label>
              <select
                value={regionId}
                onChange={(e) => handleRegionChange(e.target.value)}
                disabled={isLoadingRegions}
                className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none"
              >
                <option value="">Select Region</option>
                {regions.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                District *
              </label>
              <select
                value={districtId}
                onChange={(e) => handleDistrictChange(e.target.value)}
                disabled={!regionId || isLoadingDistricts}
                className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none disabled:bg-gray-50"
              >
                <option value="">
                  {isLoadingDistricts ? "Loading..." : "Select District"}
                </option>
                {districts.map((district) => (
                  <option key={district.id} value={district.id}>
                    {district.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Town / Locality *
              </label>
              <select
                value={localityId}
                onChange={(e) => {
                  setLocalityId(e.target.value);
                  setQuote(null);
                }}
                disabled={!districtId || isLoadingLocalities}
                className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none disabled:bg-gray-50"
              >
                <option value="">
                  {isLoadingLocalities
                    ? "Loading..."
                    : "Select Town or Locality"}
                </option>
                {localities.map((locality) => (
                  <option key={locality.id} value={locality.id}>
                    {locality.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            className={`space-y-4 pt-4 border-t border-gray-200 ${
              !quote?.isServiceable
                ? "opacity-50 pointer-events-none"
                : ""
            }`}
          >
            <h3 className="text-sm font-semibold text-gray-900">
              Specific Delivery Details
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Recipient Name *
                </label>
                <input
                  required
                  value={recipientName}
                  onChange={(e) => {
                    setRecipientName(e.target.value);
                    updateField("recipientName", e.target.value);
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Phone Number *
                </label>
                <input
                  required
                  type="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    updateField("phone", e.target.value);
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Landmark
                </label>
                <input
                  value={landmark}
                  onChange={(e) => {
                    setLandmark(e.target.value);
                    updateField("landmark", e.target.value);
                  }}
                  placeholder="e.g., Near University of Energy"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  House / Street Details *
                </label>
                <input
                  required
                  value={street}
                  onChange={(e) => {
                    setStreet(e.target.value);
                    updateField("street", e.target.value);
                  }}
                  placeholder="e.g., House No. 4, Mango Street"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Additional Directions (Optional)
                </label>
                <textarea
                  value={instructions}
                  onChange={(e) => {
                    setInstructions(e.target.value);
                    updateField("instructions", e.target.value);
                  }}
                  rows={2}
                  placeholder="Any extra information for the rider..."
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-green-500 outline-none resize-none"
                />
              </div>
            </div>
          </div>
        </>
      )}

      {/* Errors */}
      {addressError && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
          {addressError}
        </div>
      )}

      {/* Delivery quote */}
      {isFetchingQuote && (
        <div className="flex items-center gap-2 text-sm text-gray-500 p-3 bg-gray-50 rounded-lg">
          <Loader2 className="w-4 h-4 animate-spin" />
          Checking delivery availability...
        </div>
      )}

      {quote && !isFetchingQuote && (
        <div
          className={`p-4 rounded-lg border ${
            quote.isServiceable
              ? "bg-green-50 border-green-200"
              : "bg-red-50 border-red-200"
          }`}
        >
          {quote.isServiceable ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-green-700 font-semibold">
                <CheckCircle className="w-5 h-5" />
                Great news! iBUY delivers to this location.
              </div>

              <div className="text-sm text-gray-700 space-y-1">
                <p>
                  <strong>Estimated Delivery Fee:</strong> GH₵{" "}
                  {quote.deliveryFee?.toFixed(2)}
                </p>

                {quote.estimatedDays && (
                  <p>
                    <strong>Estimated Time:</strong> {quote.estimatedDays} days
                  </p>
                )}

                {!quote.minOrderMet && quote.minOrderValue && (
                  <p className="text-red-600 font-medium flex items-center gap-1 mt-2">
                    <AlertTriangle className="w-4 h-4" />
                    Minimum order of GH₵ {quote.minOrderValue.toFixed(2)}{" "}
                    required.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-red-700 font-semibold">
                <AlertTriangle className="w-5 h-5" />
                Delivery Unavailable
              </div>

              <p className="text-sm text-gray-700">
                {quote.message ||
                  "We do not currently deliver to this area."}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}