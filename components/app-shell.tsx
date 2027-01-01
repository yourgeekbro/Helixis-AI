"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Activity, AlertTriangle, Bell, CheckCircle2, ChevronRight, FileCheck2, FileText, GitCompareArrows,
  LayoutDashboard, Menu, Settings2, ShieldCheck, Users, X,
} from "lucide-react";
import { patients } from "@/lib/data";
import { useWorkspace } from "./workspace-provider";
import { PatientDrawer } from "./patient-drawer";

const workspaceNav = [
  { href: "/demo/workspace", label: "Overview", icon: LayoutDashboard },
  { href: "/demo/workspace/patients", label: "Patients", icon: Users, count: "patients" as const },
  { href: "/demo/workspace/reconciliation", label: "Reconciliation", icon: GitCompareArrows, count: "cases" as const },
  { href: "/demo/workspace/briefs", label: "Clinical briefs", icon: FileText },
  { href: "/demo/workspace/evidence", label: "Evidence explorer", icon: ShieldCheck },
];

const managementNav = [
  { href: "/demo/workspace/audit", label: "Audit log", icon: FileCheck2 },
  { href: "/demo/workspace/settings", label: "Settings", icon: Settings2 },
];

const allNav = [...workspaceNav, ...managementNav];

function isActive(pathname: string, href: string) {
  return href === "/demo/workspace" ? pathname === "/demo/workspace" : pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { openCases, settings } = useWorkspace();
  const [mobileNav, setMobileNav] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);

  const current = allNav.find((item) => isActive(pathname, item.href))?.label ?? "Overview";
  const staleCount = patients.filter((p) => p.status === "STALE").length;
  const notificationCount = (settings.notifyConflicts ? openCases.length : 0) + (settings.notifyStale ? staleCount : 0);

  useEffect(() => {
    if (!mobileNav && !showNotifications) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setMobileNav(false); setShowNotifications(false); }
    };
    const onPointer = (e: PointerEvent) => {
      if (showNotifications && !notificationsRef.current?.contains(e.target as Node)) setShowNotifications(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [mobileNav, showNotifications]);

  useEffect(() => {
    document.body.classList.toggle("scroll-locked", mobileNav);
    return () => document.body.classList.remove("scroll-locked");
  }, [mobileNav]);

  const renderNav = (items: typeof allNav) => (
    <nav className="nav-list">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        const count = "count" in item ? (item.count === "patients" ? patients.length : openCases.length) : null;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileNav(false)}
            className={`nav-item ${active ? "active" : ""}`}
            aria-current={active ? "page" : undefined}
          >
            <item.icon size={18} aria-hidden="true" />
            <span>{item.label}</span>
            {count !== null && <em>{count}</em>}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="app-shell">
      {mobileNav && <div className="sidebar-backdrop" onClick={() => setMobileNav(false)} aria-hidden="true" />}
      <aside id="app-sidebar" className={`sidebar ${mobileNav ? "sidebar-open" : ""}`} aria-label="Primary">
        <div className="brand">
          <div className="brand-mark"><Activity size={21} strokeWidth={2.2} aria-hidden="true" /></div>
          <div>
            <div className="brand-name">helixis<span>.</span></div>
            <div className="brand-caption">SYNTHETIC DEMONSTRATION</div>
          </div>
          <button className="icon-btn sidebar-close" onClick={() => setMobileNav(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <div className="workspace-switch">
          <div className="workspace-icon">GM</div>
          <div className="workspace-copy"><b>General Medicine</b><span>Synthetic workspace</span></div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        {renderNav(workspaceNav)}
        <div className="nav-label nav-label-lower">MANAGEMENT</div>
        {renderNav(managementNav)}
        <div className="sidebar-bottom">
          <div className="secure-card">
            <div className="secure-icon"><ShieldCheck size={16} aria-hidden="true" /></div>
            <div><b>Evidence-first by design</b><span>Every finding stays traceable.</span></div>
          </div>
          <Link href="/demo/workspace/settings" className="profile-row" onClick={() => setMobileNav(false)}>
            <div className="avatar avatar-user">IM</div>
            <div className="profile-copy"><b>Dr. Ibrahim Malik (demo)</b><span>Fictional clinician</span></div>
            <Settings2 size={16} aria-hidden="true" />
          </Link>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-btn mobile-menu"
              onClick={() => setMobileNav(true)}
              aria-label="Open menu"
              aria-expanded={mobileNav}
              aria-controls="app-sidebar"
            >
              <Menu size={20} />
            </button>
            <div className="breadcrumb">
              <span className="breadcrumb-root">Workspace</span>
              <ChevronRight size={14} aria-hidden="true" className="breadcrumb-root" />
              <b>{current}</b>
            </div>
          </div>
          <div className="topbar-actions" ref={notificationsRef}>
            <div className="system-status"><span aria-hidden="true" />Synthetic demo</div>
            <button
              className="icon-btn notification-btn"
              onClick={() => setShowNotifications((v) => !v)}
              aria-label={`Notifications (${notificationCount})`}
              aria-expanded={showNotifications}
            >
              <Bell size={18} />
              {notificationCount > 0 && <i aria-hidden="true" />}
            </button>
            <Link href="/demo/workspace/settings" className="top-avatar" aria-label="Demo settings">IM</Link>
            {showNotifications && (
              <div className="notification-pop" role="dialog" aria-label="Notifications">
                <b>Notifications</b>
                {notificationCount === 0 && <p><CheckCircle2 size={15} aria-hidden="true" /> You&apos;re all caught up.</p>}
                {settings.notifyConflicts && openCases.length > 0 && (
                  <Link href="/demo/workspace/reconciliation" onClick={() => setShowNotifications(false)}>
                    <AlertTriangle size={15} aria-hidden="true" /> {openCases.length} reconciliation {openCases.length === 1 ? "item needs" : "items need"} review.
                  </Link>
                )}
                {settings.notifyStale && staleCount > 0 && (
                  <Link href="/demo/workspace/patients?status=STALE" onClick={() => setShowNotifications(false)}>
                    <AlertTriangle size={15} aria-hidden="true" /> {staleCount} patient with stale evidence.
                  </Link>
                )}
                <p><CheckCircle2 size={15} aria-hidden="true" /> Sample evidence status — not a live service check.</p>
              </div>
            )}
          </div>
        </header>

        <main className="content">
          <div className="demo-banner" role="note">
            <div className="demo-symbol"><ShieldCheck size={16} aria-hidden="true" /></div>
            <span><b>Synthetic demonstration</b> · All patients, activity and metrics are fabricated. No institutional clinical data is loaded.</span>
            <Link href="/">Exit demo</Link>
          </div>
          {children}
          <footer className="app-footer">
            <span>HELIXIS CLINICAL INTELLIGENCE <i aria-hidden="true" /> BUILD 0.1.0</span>
            <span><ShieldCheck size={13} aria-hidden="true" /> Read-only demonstration · Clinician remains in control</span>
          </footer>
        </main>
      </div>

      <PatientDrawer />
    </div>
  );
}
