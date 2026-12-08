 "use client";

import { useEffect, useState } from "react";
import { Users, Plus, Check, X, Pencil, UserCheck, UserX } from "lucide-react";
import { StatusBadge } from "@/components/dashboard";

interface StaffPermissions {
  canManageProducts: boolean;
  canManageInventory: boolean;
  canManageOrders: boolean;
  canViewFinances: boolean;
  canManageReviews: boolean;
  canManageSettings: boolean;
}

interface StaffMember {
  id: string;
  userId: string;
  email: string;
  name: string;
  role: string;
  permissions: StaffPermissions;
  isActive: boolean;
  createdAt: string;
}

const DEFAULT_PERMISSIONS: StaffPermissions = {
  canManageProducts: false,
  canManageInventory: false,
  canManageOrders: false,
  canViewFinances: false,
  canManageReviews: false,
  canManageSettings: false,
};

const PERMISSION_OPTIONS: {
  key: keyof StaffPermissions;
  label: string;
}[] = [
  { key: "canManageProducts", label: "Manage Products" },
  { key: "canManageInventory", label: "Manage Inventory" },
  { key: "canManageOrders", label: "Manage Orders" },
  { key: "canViewFinances", label: "View Finances" },
  { key: "canManageReviews", label: "Manage Reviews" },
  { key: "canManageSettings", label: "Manage Settings" },
];

