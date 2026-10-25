import { MastersSideNav } from "./_lib/side-nav";

/**
 * Settings layout: section rail on the left (desktop), the section on the
 * right. The rail is 200px beside the icon-only app rail (1024 to 1279px) and
 * 220px from 1280px, so the section keeps its width on a small laptop.
 * Below 1024px each section shows the sections as a tab strip instead
 * (MastersNav).
 */
export default function MastersLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-[24px] xl:grid-cols-[220px_minmax(0,1fr)] xl:gap-[32px]">
      <aside className="hidden lg:block">
        <MastersSideNav />
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
