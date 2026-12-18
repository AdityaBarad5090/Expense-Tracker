"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { API_BASE_URL } from "../lib/auth";
import { useToast } from "../components/ToastProvider";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const toast = useToast();

  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");
  const [sendingOtp, setSendingOtp] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleSendOtp = async (e) => {
    e?.preventDefault();
    setSendingOtp(true);
    setError("");
    setStatusMsg("");

    try {
      const response = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not send OTP.");
      }

      setOtpSent(true);
      setStatusMsg(data.message);
      toast.success("6-digit OTP sent to your email!");
    } catch (err) {
      const msg = err.message || "Failed to send OTP.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSendingOtp(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError("");

    const cleanOtp = otp.replace(/\D/g, "");
    if (cleanOtp.length !== 6) {
      setError("Please enter the 6-digit OTP sent to your email.");
      return;
    }
    if (newPassword.length < 6) {
      setError("New password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setResetting(true);
    try {
      const response = await fetch(`${API_BASE_URL}/auth/reset-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          otp: cleanOtp,
          new_password: newPassword,
        }),
      });

      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || "Could not reset password.");
      }

      toast.success(data.message || "Password reset successfully!");
      router.replace("/login");
    } catch (err) {
      const msg = err.message || "Failed to reset password.";
      setError(msg);
      toast.error(msg);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-100 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-md sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-gray-800 sm:text-3xl">
            {otpSent ? "Verify OTP & Reset" : "Forgot Password"}
          </h1>
          <p className="mt-2 text-sm text-gray-500">
            {otpSent
              ? `Enter the 6-digit OTP sent to ${email}`
              : "Enter your account email to receive a 6-digit verification OTP"}
          </p>
        </div>

        {!otpSent ? (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@gmail.com"
                required
                autoComplete="email"
                className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500"
              />
            </div>

            {error && (
              <p className="rounded-lg bg-red-100 p-3 text-sm text-red-700">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={sendingOtp}
              className="w-full rounded-lg bg-blue-600 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {sendingOtp ? "Sending OTP..." : "Send 6-Digit OTP"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleResetPassword} className="space-y-4">
            {statusMsg && (
              <div className="rounded-lg bg-blue-50 p-3 text-xs text-blue-800">
                {statusMsg}
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="block text-sm font-medium text-gray-700">
                  6-Digit OTP
                </label>
                <button
                  type="button"
                  disabled={sendingOtp}
                  onClick={handleSendOtp}
                  className="text-xs font-medium text-blue-600 hover:underline disabled:opacity-50"
                >
                  {sendingOtp ? "Resending..." : "Resend OTP"}
                </button>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                required
                className="w-full rounded-lg border border-gray-300 p-3 text-center font-mono text-xl font-bold tracking-[0.45em] outline-none focus:border-blue-500"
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
                placeholder="At least 6 characters"
                minLength={6}
                required
                autoComplete="new-password"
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
                placeholder="Re-enter new password"
                minLength={6}
                required
                autoComplete="new-password"
                className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-blue-500"
              />
            </div>

            {error && (
              <p className="rounded-lg bg-red-100 p-3 text-sm text-red-700">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={resetting}
              className="w-full rounded-lg bg-blue-600 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {resetting ? "Verifying & Updating..." : "Verify OTP & Reset Password"}
            </button>

            <button
              type="button"
              onClick={() => {
                setOtpSent(false);
                setOtp("");
                setError("");
                setStatusMsg("");
              }}
              className="w-full rounded-lg border border-gray-300 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Use Different Email
            </button>
          </form>
        )}

        <div className="mt-6 flex items-center justify-between text-sm text-gray-500">
          <Link href="/login" className="font-medium text-blue-600 hover:underline">
            ← Back to Sign In
          </Link>
          <Link href="/reset-password" className="font-medium text-blue-600 hover:underline">
            Already have OTP?
          </Link>
        </div>
      </div>
    </div>
  );
}
