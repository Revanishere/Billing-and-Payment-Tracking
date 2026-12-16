import React, { useState } from 'react';
import { Building2, Lock, Mail, MapPin, Phone, UserPlus, LogIn } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { BrandLogo } from './BrandLogo';

export function AuthScreen() {
  const { user, signIn, signUp, signOut, createTenantWorkspace } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Onboarding state when user is signed in but has no tenant yet
  const [businessName, setBusinessName] = useState('RushiRaj Multiservices');
  const [phone, setPhone] = useState('');
  const [businessEmail, setBusinessEmail] = useState(user?.email ?? '');
  const [address, setAddress] = useState('');

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signIn(email.trim(), password);
      } else {
        const res = await signUp(email.trim(), password, fullName.trim());
        if (res.needsEmailConfirmation) {
          setMessage('Account created! Please check your email inbox to confirm your address, then sign in.');
          setMode('signin');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await createTenantWorkspace({
        businessName: businessName.trim(),
        phone: phone.trim(),
        email: businessEmail.trim() || user?.email || '',
        address: address.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create workspace');
    } finally {
      setSubmitting(false);
    }
  };

  // Authenticated user without a tenant workspace -> Organization Onboarding
  if (user) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <div className="auth-brand">
            <BrandLogo size={52} businessName={businessName || 'RushiRaj Multiservices'} />
            <div>
              <span className="badge badge-info">Multi-Tenant SaaS Onboarding</span>
              <h1>Initialize Your Business Workspace</h1>
              <p className="muted">
                Signed in as <strong>{user.email}</strong>. Create your isolated billing tenant and active Financial Year.
              </p>
            </div>
          </div>

          {error && <div className="alert alert-error">{error}</div>}

          <form onSubmit={handleCreateWorkspace} className="form-grid">
            <label className="field">
              <span>Business / School Organization Name *</span>
              <div className="input-icon">
                <Building2 size={16} />
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="RushiRaj Multiservices"
                />
              </div>
            </label>

            <div className="grid-2">
              <label className="field">
                <span>Contact Phone</span>
                <div className="input-icon">
                  <Phone size={16} />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98XXXXXXXX"
                  />
                </div>
              </label>

              <label className="field">
                <span>Billing Email</span>
                <div className="input-icon">
                  <Mail size={16} />
                  <input
                    type="email"
                    value={businessEmail}
                    onChange={(e) => setBusinessEmail(e.target.value)}
                    placeholder="billing@example.com"
                  />
                </div>
              </label>
            </div>

            <label className="field">
              <span>Business Address</span>
              <div className="input-icon">
                <MapPin size={16} />
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Office address, City, Maharashtra"
                />
              </div>
            </label>

            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={signOut}>
                Sign Out
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Creating Workspace...' : 'Launch Billing Workspace'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <BrandLogo size={54} businessName="RushiRaj Multiservices" />
          <div>
            <h1>RushiRaj Multiservices</h1>
            <p className="muted">School Bill &amp; Payment Management SaaS · Cloud Accounting</p>
          </div>
        </div>

        <div className="tabs">
          <button
            type="button"
            className={`tab ${mode === 'signin' ? 'active' : ''}`}
            onClick={() => {
              setMode('signin');
              setError(null);
            }}
          >
            <LogIn size={15} /> Sign In
          </button>
          <button
            type="button"
            className={`tab ${mode === 'signup' ? 'active' : ''}`}
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
          >
            <UserPlus size={15} /> Create Account
          </button>
        </div>

        {message && <div className="alert alert-success">{message}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        <form onSubmit={handleAuthSubmit} className="form-grid">
          {mode === 'signup' && (
            <label className="field">
              <span>Full Name *</span>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Administrator Name"
              />
            </label>
          )}

          <label className="field">
            <span>Email Address *</span>
            <div className="input-icon">
              <Mail size={16} />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@rushiraj.in"
              />
            </div>
          </label>

          <label className="field">
            <span>Password *</span>
            <div className="input-icon">
              <Lock size={16} />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
              />
            </div>
          </label>

          <button type="submit" className="btn btn-primary btn-full" disabled={submitting}>
            {submitting
              ? 'Please wait...'
              : mode === 'signin'
                ? 'Sign In to Cloud Workspace'
                : 'Create SaaS Account'}
          </button>
        </form>
      </div>
    </div>
  );
}
