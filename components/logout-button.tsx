"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

/**
 * Logout button that ends the Supabase auth session and redirects to "/".
 * On mobile (sm and below) shows icon only; on desktop shows icon + text.
 */
export function LogoutButton() {
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleLogout = async () => {
    setLoading(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/");
    router.refresh();
  };

  return (
    <Button
      onClick={handleLogout}
      variant="outline"
      disabled={loading}
      aria-label="Log out"
      className="text-xs font-semibold gap-1.5 cursor-pointer"
    >
      <LogOut className="size-4 shrink-0" aria-hidden="true" />
      {/* Text hidden on small screens, shown on sm+ */}
      <span className="hidden sm:inline">{loading ? "Logging out…" : "Log out"}</span>
    </Button>
  );
}
