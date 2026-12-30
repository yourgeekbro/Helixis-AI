"use client";

import { PageHeader } from "./page-header";
import { useWorkspace } from "./workspace-provider";

export function SettingsView() {
  const { settings, updateSettings } = useWorkspace();

  return (
    <>
      <PageHeader eyebrow="MANAGEMENT" title="Settings" subtitle="Workspace preferences for this demonstration session. Changes reset on reload." />
      <div className="settings-grid">
        <section className="panel settings-panel" aria-labelledby="profile-title">
          <h2 id="profile-title">Profile</h2>
          <dl className="settings-list">
            <div><dt>Name</dt><dd>Dr. Ibrahim Malik</dd></div>
            <div><dt>Role</dt><dd>Consultant physician</dd></div>
            <div><dt>Workspace</dt><dd>General Medicine</dd></div>
          </dl>
        </section>
        <section className="panel settings-panel" aria-labelledby="prefs-title">
          <h2 id="prefs-title">Evidence &amp; notifications</h2>
          <label className="field">
            <span>Freshness window</span>
            <select value={settings.freshnessDays} onChange={(e) => updateSettings({ freshnessDays: Number(e.target.value) })}>
              {[30, 60, 90, 180].map((d) => <option key={d} value={d}>{d} days</option>)}
            </select>
          </label>
          <label className="toggle-row">
            <span><b>Reconciliation alerts</b><em>Notify when a source conflict needs review.</em></span>
            <input type="checkbox" role="switch" checked={settings.notifyConflicts} onChange={(e) => updateSettings({ notifyConflicts: e.target.checked })} />
          </label>
          <label className="toggle-row">
            <span><b>Stale evidence alerts</b><em>Notify when evidence is older than the freshness window.</em></span>
            <input type="checkbox" role="switch" checked={settings.notifyStale} onChange={(e) => updateSettings({ notifyStale: e.target.checked })} />
          </label>
        </section>
      </div>
    </>
  );
}
