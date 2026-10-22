/**
 * Shared font instances.
 * Kept in a separate module so next/font/google is called at module scope
 * outside any Client Component, which is required by Next.js.
 */
import { Press_Start_2P } from "next/font/google";

/**
 * Press Start 2P — pixel / retro display font.
 * Only weight available is 400; specifying it avoids browser font-synthesis.
 */
export const pressStart2P = Press_Start_2P({
  weight: "400",
  subsets: ["latin"],
  display: "swap",
});
