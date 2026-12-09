import type { Metadata } from "next";

// "AI credit & keys" (PascalSun/Groundwork#1219): private to the person, so kept out of search results.
export const metadata: Metadata = { title: "AI credit & keys", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
