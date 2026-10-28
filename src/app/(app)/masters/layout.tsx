import { MastersSideNav } from "./_lib/side-nav";

/**
 * Settings layout: section rail on the left (desktop), the section on the
 * right. The rail is 200px beside the icon-only app rail (1024 to 1279px) and
 * 220px from 1280px, so the section keeps its width on a small laptop.
 * The rail sits beside the section only where the page's column leaves the
 * list's card at least 652px inside its 1px border (878px of column,
 * `@container/masters`, a 654px grid column): the widest list, Specialties,
 * needs about 640px on 8px sides, so it keeps 12px spare at the switch.
 * That is the 1024 window (883px of column with a scrollbar, a 659px list) and
 * every wider one. In a narrower column (the labelled app rail kept open on a
 * 1024 or 1152 window, 679 and 807px; a 1200 window with it open, about 855px)
 * the sections show as the tab strip above the section instead (MastersNav),
 * as they do below 1024px, and every list stays a table at the column's width.
 */
export default function MastersLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="@container/masters">
      <div className="lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-[24px] xl:grid-cols-[220px_minmax(0,1fr)] xl:gap-[32px] lg:@min-[878px]/masters:grid">
        <aside className="hidden lg:@min-[878px]/masters:block">
          <MastersSideNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
