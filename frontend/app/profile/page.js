"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  authFetch,
  getServerUserSnapshot,
  getUserSnapshot,
  setAuth,
  subscribeAuth,
} from "../lib/auth";

export default function ProfilePage() {
  const storedUser = useSyncExternalStore(
    subscribeAuth,
    getUserSnapshot,
    getServerUserSnapshot
  );

  const [name, setName] = useState(storedUser?.name || "");
  const [email, setEmail] = useState(storedUser?.email || "");
  const [createdAt, setCreatedAt] = useState("");
  const [stats, setStats] = useState({
    total_expenses_count: 0,
    total_expenses_amount: 0,
    total_budgets_count: 0,
    latest_expense_date: "N/A",
  });
  const [loadingStats, setLoadingStats] = useState(true);

  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      try {
        const response = await authFetch("/auth/profile");
        if (!active || response.status === 401) return;

        const data = await response.json();
        if (!active) return;

        if (response.ok && data.success) {
          setName(data.user?.name || "");
          setEmail(data.user?.email || "");
          setCreatedAt(data.user?.created_at || "");
          setStats(
            data.stats || {
              total_expenses_count: 0,
              total_expenses_amount: 0,
              total_budgets_count: 0,
              latest_expense_date: "N/A",
            }
          );
        }
      } catch (err) {
        console.error("Profile load error:", err);
      } finally {
        if (active) setLoadingStats(false);
      }
    }

    loadProfile();
    return () => {
      active = false;
    };
  }, []);

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    setProfileSaving(true);
    setProfileMessage("");
    setProfileError("");

    try {
      const response = await authFetch("/auth/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name }),
      });
      if (response.status === 401) return;

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to update profile.");
      }

      setAuth(data.token, data.user);
      setName(data.user.name);
      setProfileMessage(data.message || "Profile updated successfully.");
    } catch (err) {
      setProfileError(err.message || "Failed to update profile.");
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPasswordMessage("");
    setPasswordError("");

    if (newPassword !== confirmPassword) {
      setPasswordError("New password and confirmation do not match.");
      return;
    }

    setPasswordSaving(true);
    try {
      const response = await authFetch("/auth/password", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      if (response.status === 401) return;

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || "Failed to change password.");
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMessage(data.message || "Password changed successfully.");
    } catch (err) {
      setPasswordError(err.message || "Failed to change password.");
    } finally {
      setPasswordSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 p-4 sm:p-6 lg:p-8">
      <div className="mb-6 sm:mb-8">
        <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
          Profile &amp; Settings
        </h1>
        <p className="mt-1 text-sm text-gray-500 sm:mt-2 sm:text-base">
          Manage your account details, password, and activity summary.
        </p>
      </div>

      {/* Account Summary Stats */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-4">
        <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
          <p className="text-sm text-gray-500">Total Expenses Logged</p>
          <h2 className="mt-2 text-2xl font-bold text-gray-800 sm:text-3xl">
            {loadingStats ? "..." : stats.total_expenses_count}
          </h2>
        </div>

        <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
          <p className="text-sm text-gray-500">Lifetime Spending</p>
          <h2 className="mt-2 text-2xl font-bold text-gray-800 sm:text-3xl">
            {loadingStats
              ? "..."
              : `₹${Number(stats.total_expenses_amount || 0).toLocaleString(
                  "en-IN",
                  {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  }
                )}`}
          </h2>
        </div>

        <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
          <p className="text-sm text-gray-500">Budgets Created</p>
          <h2 className="mt-2 text-2xl font-bold text-gray-800 sm:text-3xl">
            {loadingStats ? "..." : stats.total_budgets_count}
          </h2>
        </div>

        <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
          <p className="text-sm text-gray-500">
            {createdAt ? "Member Since" : "Latest Expense"}
          </p>
          <h2 className="mt-2 text-xl font-bold text-gray-800 sm:text-2xl">
            {loadingStats
              ? "..."
              : createdAt || stats.latest_expense_date || "N/A"}
          </h2>
          {createdAt && (
            <p className="mt-1 text-xs text-gray-400">
              Last expense: {stats.latest_expense_date}
            </p>
          )}
        </div>
      </div>

      {/* Profile & Password Forms */}
      <div className="mt-6 grid gap-6 sm:mt-8 lg:grid-cols-2">
        {/* Update Display Name */}
        <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-5 text-lg font-bold text-gray-800 sm:text-xl">
            Profile Details
          </h2>

          <form onSubmit={handleProfileSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700">
                Full Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                required
                placeholder="Enter your display name"
                className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                disabled
                className="w-full rounded-lg border border-gray-300 p-3 text-sm disabled:bg-gray-100"
              />
              <p className="mt-1 text-xs text-gray-400">
                Email is used for signing in and cannot be changed.
              </p>
            </div>

            {profileMessage && (
              <p className="rounded-lg bg-green-100 p-3 text-sm text-green-700">
                {profileMessage}
              </p>
            )}

            {profileError && (
              <p className="rounded-lg bg-red-100 p-3 text-sm text-red-700">
                {profileError}
              </p>
            )}

            <button
              type="submit"
              disabled={profileSaving}
              className="w-full rounded-lg bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50 sm:w-auto"
            >
              {profileSaving ? "Saving..." : "Save Profile"}
            </button>
          </form>
        </div>

        {/* Change Password */}
        <div className="rounded-xl bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-5 text-lg font-bold text-gray-800 sm:text-xl">
            Change Password
          </h2>

          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700">
                Current Password
              </label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                autoComplete="current-password"
                placeholder="Enter current password"
                className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700">
                New Password
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={6}
                required
                autoComplete="new-password"
                placeholder="At least 6 characters"
                className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700">
                Confirm New Password
              </label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={6}
                required
                autoComplete="new-password"
                placeholder="Re-enter new password"
                className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500"
              />
            </div>

            {passwordMessage && (
              <p className="rounded-lg bg-green-100 p-3 text-sm text-green-700">
                {passwordMessage}
              </p>
            )}

            {passwordError && (
              <p className="rounded-lg bg-red-100 p-3 text-sm text-red-700">
                {passwordError}
              </p>
            )}

            <button
              type="submit"
              disabled={passwordSaving}
              className="w-full rounded-lg bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50 sm:w-auto"
            >
              {passwordSaving ? "Updating..." : "Update Password"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
