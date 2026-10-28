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
 * From 1280px the rail is 220px on a 32px gap, so the same 652px needs 906px
 * of column (652 + 2 for the border + 220 + 32), and the switch moves there
 * (`lg:max-xl:` for the 878px one, `xl:` for this one), so a list beside the
 * rail never gets less than 652px. An xl window's column is the window less
 * at most 361px (the labelled 280px app rail, auto or kept open, 64px of
 * padding and a 17px scrollbar; a collapsed 76px rail leaves more), 919px at
 * 1280, so every xl window shows the rail; the 906px switch keeps that true if
 * the app rail or its padding ever grows.
 */
export default function MastersLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="@container/masters">
      <div className="lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-[24px] xl:grid-cols-[220px_minmax(0,1fr)] xl:gap-[32px] lg:max-xl:@min-[878px]/masters:grid xl:@min-[906px]/masters:grid">
        <aside className="hidden lg:max-xl:@min-[878px]/masters:block xl:@min-[906px]/masters:block">
          <MastersSideNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
