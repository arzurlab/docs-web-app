import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminDashboardClient } from "@/components/admin/admin-dashboard-client";
import { AuthorizationError, getAuthenticatedUser, isAdminRole } from "@/lib/authorization/rbac";

async function AdminServerGate() {
  let authCtx = null;
  try {
    authCtx = await getAuthenticatedUser();
  } catch (err) {
    if (err instanceof AuthorizationError && err.code === "SUSPENDED") {
      redirect("/access-denied?reason=account_suspended");
    }
    redirect("/auth/error?reason=upstream_unavailable");
  }

  if (!authCtx) {
    redirect("/login?redirect=/admin");
  }

  if (!isAdminRole(authCtx.profile.applicationRole)) {
    redirect("/access-denied?reason=admin_required");
  }

  return <AdminDashboardClient actorRole={authCtx.profile.applicationRole} />;
}

export default function AdminPage() {
  return (
    <Suspense
      fallback={
        <div className="w-full px-4 py-8 sm:px-6 lg:px-8 space-y-4">
          <div className="h-10 w-80 animate-pulse rounded-xl bg-secondary" />
          <div className="h-64 w-full animate-pulse rounded-xl bg-secondary" />
        </div>
      }
    >
      <AdminServerGate />
    </Suspense>
  );
}
