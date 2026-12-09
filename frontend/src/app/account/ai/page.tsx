import { AiAccountPage } from "@/components/account/AiAccountPage";

// "AI credit & keys" (PascalSun/Groundwork#1219): the person's credit, top-ups and own model keys, the same page as in
// every app on the platform (components/account/AiAccountPage.tsx).
export default function AiAccount() {
  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-100 via-slate-50 to-sky-50">
      <AiAccountPage appName="CoreFlagging" homeHref="/map" signInHref="/map" chatStart />
    </main>
  );
}
