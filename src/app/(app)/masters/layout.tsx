import { MastersSideNav } from "./_lib/side-nav";

/** Settings layout: section rail on the left (desktop), the section on the right. */
export default function MastersLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-[32px]">
      <aside className="hidden lg:block">
        <MastersSideNav />
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
