import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getAppConfig } from "@ekasaar/config";
import { prisma } from "@ekasaar/database";
import { UserDashboardClient } from "@/components/dashboard/user-dashboard-client";
import { AuthorizationError, getAuthenticatedUser } from "@/lib/authorization/rbac";
import { getExistingGuestSession } from "@/lib/guest/session";

async function DashboardServerGate() {
  const cfg = getAppConfig();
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
    redirect("/login?redirect=/dashboard");
  }

  let transferableCount = 0;
  const guest = await getExistingGuestSession();
  if (guest && !guest.transferredToUserId) {
    transferableCount = await prisma.file.count({
      where: {
        guestSessionId: guest.id,
        ownerUserId: null,
        isDeleted: false,
      },
    });
  }

  return (
    <UserDashboardClient
      initialProfile={{
        id: authCtx.profile.id,
        angkorGateSubject: authCtx.profile.angkorGateSubject,
        email: authCtx.profile.email,
        displayName: authCtx.profile.displayName,
        applicationRole: authCtx.profile.applicationRole,
        idpRoles: authCtx.profile.idpRoles,
        storageQuotaBytes: Number(authCtx.profile.storageQuotaBytes),
        dailyJobQuota: authCtx.profile.dailyJobQuota,
      }}
      angkorGateAccountUrl={`${cfg.angkorGate.consoleUrl}/account`}
      initialTransferableCount={transferableCount}
    />
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="w-full px-4 py-8 sm:px-6 lg:px-8 space-y-4">
          <div className="h-10 w-72 animate-pulse rounded-xl bg-secondary" />
          <div className="grid gap-4 sm:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl bg-secondary" />
            ))}
          </div>
        </div>
      }
    >
      <DashboardServerGate />
    </Suspense>
  );
}