export default function SellerStaffPage() {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);

  const [newEmail, setNewEmail] = useState("");
  const [permissions, setPermissions] =
    useState<StaffPermissions>(DEFAULT_PERMISSIONS);

  const [selectedMember, setSelectedMember] =
    useState<StaffMember | null>(null);

  const [editPermissions, setEditPermissions] =
    useState<StaffPermissions>(DEFAULT_PERMISSIONS);

  const [editIsActive, setEditIsActive] = useState(true);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    fetchStaff();
  }, []);

  const fetchStaff = async () => {
    try {
      const res = await fetch("/api/seller/staff");
      const data = await res.json();

      if (res.ok) {
        setStaff(data.staff || []);
      } else {
        setError(data.error || "Failed to fetch staff.");
      }
    } catch {
      setError("Unable to connect to the server.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    setIsSubmitting(true);

    try {
      const res = await fetch("/api/seller/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: newEmail, permissions }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Failed to add staff.");
        return;
      }

      setShowAddModal(false);
      setNewEmail("");
      setPermissions(DEFAULT_PERMISSIONS);
      setSuccess("Staff member added successfully.");
      await fetchStaff();
    } catch {
      setError("Network error.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const openEditModal = (member: StaffMember) => {
    setSelectedMember(member);
    setEditPermissions({ ...member.permissions });
    setEditIsActive(member.isActive);
    setError("");
    setShowEditModal(true);
  };

  const handleUpdateStaff = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!selectedMember) return;

    setError("");
    setSuccess("");
    setIsSubmitting(true);

    try {
      const res = await fetch(
        `/api/seller/staff/${selectedMember.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...editPermissions,
            isActive: editIsActive,
          }),
        }
      );

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Failed to update staff.");
        return;
      }

      setShowEditModal(false);
      setSelectedMember(null);
      setSuccess("Staff membership updated successfully.");
      await fetchStaff();
    } catch {
      setError("Network error.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleAddPermission = (key: keyof StaffPermissions) => {
    setPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const toggleEditPermission = (key: keyof StaffPermissions) => {
    setEditPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-orange-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">
            Staff Management
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            Add team members, manage permissions and control store access.
          </p>
        </div>

        <button
          onClick={() => {
            setError("");
            setShowAddModal(true);
          }}
          className="inline-flex items-center gap-2 bg-orange-500 text-white px-5 py-2.5 rounded-lg font-semibold hover:bg-orange-600 transition"
        >
          <Plus className="w-4 h-4" />
          Add Staff Member
        </button>
      </div>

      {error && !showAddModal && !showEditModal && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">
          {error}
        </div>
      )}

      {success && (
        <div className="bg-green-50 border border-green-200 text-green-700 rounded-lg p-3 text-sm">
          {success}
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {staff.length === 0 ? (
          <div className="p-12 text-center text-gray-500">
            <Users className="w-12 h-12 text-gray-300 mx-auto mb-3" />
            <p>No staff members yet. Add your first team member!</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {staff.map((member) => (
              <div
                key={member.id}
                className="p-5 hover:bg-gray-50 transition"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <p className="font-semibold text-gray-900">
                        {member.name}
                      </p>

                      <StatusBadge status={member.role} size="sm" />

                      <span
                        className={`text-xs px-2 py-1 rounded-full font-medium ${
                          member.isActive
                            ? "bg-green-100 text-green-700"
                            : "bg-gray-100 text-gray-600"
                        }`}
                      >
                        {member.isActive ? "Active" : "Inactive"}
                      </span>
                    </div>

                    <p className="text-sm text-gray-500">
                      {member.email}
                    </p>

                    <div className="flex flex-wrap gap-2 mt-3">
                      {PERMISSION_OPTIONS.map((permission) => {
                        if (!member.permissions[permission.key]) return null;

                        return (
                          <span
                            key={permission.key}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-orange-50 text-orange-700 text-xs rounded-full font-medium"
                          >
                            <Check className="w-3 h-3" />
                            {permission.label}
                          </span>
                        );
                      })}

                      {!Object.values(member.permissions).some(Boolean) && (
                        <span className="text-xs text-gray-400">
                          No permissions assigned
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:items-end gap-3">
                    <p className="text-xs text-gray-500">
                      Added {new Date(member.createdAt).toLocaleDateString()}
                    </p>

                    <button
                      onClick={() => openEditModal(member)}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 border border-gray-200 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-100 transition"
                    >
                      <Pencil className="w-4 h-4" />
                      Manage Staff
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Staff Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-gray-900 mb-4">
              Add Staff Member
            </h3>

            <form onSubmit={handleAddStaff} className="space-y-4">
              {error && (
                <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-lg p-3">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  User Email <span className="text-red-500">*</span>
                </label>

                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="staff@example.com"
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-orange-500"
                />

                <p className="text-xs text-gray-500 mt-1">
                  The user must already have an iBUY account.
                </p>
              </div>

              <PermissionCheckboxes
                permissions={permissions}
                onToggle={toggleAddPermission}
              />

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddModal(false);
                    setError("");
                  }}
                  className="flex-1 px-4 py-2 border border-gray-200 rounded-lg font-semibold hover:bg-gray-50 transition flex items-center justify-center gap-2"
                >
                  <X className="w-4 h-4" />
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 bg-orange-500 text-white rounded-lg font-semibold hover:bg-orange-600 transition disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  {isSubmitting ? "Adding..." : "Add Member"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Staff Modal */}
      {showEditModal && selectedMember && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-gray-900 mb-1">
              Manage Staff
            </h3>

            <p className="text-sm text-gray-500 mb-5">
              {selectedMember.name} · {selectedMember.email}
            </p>

            <form onSubmit={handleUpdateStaff} className="space-y-4">
              {error && (
                <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-lg p-3">
                  {error}
                </div>
              )}

              <PermissionCheckboxes
                permissions={editPermissions}
                onToggle={toggleEditPermission}
              />

              <div className="border-t border-gray-200 pt-4">
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-sm font-semibold text-gray-800">
                      Staff account access
                    </p>
                    <p className="text-xs text-gray-500 mt-1">
                      {editIsActive
                        ? "This member can access the store."
                        : "This member cannot access the store."}
                    </p>
                  </div>

                  <input
                    type="checkbox"
                    checked={editIsActive}
                    onChange={(e) => setEditIsActive(e.target.checked)}
                    className="w-5 h-5 accent-orange-500"
                  />
                </label>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowEditModal(false);
                    setError("");
                  }}
                  className="flex-1 px-4 py-2 border border-gray-200 rounded-lg font-semibold hover:bg-gray-50 transition flex items-center justify-center gap-2"
                >
                  <X className="w-4 h-4" />
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 px-4 py-2 bg-orange-500 text-white rounded-lg font-semibold hover:bg-orange-600 transition disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  {isSubmitting ? "Saving..." : "Save Changes"}
                </button>
              </div>

              <div className="text-center text-xs text-gray-400">
                {editIsActive ? (
                  <span className="inline-flex items-center gap-1">
                    <UserCheck className="w-3 h-3" />
                    Staff access enabled
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <UserX className="w-3 h-3" />
                    Staff access disabled
                  </span>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function PermissionCheckboxes({
  permissions,
  onToggle,
}: {
  permissions: StaffPermissions;
  onToggle: (key: keyof StaffPermissions) => void;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-2">
        Staff Permissions
      </label>

      <div className="space-y-2">
        {PERMISSION_OPTIONS.map((permission) => (
          <label
            key={permission.key}
            className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 cursor-pointer"
          >
            <input
              type="checkbox"
              checked={permissions[permission.key]}
              onChange={() => onToggle(permission.key)}
              className="w-4 h-4 accent-orange-500"
            />

            <span className="text-sm text-gray-700">
              {permission.label}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}