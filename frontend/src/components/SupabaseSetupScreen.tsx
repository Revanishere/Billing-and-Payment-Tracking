import { AlertTriangle, Database, FileCode2, KeyRound, ShieldCheck } from 'lucide-react';
import { isSupabaseUrlValid } from '../lib/supabase';
import { BrandLogo } from './BrandLogo';

export function SupabaseSetupScreen() {
  const rawUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
  const hasInvalidUrl = Boolean(rawUrl && !rawUrl.includes('your-project-ref') && !isSupabaseUrlValid);

  return (
    <div className="setup-shell">
      <div className="setup-card">
        <div className="setup-header">
          <BrandLogo size={54} businessName="RushiRaj Multiservices" />
          <div>
            <span className="badge badge-info">Phase 1 · Cloud Database Setup</span>
            <h1>Connect Your Supabase Cloud Database</h1>
            <p className="muted">
              School Bill &amp; Payment Management uses Supabase PostgreSQL + Row Level Security as its single source of truth.
            </p>
          </div>
        </div>

        {hasInvalidUrl && (
          <div className="alert alert-error" style={{ marginBottom: 16 }}>
            <AlertTriangle size={18} />
            <span>
              <code>VITE_SUPABASE_URL</code> in <code>frontend/.env</code> must be your <code>https://YOUR_PROJECT_REF.supabase.co</code>{' '}
              Project URL (not an API key). Save <code>frontend/.env</code> and restart <code>npm run dev</code>.
            </span>
          </div>
        )}

        <div className="setup-steps">
          <div className="setup-step">
            <Database size={20} />
            <div>
              <strong>1. Run SQL Migrations</strong>
              <p>
                In your Supabase Dashboard &rarr; <code>SQL Editor</code>, execute <code>database/schema_all.sql</code> (or run files{' '}
                <code>001</code> through <code>007</code> in <code>database/migrations/</code>).
              </p>
            </div>
          </div>

          <div className="setup-step">
            <KeyRound size={20} />
            <div>
              <strong>2. Configure Environment Variables</strong>
              <p>
                Copy <code>frontend/.env.example</code> to <code>frontend/.env</code> and add your project values:
              </p>
              <pre className="code-block">
{`VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY`}
              </pre>
            </div>
          </div>

          <div className="setup-step">
            <ShieldCheck size={20} />
            <div>
              <strong>3. Multi-Tenant SaaS Isolation Active</strong>
              <p>
                Once <code>frontend/.env</code> is saved and Vite restarts, sign up or sign in to initialize your isolated{' '}
                <strong>RushiRaj Multiservices</strong> workspace and <code>FY 2026-27</code>.
              </p>
            </div>
          </div>

          <div className="setup-step">
            <FileCode2 size={20} />
            <div>
              <strong>4. Reference Assets</strong>
              <p>
                Place <code>school-timetable-invoice.png</code>, <code>school-examination-invoice.png</code>, and{' '}
                <code>rushiraj-logo.png</code> inside <code>/reference</code> (and copy your PNG logo to{' '}
                <code>frontend/public/rushiraj-logo.png</code>).
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
