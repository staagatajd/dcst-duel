"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";

/**
 * Logout button that ends the Supabase auth session
 * and redirects the user back to the landing / auth page.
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
      className="w-full font-mono text-xs sm:text-sm uppercase tracking-wider font-semibold"
      disabled={loading}
    >
      {loading ? "Logging out..." : "Log Out"}
    </Button>
  );
}
