 "use client";

import { useEffect, useState } from "react";
import { X, Loader2, Copy, CheckCircle, Users } from "lucide-react";
import { toast } from "sonner";

interface Region {
  id: string;
  name: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

interface RegistrationResult {
  message: string;
  temporaryPassword?: string;
  existingCustomer?: boolean;
}

export default function AddDeliveryPersonnelModal({
  isOpen,
  onClose,
  onSuccess,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [regions, setRegions] = useState<Region[]>([]);
  const [selectedRegions, setSelectedRegions] = useState<string[]>([]);
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [registrationResult, setRegistrationResult] =
    useState<RegistrationResult | null>(null);

  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    vehicleType: "",
    vehicleRegistration: "",
  });

  useEffect(() => {
    if (!isOpen) return;

    fetch("/api/admin/locations/regions")
      .then(async (res) => {
        if (!res.ok) throw new Error("Unable to load regions");
        return res.json();
      })
      .then(setRegions)
      .catch(() => toast.error("Failed to load service regions"));
  }, [isOpen]);

  const toggleRegion = (name: string) => {
    setSelectedRegions((current) =>
      current.includes(name)
        ? current.filter((region) => region !== name)
        : [...current, name]
    );
  };

  const handleClose = () => {
    setTemporaryPassword("");
    setRegistrationResult(null);
    setSelectedRegions([]);
    setForm({
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      vehicleType: "",
      vehicleRegistration: "",
    });
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    setLoading(true);

    try {
      const response = await fetch("/api/admin/delivery-personnel", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...form,
          serviceRegions: selectedRegions,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        toast.error(data.error || "Personnel registration failed");
        return;
      }

      setTemporaryPassword(data.temporaryPassword || "");

      setRegistrationResult({
        message: data.message,
        temporaryPassword: data.temporaryPassword,
        existingCustomer: data.existingCustomer === true,
      });

      toast.success("Delivery personnel registered successfully");

      onSuccess();
    } catch {
      toast.error("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const copyPassword = async () => {
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      toast.success("Temporary password copied");
    } catch {
      toast.error("Unable to copy password");
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl shadow-2xl">
        <div className="sticky top-0 bg-white border-b px-6 py-4 flex items-center justify-between z-10">
          <div>
            <h2 className="text-xl font-bold text-gray-900">
              Register Delivery Personnel
            </h2>
            <p className="text-sm text-gray-500 mt-1">
              Register a new person or an existing iBUY customer.
            </p>
          </div>

          <button
            onClick={handleClose}
            className="p-2 rounded-lg hover:bg-gray-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {registrationResult ? (
          <div className="p-6 space-y-5">
            <div className="text-center">
              <CheckCircle className="w-12 h-12 text-emerald-500 mx-auto mb-3" />

              <h3 className="text-lg font-semibold text-gray-900">
                Registration Successful
              </h3>

              <p className="text-sm text-gray-500 mt-2">
                {registrationResult.message}
              </p>
            </div>

            {registrationResult.existingCustomer ? (
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
                <p className="font-semibold text-blue-900">
                  Existing Customer Account
                </p>

                <p className="text-sm text-blue-800 mt-2">
                  This person will continue using their existing iBUY
                  email and password. Their customer account and
                  purchasing privileges remain unchanged.
                </p>

                <p className="text-sm text-blue-800 mt-2">
                  Delivery access will become available only after
                  administrator verification and activation.
                </p>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                <p className="text-sm font-semibold text-amber-900">
                  Temporary Password
                </p>

                <div className="flex items-center gap-2 mt-3">
                  <input
                    readOnly
                    value={temporaryPassword}
                    className="min-w-0 flex-1 bg-white border border-amber-200 rounded-lg px-3 py-2 text-sm font-mono"
                  />

                  <button
                    onClick={copyPassword}
                    className="p-2 bg-amber-100 hover:bg-amber-200 rounded-lg"
                    title="Copy password"
                  >
                    <Copy className="w-4 h-4 text-amber-900" />
                  </button>
                </div>

                <p className="text-xs text-amber-800 mt-3">
                  This password is displayed only in this registration
                  response. Share it securely with the registered person.
                </p>
              </div>
            )}

            <button
              onClick={handleClose}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg py-3 font-medium"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">
                  First Name *
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={60}
                  value={form.firstName}
                  onChange={(e) =>
                    setForm({ ...form, firstName: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Last Name *
                </label>
                <input
                  required
                  minLength={2}
                  maxLength={60}
                  value={form.lastName}
                  onChange={(e) =>
                    setForm({ ...form, lastName: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Email Address *
                </label>
                <input
                  required
                  type="email"
                  maxLength={254}
                  value={form.email}
                  onChange={(e) =>
                    setForm({ ...form, email: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Phone Number *
                </label>
                <input
                  required
                  minLength={7}
                  maxLength={20}
                  value={form.phone}
                  onChange={(e) =>
                    setForm({ ...form, phone: e.target.value })
                  }
                  placeholder="e.g. 0240000000"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Vehicle Type
                </label>
                <select
                  value={form.vehicleType}
                  onChange={(e) =>
                    setForm({ ...form, vehicleType: e.target.value })
                  }
                  className="w-full border rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">Select vehicle</option>
                  <option value="Motorcycle">Motorcycle</option>
                  <option value="Bicycle">Bicycle</option>
                  <option value="Car">Car</option>
                  <option value="Van">Van</option>
                  <option value="Truck">Truck</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  Vehicle Registration
                </label>
                <input
                  maxLength={30}
                  value={form.vehicleRegistration}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      vehicleRegistration: e.target.value,
                    })
                  }
                  placeholder="e.g. GR-1234-26"
                  className="w-full border rounded-lg px-3 py-2"
                />
              </div>
            </div>

            <div className="border rounded-xl p-4 space-y-3">
              <div>
                <h3 className="font-semibold text-gray-900">
                  Service Regions
                </h3>
                <p className="text-xs text-gray-500 mt-1">
                  Select the regions this person can serve.
                </p>
              </div>

              {regions.length === 0 ? (
                <p className="text-sm text-gray-400">
                  No regions available.
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-48 overflow-y-auto">
                  {regions.map((region) => (
                    <label
                      key={region.id}
                      className="flex items-center gap-2 text-sm cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedRegions.includes(region.name)}
                        onChange={() => toggleRegion(region.name)}
                        className="rounded text-indigo-600"
                      />
                      {region.name}
                    </label>
                  ))}
                </div>
              )}

              <p className="text-xs text-indigo-600">
                {selectedRegions.length} region(s) selected
              </p>
            </div>

            <div className="bg-amber-50 border border-amber-100 rounded-lg p-3 text-sm text-amber-800">
              All delivery personnel must pass administrator verification
              before receiving delivery access. Existing customers retain
              their normal shopping privileges.
            </div>

            <div className="flex justify-end gap-3 border-t pt-4">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 border rounded-lg text-gray-700"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={loading}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg flex items-center gap-2"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Users className="w-4 h-4" />
                )}
                Register Personnel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}