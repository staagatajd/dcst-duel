import { AuthCard } from "@/components/auth-card";

/**
 * Landing / Authentication page for the 1v1 coding arena.
 * Shows the login and sign-up card.
 */
export default function HomePage() {
  return (
    <div className="flex flex-1 items-center justify-center p-4">
      <AuthCard />
    </div>
  );
}
