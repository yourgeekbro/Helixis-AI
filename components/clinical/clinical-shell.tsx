import Link from "next/link";
import type { ReactNode } from "react";
import { Building2, ClipboardList, Dna, FileText, LayoutGrid, LogOut, ShieldCheck, Stethoscope } from "lucide-react";
import styles from "./clinical.module.css";

type Props = {
  children: ReactNode;
  name: string;
  dashboard?: string;
  directory?: string;
  caseHref?: string;
  encounter?: string;
  current: "Dashboard" | "Cases" | "Reconciliation" | "Brief";
  facility?: string;
};

export function ClinicalShell({children, name, dashboard="/dashboard", directory, caseHref, encounter, current, facility}:Props) {
  const destinations = [
    {label:"Dashboard", href:dashboard, Icon:LayoutGrid},
    {label:"Cases", href:directory, Icon:ClipboardList},
    {label:"Reconciliation", href:caseHref, Icon:Stethoscope},
    {label:"Brief", href:encounter, Icon:FileText},
  ];
  return <div className={styles.shell}>
    <a className={styles.skipLink} href="#clinical-content">Skip to main content</a>
    <aside className={styles.rail}>
      <Link className={styles.brand} href="/dashboard"><Dna size={29}/>helixis<span>.</span></Link>
      <nav aria-label="Workspace">
        {destinations.map(({label,href,Icon})=>href &&
          <Link key={label} href={href} prefetch={false} aria-current={current===label?"page":undefined}>
            <Icon size={18} aria-hidden/>{label}
          </Link>)}
      </nav>
      <div className={styles.safety}><ShieldCheck size={21}/> Synthetic data only
        <small>For workflow testing. No live patient records or chart changes.</small>
      </div>
    </aside>
    <div className={styles.body}>
      <header className={styles.header}>
        <span><Building2 size={17}/>{facility || "Organization access"}</span>
        <span>{name}</span>
        <form action="/api/auth/logout" method="post"><button type="submit"><LogOut size={15}/>Sign out</button></form>
      </header>
      <main id="clinical-content" tabIndex={-1} className={styles.main}>{children}</main>
    </div>
  </div>;
}
