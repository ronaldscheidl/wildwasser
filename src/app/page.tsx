import { Explorer } from "@/components/explorer";
import { ServiceWorker } from "@/components/service-worker";
import { loadSections } from "@/lib/sections";

export const dynamic = "force-dynamic";

export default async function Home() {
  const sections = await loadSections();
  return (
    <main>
      <Explorer sections={sections} />
      <ServiceWorker />
    </main>
  );
}
