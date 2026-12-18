"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import Sidebar from "./Sidebar";
import { ToastProvider } from "./ToastProvider";
import {
  getServerUserSnapshot,
  getToken,
  getUserSnapshot,
  subscribeAuth,
} from "../lib/auth";

const AUTH_ROUTES = new Set(["/login", "/register", "/forgot-password", "/reset-password"]);

export default function AppShell({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useSyncExternalStore(
    subscribeAuth,
    getUserSnapshot,
    getServerUserSnapshot
  );

  const isAuthPage = AUTH_ROUTES.has(pathname);

  useEffect(() => {
    const token = getToken();
    if (!isAuthPage && !token) {
      router.replace("/login");
    } else if (isAuthPage && token && user) {
      router.replace("/");
    }
  }, [isAuthPage, pathname, router, user]);

  if (isAuthPage) {
    return (
      <ToastProvider>
        <div className="min-h-screen bg-gray-100">{children}</div>
      </ToastProvider>
    );
  }

  return (
    <ToastProvider>
      <Sidebar />
      <main className="min-h-screen md:ml-64">
        {user ? (
          children
        ) : (
          <div className="flex min-h-screen items-center justify-center p-6 text-sm text-gray-500">
            Checking session...
          </div>
        )}
      </main>
    </ToastProvider>
  );
}
