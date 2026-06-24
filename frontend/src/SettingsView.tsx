import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';

export function SettingsView({ user }: { user: User }) {
  return (
    <div className="view">
      <div className="view-head">
        <h1>Settings</h1>
      </div>

      <section className="card">
        <h3>Account</h3>
        <div className="setting-row">
          <span className="muted">Email</span>
          <span>{user.email}</span>
        </div>
        <div className="setting-row">
          <span className="muted">User ID</span>
          <span className="mono">{user.id}</span>
        </div>
        <button
          className="danger small"
          onClick={() => void supabase.auth.signOut()}
        >
          Sign out
        </button>
      </section>

      <section className="card">
        <h3>About</h3>
        <p className="muted">
          Voice agents run on the xAI Grok realtime API. Recordings and
          transcripts are stored privately and scoped to your account.
        </p>
      </section>
    </div>
  );
}
